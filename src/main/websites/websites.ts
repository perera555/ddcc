import { shell } from 'electron'
import type { ActionResult } from '../../shared/ipc'
import { SEVERITIES, type ScanSummary, type SeverityKey } from '../../shared/security'
import {
  normaliseSiteUrl,
  siteReach,
  type PublishedSite,
  type SiteDeployment,
  PROTECTION_MODES,
  SITE_ENVIRONMENTS,
  suggestSiteName,
  type SiteCheckSummary,
  type ProtectionModeKey,
  type RepairPlanResult,
  type SiteEnvironmentKey,
  type WebsiteCheckResult,
  type WebsiteHistoryRow,
  type WebsiteInput,
  type WebsiteResult,
  type WebsiteRow,
  type WebsiteUpdate
} from '../../shared/websites'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { alertAfterWebsiteCheck } from '../security/alerts'
import { projectScans, saveScan, scanFindings } from '../security/scans'
import { buildRepairPlan } from './repair'
import { hostingFactsFor } from '../hosting/hosting'
import { readyTool, runZapBaseline } from '../security/tools'
import { checkSite } from './site-check'

type Fail = { ok: false; error: string; field?: keyof WebsiteInput }

const ENV_KEYS = new Set(SITE_ENVIRONMENTS.map((e) => e.key))
const text = (v: unknown, max: number): string | null => {
  const s = String(v ?? '').trim()
  return s ? s.slice(0, max) : null
}

async function checkCommon(input: Partial<WebsiteInput>): Promise<Fail | null> {
  if (input.name !== undefined && String(input.name).trim().length > 100) return { ok: false, error: 'The name can be at most 100 characters.', field: 'name' }
  if (input.environment !== undefined && !ENV_KEYS.has(input.environment)) return { ok: false, error: 'Choose an environment.', field: 'environment' }
  if (input.hosting !== undefined && String(input.hosting).trim().length > 60) return { ok: false, error: 'The hosting name can be at most 60 characters.', field: 'hosting' }
  if (input.notes !== undefined && String(input.notes).length > 1000) return { ok: false, error: 'Notes can be at most 1000 characters.', field: 'notes' }
  if (input.projectId) {
    const p = await getPrisma().project.findUnique({ where: { id: String(input.projectId) }, select: { id: true } })
    if (!p) return { ok: false, error: 'That project no longer exists.', field: 'projectId' }
  }
  return null
}

type WebsiteRecord = {
  id: string
  name: string
  url: string
  domain: string
  environment: SiteEnvironmentKey
  mode: ProtectionModeKey
  hostingConnectionId: string | null
  hostingResourceId: string | null
  hostingResourceName: string | null
  hosting: string | null
  projectId: string | null
  notes: string | null
  ownershipConfirmedAt: Date
  archivedAt: Date | null
  createdAt: Date
  project: { name: string } | null
}

async function toRows(sites: WebsiteRecord[]): Promise<WebsiteRow[]> {
  const prisma = getPrisma()
  const scans = sites.some((s) => s.projectId) ? await projectScans() : []
  const ids = sites.map((s) => s.id)
  const since = new Date(Date.now() - 30 * 86400000)
  const [latest, recent, zaps] = await Promise.all([
    prisma.securityScan.findMany({
      where: { kind: 'website', ok: true, websiteId: { in: ids } },
      orderBy: { startedAt: 'desc' },
      distinct: ['websiteId'],
      select: { id: true, websiteId: true, startedAt: true, summary: true }
    }),
    prisma.securityScan.findMany({ where: { kind: 'website', ok: true, websiteId: { in: ids }, startedAt: { gte: since } }, select: { websiteId: true, summary: true }, take: 50000 }),
    prisma.securityScan.findMany({ where: { kind: 'zap', ok: true, websiteId: { in: ids } }, orderBy: { startedAt: 'desc' }, distinct: ['websiteId'], select: { id: true, websiteId: true, startedAt: true, summary: true } })
  ])
  const projectIds = [...new Set(sites.map((s) => s.projectId).filter((x): x is string => !!x))]
  const deps = projectIds.length
    ? await prisma.deployment.findMany({ where: { app: { projectId: { in: projectIds } } }, orderBy: { createdAt: 'desc' }, take: 500, select: { target: true, method: true, resourceName: true, state: true, production: true, url: true, createdAt: true, app: { select: { name: true, projectId: true } } } })
    : []
  return sites.map((s) => {
    const last = latest.find((x) => x.websiteId === s.id)
    const sum = (last?.summary ?? null) as ScanSummary | null
    const lastCheck: WebsiteRow['lastCheck'] =
      last && sum?.site ? { scanId: last.id, at: last.startedAt.toISOString(), site: sum.site, counts: sum.counts, newCount: sum.newCount, resolvedCount: sum.resolvedCount } : null
    const mine = recent.filter((x) => x.websiteId === s.id).map((x) => (x.summary as ScanSummary | null)?.site).filter((x): x is SiteCheckSummary => !!x)
    const times = mine.map((x) => x.responseMs).filter((x): x is number => typeof x === 'number')
    const uptime = mine.length ? { checks: mine.length, up: mine.filter((x) => x.status !== 'down').length, avgMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null } : null
    const z = zaps.find((x) => x.websiteId === s.id)
    const zs = (z?.summary ?? null) as ScanSummary | null
    const lastZap: WebsiteRow['lastZap'] = z && zs ? { scanId: z.id, at: z.startedAt.toISOString(), counts: zs.counts, urls: zs.filesChecked, newCount: zs.newCount } : null
    const deployments: SiteDeployment[] = deps
      .filter((d) => d.app.projectId === s.projectId)
      .slice(0, 5)
      .map((d) => ({ app: d.app.name, target: d.target, method: d.method, resourceName: d.resourceName, state: d.state, production: d.production, url: d.url, at: d.createdAt.toISOString(), sameDomain: hostOf(d.url) === s.domain }))
    return { ...rowOf(s, scans), lastCheck, lastZap, uptime, reach: siteReach(s.domain, lastCheck), deployments }
  })
}

function rowOf(s: WebsiteRecord, scans: Awaited<ReturnType<typeof projectScans>>): Omit<WebsiteRow, 'lastCheck' | 'lastZap' | 'uptime' | 'reach' | 'deployments'> {
  {
    const scan = scans.find((p) => p.projectId === s.projectId)
    let projectFindings: WebsiteRow['projectFindings'] = null
    if (scan && Object.keys(scan.last).length) {
      const counts = Object.fromEntries(SEVERITIES.map((x) => [x.key, 0])) as Record<SeverityKey, number>
      let checkedAt: string | null = null
      for (const info of Object.values(scan.last)) {
        for (const k of SEVERITIES) counts[k.key] += info?.summary?.counts[k.key] ?? 0
        if (info && (!checkedAt || info.at > checkedAt)) checkedAt = info.at
      }
      projectFindings = { counts, checkedAt, kinds: Object.keys(scan.last) }
    }
    return {
      id: s.id,
      name: s.name,
      url: s.url,
      domain: s.domain,
      environment: s.environment,
      mode: s.mode,
      hostingLink: s.hostingConnectionId && s.hostingResourceId ? { connectionId: s.hostingConnectionId, resourceId: s.hostingResourceId, resourceName: s.hostingResourceName ?? s.hostingResourceId } : null,
      hosting: s.hosting,
      projectId: s.projectId,
      projectName: s.project?.name ?? null,
      notes: s.notes,
      ownershipConfirmedAt: s.ownershipConfirmedAt.toISOString(),
      archived: !!s.archivedAt,
      createdAt: s.createdAt.toISOString(),
      projectFindings
    }
  }
}

const include = { project: { select: { name: true } } } as const

const hostOf = (url: string | null): string | null => {
  try {
    return url ? new URL(url).hostname.toLowerCase() : null
  } catch {
    return null
  }
}

/** Live (ready, production) deployments made from DDCC whose address is not a website in the list yet. Read-only. */
export async function publishedSites(): Promise<PublishedSite[]> {
  const prisma = getPrisma()
  const [deps, sites] = await Promise.all([
    prisma.deployment.findMany({ where: { state: 'ready', production: true, url: { not: null } }, orderBy: { createdAt: 'desc' }, take: 500, select: { target: true, url: true, createdAt: true, app: { select: { name: true, project: { select: { id: true, name: true } } } } } }),
    prisma.website.findMany({ select: { domain: true } })
  ])
  const known = new Set(sites.map((s) => s.domain))
  const out: PublishedSite[] = []
  const seen = new Set<string>()
  for (const d of deps) {
    const host = hostOf(d.url)
    if (!host || known.has(host) || seen.has(host)) continue
    seen.add(host)
    out.push({ projectId: d.app.project.id, projectName: d.app.project.name, app: d.app.name, target: d.target, url: `https://${host}`, at: d.createdAt.toISOString() })
  }
  return out
}

export async function listWebsites(req: { archived?: unknown } | undefined): Promise<WebsiteRow[]> {
  const sites = await getPrisma().website.findMany({
    where: req?.archived === true ? {} : { archivedAt: null },
    orderBy: { name: 'asc' },
    take: 1000,
    include
  })
  return toRows(sites)
}

export async function addWebsite(actor: Actor, input: WebsiteInput | undefined): Promise<WebsiteResult> {
  const u = normaliseSiteUrl(String(input?.url ?? ''))
  if (!u.ok) return { ok: false, error: u.error, field: 'url' }
  if (input?.ownershipConfirmed !== true) {
    return { ok: false, error: 'Confirm that you own this website or have permission to test it. DDCC only checks sites you are allowed to check.', field: 'ownershipConfirmed' }
  }
  const bad = await checkCommon(input)
  if (bad) return bad
  const prisma = getPrisma()
  const existing = await prisma.website.findUnique({ where: { url: u.url } })
  if (existing) {
    return { ok: false, error: existing.archivedAt ? `${u.url} is already in the list (archived as "${existing.name}"). Restore it instead.` : `${u.url} is already in the list as "${existing.name}".`, field: 'url' }
  }
  const now = new Date()
  const site = await prisma.$transaction(async (tx) => {
    const s = await tx.website.create({
      data: {
        name: text(input.name, 100) ?? suggestSiteName(u.domain),
        url: u.url,
        domain: u.domain,
        environment: input.environment ?? 'PRODUCTION',
        hosting: text(input.hosting, 60),
        projectId: input.projectId || null,
        notes: text(input.notes, 1000),
        ownershipConfirmedAt: now,
        ownershipConfirmedById: actor.id,
        createdById: actor.id
      },
      include
    })
    await tx.auditLog.create({
      data: { actorId: actor.id, action: 'website.added', targetType: 'Website', targetId: s.id, details: { url: s.url, name: s.name, environment: s.environment, ownershipConfirmed: true } }
    })
    return s
  })
  return { ok: true, website: (await toRows([site]))[0]! }
}

export async function updateWebsite(actor: Actor, req: WebsiteUpdate | undefined): Promise<WebsiteResult> {
  const prisma = getPrisma()
  const site = await prisma.website.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!site) return { ok: false, error: 'Website not found.' }
  const bad = await checkCommon(req ?? {})
  if (bad) return bad
  const data: Record<string, unknown> = {}
  if (req!.name !== undefined) data['name'] = text(req!.name, 100) ?? site.name
  if (req!.environment !== undefined) data['environment'] = req!.environment
  if (req!.hosting !== undefined) data['hosting'] = text(req!.hosting, 60)
  if (req!.projectId !== undefined) data['projectId'] = req!.projectId || null
  if (req!.notes !== undefined) data['notes'] = text(req!.notes, 1000)
  const changed = Object.keys(data).filter((k) => (site as Record<string, unknown>)[k] !== data[k])
  if (!changed.length) return { ok: true, website: (await toRows([{ ...site, project: site.projectId ? await prisma.project.findUnique({ where: { id: site.projectId }, select: { name: true } }) : null }]))[0]! }
  const updated = await prisma.$transaction(async (tx) => {
    const s = await tx.website.update({ where: { id: site.id }, data, include })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'website.updated', targetType: 'Website', targetId: s.id, details: { url: s.url, changed } } })
    return s
  })
  return { ok: true, website: (await toRows([updated]))[0]! }
}

/** Archive hides a site from the dashboard; nothing is deleted. Restore brings it back. */
export async function setWebsiteArchived(actor: Actor, req: { id?: unknown; archived?: unknown } | undefined): Promise<ActionResult> {
  const prisma = getPrisma()
  const site = await prisma.website.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!site) return { ok: false, error: 'Website not found.' }
  const archive = req?.archived === true
  if (archive === !!site.archivedAt) return { ok: false, error: archive ? 'Already archived.' : 'Not archived.' }
  await prisma.$transaction([
    prisma.website.update({ where: { id: site.id }, data: { archivedAt: archive ? new Date() : null } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: archive ? 'website.archived' : 'website.restored', targetType: 'Website', targetId: site.id, details: { url: site.url } } })
  ])
  return { ok: true }
}

/** Changes how closely DDCC looks after a site. Changes nothing on the site itself. */
export async function setWebsiteMode(actor: Actor, req: { id?: unknown; mode?: unknown } | undefined): Promise<ActionResult> {
  const prisma = getPrisma()
  const mode = PROTECTION_MODES.find((m) => m.key === req?.mode)?.key
  if (!mode) return { ok: false, error: 'Choose Monitor, Protection or Repair.' }
  const site = await prisma.website.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!site) return { ok: false, error: 'Website not found.' }
  if (site.archivedAt) return { ok: false, error: 'This website is archived. Restore it first.' }
  if (site.mode === mode) return { ok: true }
  await prisma.$transaction([
    prisma.website.update({ where: { id: site.id }, data: { mode } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'website.modeChanged', targetType: 'Website', targetId: site.id, details: { url: site.url, from: site.mode, to: mode } } })
  ])
  return { ok: true }
}

/** Repair mode: prepared fixes for the findings of the latest check. Text only; nothing is applied to the site. */
export async function websiteRepairPlan(req: { id?: unknown } | undefined): Promise<RepairPlanResult> {
  const prisma = getPrisma()
  const site = await prisma.website.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!site) return { ok: false, error: 'Website not found.' }
  if (site.mode !== 'REPAIR') return { ok: false, error: 'Switch this website to Repair mode to see prepared fixes.' }
  const scan = await prisma.securityScan.findFirst({ where: { websiteId: site.id, kind: 'website', ok: true }, orderBy: { startedAt: 'desc' } })
  const findings = scan ? await scanFindings({ scanId: scan.id }) : []
  return { ok: true, plan: buildRepairPlan(site, scan?.startedAt ?? null, (scan?.summary as ScanSummary | null)?.site ?? null, findings) }
}

const checking = new Set<string>()

/**
 * OWASP ZAP baseline scan of a site the administrator confirmed they own: ZAP browses it for up to
 * 2 minutes and reports what it sees (passive). No attack requests. Only when ZAP passed verification.
 */
export async function zapScanWebsite(actor: Actor, req: { id?: unknown } | undefined): Promise<WebsiteCheckResult> {
  const prisma = getPrisma()
  const site = await prisma.website.findUnique({ where: { id: String(req?.id ?? '') }, include })
  if (!site) return { ok: false, error: 'Website not found.' }
  if (site.archivedAt) return { ok: false, error: 'This website is archived. Restore it before scanning it.' }
  if (!site.ownershipConfirmedAt) return { ok: false, error: 'Ownership of this website has not been confirmed, so DDCC will not scan it.' }
  const zap = await readyTool('zap')
  if (!zap) return { ok: false, error: 'OWASP ZAP is not installed and verified yet. Open Security › Tools to install and verify it.' }
  const key = `zap|${site.id}`
  if (checking.has(key)) return { ok: false, error: 'A ZAP scan of this website is already running.' }
  checking.add(key)
  try {
    const started = new Date()
    let res: Awaited<ReturnType<typeof runZapBaseline>>
    try {
      res = await runZapBaseline(zap, site.url, site.id)
    } catch (e) {
      return { ok: false, error: `${e instanceof Error ? e.message : String(e)} Nothing was saved.` }
    }
    const saved = await saveScan(actor, { id: site.id, name: site.name, type: 'Website' }, 'zap', started, res.hits, { filesChecked: res.urls, truncated: false, tools: ['OWASP ZAP (baseline, passive)'] }, 'website.zapScan', {
      url: site.url,
      pages: res.urls
    })
    if (!saved.ok) return saved
    return { ok: true, scanId: saved.scanId, findings: saved.findings, website: (await toRows([site]))[0]! }
  } finally {
    checking.delete(key)
  }
}

/** Checks one website now (status, timing, http→https, security headers) and saves the result as history. */
export async function checkWebsite(actor: Actor | null, req: { id?: unknown } | undefined): Promise<WebsiteCheckResult> {
  const prisma = getPrisma()
  const site = await prisma.website.findUnique({ where: { id: String(req?.id ?? '') }, include })
  if (!site) return { ok: false, error: 'Website not found.' }
  if (site.archivedAt) return { ok: false, error: 'This website is archived. Restore it before checking it.' }
  if (!site.ownershipConfirmedAt) return { ok: false, error: 'Ownership of this website has not been confirmed, so DDCC will not check it.' }
  if (checking.has(site.id)) return { ok: false, error: 'This website is already being checked.' }
  checking.add(site.id)
  try {
    const started = new Date()
    // DNS changes are found by comparing with the last check that read DNS successfully.
    const recent = await prisma.securityScan.findMany({ where: { websiteId: site.id, kind: 'website', ok: true }, orderBy: { startedAt: 'desc' }, take: 20, select: { summary: true } })
    const previousDns = recent.map((x) => (x.summary as ScanSummary | null)?.site?.dns).find((d) => d && !d.error) ?? null
    const r = await checkSite(site.url, site.hosting, previousDns)
    // Linked hosting account: its facts and problems are part of the check (read-only requests).
    const h = await hostingFactsFor(site)
    if (h) {
      r.site.hosting = h.facts
      r.hits.push(...h.hits)
    }
    const saved = await saveScan(
      actor,
      { id: site.id, name: site.name, type: 'Website' },
      'website',
      started,
      r.hits,
      { filesChecked: 0, truncated: false, site: r.site },
      'website.checked',
      { url: site.url, status: r.site.status, statusCode: r.site.statusCode, responseMs: r.site.responseMs }
    )
    if (!saved.ok) return saved
    const prevSite = (recent[0]?.summary as ScanSummary | null)?.site ?? null
    await alertAfterWebsiteCheck(site, saved.scanId, prevSite, r.site, saved.findings).catch(() => 0)
    return { ok: true, scanId: saved.scanId, findings: saved.findings, website: (await toRows([site]))[0]! }
  } finally {
    checking.delete(site.id)
  }
}

/** Checks every active website, a few at a time. */
export async function checkAllWebsites(actor: Actor): Promise<{ ok: true; checked: number; up: number; warning: number; down: number; errors: string[] }> {
  const sites = await getPrisma().website.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 1000 })
  let next = 0
  const out = { ok: true as const, checked: 0, up: 0, warning: 0, down: 0, errors: [] as string[] }
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < sites.length) {
        const s = sites[next++]!
        const r = await checkWebsite(actor, { id: s.id })
        if (!r.ok) {
          out.errors.push(`${s.name}: ${r.error}`)
          continue
        }
        out.checked++
        out[r.website.lastCheck?.site.status ?? 'down']++
      }
    })
  )
  return out
}

/** For the security centre: latest check of every active website. */
export async function websiteStatus(): Promise<{ sites: number; checked: number; up: number; warning: number; down: number; critical: number; high: number; medium: number }> {
  const rows = await listWebsites({})
  const out = { sites: rows.length, checked: 0, up: 0, warning: 0, down: 0, critical: 0, high: 0, medium: 0 }
  for (const r of rows) {
    if (!r.lastCheck) continue
    out.checked++
    out[r.lastCheck.site.status]++
    out.critical += r.lastCheck.counts.CRITICAL
    out.high += r.lastCheck.counts.HIGH
    out.medium += r.lastCheck.counts.MEDIUM
  }
  return out
}

/** The last 50 checks of one website, newest first. */
export async function websiteHistory(req: { id?: unknown } | undefined): Promise<WebsiteHistoryRow[]> {
  const scans = await getPrisma().securityScan.findMany({
    where: { websiteId: String(req?.id ?? ''), kind: 'website', ok: true },
    orderBy: { startedAt: 'desc' },
    take: 50,
    select: { id: true, startedAt: true, summary: true }
  })
  return scans
    .map((s) => ({ s, sum: s.summary as ScanSummary | null }))
    .filter((x) => x.sum?.site)
    .map(({ s, sum }) => ({ scanId: s.id, at: s.startedAt.toISOString(), status: sum!.site!.status, statusCode: sum!.site!.statusCode, responseMs: sum!.site!.responseMs, counts: sum!.counts }))
}

/** Opens a registered website in the normal browser (only addresses from the list, only http/https). */
export async function openWebsite(req: { id?: unknown } | undefined): Promise<ActionResult> {
  const site = await getPrisma().website.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!site) return { ok: false, error: 'Website not found.' }
  const u = normaliseSiteUrl(site.url)
  if (!u.ok) return { ok: false, error: u.error }
  if (process.env['DDCC_SMOKE_TEST'] === '1') return { ok: true } // tests must not open a browser
  await shell.openExternal(u.url)
  return { ok: true }
}
