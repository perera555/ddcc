import { safeStorage } from 'electron'
import { randomBytes } from 'node:crypto'
import type { ActionResult } from '../../shared/ipc'
import { HOSTING_PROVIDERS, type HostingConnectionRow, type HostingFacts, type HostingProviderKey, type HostingResourcesResult, type HostingResult } from '../../shared/hosting'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { listResources, resourceFacts, verifyToken, type ProviderHit } from './hosting-api'
import { secureStorageReady, secureStorageName, secureStorageHelp } from '../core/secure-storage'

/**
 * Hosting connections: tokens are checked with the provider, then stored encrypted with Windows DPAPI
 * (safeStorage) in the Secret table. They are never sent to the interface, never logged, and used for
 * read-only API requests – and a GitHub token also for Git (download, pull, push) when an administrator
 * chooses it for that (see git/github-auth.ts). A token saved on another computer cannot be decrypted
 * here: it must be entered again on this computer.
 */

const isProvider = (p: unknown): p is HostingProviderKey => HOSTING_PROVIDERS.some((x) => x.key === p)
const label = (p: HostingProviderKey): string => HOSTING_PROVIDERS.find((x) => x.key === p)!.label

function tokenOf(encrypted: Uint8Array): string | null {
  try {
    return safeStorage.decryptString(Buffer.from(encrypted))
  } catch {
    return null
  }
}

function cleanToken(t: unknown): string | null {
  const s = String(t ?? '').trim()
  if (s.length < 20 || s.length > 400 || /\s/.test(s) || !/^[\x21-\x7e]+$/.test(s)) return null
  return s
}

type ConnRecord = { id: string; provider: HostingProviderKey; label: string; accountName: string | null; tokenHint: string; lastCheckedAt: Date | null; lastError: string | null; createdAt: Date; secret: { encryptedValue: Uint8Array }; _count: { websites: number } }
const include = { secret: { select: { encryptedValue: true } }, _count: { select: { websites: true } } } as const

function row(c: ConnRecord): HostingConnectionRow {
  return {
    id: c.id,
    provider: c.provider,
    label: c.label,
    accountName: c.accountName,
    tokenHint: c.tokenHint,
    lastCheckedAt: c.lastCheckedAt?.toISOString() ?? null,
    lastError: c.lastError,
    usableHere: tokenOf(c.secret.encryptedValue) !== null,
    websites: c._count.websites,
    createdAt: c.createdAt.toISOString()
  }
}

export async function listConnections(): Promise<HostingConnectionRow[]> {
  const rows = await getPrisma().hostingConnection.findMany({ orderBy: [{ provider: 'asc' }, { label: 'asc' }], include })
  return rows.map((r) => row(r as ConnRecord))
}

/** Adds an account after the provider accepted the token. */
export async function addConnection(actor: Actor, req: { provider?: unknown; token?: unknown; label?: unknown } | undefined): Promise<HostingResult> {
  if (!isProvider(req?.provider)) return { ok: false, error: 'Choose Vercel, Netlify, Cloudflare or GitHub.' }
  const provider = req.provider
  const token = cleanToken(req.token)
  if (!token) return { ok: false, error: 'Paste the whole token (no spaces).' }
  if (!secureStorageReady()) return { ok: false, error: `${secureStorageName()} is not available, so DDCC will not store the token.${secureStorageHelp()}` }
  let accountName: string
  try {
    accountName = await verifyToken(provider, token)
  } catch (e) {
    return { ok: false, error: `${label(provider)} did not accept the token: ${e instanceof Error ? e.message : String(e)} Nothing was saved.` }
  }
  const prisma = getPrisma()
  const name = String(req.label ?? '').trim().slice(0, 60) || `${label(provider)} – ${accountName}`.slice(0, 60)
  const created = await prisma.$transaction(async (tx) => {
    const secret = await tx.secret.create({ data: { scope: 'hosting', name: `${provider.toLowerCase()}:${randomBytes(6).toString('hex')}`, encryptedValue: new Uint8Array(safeStorage.encryptString(token)) } })
    const c = await tx.hostingConnection.create({
      data: { provider, label: name, accountName: accountName.slice(0, 100), tokenHint: `…${token.slice(-4)}`, secretId: secret.id, lastCheckedAt: new Date(), createdById: actor.id },
      include
    })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'hosting.connected', targetType: 'HostingConnection', targetId: c.id, details: { provider, account: accountName, label: name } } })
    return c
  })
  return { ok: true, connection: row(created as ConnRecord) }
}

async function load(id: unknown): Promise<{ c: ConnRecord; token: string } | { error: string }> {
  const c = (await getPrisma().hostingConnection.findUnique({ where: { id: String(id ?? '') }, include })) as ConnRecord | null
  if (!c) return { error: 'Connection not found.' }
  const token = tokenOf(c.secret.encryptedValue)
  if (!token) return { error: 'The token was saved on another computer and cannot be read here (Windows protects it per computer and user). Remove this connection and add it again on this computer.' }
  return { c, token }
}

/** A GitHub connection's token, for Git sign-in (main process only; never returned to the interface). */
export async function githubToken(id: unknown): Promise<{ token: string; label: string } | { error: string }> {
  const l = await load(id)
  if ('error' in l) return l
  if (l.c.provider !== 'GITHUB') return { error: 'That connection is not a GitHub account.' }
  return { token: l.token, label: l.c.label }
}

/** A connection's token for one provider (main process only; never returned to the interface). */
export async function connectionToken(id: unknown, provider: HostingProviderKey): Promise<{ token: string; label: string } | { error: string }> {
  const l = await load(id)
  if ('error' in l) return l
  if (l.c.provider !== provider) return { error: `That connection is not a ${label(provider)} account.` }
  return { token: l.token, label: l.c.label }
}

/** GitHub connections whose token can be read on this computer. */
export async function githubAccounts(): Promise<Array<{ id: string; label: string; accountName: string | null }>> {
  return (await listConnections()).filter((c) => c.provider === 'GITHUB' && c.usableHere).map((c) => ({ id: c.id, label: c.label, accountName: c.accountName }))
}

/** Checks that the token still works. */
export async function testConnection(actor: Actor, req: { id?: unknown } | undefined): Promise<HostingResult> {
  const l = await load(req?.id)
  if ('error' in l) return { ok: false, error: l.error }
  let error: string | null = null
  let accountName = l.c.accountName
  try {
    accountName = await verifyToken(l.c.provider, l.token)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  const prisma = getPrisma()
  const c = await prisma.hostingConnection.update({ where: { id: l.c.id }, data: { lastCheckedAt: new Date(), lastError: error, accountName }, include })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'hosting.tested', targetType: 'HostingConnection', targetId: c.id, details: { ok: !error, error } } })
  return error ? { ok: false, error: `${label(c.provider)}: ${error}` } : { ok: true, connection: row(c as ConnRecord) }
}

/** Removes the connection and its encrypted token from DDCC. Nothing changes at the provider (revoke the token there too). */
export async function removeConnection(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm removing the connection.' }
  const prisma = getPrisma()
  const c = await prisma.hostingConnection.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c) return { ok: false, error: 'Connection not found.' }
  await prisma.$transaction([
    prisma.website.updateMany({ where: { hostingConnectionId: c.id }, data: { hostingConnectionId: null, hostingResourceId: null, hostingResourceName: null } }),
    prisma.hostingConnection.delete({ where: { id: c.id } }),
    prisma.secret.delete({ where: { id: c.secretId } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'hosting.removed', targetType: 'HostingConnection', targetId: c.id, details: { provider: c.provider, label: c.label } } })
  ])
  return { ok: true }
}

export async function connectionResources(req: { id?: unknown } | undefined): Promise<HostingResourcesResult> {
  const l = await load(req?.id)
  if ('error' in l) return { ok: false, error: l.error }
  try {
    const r = await listResources(l.c.provider, l.token)
    return { ok: true, resources: r.resources, note: r.note }
  } catch (e) {
    return { ok: false, error: `${label(l.c.provider)}: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** Links a website to a resource in a connected account (or unlinks it). The resource must be one the token can see. */
export async function linkWebsite(actor: Actor, req: { id?: unknown; connectionId?: unknown; resourceId?: unknown } | undefined): Promise<ActionResult> {
  const prisma = getPrisma()
  const site = await prisma.website.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!site) return { ok: false, error: 'Website not found.' }
  if (!req?.connectionId) {
    await prisma.$transaction([
      prisma.website.update({ where: { id: site.id }, data: { hostingConnectionId: null, hostingResourceId: null, hostingResourceName: null } }),
      prisma.auditLog.create({ data: { actorId: actor.id, action: 'website.hostingLinked', targetType: 'Website', targetId: site.id, details: { url: site.url, linked: false } } })
    ])
    return { ok: true }
  }
  const res = await connectionResources({ id: req.connectionId })
  if (!res.ok) return res
  const r = res.resources.find((x) => x.id === req.resourceId)
  if (!r) return { ok: false, error: 'That project/site is not visible with this token.' }
  const c = await prisma.hostingConnection.findUniqueOrThrow({ where: { id: String(req.connectionId) } })
  await prisma.$transaction([
    prisma.website.update({ where: { id: site.id }, data: { hostingConnectionId: c.id, hostingResourceId: r.id, hostingResourceName: r.name } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'website.hostingLinked', targetType: 'Website', targetId: site.id, details: { url: site.url, provider: c.provider, resource: r.name } } })
  ])
  return { ok: true }
}

/** For a website check: what its linked hosting account says. Never throws; problems become a note. */
export async function hostingFactsFor(site: { hostingConnectionId: string | null; hostingResourceId: string | null; hostingResourceName: string | null }): Promise<{ facts: HostingFacts; hits: ProviderHit[] } | null> {
  if (!site.hostingConnectionId || !site.hostingResourceId) return null
  const l = await load(site.hostingConnectionId)
  const resourceName = site.hostingResourceName ?? site.hostingResourceId
  if ('error' in l) return { facts: { provider: 'VERCEL', resourceName, facts: [], error: l.error }, hits: [] }
  try {
    const r = await resourceFacts(l.c.provider, l.token, site.hostingResourceId, `${label(l.c.provider)}: ${resourceName}`)
    await getPrisma().hostingConnection.update({ where: { id: l.c.id }, data: { lastCheckedAt: new Date(), lastError: null } })
    return { facts: { provider: l.c.provider, resourceName, facts: r.facts, error: null }, hits: r.hits }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    await getPrisma().hostingConnection.update({ where: { id: l.c.id }, data: { lastCheckedAt: new Date(), lastError: error } })
    return { facts: { provider: l.c.provider, resourceName, facts: [], error }, hits: [] }
  }
}
