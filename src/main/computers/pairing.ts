import { randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { COMPUTER_LIMIT, type JoinInfo, type PairingInfo, type PairingResult } from '../../shared/computers'
import type { ActionResult } from '../../shared/ipc'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { thisComputer, thisComputerKey } from './identity'
import {
  CLOCK_SKEW_MS,
  PAIR_MAX_ATTEMPTS,
  PAIR_PORT,
  PAIR_VERSION,
  PAIR_WINDOW_MS,
  cleanText,
  fingerprintOf,
  formatCode,
  helloProof,
  isComputerId,
  isPrivateAddress,
  isPublicKey,
  newPairingCode,
  normaliseCode,
  pairingKey,
  parseAddress,
  sameProof,
  signText,
  statusReplyText,
  statusText,
  verifyText,
  welcomeProof,
  type PairStatus
} from './pair-protocol'

/**
 * Pairing computers on your own network (Phase 7 step 2).
 *
 * A listener exists only while an administrator has pairing open (15 minutes at most), answers only
 * addresses of your own network, and accepts only the three pairing requests below. It never accepts
 * commands, files or data other than a computer's name, id and public key.
 */

interface PairWindow {
  code: string
  salt: string
  key: Buffer
  expiresAt: number
  attempts: number
  used: boolean
  server: Server
  port: number
  timer: NodeJS.Timeout
}

let open: PairWindow | null = null
let testPort: number | null = null
let pollMs = 3000

/** Smoke tests only: a free port instead of 54340, and faster polling. */
export function setPairingTestHooks(h: { port?: number | null; pollMs?: number }): void {
  if (h.port !== undefined) testPort = h.port
  if (h.pollMs !== undefined) pollMs = h.pollMs
}

const audit = (actorId: string | null, action: string, targetId: string | null, details: Record<string, unknown>): Promise<unknown> =>
  getPrisma().auditLog.create({ data: { actorId, action, targetType: 'Computer', targetId, details: details as never } })

function lanAddresses(): string[] {
  const out: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && isPrivateAddress(a.address)) out.push(a.address)
  }
  return out
}

const isOpen = (): boolean => !!open && open.expiresAt > Date.now()

export function pairingInfo(): PairingInfo | null {
  if (!open || !isOpen()) return null
  return {
    code: formatCode(open.code),
    codeUnused: !open.used,
    expiresAt: new Date(open.expiresAt).toISOString(),
    port: open.port,
    addresses: lanAddresses(),
    wrongAttempts: open.attempts,
    maxAttempts: PAIR_MAX_ATTEMPTS
  }
}

async function activeCount(): Promise<number> {
  return getPrisma().computer.count({ where: { status: { in: ['APPROVED', 'PENDING'] } } })
}

/** "Laptop", or "Laptop (2)" when that name is taken here. */
async function freeName(name: string): Promise<string> {
  const base = name || 'Computer'
  for (let i = 1; i < 50; i++) {
    const n = i === 1 ? base : `${base} (${i})`
    if (!(await getPrisma().computer.findFirst({ where: { name: { equals: n, mode: 'insensitive' } } }))) return n
  }
  return `${base} ${randomBytes(2).toString('hex')}`
}

function listen(server: Server, ports: number[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const tryNext = (i: number): void => {
      if (i >= ports.length) return reject(new Error('No free port for pairing (54340–54349 are in use).'))
      const onError = (err: NodeJS.ErrnoException): void => {
        server.off('listening', onListening)
        if (err.code === 'EADDRINUSE') tryNext(i + 1)
        else reject(err)
      }
      const onListening = (): void => {
        server.off('error', onError)
        resolve((server.address() as { port: number }).port)
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(ports[i], '0.0.0.0')
    }
    tryNext(0)
  })
}

export async function openPairing(actor: Actor): Promise<PairingResult> {
  if ((await activeCount()) >= COMPUTER_LIMIT) return { ok: false, error: `DDCC is already set up for ${COMPUTER_LIMIT} computers. Remove one before adding another.` }
  await stopWindow(null, 'reopened')
  const code = newPairingCode()
  const salt = randomBytes(16).toString('base64url')
  const key = await pairingKey(code, salt)
  const server = createServer((req, res) => void answer(req, res))
  server.requestTimeout = 10000
  server.headersTimeout = 10000
  let port: number
  try {
    port = await listen(server, testPort !== null ? [testPort] : Array.from({ length: 10 }, (_, i) => PAIR_PORT + i))
  } catch (err) {
    server.close()
    return { ok: false, error: (err as Error).message }
  }
  const timer = setTimeout(() => void stopWindow(null, 'expired'), PAIR_WINDOW_MS)
  timer.unref()
  open = { code, salt, key, expiresAt: Date.now() + PAIR_WINDOW_MS, attempts: 0, used: false, server, port, timer }
  await audit(actor.id, 'computer.pairingOpened', null, { port, minutes: PAIR_WINDOW_MS / 60000 })
  return { ok: true, pairing: pairingInfo()! }
}

async function stopWindow(actorId: string | null, reason: string): Promise<boolean> {
  const w = open
  if (!w) return false
  open = null
  clearTimeout(w.timer)
  w.server.closeAllConnections()
  await new Promise<void>((done) => w.server.close(() => done()))
  await audit(actorId, 'computer.pairingClosed', null, { reason })
  return true
}

export async function closePairing(actor: Actor): Promise<ActionResult> {
  await stopWindow(actor.id, 'closed by administrator')
  return { ok: true }
}

// ─── The listener (computer A) ────────────────────────────────────────────────

function send(res: ServerResponse, code: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' })
  res.end(text)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > 16384) return null
    chunks.push(c as Buffer)
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

const clientAddress = (req: IncomingMessage): string => (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')

async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (!isPrivateAddress(req.socket.remoteAddress ?? '')) return send(res, 403, { error: 'Only computers on your own network can pair.' })
    const w = open
    if (!w || Date.now() > w.expiresAt) return send(res, 410, { error: 'Pairing is not open on that computer.' })
    const path = (req.url ?? '').split('?')[0]
    if (req.method === 'GET' && path === '/ddcc/pair/info') return await info(w, res)
    if (req.method === 'POST' && path === '/ddcc/pair/hello') return await hello(w, req, res)
    if (req.method === 'POST' && path === '/ddcc/pair/status') return await status(req, res)
    send(res, 404, { error: 'Not a DDCC pairing request.' })
  } catch (err) {
    console.error('[pairing] request failed', err)
    if (!res.headersSent) send(res, 500, { error: 'The other computer could not handle the request.' })
  }
}

async function info(w: PairWindow, res: ServerResponse): Promise<void> {
  const me = await getPrisma().computer.findUniqueOrThrow({ where: { id: thisComputer().id } })
  send(res, 200, { v: PAIR_VERSION, id: me.id, name: me.name, publicKey: thisComputerKey().publicKey, salt: w.salt })
}

async function hello(w: PairWindow, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const b = await readJson(req)
  if (!b || b['v'] !== PAIR_VERSION || !isComputerId(b['id']) || !isPublicKey(b['publicKey']) || typeof b['nonce'] !== 'string' || b['nonce'].length < 16 || b['nonce'].length > 64) {
    return send(res, 400, { error: 'Not a valid DDCC pairing request (different DDCC version?).' })
  }
  const bId = b['id'] as string
  const bKey = b['publicKey'] as string
  const nonce = b['nonce'] as string
  if (w.used) return send(res, 410, { error: 'This code was already used. Open pairing again on that computer for the next one.' })
  const me = thisComputer()
  if (!sameProof(b['proof'], helloProof(w.key, me.id, bId, bKey, nonce))) {
    w.attempts++
    if (w.attempts >= PAIR_MAX_ATTEMPTS) {
      // Refuse everything from now on, answer this request, then close the listener.
      w.expiresAt = 0
      res.once('finish', () => void stopWindow(null, `${PAIR_MAX_ATTEMPTS} wrong codes`))
      return send(res, 403, { error: 'Wrong code. Too many wrong codes: pairing was closed on that computer.' })
    }
    return send(res, 403, { error: `Wrong code (${PAIR_MAX_ATTEMPTS - w.attempts} tries left).` })
  }
  if (bId === me.id) return send(res, 400, { error: 'That address is this same computer.' })
  const prisma = getPrisma()
  if (await prisma.computer.findUnique({ where: { id: bId } })) return send(res, 409, { error: 'That computer is already in the list on the other computer.' })
  if ((await activeCount()) >= COMPUTER_LIMIT) return send(res, 409, { error: `The other computer already has ${COMPUTER_LIMIT} computers.` })
  w.used = true
  const address = clientAddress(req)
  const name = await freeName(cleanText(b['name'], 60))
  await prisma.computer.create({
    data: {
      id: bId,
      machineId: bId,
      name,
      hostname: cleanText(b['hostname'], 100) || null,
      os: cleanText(b['os'], 150) || null,
      status: 'PENDING',
      publicKey: bKey,
      certFingerprint: fingerprintOf(bKey),
      lastAddress: address,
      lastSeenAt: new Date()
    }
  })
  await audit(null, 'computer.joinRequested', bId, { name, address, fingerprint: fingerprintOf(bKey) })
  const row = await prisma.computer.findUniqueOrThrow({ where: { id: me.id } })
  const myKey = thisComputerKey().publicKey
  send(res, 200, { ok: true, id: me.id, name: row.name, publicKey: myKey, proof: welcomeProof(w.key, me.id, myKey, bId, nonce) })
}

async function status(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const b = await readJson(req)
  const ts = Number(b?.['ts'])
  if (!b || !isComputerId(b['id']) || !Number.isFinite(ts)) return send(res, 400, { error: 'Not a valid request.' })
  if (Math.abs(Date.now() - ts) > CLOCK_SKEW_MS) return send(res, 400, { error: 'The clocks of the two computers differ by more than 2 minutes. Correct the date and time in Windows.' })
  const me = thisComputer()
  const prisma = getPrisma()
  const row = await prisma.computer.findUnique({ where: { id: b['id'] as string } })
  let st: PairStatus = 'UNKNOWN'
  if (row?.publicKey) {
    if (!verifyText(row.publicKey, statusText(me.id, row.id, ts), b['sig'])) return send(res, 403, { error: 'Signature not valid.' })
    st = row.status === 'APPROVED' ? 'APPROVED' : row.status === 'PENDING' ? 'PENDING' : 'UNKNOWN'
    await prisma.computer.update({ where: { id: row.id }, data: { lastSeenAt: new Date(), lastAddress: clientAddress(req) } })
  }
  const central = (await prisma.computer.findUnique({ where: { id: me.id } }))?.isCentral ?? false
  const now = Date.now()
  send(res, 200, { status: st, central, ts: now, sig: signText(thisComputerKey().privateKey, statusReplyText(me.id, String(b['id']), st, central, now)) })
}

export async function approveComputer(actor: Actor, req: { id: string }): Promise<ActionResult> {
  const prisma = getPrisma()
  const c = await prisma.computer.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c || c.status !== 'PENDING' || c.isThisComputer) return { ok: false, error: 'There is no request from that computer.' }
  if (!isOpen()) return { ok: false, error: 'Pairing is closed. Press "Allow a computer to join" again so the other computer can receive the approval, then approve.' }
  await prisma.$transaction([
    prisma.computer.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedById: actor.id, pairedAt: new Date() } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'computer.approved', targetType: 'Computer', targetId: c.id, details: { name: c.name, fingerprint: c.certFingerprint } } })
  ])
  await (await import('./sync')).refreshSync()
  return { ok: true }
}

export async function rejectComputer(actor: Actor, req: { id: string }): Promise<ActionResult> {
  const prisma = getPrisma()
  const c = await prisma.computer.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c || c.status !== 'PENDING' || c.isThisComputer) return { ok: false, error: 'There is no request from that computer.' }
  await prisma.$transaction([
    prisma.computer.delete({ where: { id: c.id } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'computer.rejected', targetType: 'Computer', targetId: c.id, details: { name: c.name, address: c.lastAddress } } })
  ])
  return { ok: true }
}

// ─── Joining another computer (computer B) ────────────────────────────────────

let join: (JoinInfo & { base: string; deadline: number }) | null = null
let pollTimer: NodeJS.Timeout | null = null

export function joinInfo(): JoinInfo | null {
  if (!join) return null
  const { base: _b, deadline: _d, ...visible } = join
  return visible
}

async function call(base: string, path: string, body?: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  const text = await res.text()
  if (text.length > 16384) throw new Error('Answer too large')
  let data: Record<string, unknown> = {}
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('That address did not answer like DDCC.')
  }
  return { status: res.status, data }
}

export async function joinComputer(actor: Actor, req: { address: string; code: string }): Promise<ActionResult> {
  if (join?.state === 'waiting') return { ok: false, error: 'A request is already waiting for approval. Cancel it first.' }
  const code = normaliseCode(req?.code)
  if (!code) return { ok: false, error: 'The code has 10 letters and digits, like K7MQX-3HTPA.' }
  const addr = parseAddress(req?.address)
  if (!addr) return { ok: false, error: 'Enter the address shown on the other computer, like 192.168.1.20.' }
  let ip: string
  try {
    ip = (await lookup(addr.host)).address
  } catch {
    return { ok: false, error: `"${addr.host}" was not found on your network.` }
  }
  if (!isPrivateAddress(ip)) return { ok: false, error: 'That address is not on your own network. DDCC pairs only with computers on your network (or a private VPN such as Tailscale).' }
  if (await getPrisma().computer.count({ where: { status: { in: ['APPROVED', 'PENDING'] } } }) >= COMPUTER_LIMIT) return { ok: false, error: `DDCC is already set up for ${COMPUTER_LIMIT} computers.` }
  const base = `http://${isIPv6(ip) ? `[${ip}]` : ip}:${addr.port}`
  const me = thisComputer()
  const key = thisComputerKey()
  const prisma = getPrisma()
  try {
    const i = await call(base, '/ddcc/pair/info')
    if (i.status !== 200) return { ok: false, error: cleanText(i.data['error'], 200) || 'Pairing is not open on that computer.' }
    if (i.data['v'] !== PAIR_VERSION || !isComputerId(i.data['id']) || !isPublicKey(i.data['publicKey']) || typeof i.data['salt'] !== 'string') {
      return { ok: false, error: 'That computer runs a different DDCC version. Update both to the same version.' }
    }
    const aId = i.data['id'] as string
    const aKey = i.data['publicKey'] as string
    if (aId === me.id) return { ok: false, error: 'That address is this same computer.' }
    if (await prisma.computer.findUnique({ where: { id: aId } })) return { ok: false, error: 'That computer is already in the list.' }
    const shared = await pairingKey(code, i.data['salt'] as string)
    const nonce = randomBytes(18).toString('base64url')
    const row = await prisma.computer.findUniqueOrThrow({ where: { id: me.id } })
    const h = await call(base, '/ddcc/pair/hello', {
      v: PAIR_VERSION,
      id: me.id,
      name: row.name,
      hostname: row.hostname,
      os: row.os,
      publicKey: key.publicKey,
      nonce,
      proof: helloProof(shared, aId, me.id, key.publicKey, nonce)
    })
    if (h.status !== 200) return { ok: false, error: cleanText(h.data['error'], 200) || `The other computer refused (${h.status}).` }
    // The other computer must prove it knows the code too; otherwise something else answered in its place.
    if (h.data['id'] !== aId || h.data['publicKey'] !== aKey || !sameProof(h.data['proof'], welcomeProof(shared, aId, aKey, me.id, nonce))) {
      return { ok: false, error: 'The computer at that address could not prove it shows this code. Nothing was saved. Check the address on the other computer.' }
    }
    const name = await freeName(cleanText(h.data['name'], 60))
    await prisma.computer.create({
      data: { id: aId, machineId: aId, name, status: 'PENDING', publicKey: aKey, certFingerprint: fingerprintOf(aKey), lastAddress: `${ip}:${addr.port}`, lastSeenAt: new Date() }
    })
    await audit(actor.id, 'computer.joinSent', aId, { name, address: `${ip}:${addr.port}`, fingerprint: fingerprintOf(aKey) })
    join = {
      address: `${ip}:${addr.port}`,
      state: 'waiting',
      targetName: name,
      targetFingerprint: fingerprintOf(aKey),
      message: `Request sent. Approve it on ${name} (check that it shows this computer's fingerprint ${fingerprintOf(key.publicKey)}).`,
      startedAt: new Date().toISOString(),
      targetId: aId,
      base,
      deadline: Date.now() + PAIR_WINDOW_MS
    }
    schedulePoll()
    return { ok: true }
  } catch (err) {
    const e = err as Error
    const msg = e.name === 'TimeoutError' ? 'No answer from that address.' : /ECONNREFUSED|fetch failed/i.test(`${e.message} ${(e as { cause?: Error }).cause?.message ?? ''}`) ? 'Nothing answered at that address. Is pairing open on the other computer, and does Windows Firewall allow DDCC on private networks?' : e.message
    return { ok: false, error: msg }
  }
}

function schedulePoll(): void {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = setTimeout(() => void poll(), pollMs)
  pollTimer.unref()
}

async function finish(state: 'approved' | 'failed', message: string): Promise<void> {
  if (!join) return
  join = { ...join, state, message }
  pollTimer = null
}

async function poll(): Promise<void> {
  const j = join
  if (!j || j.state !== 'waiting' || !j.targetId) return
  const prisma = getPrisma()
  const me = thisComputer()
  const target = await prisma.computer.findUnique({ where: { id: j.targetId } })
  if (!target?.publicKey) return finish('failed', 'The request was cancelled.')
  try {
    const ts = Date.now()
    const r = await call(j.base, '/ddcc/pair/status', { id: me.id, ts, sig: signText(thisComputerKey().privateKey, statusText(target.id, me.id, ts)) })
    const st = r.data['status'] as PairStatus
    const rts = Number(r.data['ts'])
    const central = r.data['central'] === true
    const genuine = r.status === 200 && ['PENDING', 'APPROVED', 'UNKNOWN'].includes(st) && Math.abs(Date.now() - rts) <= CLOCK_SKEW_MS &&
      verifyText(target.publicKey, statusReplyText(target.id, me.id, st, central, rts), r.data['sig'])
    if (genuine && st === 'APPROVED') {
      await prisma.$transaction(async (tx) => {
        if (central) await tx.computer.updateMany({ where: { isCentral: true }, data: { isCentral: false } })
        await tx.computer.update({ where: { id: target.id }, data: { status: 'APPROVED', pairedAt: new Date(), lastSeenAt: new Date(), isCentral: central } })
        await tx.auditLog.create({ data: { action: 'computer.joined', targetType: 'Computer', targetId: target.id, details: { name: target.name, central } } })
      })
      await (await import('./sync')).refreshSync()
      return finish('approved', `${target.name} approved this computer. They are now paired${central ? `; ${target.name} is the main computer` : ''}.`)
    }
    if (genuine && st === 'UNKNOWN') {
      await prisma.computer.deleteMany({ where: { id: target.id, status: 'PENDING' } })
      await audit(null, 'computer.joinRefused', target.id, { name: target.name })
      return finish('failed', `${target.name} rejected the request, or its pairing was closed. Nothing was kept; you can try again.`)
    }
  } catch {
    // The other computer is busy or briefly unreachable: keep asking until the deadline.
  }
  if (Date.now() > j.deadline) {
    await prisma.computer.deleteMany({ where: { id: target.id, status: 'PENDING' } })
    return finish('failed', 'No approval within 15 minutes. Nothing was kept; open pairing on the other computer and try again.')
  }
  schedulePoll()
}

export async function cancelJoin(actor: Actor): Promise<ActionResult> {
  const j = join
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  join = null
  if (j?.targetId && j.state === 'waiting') {
    await getPrisma().computer.deleteMany({ where: { id: j.targetId, status: 'PENDING' } })
    await audit(actor.id, 'computer.joinCancelled', j.targetId, { name: j.targetName })
  }
  return { ok: true }
}

/** On quit: close the listener and stop polling. */
export function stopPairing(): void {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  if (open) {
    clearTimeout(open.timer)
    open.server.closeAllConnections()
    open.server.close()
    open = null
  }
}
