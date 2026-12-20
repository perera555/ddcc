import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FindingRow, ProjectScanRow, ScanSecretsResult, ScanSummary, SeverityKey } from '../../shared/security'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { gitIgnores, scanFolder, trackedByGit, type SecretHit } from './secret-scan'

const ORDER: SeverityKey[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']
const emptyCounts = (): Record<SeverityKey, number> => ({ CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 })

/** Checks whether .env files are kept out of Git. Never opens them. */
async function envProtection(root: string, envFiles: string[]): Promise<SecretHit[]> {
  if (!envFiles.length || !existsSync(join(root, '.git'))) return []
  const gitignore = await readFile(join(root, '.gitignore'), 'utf8').catch(() => '')
  const tracked = await trackedByGit(root, envFiles)
  const out: SecretHit[] = []
  for (const f of envFiles) {
    const base = f.split('/').pop()!
    const fp = (kind: string): string => createHash('sha256').update(`${kind}|${f}`).digest('hex')
    if (tracked.has(f)) {
      out.push({
        severity: 'CRITICAL',
        rule: 'env-committed',
        title: 'Settings file committed to Git',
        file: f,
        line: 0,
        evidence: 'listed in the Git index',
        fingerprint: fp('env-committed'),
        recommendation:
          'Anyone with the repository can read the passwords and keys in this file. Change every secret it contains, stop tracking it ("git rm --cached ' +
          f +
          '"), add it to .gitignore, and remove it from the Git history. DDCC will offer this as an approved repair later.'
      })
    } else if (!gitIgnores(gitignore, base) && !gitIgnores(gitignore, f)) {
      out.push({
        severity: 'HIGH',
        rule: 'env-not-ignored',
        title: 'Settings file not protected by .gitignore',
        file: f,
        line: 0,
        evidence: gitignore ? '.gitignore has no matching rule' : 'no .gitignore file',
        fingerprint: fp('env-not-ignored'),
        recommendation: `It is not committed yet, but the next "git add ." would include it. Add a line ".env*" (and "!.env.example" if you keep an example) to .gitignore.`
      })
    }
  }
  return out
}

/**
 * Scans a project for secrets written in its files and for unprotected .env files. Read-only.
 * The result is saved as a scan with findings (masked hints and fingerprints only).
 */
export async function scanProjectSecrets(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ScanSecretsResult> {
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') } })
  if (!project) return { ok: false, error: 'Project not found.' }
  if (!project.rootPath || !existsSync(project.rootPath)) return { ok: false, error: 'The project folder cannot be found (moved, renamed or drive removed).' }

  const started = new Date()
  const folder = await scanFolder(project.rootPath)
  const hits = [...(await envProtection(project.rootPath, folder.envFiles)), ...folder.hits]
  hits.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.file.localeCompare(b.file) || a.line - b.line)

  const previous = await prisma.securityScan.findFirst({
    where: { projectId: project.id, kind: 'secrets', ok: true },
    orderBy: { startedAt: 'desc' },
    include: { findings: { select: { fingerprint: true } } }
  })
  const before = new Set(previous?.findings.map((f) => f.fingerprint) ?? [])
  const now = new Set(hits.map((h) => h.fingerprint))
  const counts = emptyCounts()
  for (const h of hits) counts[h.severity]++
  const summary: ScanSummary = {
    counts,
    filesChecked: folder.filesChecked,
    truncated: folder.truncated,
    newCount: previous ? hits.filter((h) => !before.has(h.fingerprint)).length : hits.length,
    resolvedCount: [...before].filter((f) => !now.has(f)).length,
    envFiles: folder.envFiles
  }

  const scan = await prisma.$transaction(async (tx) => {
    const s = await tx.securityScan.create({
      data: { kind: 'secrets', projectId: project.id, createdById: actor.id, startedAt: started, finishedAt: new Date(), ok: true, summary: summary as never }
    })
    if (hits.length) {
      await tx.securityFinding.createMany({
        data: hits.map((h) => ({
          scanId: s.id,
          severity: h.severity,
          rule: h.rule,
          title: h.title,
          file: h.file,
          line: h.line || null,
          evidence: h.evidence,
          fingerprint: h.fingerprint,
          recommendation: h.recommendation
        }))
      })
    }
    await tx.auditLog.create({
      data: { actorId: actor.id, action: 'security.secretScan', targetType: 'Project', targetId: project.id, details: { project: project.name, counts, files: folder.filesChecked } }
    })
    return s
  })
  return { ok: true, scanId: scan.id, summary, findings: await findingsOf(scan.id, previous ? before : null) }
}

async function findingsOf(scanId: string, before: Set<string> | null): Promise<FindingRow[]> {
  const rows = await getPrisma().securityFinding.findMany({ where: { scanId }, take: 1000 })
  rows.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0))
  return rows.map((f) => ({
    id: f.id,
    severity: f.severity,
    rule: f.rule,
    title: f.title,
    file: f.file,
    line: f.line,
    evidence: f.evidence,
    recommendation: f.recommendation,
    isNew: before ? !before.has(f.fingerprint) : true
  }))
}

/** Findings of one saved scan, marked new compared with the scan before it. */
export async function scanFindings(req: { scanId?: unknown } | undefined): Promise<FindingRow[]> {
  const prisma = getPrisma()
  const scan = await prisma.securityScan.findUnique({ where: { id: String(req?.scanId ?? '') } })
  if (!scan) return []
  const prev = await prisma.securityScan.findFirst({
    where: { projectId: scan.projectId, kind: scan.kind, ok: true, startedAt: { lt: scan.startedAt } },
    orderBy: { startedAt: 'desc' },
    include: { findings: { select: { fingerprint: true } } }
  })
  return findingsOf(scan.id, prev ? new Set(prev.findings.map((f) => f.fingerprint)) : null)
}

/** Every project with its latest secrets scan. */
export async function projectScans(): Promise<ProjectScanRow[]> {
  const projects = await getPrisma().project.findMany({
    orderBy: { name: 'asc' },
    take: 500,
    include: { securityScans: { where: { kind: 'secrets' }, orderBy: { startedAt: 'desc' }, take: 1 } }
  })
  return projects.map((p) => {
    const s = p.securityScans[0]
    return {
      projectId: p.id,
      projectName: p.name,
      rootPath: p.rootPath,
      folderFound: p.rootPath ? existsSync(p.rootPath) : false,
      lastScan: s ? { id: s.id, at: s.startedAt.toISOString(), ok: s.ok, summary: (s.summary ?? null) as ScanSummary | null, error: null } : null
    }
  })
}

/** For the security centre check: latest secrets scan per project. */
export async function secretScanStatus(): Promise<{ projects: number; scanned: number; critical: number; high: number; other: number }> {
  const rows = await projectScans()
  let critical = 0
  let high = 0
  let other = 0
  let scanned = 0
  for (const r of rows) {
    const c = r.lastScan?.summary?.counts
    if (!c) continue
    scanned++
    critical += c.CRITICAL
    high += c.HIGH
    other += c.MEDIUM + c.LOW
  }
  return { projects: rows.length, scanned, critical, high, other }
}
