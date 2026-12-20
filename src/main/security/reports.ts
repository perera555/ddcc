import { app, BrowserWindow, dialog, shell } from 'electron'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReportFormat, ReportRequest, ReportResult } from '../../shared/reports'
import { SCAN_KINDS, SEVERITIES, type ScanSummary, type SeverityKey } from '../../shared/security'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Security reports: the latest results of every website check and project scan, as HTML, CSV or PDF.
 * Built only from saved results (nothing is checked or invented here). Secret values are never in them:
 * findings only hold masked hints. The administrator chooses where the file is saved (Windows asks before replacing a file).
 */

const ORDER: SeverityKey[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']
const LABEL = Object.fromEntries(SEVERITIES.map((s) => [s.key, s.label])) as Record<SeverityKey, string>

interface ReportFinding {
  severity: SeverityKey
  title: string
  where: string
  evidence: string | null
  recommendation: string | null
}
interface ReportSection {
  type: 'Website' | 'Project'
  name: string
  subtitle: string
  checks: Array<{ label: string; at: string | null; facts: string[] }>
  findings: ReportFinding[]
}
export interface ReportData {
  title: string
  generatedAt: Date
  generatedBy: string
  sections: ReportSection[]
  totals: Record<SeverityKey, number>
}

const sortF = (a: ReportFinding, b: ReportFinding): number => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.where.localeCompare(b.where) || a.title.localeCompare(b.title)

export async function reportData(actor: Actor, req: ReportRequest): Promise<ReportData | { error: string }> {
  const prisma = getPrisma()
  const scope = req.scope
  if (scope !== 'all' && scope !== 'website' && scope !== 'project') return { error: 'Unknown report scope.' }
  if (scope !== 'all' && !req.id) return { error: 'Choose a website or project for the report.' }
  const sections: ReportSection[] = []
  const latest = async (where: Record<string, unknown>): Promise<{ id: string; startedAt: Date; summary: ScanSummary | null; findings: Array<{ severity: SeverityKey; title: string; file: string | null; line: number | null; evidence: string | null; recommendation: string | null }> } | null> => {
    const s = await prisma.securityScan.findFirst({ where: { ...where, ok: true }, orderBy: { startedAt: 'desc' }, include: { findings: { take: 1000 } } })
    return s ? { id: s.id, startedAt: s.startedAt, summary: s.summary as ScanSummary | null, findings: s.findings as never } : null
  }

  if (scope === 'all' || scope === 'website') {
    const sites = await prisma.website.findMany({ where: scope === 'website' ? { id: String(req.id) } : { archivedAt: null }, orderBy: { name: 'asc' }, take: 500 })
    if (scope === 'website' && !sites.length) return { error: 'Website not found.' }
    const since = new Date(Date.now() - 30 * 86400000)
    for (const site of sites) {
      const s = await latest({ websiteId: site.id, kind: 'website' })
      const facts: string[] = []
      const c = s?.summary?.site
      if (c) {
        facts.push(`Status: ${c.status}${c.statusCode ? ` (HTTP ${c.statusCode})` : ''}${c.responseMs !== null ? `, ${c.responseMs} ms` : ''}${c.error ? ` – ${c.error}` : ''}`)
        if (c.httpsDetail) facts.push(`HTTPS: ${c.httpsDetail}`)
        if (c.headers?.length) facts.push(`Security headers: ${c.headers.filter((h) => h.ok).length} of ${c.headers.length} in place`)
        if (c.ssl) facts.push(c.ssl.valid ? `SSL certificate: valid until ${c.ssl.validTo?.slice(0, 10)} (${c.ssl.daysLeft} days left, ${c.ssl.issuer ?? 'unknown issuer'})` : `SSL certificate: NOT valid – ${c.ssl.error}`)
        if (c.domain) facts.push(c.domain.available ? `Domain ${c.domain.domain}: expires ${c.domain.expires?.slice(0, 10) ?? 'unknown'}${c.domain.daysLeft !== null ? ` (${c.domain.daysLeft} days)` : ''}${c.domain.registrar ? `, ${c.domain.registrar}` : ''}` : `Domain: ${c.domain.note ?? 'no registry data'}`)
        if (c.dns?.changes.length) facts.push(`DNS changes at this check: ${c.dns.changes.map((x) => x.type).join(', ')}`)
        if (c.hosting) facts.push(`Hosting account (${c.hosting.resourceName}): ${c.hosting.error ?? c.hosting.facts.join('; ')}`)
      }
      const up = await prisma.securityScan.findMany({ where: { websiteId: site.id, kind: 'website', startedAt: { gte: since } }, select: { summary: true } })
      if (up.length) facts.push(`Uptime (30 days): ${up.filter((u) => (u.summary as ScanSummary | null)?.site?.status !== 'down').length} of ${up.length} checks answered`)
      const z = await latest({ websiteId: site.id, kind: 'zap' })
      const checks: ReportSection['checks'] = [{ label: 'Website check', at: s?.startedAt.toISOString() ?? null, facts: s ? facts : ['Not checked yet.'] }]
      if (z) checks.push({ label: 'OWASP ZAP baseline (passive)', at: z.startedAt.toISOString(), facts: [`${z.summary?.filesChecked ?? 0} page(s) looked at`] })
      sections.push({
        type: 'Website',
        name: site.name,
        subtitle: `${site.url} · ${site.environment.toLowerCase()} · ${site.mode.toLowerCase()} mode${site.hosting ? ` · ${site.hosting}` : ''}${site.archivedAt ? ' · archived' : ''}`,
        checks,
        findings: [...(s?.findings ?? []), ...(z?.findings ?? [])].map((f) => ({ severity: f.severity, title: f.title, where: f.file ?? site.url, evidence: f.evidence, recommendation: f.recommendation })).sort(sortF)
      })
    }
  }

  if (scope === 'all' || scope === 'project') {
    const projects = await prisma.project.findMany({ where: scope === 'project' ? { id: String(req.id) } : {}, orderBy: { name: 'asc' }, take: 500 })
    if (scope === 'project' && !projects.length) return { error: 'Project not found.' }
    for (const p of projects) {
      const sec: ReportSection = { type: 'Project', name: p.name, subtitle: p.description ?? '', checks: [], findings: [] }
      for (const k of SCAN_KINDS) {
        const s = await latest({ projectId: p.id, kind: k.key })
        const facts: string[] = []
        if (!s) {
          if (k.tool) continue
          facts.push('Not run yet.')
        } else if (k.key === 'config') facts.push(`${s.summary?.filesChecked ?? 0} config file(s) checked with Trivy`)
        else if (k.key === 'malware') facts.push('Folder scanned with ClamAV')
        else if (k.key === 'integrity') {
          const i = s.summary?.integrity
          facts.push(i ? `${s.summary?.filesChecked ?? 0} files compared with the baseline of ${i.baselineAt.slice(0, 10)}: ${i.added} added, ${i.modified} changed, ${i.removed} removed` : 'Checked')
        } else if (k.key === 'backups') facts.push(...(s.summary?.backupFacts ?? []))
        else if (k.key === 'secrets') facts.push(`${s.summary?.filesChecked ?? 0} files checked${s.summary?.truncated ? ' (limit reached; not every file was checked)' : ''}${s.summary?.envFiles?.length ? `; .env files found (not opened): ${s.summary.envFiles.length}` : ''}`)
        else facts.push(`${s.summary?.packages ?? 0} packages from ${s.summary?.lockFiles?.length ?? 0} lock file(s) checked against OSV.dev`, ...(s.summary?.notes ?? []))
        sec.checks.push({ label: k.label, at: s?.startedAt.toISOString() ?? null, facts })
        if (s?.summary?.tools?.length) facts.push(`Tools used: ${s.summary.tools.join(', ')}`)
        const prefix = { secrets: 'Secret', packages: 'Package', config: 'Config', malware: 'Malware', integrity: 'Files', backups: 'Backup' }[k.key]
        for (const f of s?.findings ?? []) sec.findings.push({ severity: f.severity, title: `${prefix}: ${f.title}`, where: f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : p.name, evidence: f.evidence, recommendation: f.recommendation })
      }
      sec.findings.sort(sortF)
      sections.push(sec)
    }
  }

  const totals = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 } as Record<SeverityKey, number>
  for (const s of sections) for (const f of s.findings) totals[f.severity]++
  const title = scope === 'all' ? 'Security report – all websites and projects' : `Security report – ${sections[0]?.name ?? ''}`
  return { title, generatedAt: new Date(), generatedBy: actor.fullName || actor.username, sections, totals }
}

const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const SEV_COLOUR: Record<SeverityKey, string> = { CRITICAL: '#b91c1c', HIGH: '#c2410c', MEDIUM: '#a16207', LOW: '#1d4ed8', INFO: '#475569' }

export function renderHtml(d: ReportData): string {
  const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString('en-GB') : 'never')
  const badge = (s: SeverityKey): string => `<span class="sev" style="background:${SEV_COLOUR[s]}">${LABEL[s]}</span>`
  const total = ORDER.reduce((n, k) => n + d.totals[k], 0)
  const body = d.sections
    .map(
      (s) => `<section>
  <h2>${esc(s.name)} <small>${esc(s.type)}</small></h2>
  ${s.subtitle ? `<p class="muted">${esc(s.subtitle)}</p>` : ''}
  ${s.checks.map((c) => `<p><b>${esc(c.label)}</b> – last run ${esc(when(c.at))}</p><ul>${c.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`).join('\n  ')}
  ${
    s.findings.length
      ? `<table><thead><tr><th>Severity</th><th>Finding</th><th>Where</th><th>What to do</th></tr></thead><tbody>
${s.findings.map((f) => `<tr><td>${badge(f.severity)}</td><td>${esc(f.title)}${f.evidence ? `<div class="muted">${esc(f.evidence)}</div>` : ''}</td><td class="where">${esc(f.where)}</td><td>${esc(f.recommendation)}</td></tr>`).join('\n')}
</tbody></table>`
      : '<p class="ok">No open findings at the last check.</p>'
  }
</section>`
    )
    .join('\n')
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(d.title)}</title>
<style>
body{font-family:Segoe UI,Arial,sans-serif;color:#0f172a;margin:32px;font-size:13px;line-height:1.45}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:0 0 4px;border-bottom:1px solid #cbd5e1;padding-bottom:4px}h2 small{font-weight:normal;color:#64748b;font-size:12px}
section{margin:22px 0;page-break-inside:auto}.muted{color:#64748b;font-size:12px}.ok{color:#15803d}
table{border-collapse:collapse;width:100%;margin-top:6px}th,td{border:1px solid #e2e8f0;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f1f5f9}
tr{page-break-inside:avoid}.where{word-break:break-all;max-width:220px}.sev{color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;white-space:nowrap}
.totals span{display:inline-block;margin-right:14px}ul{margin:2px 0 8px 18px;padding:0}
</style></head><body>
<h1>${esc(d.title)}</h1>
<p class="muted">Generated by DDCC on ${esc(d.generatedAt.toLocaleString('en-GB'))} for ${esc(d.generatedBy)}. Based on the latest saved checks; secret values are never included (masked hints only).</p>
<p class="totals"><b>${total} open finding(s):</b> ${ORDER.map((k) => `<span>${badge(k)} ${d.totals[k]}</span>`).join('')}</p>
${d.sections.length ? body : '<p>No websites or projects yet.</p>'}
</body></html>
`
}

/** CSV cell: quoted, and a leading = + - @ is neutralised so spreadsheets never run it as a formula. */
const cell = (v: unknown): string => {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

export function renderCsv(d: ReportData): string {
  const rows = [['Type', 'Name', 'Severity', 'Finding', 'Where', 'Evidence (masked)', 'What to do', 'Last checked']]
  for (const s of d.sections) {
    const at = s.checks.map((c) => c.at).filter(Boolean).sort().pop() ?? ''
    for (const f of s.findings) rows.push([s.type, s.name, LABEL[f.severity], f.title, f.where, f.evidence ?? '', f.recommendation ?? '', at])
  }
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** PDF through Chromium's own printing, from the HTML report, in a hidden window with scripts off. */
async function renderPdf(html: string): Promise<Buffer> {
  const dir = join(app.getPath('temp'), `ddcc-report-${process.pid}-${Date.now()}`)
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'report.html')
  await writeFile(file, html, 'utf8')
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    await win.loadFile(file)
    return await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } })
  } finally {
    win.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

let testDir: string | null = null
/** Smoke tests only: save reports into this folder without the save dialog. */
export function setReportTestDir(dir: string | null): void {
  if (process.env['DDCC_SMOKE_TEST'] === '1') testDir = dir
}
const saved = new Set<string>()

export async function exportReport(actor: Actor, req: ReportRequest | undefined): Promise<ReportResult> {
  const format = req?.format as ReportFormat
  if (!['html', 'csv', 'pdf'].includes(format)) return { ok: false, error: 'Choose PDF, HTML or CSV.' }
  const d = await reportData(actor, req!)
  if ('error' in d) return { ok: false, error: d.error }
  const name = `DDCC-security-report-${d.sections.length === 1 && req!.scope !== 'all' ? d.sections[0]!.name.replace(/[^\w.-]+/g, '-').slice(0, 40) + '-' : ''}${new Date().toISOString().slice(0, 10)}.${format}`
  let path: string
  if (testDir) path = join(testDir, name)
  else {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const opts = { title: 'Save security report', defaultPath: join(app.getPath('documents'), name), filters: [{ name: format.toUpperCase(), extensions: [format] }] }
    const r = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return { ok: false, error: 'Not saved.', cancelled: true }
    path = r.filePath
  }
  const html = format === 'csv' ? '' : renderHtml(d)
  const data = format === 'csv' ? renderCsv(d) : format === 'html' ? html : await renderPdf(html)
  try {
    await writeFile(path, data)
  } catch (e) {
    return { ok: false, error: `Could not save the report: ${e instanceof Error ? e.message : String(e)}` }
  }
  const findings = d.sections.reduce((n, s) => n + s.findings.length, 0)
  saved.add(path)
  await getPrisma().auditLog.create({
    data: { actorId: actor.id, action: 'security.reportExported', targetType: req!.scope === 'all' ? null : req!.scope === 'website' ? 'Website' : 'Project', targetId: req!.id ?? null, details: { format, scope: req!.scope, findings, sections: d.sections.length } }
  })
  return { ok: true, path, bytes: (await stat(path)).size, findings }
}

/** Shows a report this session saved in Explorer (only those paths). */
export function showReport(req: { path?: unknown } | undefined): { ok: true } | { ok: false; error: string } {
  const p = String(req?.path ?? '')
  if (!saved.has(p)) return { ok: false, error: 'Unknown report.' }
  if (process.env['DDCC_SMOKE_TEST'] !== '1') shell.showItemInFolder(p)
  return { ok: true }
}
