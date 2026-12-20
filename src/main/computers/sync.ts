import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isIPv6 } from 'node:net'
import type { ActionResult } from '../../shared/ipc'
import type { SyncConflictRow, SyncInfo, SyncNowResult, SyncRunRow } from '../../shared/computers'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { thisComputer, thisComputerKey } from './identity'
import { isPrivateAddress, verifyText } from './pair-protocol'
import { SYNC_PORTS, exchangeKeyText, openReply, openRequest, sealReply, sealRequest, type SyncEnvelope, type SyncOp } from './sync-protocol'
import { signText } from './pair-protocol'

/**
 * Sync between paired computers (Phase 7 steps 3–5).
 *
 * The main computer is the hub: it listens (own network only, paired computers only, every message
 * signed and encrypted) and the other computers send it their changes and fetch its changes every
 * minute. Shared: users (with permissions and password hashes), plans, payments (records; bank slips
 * stay where they were uploaded), user devices and websites (not their hosting links or projects).
 * Not shared: project folders, hosting tokens, settings and history that belong to one computer.
 *
 * Every change gets a number from a database sequence (trigger), so "everything after N" works without
 * trusting clocks. When a record changed on both sides before they synced, the newer change wins and the
 * other version is kept as a conflict the administrator can restore.
 */

// ─── Data ─────────────────────────────────────────────────────────────────────

const TABLES = ['Plan', 'User', 'UserDevice', 'Payment', 'Website'] as const
type Table = (typeof TABLES)[number]
const DELEGATE: Record<Table, string> = { Plan: 'plan', User: 'user', UserDevice: 'userDevice', Payment: 'payment', Website: 'website' }
const FIELDS: Record<Table, string[]> = {
  Plan: ['id', 'name', 'tier', 'description', 'price', 'currency', 'billingPeriod', 'modules', 'maxProjects', 'maxStorageMb', 'maxDevices', 'maxBuildsPerMonth', 'isActive', 'createdAt', 'updatedAt'],
  User: ['id', 'fullName', 'email', 'username', 'passwordHash', 'role', 'accessType', 'status', 'planId', 'accessStartsAt', 'accessExpiresAt', 'mustChangePassword', 'lastLoginAt', 'createdAt', 'updatedAt'],
  UserDevice: ['id', 'userId', 'name', 'fingerprint', 'firstSeenAt', 'lastSeenAt', 'revokedAt', 'updatedAt'],
  Payment: ['id', 'userId', 'planId', 'amount', 'currency', 'method', 'reference', 'evidencePath', 'status', 'periodStart', 'periodEnd', 'reviewedById', 'reviewedAt', 'refundAmount', 'refundedAt', 'notes', 'createdAt', 'updatedAt'],
  Website: ['id', 'name', 'url', 'domain', 'environment', 'mode', 'hosting', 'notes', 'ownershipConfirmedAt', 'ownershipConfirmedById', 'createdById', 'archivedAt', 'createdAt', 'updatedAt']
}
/** Fields that only make sense on the computer that has them: never overwritten, empty on a new record. */
const LOCAL_ONLY: Partial<Record<Table, string[]>> = { Payment: ['evidencePath'], Website: ['hostingConnectionId', 'hostingResourceId', 'hostingResourceName', 'projectId'] }
const LABEL: Record<Table, string> = { Plan: 'plan', User: 'user', UserDevice: 'device', Payment: 'payment', Website: 'website' }

export interface SyncRow {
  table: Table
  seq: string
  data: Record<string, unknown>
}
export interface SyncDelete {
  table: Table
  seq: string
  recordId: string
}
export interface SyncBatch {
  rows: SyncRow[]
  deletes: SyncDelete[]
  next: string
  more: boolean
}

function plain(table: Table, r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of FIELDS[table]) {
    const v = r[f]
    out[f] = v instanceof Date ? v.toISOString() : v !== null && typeof v === 'object' && 'toFixed' in (v as object) ? String(v) : v
  }
  if (table === 'User') out['permissions'] = ((r['permissions'] as Array<{ module: string; allowed: boolean }>) ?? []).map((p) => ({ module: p.module, allowed: p.allowed }))
  return out
}

/** Every synced change after `cursor` (a change number of this computer), oldest first. */
export async function changesSince(cursor: bigint, limit = 500): Promise<SyncBatch> {
  const prisma = getPrisma() as unknown as Record<string, { findMany: (a: unknown) => Promise<Array<Record<string, unknown>>> }>
  const found: Array<{ seq: bigint; row?: SyncRow; del?: SyncDelete }> = []
  let full = false
  for (const t of TABLES) {
    const list = await prisma[DELEGATE[t]]!.findMany({
      where: { syncVersion: { gt: cursor } },
      orderBy: { syncVersion: 'asc' },
      take: limit,
      ...(t === 'User' ? { include: { permissions: true } } : {})
    })
    if (list.length === limit) full = true
    for (const r of list) found.push({ seq: r['syncVersion'] as bigint, row: { table: t, seq: String(r['syncVersion']), data: plain(t, r) } })
  }
  const tomb = await getPrisma().syncTombstone.findMany({ where: { seq: { gt: cursor } }, orderBy: { seq: 'asc' }, take: limit })
  if (tomb.length === limit) full = true
  for (const d of tomb) if ((TABLES as readonly string[]).includes(d.table)) found.push({ seq: d.seq, del: { table: d.table as Table, seq: String(d.seq), recordId: d.recordId } })
  found.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0))
  const take = found.slice(0, limit)
  return {
    rows: take.filter((x) => x.row).map((x) => x.row!),
    deletes: take.filter((x) => x.del).map((x) => x.del!),
    next: String(take.length ? take[take.length - 1]!.seq : cursor),
    more: full || found.length > limit
  }
}

function cleanIncoming(table: Table, data: Record<string, unknown>, creating: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of FIELDS[table]) if (f in data && !(LOCAL_ONLY[table] ?? []).includes(f)) out[f] = data[f]
  if (creating) for (const f of LOCAL_ONLY[table] ?? []) out[f] = null
  return out
}

interface ApplyContext {
  peer: { id: string; name: string }
  /** Main side: local changes numbered above this were not yet seen by the peer (both changed = conflict). */
  conflictsAbove: bigint | null
}

/** Applies a batch from another computer. Each record on its own: one bad record does not stop the rest. */
export async function applyBatch(batch: Pick<SyncBatch, 'rows' | 'deletes'>, ctx: ApplyContext): Promise<{ applied: number; skipped: number; conflicts: number }> {
  const prisma = getPrisma()
  let applied = 0
  let skipped = 0
  let conflicts = 0
  const conflict = (table: Table, recordId: string, kind: string, message: string, kept: unknown, other: unknown): Promise<unknown> => {
    conflicts++
    return prisma.syncConflict.create({ data: { table, recordId, peerId: ctx.peer.id, peerName: ctx.peer.name, kind, message, kept: (kept ?? undefined) as never, other: (other ?? undefined) as never } })
  }
  const rows = [...(batch.rows ?? [])].filter((r) => (TABLES as readonly string[]).includes(r?.table) && r.data && typeof r.data['id'] === 'string')
  rows.sort((a, b) => TABLES.indexOf(a.table) - TABLES.indexOf(b.table))
  for (const r of rows) {
    const id = r.data['id'] as string
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SELECT set_config('ddcc.applying_sync', 'on', true)`)
        const d = (tx as unknown as Record<string, any>)[DELEGATE[r.table]]
        const local = await d.findUnique({ where: { id }, ...(r.table === 'User' ? { include: { permissions: true } } : {}) })
        const incomingAt = new Date(String(r.data['updatedAt'])).getTime()
        if (!Number.isFinite(incomingAt)) return { kind: 'skip' as const }
        if (local) {
          const localAt = (local.updatedAt as Date).getTime()
          if (localAt === incomingAt) return { kind: 'skip' as const }
          const both = ctx.conflictsAbove !== null && (local.syncVersion as bigint) > ctx.conflictsAbove
          if (incomingAt < localAt) return both ? { kind: 'conflict-kept-local' as const, local: plain(r.table, local) } : { kind: 'skip' as const }
          await d.update({ where: { id }, data: cleanIncoming(r.table, r.data, false) })
          if (r.table === 'User') await replacePermissions(tx, id, r.data['permissions'])
          return both ? { kind: 'conflict-took-incoming' as const, local: plain(r.table, local) } : { kind: 'applied' as const }
        }
        await d.create({ data: cleanIncoming(r.table, r.data, true) })
        if (r.table === 'User') await replacePermissions(tx, id, r.data['permissions'])
        return { kind: 'applied' as const }
      })
      if (outcome.kind === 'skip') skipped++
      else if (outcome.kind === 'applied') applied++
      else if (outcome.kind === 'conflict-kept-local') {
        skipped++
        await conflict(r.table, id, 'both-changed', `This ${LABEL[r.table]} was changed here and on ${ctx.peer.name} before they synced. The newer change (made here) was kept.`, outcome.local, r.data)
      } else {
        applied++
        await conflict(r.table, id, 'both-changed', `This ${LABEL[r.table]} was changed here and on ${ctx.peer.name} before they synced. The newer change (from ${ctx.peer.name}) was kept.`, r.data, outcome.local)
      }
    } catch (err) {
      const code = (err as { code?: string }).code
      const why = code === 'P2002' ? `a different ${LABEL[r.table]} with the same ${r.table === 'User' ? 'user name or e-mail' : r.table === 'Website' ? 'address' : 'name'} already exists here` : code === 'P2003' ? 'a record it refers to is not here yet' : 'it could not be saved'
      await conflict(r.table, id, 'rejected', `A ${LABEL[r.table]} from ${ctx.peer.name} was not applied: ${why}.`, null, r.data)
    }
  }
  const dels = [...(batch.deletes ?? [])].filter((x) => (TABLES as readonly string[]).includes(x?.table) && typeof x.recordId === 'string')
  dels.sort((a, b) => TABLES.indexOf(b.table) - TABLES.indexOf(a.table))
  for (const x of dels) {
    try {
      const n = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SELECT set_config('ddcc.applying_sync', 'on', true)`)
        return (await (tx as unknown as Record<string, any>)[DELEGATE[x.table]].deleteMany({ where: { id: x.recordId } })).count as number
      })
      if (n) applied++
      else skipped++
    } catch {
      await conflict(x.table, x.recordId, 'rejected', `${ctx.peer.name} deleted this ${LABEL[x.table]}, but here other records still use it, so it was kept.`, null, null)
    }
  }
  return { applied, skipped, conflicts }
}

async function replacePermissions(tx: any, userId: string, perms: unknown): Promise<void> {
  const list = (Array.isArray(perms) ? perms : []).filter((p) => typeof p?.module === 'string' && typeof p?.allowed === 'boolean').map((p) => ({ userId, module: String(p.module).slice(0, 40), allowed: !!p.allowed }))
  await tx.userPermission.deleteMany({ where: { userId } })
  if (list.length) await tx.userPermission.createMany({ data: list })
}

// ─── State ────────────────────────────────────────────────────────────────────

let server: Server | null = null
let serverPort: number | null = null
let timer: NodeJS.Timeout | null = null
let running = false
let nextRunAt: number | null = null
let testPorts: number[] | null = null
let intervalMs = 60000
let firstRunMs = 3000
let keyCache: { peerId: string; port: number; host: string; exchangeKey: string } | null = null
const seenNonces = new Map<string, number>()

export function setSyncTestHooks(h: { ports?: number[] | null; intervalMs?: number; firstRunMs?: number }): void {
  if (h.firstRunMs !== undefined) firstRunMs = h.firstRunMs
  if (h.ports !== undefined) testPorts = h.ports
  if (h.intervalMs !== undefined) intervalMs = h.intervalMs
  keyCache = null
}
export const syncServerPort = (): number | null => serverPort

const PAUSE_KEY = 'sync.paused'
async function paused(): Promise<boolean> {
  return (await getPrisma().setting.findUnique({ where: { key: PAUSE_KEY } }))?.value === true
}

/** Starts or stops the listener / the minute timer to match the computers and the pause switch. */
export async function refreshSync(): Promise<void> {
  const prisma = getPrisma()
  const me = await prisma.computer.findUnique({ where: { id: thisComputer().id } })
  const peers = await prisma.computer.findMany({ where: { status: 'APPROVED', isThisComputer: false, NOT: { id: thisComputer().id } } })
  const off = await paused()
  const isMain = !!me?.isCentral
  if (isMain && peers.length && !off) await startServer()
  else await stopServer()
  const hasMain = peers.some((p) => p.isCentral)
  if (!isMain && hasMain && !off) {
    if (!timer) schedule(firstRunMs)
  } else if (timer) {
    clearTimeout(timer)
    timer = null
    nextRunAt = null
  }
}

function schedule(ms: number): void {
  if (timer) clearTimeout(timer)
  nextRunAt = Date.now() + ms
  timer = setTimeout(() => {
    timer = null
    void syncWithMain().finally(() => void refreshSync().then(() => !timer && nextRunAt !== null && schedule(intervalMs)).catch(() => undefined))
  }, ms)
  timer.unref()
}

export function stopSync(): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (server) {
    server.closeAllConnections()
    server.close()
    server = null
    serverPort = null
  }
}

// ─── Main computer: the listener ─────────────────────────────────────────────

async function startServer(): Promise<void> {
  if (server) return
  const s = createServer((req, res) => void answer(req, res))
  s.requestTimeout = 30000
  for (const port of testPorts ?? SYNC_PORTS) {
    const ok = await new Promise<boolean>((done) => {
      s.once('error', () => done(false))
      s.listen(port, '0.0.0.0', () => done(true))
    })
    if (ok) {
      server = s
      serverPort = (s.address() as { port: number }).port
      return
    }
  }
  console.error('[sync] no free port for the sync listener')
}

async function stopServer(): Promise<void> {
  if (!server) return
  const s = server
  server = null
  serverPort = null
  s.closeAllConnections()
  await new Promise<void>((done) => s.close(() => done()))
}

function send(res: ServerResponse, code: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' })
  res.end(text)
}

async function readJson(req: IncomingMessage, max: number): Promise<Record<string, any> | null> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > max) return null
    chunks.push(c as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (!isPrivateAddress(req.socket.remoteAddress ?? '')) return send(res, 403, { error: 'Only computers on your own network can sync.' })
    const path = (req.url ?? '').split('?')[0]
    const me = thisComputer()
    const key = thisComputerKey()
    if (req.method === 'GET' && path === '/ddcc/sync/key') {
      return send(res, 200, { id: me.id, x25519: key.exchangePublic, sig: signText(key.privateKey, exchangeKeyText(me.id, key.exchangePublic)) })
    }
    const op = path === '/ddcc/sync/push' ? 'push' : path === '/ddcc/sync/pull' ? 'pull' : null
    if (req.method !== 'POST' || !op) return send(res, 404, { error: 'Not a DDCC sync request.' })
    const env = (await readJson(req, 20 * 1024 * 1024)) as SyncEnvelope | null
    if (!env || typeof env.from !== 'string' || typeof env.nonce !== 'string') return send(res, 400, { error: 'Not a valid request.' })
    const prisma = getPrisma()
    const peer = await prisma.computer.findUnique({ where: { id: env.from } })
    if (!peer?.publicKey || peer.isThisComputer) return send(res, 403, { error: 'This computer is not paired with the main computer.' })
    if (peer.status === 'REVOKED') return send(res, 403, { error: 'This computer was removed on the main computer. Pair it again to sync.' })
    if (peer.status !== 'APPROVED') return send(res, 403, { error: 'This computer is still waiting for approval on the main computer.' })
    const now = Date.now()
    for (const [n, exp] of seenNonces) if (exp < now) seenNonces.delete(n)
    if (seenNonces.has(env.nonce)) return send(res, 403, { error: 'Repeated request refused.' })
    const opened = openRequest(op, env, { id: me.id, exchangePrivate: key.exchangePrivate }, peer.publicKey)
    if (!opened) return send(res, 403, { error: 'The request could not be verified (wrong key, or the clocks differ by more than 2 minutes).' })
    seenNonces.set(env.nonce, now + 5 * 60000)
    const data = opened.data as Record<string, any>
    const reply = async (body: unknown): Promise<void> => send(res, 200, sealReply(op, opened.key, { id: me.id, signingKey: key.privateKey }, peer.id, env.nonce, body))
    await prisma.computer.update({ where: { id: peer.id }, data: { lastSeenAt: new Date(), lastAddress: (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '') } })
    if (op === 'push') {
      const r = await applyBatch({ rows: data['rows'] ?? [], deletes: data['deletes'] ?? [] }, { peer: { id: peer.id, name: peer.name }, conflictsAbove: peer.syncServedCursor })
      if (r.applied || r.conflicts) await recordRun(peer, 'main', { ok: true, received: r.applied, conflicts: r.conflicts })
      return reply(r)
    }
    const cursor = BigInt(String(data['cursor'] ?? '0').replace(/\D/g, '') || '0')
    const batch = await changesSince(cursor)
    await prisma.computer.update({ where: { id: peer.id }, data: { syncServedCursor: BigInt(batch.next), lastSyncAt: new Date(), lastSyncError: null } })
    if (batch.rows.length || batch.deletes.length) await recordRun(peer, 'main', { ok: true, sent: batch.rows.length + batch.deletes.length })
    return reply(batch)
  } catch (err) {
    console.error('[sync] request failed', err)
    if (!res.headersSent) send(res, 500, { error: 'The main computer could not handle the request.' })
  }
}

async function recordRun(peer: { id: string; name: string }, side: 'main' | 'member', r: { ok: boolean; sent?: number; received?: number; conflicts?: number; error?: string | null }): Promise<void> {
  const prisma = getPrisma()
  await prisma.syncRun.create({ data: { peerId: peer.id, peerName: peer.name, side, ok: r.ok, sent: r.sent ?? 0, received: r.received ?? 0, conflicts: r.conflicts ?? 0, error: r.error ?? null, finishedAt: new Date() } })
  const old = await prisma.syncRun.findMany({ orderBy: { startedAt: 'desc' }, skip: 300, select: { id: true } })
  if (old.length) await prisma.syncRun.deleteMany({ where: { id: { in: old.map((x) => x.id) } } })
}

// ─── Other computers: sync with the main one ─────────────────────────────────

async function mainKey(main: { id: string; publicKey: string; lastAddress: string | null }): Promise<{ host: string; port: number; exchangeKey: string }> {
  if (keyCache && keyCache.peerId === main.id) return keyCache
  const host = (main.lastAddress ?? '').replace(/^\[?([^\]]*?)\]?(:\d+)?$/, '$1')
  if (!isPrivateAddress(host)) throw new Error('The main computer has no address on your network yet.')
  const h = isIPv6(host) ? `[${host}]` : host
  for (const port of testPorts ?? SYNC_PORTS) {
    try {
      const r = await fetch(`http://${h}:${port}/ddcc/sync/key`, { redirect: 'error', signal: AbortSignal.timeout(3000) })
      const k = (await r.json()) as { id?: string; x25519?: string; sig?: string }
      if (k.id === main.id && typeof k.x25519 === 'string' && verifyText(main.publicKey, exchangeKeyText(main.id, k.x25519), k.sig)) {
        keyCache = { peerId: main.id, host: h, port, exchangeKey: k.x25519 }
        return keyCache
      }
    } catch {
      // Try the next port.
    }
  }
  throw new Error('The main computer did not answer. Is DDCC open there, and allowed on private networks in Windows Firewall?')
}

async function exchange(op: SyncOp, main: { id: string; publicKey: string; lastAddress: string | null }, body: unknown): Promise<any> {
  const k = await mainKey(main)
  const me = thisComputer()
  const key = thisComputerKey()
  const { envelope, key: aes } = sealRequest(op, { id: me.id, signingKey: key.privateKey }, { id: main.id, exchangeKey: k.exchangeKey }, body)
  let res: Response
  try {
    res = await fetch(`http://${k.host}:${k.port}/ddcc/sync/${op}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope), redirect: 'error', signal: AbortSignal.timeout(30000) })
  } catch (err) {
    keyCache = null
    if ((err as Error).name === 'TimeoutError') throw err
    throw new Error('The main computer did not answer. Is DDCC open there, and allowed on private networks in Windows Firewall?')
  }
  const r = (await res.json()) as Record<string, unknown>
  if (res.status !== 200) throw new Error(String(r['error'] ?? `The main computer refused (${res.status}).`).slice(0, 200))
  const data = openReply(op, aes, { id: main.id, signingKey: main.publicKey }, me.id, envelope.nonce, r)
  if (data === null) throw new Error('The answer could not be verified as coming from the main computer.')
  return data
}

/** One sync with the main computer: send this computer's changes, then fetch the main computer's. */
export async function syncWithMain(): Promise<SyncNowResult> {
  if (running) return { ok: false, error: 'A sync is already running.' }
  const prisma = getPrisma()
  const main = await prisma.computer.findFirst({ where: { isCentral: true, status: 'APPROVED', isThisComputer: false, NOT: { id: thisComputer().id } } })
  if (!main?.publicKey) return { ok: false, error: 'This computer is not paired with a main computer.' }
  running = true
  let sent = 0
  let received = 0
  let conflicts = 0
  try {
    let pushCursor = main.syncPushCursor
    for (let i = 0; i < 40; i++) {
      const batch = await changesSince(pushCursor)
      if (!batch.rows.length && !batch.deletes.length) {
        pushCursor = BigInt(batch.next)
        break
      }
      await exchange('push', { id: main.id, publicKey: main.publicKey, lastAddress: main.lastAddress }, { rows: batch.rows, deletes: batch.deletes })
      sent += batch.rows.length + batch.deletes.length
      pushCursor = BigInt(batch.next)
      await prisma.computer.update({ where: { id: main.id }, data: { syncPushCursor: pushCursor } })
      if (!batch.more) break
    }
    let pullCursor = main.syncPullCursor
    for (let i = 0; i < 40; i++) {
      const batch = (await exchange('pull', { id: main.id, publicKey: main.publicKey, lastAddress: main.lastAddress }, { cursor: String(pullCursor) })) as SyncBatch
      const r = await applyBatch(batch, { peer: { id: main.id, name: main.name }, conflictsAbove: null })
      received += r.applied
      conflicts += r.conflicts
      pullCursor = BigInt(String(batch.next).replace(/\D/g, '') || '0')
      await prisma.computer.update({ where: { id: main.id }, data: { syncPullCursor: pullCursor } })
      if (!batch.more) break
    }
    await prisma.computer.update({ where: { id: main.id }, data: { lastSyncAt: new Date(), lastSyncError: null, lastSeenAt: new Date() } })
    if (sent || received || conflicts) await recordRun(main, 'member', { ok: true, sent, received, conflicts })
    return { ok: true, sent, received, conflicts }
  } catch (err) {
    const error = (err as Error).name === 'TimeoutError' ? 'No answer from the main computer.' : (err as Error).message
    const before = main.lastSyncError
    await prisma.computer.update({ where: { id: main.id }, data: { lastSyncError: error } })
    if (before !== error) await recordRun(main, 'member', { ok: false, sent, received, conflicts, error })
    return { ok: false, error }
  } finally {
    running = false
  }
}

// ─── Administrator actions ───────────────────────────────────────────────────

export async function syncNow(actor: Actor): Promise<SyncNowResult> {
  const me = await getPrisma().computer.findUnique({ where: { id: thisComputer().id } })
  if (me?.isCentral) return { ok: false, error: 'This is the main computer: the other computers sync with it every minute.' }
  if (await paused()) return { ok: false, error: 'Sync is paused on this computer.' }
  const r = await syncWithMain()
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'sync.manual', details: r as never } })
  return r
}

export async function setSyncPaused(actor: Actor, req: { paused: boolean }): Promise<ActionResult> {
  const value = req?.paused === true
  await getPrisma().setting.upsert({ where: { key: PAUSE_KEY }, create: { key: PAUSE_KEY, value }, update: { value } })
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: value ? 'sync.paused' : 'sync.resumed' } })
  await refreshSync()
  return { ok: true }
}

/** Removes a paired computer: it can no longer sync (its record stays, marked removed, for the history). */
export async function removeComputer(actor: Actor, req: { id: string; confirm?: boolean }): Promise<ActionResult> {
  const prisma = getPrisma()
  const c = await prisma.computer.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c || c.id === thisComputer().id || c.isThisComputer) return { ok: false, error: 'That computer cannot be removed here.' }
  if (c.status === 'REVOKED') return { ok: false, error: 'That computer was already removed.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm the removal.' }
  await prisma.$transaction([
    prisma.computer.update({ where: { id: c.id }, data: { status: 'REVOKED', isCentral: false } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'computer.removed', targetType: 'Computer', targetId: c.id, details: { name: c.name } } })
  ])
  keyCache = null
  await refreshSync()
  return { ok: true }
}

/** "Use the other version": puts the version that lost back, as the newest change (it then syncs everywhere). */
export async function resolveConflict(actor: Actor, req: { id: string; use: 'kept' | 'other' }): Promise<ActionResult> {
  const prisma = getPrisma()
  const c = await prisma.syncConflict.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c || c.resolvedAt) return { ok: false, error: 'That conflict is already resolved.' }
  const use = req?.use === 'other' ? 'other' : 'kept'
  if (use === 'other') {
    if (c.kind !== 'both-changed' || !c.other || !(TABLES as readonly string[]).includes(c.table)) return { ok: false, error: 'This one can only be dismissed: the other version cannot be stored here.' }
    const table = c.table as Table
    const data: Record<string, unknown> = { ...cleanIncoming(table, c.other as Record<string, unknown>, false), updatedAt: new Date() }
    delete data['id']
    try {
      await prisma.$transaction(async (tx) => {
        await (tx as unknown as Record<string, any>)[DELEGATE[table]].update({ where: { id: c.recordId }, data })
        if (table === 'User') await replacePermissions(tx, c.recordId, (c.other as Record<string, unknown>)['permissions'])
      })
    } catch {
      return { ok: false, error: 'The other version could not be restored (the record may have been deleted).' }
    }
  }
  await prisma.$transaction([
    prisma.syncConflict.update({ where: { id: c.id }, data: { resolvedAt: new Date(), resolution: use === 'other' ? 'used the other version' : 'kept' } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'sync.conflictResolved', targetType: c.table, targetId: c.recordId, details: { use } } })
  ])
  return { ok: true }
}

export async function syncInfo(): Promise<SyncInfo> {
  const prisma = getPrisma()
  const me = await prisma.computer.findUnique({ where: { id: thisComputer().id } })
  const peers = await prisma.computer.findMany({ where: { status: 'APPROVED', isThisComputer: false, NOT: { id: thisComputer().id } } })
  const main = peers.find((p) => p.isCentral)
  const off = await paused()
  const role: SyncInfo['role'] = me?.isCentral && peers.length ? 'main' : !me?.isCentral && main ? 'member' : 'off'
  const reason =
    role === 'main'
      ? `This is the main computer. ${peers.length} other computer(s) sync with it every minute.`
      : role === 'member'
        ? `Syncs with ${main!.name} every minute.`
        : !peers.length
          ? 'No other computer is paired yet.'
          : 'Choose a main computer: the others sync with it.'
  const conflicts = await prisma.syncConflict.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: 'desc' }, take: 50 })
  const runs = await prisma.syncRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20 })
  return {
    role,
    reason,
    paused: off,
    listening: serverPort !== null,
    port: serverPort,
    running,
    nextRunAt: role === 'member' && !off && nextRunAt ? new Date(nextRunAt).toISOString() : null,
    lastSyncAt: (role === 'member' ? main?.lastSyncAt : peers.map((p) => p.lastSyncAt).filter(Boolean).sort().at(-1))?.toISOString() ?? null,
    lastError: role === 'member' ? (main?.lastSyncError ?? null) : null,
    conflicts: conflicts.map(
      (c): SyncConflictRow => ({
        id: c.id,
        table: c.table,
        recordId: c.recordId,
        peerName: c.peerName,
        kind: c.kind === 'rejected' ? 'rejected' : 'both-changed',
        message: c.message,
        summary: summary(c.table, (c.kept ?? c.other) as Record<string, unknown> | null),
        createdAt: c.createdAt.toISOString()
      })
    ),
    history: runs.map(
      (r): SyncRunRow => ({ id: r.id, peerName: r.peerName, side: r.side === 'main' ? 'main' : 'member', at: r.startedAt.toISOString(), ok: r.ok, sent: r.sent, received: r.received, conflicts: r.conflicts, error: r.error })
    )
  }
}

function summary(table: string, d: Record<string, unknown> | null): string {
  if (!d) return table
  if (table === 'User') return `${d['fullName'] ?? ''} (${d['username'] ?? ''})`
  if (table === 'Website') return String(d['url'] ?? d['name'] ?? '')
  if (table === 'Payment') return `${d['amount'] ?? ''} ${d['currency'] ?? ''} · ${d['status'] ?? ''}`
  return String(d['name'] ?? d['id'] ?? '')
}
