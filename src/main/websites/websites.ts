import { shell } from 'electron'
import type { ActionResult } from '../../shared/ipc'
import { SEVERITIES, type SeverityKey } from '../../shared/security'
import {
  normaliseSiteUrl,
  SITE_ENVIRONMENTS,
  suggestSiteName,
  type SiteEnvironmentKey,
  type WebsiteInput,
  type WebsiteResult,
  type WebsiteRow,
  type WebsiteUpdate
} from '../../shared/websites'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { projectScans } from '../security/scans'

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
  hosting: string | null
  projectId: string | null
  notes: string | null
  ownershipConfirmedAt: Date
  archivedAt: Date | null
  createdAt: Date
  project: { name: string } | null
}

async function toRows(sites: WebsiteRecord[]): Promise<WebsiteRow[]> {
  const scans = sites.some((s) => s.projectId) ? await projectScans() : []
  return sites.map((s) => {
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
      hosting: s.hosting,
      projectId: s.projectId,
      projectName: s.project?.name ?? null,
      notes: s.notes,
      ownershipConfirmedAt: s.ownershipConfirmedAt.toISOString(),
      archived: !!s.archivedAt,
      createdAt: s.createdAt.toISOString(),
      projectFindings
    }
  })
}

const include = { project: { select: { name: true } } } as const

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
