import type { ActionResult, SetAccessRequest, SetStatusRequest, UserRow } from '../../shared/ipc'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * User management for administrators. The router has already checked that the caller is an
 * administrator; the rules about WHICH accounts they may change are enforced here:
 * - nobody can change the Owner account;
 * - nobody can change their own account (prevents locking yourself out);
 * - only the Owner can change other administrators.
 * Changing access never touches the user's projects or other data.
 */

type Target = { id: string; role: 'OWNER' | 'ADMIN' | 'USER' }

function whyNotAllowed(actor: Actor, target: Target): string | null {
  if (target.role === 'OWNER') return 'The Owner account cannot be changed here.'
  if (target.id === actor.id) return 'You cannot change your own account.'
  if (target.role === 'ADMIN' && actor.role !== 'OWNER') return 'Only the Owner can change administrator accounts.'
  return null
}

export async function listUsers(actor: Actor): Promise<UserRow[]> {
  const users = await getPrisma().user.findMany({
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    include: { plan: { select: { name: true } } }
  })
  return users.map((u) => ({
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    username: u.username,
    role: u.role,
    accessType: u.accessType,
    status: u.status,
    planName: u.plan?.name ?? null,
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    accessExpiresAt: u.accessExpiresAt?.toISOString() ?? null,
    canManage: whyNotAllowed(actor, u) === null
  }))
}

const STATUSES = ['ACTIVE', 'SUSPENDED', 'DISABLED'] as const
const ACCESS = ['FREE', 'PAID'] as const

export async function setUserStatus(actor: Actor, req: SetStatusRequest): Promise<ActionResult> {
  if (!STATUSES.includes(req?.status as (typeof STATUSES)[number])) return { ok: false, error: 'Invalid status.' }
  const prisma = getPrisma()
  const target = await prisma.user.findUnique({ where: { id: String(req.userId) } })
  if (!target) return { ok: false, error: 'User not found.' }
  const denied = whyNotAllowed(actor, target)
  if (denied) return { ok: false, error: denied }
  if (target.status === req.status) return { ok: true }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: target.id }, data: { status: req.status } })
    if (req.status !== 'ACTIVE') {
      // Signed-in sessions end immediately.
      await tx.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } })
    }
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: target.status === 'PENDING' && req.status === 'ACTIVE' ? 'user.approved' : 'user.statusChanged',
        targetType: 'User',
        targetId: target.id,
        details: { from: target.status, to: req.status }
      }
    })
    await tx.notification.create({
      data: {
        userId: target.id,
        category: 'account',
        title: 'Account status changed',
        message: `Your account is now ${req.status.toLowerCase()}.`
      }
    })
  })
  return { ok: true }
}

export async function setUserAccess(actor: Actor, req: SetAccessRequest): Promise<ActionResult> {
  if (!ACCESS.includes(req?.accessType as (typeof ACCESS)[number])) return { ok: false, error: 'Invalid access type.' }
  const prisma = getPrisma()
  const target = await prisma.user.findUnique({ where: { id: String(req.userId) } })
  if (!target) return { ok: false, error: 'User not found.' }
  const denied = whyNotAllowed(actor, target)
  if (denied) return { ok: false, error: denied }
  if (target.accessType === req.accessType) return { ok: true }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: target.id }, data: { accessType: req.accessType } })
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: req.accessType === 'PAID' ? 'user.setPaid' : 'user.setFree',
        targetType: 'User',
        targetId: target.id,
        details: { from: target.accessType, to: req.accessType }
      }
    })
    await tx.notification.create({
      data: {
        userId: target.id,
        category: 'account',
        title: 'Access changed',
        message: `Your access is now ${req.accessType}.`
      }
    })
  })
  return { ok: true }
}
