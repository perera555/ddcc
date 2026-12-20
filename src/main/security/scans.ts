import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SCAN_KINDS } from '../../shared/security'
import type { FindingRow, ProjectScanRow, ScanKind, ScanRunResult, ScanSummary, SeverityKey } from '../../shared/security'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { gunzipSync, gzipSync } from 'node:zlib'
import { isAbsolute } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import { alertAfterProjectScan } from './alerts'
import { checkBackups, type Seen } from './backup-check'
import { analyseIntegrity, buildManifest, diffManifest, type Manifest, type ManifestResult } from './integrity-scan'
import { readyTool, runClamscan, runGitleaks, runTrivyConfig } from './tools'
import { checkWithOsv, collectPackages } from './package-scan'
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

type ProjectRecord = { id: string; name: string; rootPath: string | null }

async function projectFolder(req: { projectId?: unknown } | undefined): Promise<{ project: ProjectRecord; root: string } | { error: string }> {
  const project = await getPrisma().project.findUnique({ where: { id: String(req?.projectId ?? '') } })
  if (!project) return { error: 'Project not found.' }
  if (!project.rootPath || !existsSync(project.rootPath)) return { error: 'The project folder cannot be found (moved, renamed or drive removed).' }
  return { project, root: project.rootPath }
}

/** One scan at a time per project and kind (a double click must not run it twice). */
const running = new Set<string>()

/**
 * Scans a project for secrets written in its files and for unprotected .env files. Read-only.
 * The result is saved as a scan with findings (masked hints and fingerprints only).
 */
export async function scanProjectSecrets(actor: Actor | null, req: { projectId?: unknown } | undefined): Promise<ScanRunResult> {
  const p = await projectFolder(req)
  if ('error' in p) return { ok: false, error: p.error }
  const key = `secrets|${p.project.id}`
  if (running.has(key)) return { ok: false, error: 'This project is already being scanned.' }
  running.add(key)
  try {
    const started = new Date()
    const folder = await scanFolder(p.root)
    const hits = [...(await envProtection(p.root, folder.envFiles)), ...folder.hits]
    // Gitleaks, when installed and verified: its extra findings are added (same file and line are reported once).
    const notes: string[] = []
    const tools: string[] = []
    const gl = await readyTool('gitleaks')
    if (gl) {
      try {
        const seen = new Set(hits.map((h) => `${h.file}|${h.line}`))
        const extra = (await runGitleaks(gl, p.root)).filter((h) => !seen.has(`${h.file}|${h.line}`) && !/(^|\/)\.env(\.|$)/.test(h.file))
        hits.push(...extra)
        tools.push('Gitleaks')
      } catch (e) {
        notes.push(`Gitleaks could not finish, so only DDCC's own patterns were used: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    const r = await saveScan(actor, p.project, 'secrets', started, hits, { filesChecked: folder.filesChecked, truncated: folder.truncated, envFiles: folder.envFiles, notes, tools }, 'security.secretScan', {
      files: folder.filesChecked,
      tools
    })
    if (r.ok) await alertAfterProjectScan(p.project, 'secrets', r.scanId, r.findings).catch(() => 0)
    return r
  } finally {
    running.delete(key)
  }
}

/**
 * Checks a project's packages (exact versions from its lock files) against the OSV.dev database.
 * Reads lock files only; runs nothing in the project. Needs the internet.
 */
export async function scanProjectPackages(actor: Actor | null, req: { projectId?: unknown } | undefined): Promise<ScanRunResult> {
  const p = await projectFolder(req)
  if ('error' in p) return { ok: false, error: p.error }
  const key = `packages|${p.project.id}`
  if (running.has(key)) return { ok: false, error: 'The packages of this project are already being checked.' }
  running.add(key)
  try {
    const started = new Date()
    const list = await collectPackages(p.root)
    if (!list.locks.length) {
      return { ok: false, error: `No lock file found (package-lock.json, pnpm-lock.yaml, yarn.lock, composer.lock, poetry.lock or requirements.txt), so there are no exact package versions to check.${list.notes.length ? ' ' + list.notes.join(' ') : ''}` }
    }
    let result: Awaited<ReturnType<typeof checkWithOsv>>
    try {
      result = list.pkgs.length ? await checkWithOsv(list.pkgs) : { hits: [], advisories: 0, notes: [] }
    } catch (e) {
      return { ok: false, error: `Could not reach the OSV.dev vulnerability database (${e instanceof Error ? e.message : String(e)}). Check the internet connection and try again. Nothing was saved.` }
    }
    const r = await saveScan(
      actor,
      p.project,
      'packages',
      started,
      result.hits,
      { filesChecked: list.locks.length, truncated: false, packages: list.pkgs.length, lockFiles: list.locks, advisories: result.advisories, notes: [...list.notes, ...result.notes] },
      'security.packageScan',
      { packages: list.pkgs.length, lockFiles: list.locks.length }
    )
    if (r.ok) await alertAfterProjectScan(p.project, 'packages', r.scanId, r.findings).catch(() => 0)
    return r
  } finally {
    running.delete(key)
  }
}

/**
 * Optional-tool checks of a project folder: Trivy (config files) and ClamAV (malware). Read-only;
 * only run when the tool passed verification in Security › Tools.
 */
export async function scanProjectWithTool(actor: Actor | null, kind: 'config' | 'malware', req: { projectId?: unknown } | undefined): Promise<ScanRunResult> {
  const p = await projectFolder(req)
  if ('error' in p) return { ok: false, error: p.error }
  const toolKey = kind === 'config' ? 'trivy' : 'clamav'
  const tool = await readyTool(toolKey)
  if (!tool) return { ok: false, error: `${kind === 'config' ? 'Trivy' : 'ClamAV'} is not installed and verified yet. Open Security › Tools to install and verify it.` }
  const key = `${kind}|${p.project.id}`
  if (running.has(key)) return { ok: false, error: 'This check is already running for this project.' }
  running.add(key)
  try {
    const started = new Date()
    let hits: SecretHit[]
    let files = 0
    try {
      if (kind === 'config') {
        const r = await runTrivyConfig(tool, p.root)
        hits = r.hits
        files = r.files
      } else hits = await runClamscan(tool, p.root)
    } catch (e) {
      return { ok: false, error: `${e instanceof Error ? e.message : String(e)} Nothing was saved.` }
    }
    const label = kind === 'config' ? 'Trivy' : 'ClamAV'
    const r = await saveScan(actor, p.project, kind, started, hits, { filesChecked: files, truncated: false, tools: [label] }, kind === 'config' ? 'security.configScan' : 'security.malwareScan', { tool: label })
    if (r.ok) await alertAfterProjectScan(p.project, kind, r.scanId, r.findings).catch(() => 0)
    return r
  } finally {
    running.delete(key)
  }
}

// ── File integrity ──

async function saveBaseline(actor: Actor | null, projectId: string, m: ManifestResult): Promise<Date> {
  const manifest = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(m.manifest))))
  const data = { manifest, files: m.files, bytes: BigInt(m.bytes), createdById: actor?.id ?? null, createdAt: new Date() }
  const b = await getPrisma().fileBaseline.upsert({ where: { projectId }, create: { projectId, ...data }, update: data })
  return b.createdAt
}

/**
 * File integrity check. The first check records the current files as the known-good baseline; later checks
 * report what was added, removed or changed since. Read-only (.env files are never opened).
 */
export async function scanProjectIntegrity(actor: Actor | null, req: { projectId?: unknown } | undefined): Promise<ScanRunResult> {
  const p = await projectFolder(req)
  if ('error' in p) return { ok: false, error: p.error }
  const key = `integrity|${p.project.id}`
  if (running.has(key)) return { ok: false, error: 'The files of this project are already being checked.' }
  running.add(key)
  try {
    const started = new Date()
    const now = await buildManifest(p.root)
    const prisma = getPrisma()
    const base = await prisma.fileBaseline.findUnique({ where: { projectId: p.project.id } })
    const extra = { filesChecked: now.files, truncated: now.truncated }
    if (!base) {
      const at = await saveBaseline(actor, p.project.id, now)
      return await saveScan(actor, p.project, 'integrity', started, [], {
        ...extra,
        integrity: { baselineAt: at.toISOString(), created: true, added: 0, removed: 0, modified: 0, largeFiles: now.largeFiles, envSkipped: now.envSkipped },
        notes: [`Baseline recorded: ${now.files} files. Later checks report what changes.`]
      }, 'security.integrityCheck', { files: now.files, baseline: 'created' })
    }
    const baseManifest = JSON.parse(gunzipSync(Buffer.from(base.manifest)).toString('utf8')) as Manifest
    const diff = diffManifest(baseManifest, now.manifest)
    const hits = await analyseIntegrity(p.root, diff, now.manifest)
    const r = await saveScan(actor, p.project, 'integrity', started, hits, {
      ...extra,
      integrity: { baselineAt: base.createdAt.toISOString(), created: false, added: diff.added.length, removed: diff.removed.length, modified: diff.modified.length, largeFiles: now.largeFiles, envSkipped: now.envSkipped }
    }, 'security.integrityCheck', { files: now.files, added: diff.added.length, removed: diff.removed.length, modified: diff.modified.length })
    if (r.ok) await alertAfterProjectScan(p.project, 'integrity', r.scanId, r.findings).catch(() => 0)
    return r
  } finally {
    running.delete(key)
  }
}

/** "Accept current files": the administrator approves the current state as the new baseline. */
export async function acceptIntegrityBaseline(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ActionResult> {
  const p = await projectFolder(req)
  if ('error' in p) return { ok: false, error: p.error }
  const now = await buildManifest(p.root)
  await saveBaseline(actor, p.project.id, now)
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'security.integrityAccepted', targetType: 'Project', targetId: p.project.id, details: { project: p.project.name, files: now.files } } })
  return { ok: true }
}

// ── Backups ──

export async function setBackupLocation(actor: Actor, req: { projectId?: unknown; folder?: unknown; maxAgeHours?: unknown } | undefined): Promise<ActionResult> {
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') } })
  if (!project) return { ok: false, error: 'Project not found.' }
  if (req?.folder === null || req?.folder === '') {
    await prisma.backupLocation.deleteMany({ where: { projectId: project.id } })
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'security.backupLocation', targetType: 'Project', targetId: project.id, details: { folder: null } } })
    return { ok: true }
  }
  const folder = String(req?.folder ?? '').trim()
  const hours = Number(req?.maxAgeHours ?? 24)
  if (!isAbsolute(folder) || folder.length > 400) return { ok: false, error: 'Choose a folder (full path).' }
  if (!existsSync(folder)) return { ok: false, error: 'That folder does not exist (or the drive is not connected).' }
  if (![6, 12, 24, 48, 168, 720].includes(hours)) return { ok: false, error: 'Choose one of the listed backup intervals.' }
  await prisma.backupLocation.upsert({ where: { projectId: project.id }, create: { projectId: project.id, folder, maxAgeHours: hours, createdById: actor.id }, update: { folder, maxAgeHours: hours, seen: undefined } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'security.backupLocation', targetType: 'Project', targetId: project.id, details: { folder, maxAgeHours: hours } } })
  return { ok: true }
}

/** Backup check of the project's backup folder. Read-only. */
export async function scanProjectBackups(actor: Actor | null, req: { projectId?: unknown } | undefined): Promise<ScanRunResult> {
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') }, include: { backupLocation: true } })
  if (!project) return { ok: false, error: 'Project not found.' }
  const loc = project.backupLocation
  if (!loc) return { ok: false, error: 'Choose the backup folder of this project first ("Set backup folder").' }
  const key = `backups|${project.id}`
  if (running.has(key)) return { ok: false, error: 'The backups of this project are already being checked.' }
  running.add(key)
  try {
    const started = new Date()
    const r = await checkBackups(loc.folder, loc.maxAgeHours, (loc.seen as Seen | null) ?? null, project.rootPath)
    await prisma.backupLocation.update({ where: { projectId: project.id }, data: { seen: r.seen as never } })
    const saved = await saveScan(actor, project, 'backups', started, r.hits, { filesChecked: r.files, truncated: false, backupFacts: r.facts }, 'security.backupCheck', { folder: loc.folder, files: r.files })
    if (saved.ok) await alertAfterProjectScan(project, 'backups', saved.scanId, saved.findings).catch(() => 0)
    return saved
  } finally {
    running.delete(key)
  }
}

/** What a scan belongs to: a project (secrets, packages) or a website (website checks). */
export type ScanTarget = { id: string; name: string; type?: 'Project' | 'Website' }

export async function saveScan(
  actor: Actor | null,
  project: ScanTarget,
  kind: ScanKind | 'website' | 'zap',
  started: Date,
  hits: SecretHit[],
  extra: Omit<ScanSummary, 'counts' | 'newCount' | 'resolvedCount'>,
  auditAction: string,
  auditDetails: Record<string, unknown>
): Promise<ScanRunResult> {
  const prisma = getPrisma()
  const isSite = project.type === 'Website'
  const owner = isSite ? { websiteId: project.id } : { projectId: project.id }
  hits.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule))
  const previous = await prisma.securityScan.findFirst({
    where: { ...owner, kind, ok: true },
    orderBy: { startedAt: 'desc' },
    include: { findings: { select: { fingerprint: true } } }
  })
  const before = new Set(previous?.findings.map((f) => f.fingerprint) ?? [])
  const now = new Set(hits.map((h) => h.fingerprint))
  const counts = emptyCounts()
  for (const h of hits) counts[h.severity]++
  const summary: ScanSummary = {
    counts,
    newCount: previous ? hits.filter((h) => !before.has(h.fingerprint)).length : hits.length,
    resolvedCount: [...before].filter((f) => !now.has(f)).length,
    ...extra
  }

  const scan = await prisma.$transaction(async (tx) => {
    const s = await tx.securityScan.create({
      data: { kind, ...owner, createdById: actor?.id ?? null, startedAt: started, finishedAt: new Date(), ok: true, summary: summary as never }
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
      data: {
        actorId: actor?.id ?? null,
        action: auditAction,
        targetType: isSite ? 'Website' : 'Project',
        targetId: project.id,
        details: { [isSite ? 'website' : 'project']: project.name, counts, ...auditDetails, ...(actor ? {} : { scheduled: true }) } as never
      }
    })
    return s
  })
  return { ok: true, scanId: scan.id, summary, findings: await findingsOf(scan.id, previous ? before : null) }
}

async function findingsOf(scanId: string, before: Set<string> | null): Promise<FindingRow[]> {
  const rows = await getPrisma().securityFinding.findMany({ where: { scanId }, take: 1000 })
  rows.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || a.rule.localeCompare(b.rule))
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
    where: { projectId: scan.projectId, websiteId: scan.websiteId, kind: scan.kind, ok: true, startedAt: { lt: scan.startedAt } },
    orderBy: { startedAt: 'desc' },
    include: { findings: { select: { fingerprint: true } } }
  })
  return findingsOf(scan.id, prev ? new Set(prev.findings.map((f) => f.fingerprint)) : null)
}

/** Every project with its latest scan of each kind. */
export async function projectScans(): Promise<ProjectScanRow[]> {
  const prisma = getPrisma()
  const projects = await prisma.project.findMany({
    orderBy: { name: 'asc' },
    take: 500,
    select: { id: true, name: true, rootPath: true, fileBaseline: { select: { createdAt: true, files: true } }, backupLocation: { select: { folder: true, maxAgeHours: true } } }
  })
  const latest = await Promise.all(
    SCAN_KINDS.map(({ key }) =>
      prisma.securityScan.findMany({
        where: { kind: key, ok: true, projectId: { in: projects.map((p) => p.id) } },
        orderBy: { startedAt: 'desc' },
        distinct: ['projectId'],
        select: { id: true, projectId: true, startedAt: true, summary: true }
      })
    )
  )
  return projects.map((p) => {
    const last: ProjectScanRow['last'] = {}
    SCAN_KINDS.forEach(({ key }, i) => {
      const s = latest[i]!.find((x) => x.projectId === p.id)
      if (s) last[key] = { id: s.id, at: s.startedAt.toISOString(), summary: (s.summary ?? null) as ScanSummary | null }
    })
    return {
      projectId: p.id,
      projectName: p.name,
      rootPath: p.rootPath,
      folderFound: p.rootPath ? existsSync(p.rootPath) : false,
      last,
      baseline: p.fileBaseline ? { at: p.fileBaseline.createdAt.toISOString(), files: p.fileBaseline.files } : null,
      backup: p.backupLocation ? { folder: p.backupLocation.folder, maxAgeHours: p.backupLocation.maxAgeHours } : null
    }
  })
}

/** For the security centre checks: latest scan of one kind per project. */
export async function scanStatus(kind: ScanKind): Promise<{ projects: number; scanned: number; critical: number; high: number; other: number }> {
  const rows = await projectScans()
  let critical = 0
  let high = 0
  let other = 0
  let scanned = 0
  for (const r of rows) {
    const c = r.last[kind]?.summary?.counts
    if (!c) continue
    scanned++
    critical += c.CRITICAL
    high += c.HIGH
    other += c.MEDIUM + c.LOW
  }
  return { projects: rows.length, scanned, critical, high, other }
}
