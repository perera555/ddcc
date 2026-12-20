import { cpus, hostname, release, totalmem, version } from 'node:os'
import { COMPUTER_LIMIT, COMPUTER_NAME_MAX, type ComputerRow, type ComputersView } from '../../shared/computers'
import type { ActionResult } from '../../shared/ipc'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { thisComputer, thisComputerKey } from './identity'
import { fingerprintOf } from './pair-protocol'
import { joinInfo, pairingInfo } from './pairing'
import { refreshSync, syncInfo } from './sync'

/**
 * The Computers list (Phase 7). This step records this computer only; other computers appear once they
 * are paired (next step). Nothing here contacts another computer or opens a network port.
 */

function facts(): { hostname: string; os: string; cpu: string; ramMb: number } {
  const list = cpus()
  const model = (list[0]?.model ?? 'Unknown processor').replace(/\s+/g, ' ').trim()
  return {
    hostname: hostname().slice(0, 100),
    os: `${version()} (${release()})`.slice(0, 150),
    cpu: `${model} – ${list.length} threads`.slice(0, 150),
    ramMb: Math.round(totalmem() / 1048576)
  }
}

/** Called on every database start: creates this computer's record once, then keeps its facts current. */
export async function registerThisComputer(): Promise<void> {
  const me = thisComputer()
  const prisma = getPrisma()
  const key = thisComputerKey()
  const f = { ...facts(), publicKey: key.publicKey, certFingerprint: fingerprintOf(key.publicKey) }
  const now = new Date()
  const existing = await prisma.computer.findUnique({ where: { id: me.id } })
  await prisma.$transaction(async (tx) => {
    // Only one record can be "this computer" (records of other computers arrive with sync).
    await tx.computer.updateMany({ where: { isThisComputer: true, NOT: { id: me.id } }, data: { isThisComputer: false } })
    if (existing) {
      // The administrator's chosen name is kept; hardware facts and "last seen" are refreshed.
      await tx.computer.update({ where: { id: me.id }, data: { ...f, isThisComputer: true, lastSeenAt: now } })
      return
    }
    await tx.computer.create({ data: { id: me.id, machineId: me.id, name: f.hostname || 'This computer', pairedAt: now, isThisComputer: true, status: 'APPROVED', lastSeenAt: now, ...f } })
    await tx.auditLog.create({
      data: { action: 'computer.registered', targetType: 'Computer', targetId: me.id, details: { name: f.hostname, replacedCopy: me.replacedCopy } }
    })
  })
}

export async function listComputers(): Promise<ComputersView> {
  const me = thisComputer()
  const prisma = getPrisma()
  const rows = await prisma.computer.findMany({ orderBy: [{ isThisComputer: 'desc' }, { createdAt: 'asc' }] })
  const audits = await prisma.auditLog.groupBy({ by: ['computerId'], _count: { _all: true }, where: { computerId: { in: rows.map((r) => r.id) } } })
  const signIns = await prisma.session.groupBy({ by: ['computerId'], _count: { _all: true }, where: { computerId: { in: rows.map((r) => r.id) } } })
  const count = (list: Array<{ computerId: string | null; _count: { _all: number } }>, id: string): number => list.find((x) => x.computerId === id)?._count._all ?? 0
  return {
    thisId: me.id,
    replacedCopy: me.replacedCopy,
    limit: COMPUTER_LIMIT,
    pairing: pairingInfo(),
    join: joinInfo(),
    sync: await syncInfo(),
    rows: rows.map(
      (r): ComputerRow => ({
        id: r.id,
        name: r.name,
        isThisComputer: r.id === me.id,
        isCentral: r.isCentral,
        status: r.status,
        hostname: r.hostname,
        os: r.os,
        cpu: r.cpu,
        ramMb: r.ramMb,
        lastAddress: r.lastAddress,
        fingerprint: r.certFingerprint,
        pairedAt: r.pairedAt?.toISOString() ?? null,
        lastSyncAt: r.lastSyncAt?.toISOString() ?? null,
        lastSyncError: r.lastSyncError,
        lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        activity: { auditEntries: count(audits, r.id), signIns: count(signIns, r.id) }
      })
    )
  }
}

export async function renameComputer(actor: Actor, req: { id: string; name: string }): Promise<ActionResult> {
  const name = String(req?.name ?? '').replace(/\s+/g, ' ').trim()
  if (!name || name.length > COMPUTER_NAME_MAX || /[\u0000-\u001f\u007f<>]/.test(name)) {
    return { ok: false, error: `Enter a name of 1–${COMPUTER_NAME_MAX} characters (no < or >).` }
  }
  const prisma = getPrisma()
  const c = await prisma.computer.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c) return { ok: false, error: 'That computer is not in the list.' }
  if (c.name === name) return { ok: true }
  if (await prisma.computer.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, NOT: { id: c.id } } })) {
    return { ok: false, error: 'Another computer already has that name.' }
  }
  await prisma.$transaction([
    prisma.computer.update({ where: { id: c.id }, data: { name } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'computer.renamed', targetType: 'Computer', targetId: c.id, details: { from: c.name, to: name } } })
  ])
  return { ok: true }
}

/** The main computer is the one the others will sync with (Phase 7 step 3). Only one at a time. */
export async function setMainComputer(actor: Actor, req: { id: string }): Promise<ActionResult> {
  const prisma = getPrisma()
  const c = await prisma.computer.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c) return { ok: false, error: 'That computer is not in the list.' }
  if (c.status !== 'APPROVED') return { ok: false, error: 'Only an approved computer can be the main computer.' }
  if (c.isCentral) return { ok: true }
  const previous = await prisma.computer.findFirst({ where: { isCentral: true } })
  await prisma.$transaction([
    prisma.computer.updateMany({ where: { isCentral: true }, data: { isCentral: false } }),
    prisma.computer.update({ where: { id: c.id }, data: { isCentral: true } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'computer.mainChanged', targetType: 'Computer', targetId: c.id, details: { from: previous?.name ?? null, to: c.name } } })
  ])
  await refreshSync()
  return { ok: true }
}
