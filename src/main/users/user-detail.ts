import type { UserDetailResult } from '../../shared/user-detail'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { getEntitlements } from './entitlements'
import { listPayments } from './payments'
import { toUserRow } from './user-admin'

/**
 * Read-only view of one user for administrators.
 * The Owner can view anyone; other administrators can view normal users and themselves.
 * Audit details (before/after values) are not sent: only what happened, when and by whom.
 */
export async function getUserDetail(actor: Actor, raw: { userId: string }): Promise<UserDetailResult> {
  const prisma = getPrisma()
  const user = await prisma.user.findUnique({ where: { id: String(raw?.userId ?? '') }, include: { plan: { select: { name: true } } } })
  if (!user) return { ok: false, error: 'User not found.' }
  if (actor.role !== 'OWNER' && user.role !== 'USER' && user.id !== actor.id) {
    return { ok: false, error: 'Only the Owner can view administrator accounts.' }
  }

  const payments = await listPayments({ status: 'ALL' }, user.id)
  const logs = await prisma.auditLog.findMany({
    where: {
      OR: [
        { actorId: user.id },
        { targetType: 'User', targetId: user.id },
        ...(payments.length ? [{ targetType: 'Payment', targetId: { in: payments.map((p) => p.id) } }] : [])
      ]
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { actor: { select: { username: true } } }
  })
  const devices = await prisma.userDevice.findMany({ where: { userId: user.id }, orderBy: { lastSeenAt: 'desc' } })
  const sessions = await prisma.session.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 })
  const now = new Date()

  return {
    ok: true,
    detail: {
      user: toUserRow(actor, user),
      entitlements: await getEntitlements(user.id),
      activity: logs.map((l) => ({
        id: l.id,
        at: l.createdAt.toISOString(),
        action: l.action,
        // A failed sign-in is someone trying this account, not necessarily the user.
        by: l.action === 'auth.loginFailed' ? null : (l.actor?.username ?? null)
      })),
      payments,
      devices: devices.map((d) => ({
        id: d.id,
        name: d.name,
        firstSeenAt: d.firstSeenAt.toISOString(),
        lastSeenAt: d.lastSeenAt.toISOString(),
        revoked: d.revokedAt !== null
      })),
      signIns: sessions.map((s) => ({
        id: s.id,
        at: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        endedAt: s.revokedAt?.toISOString() ?? null,
        active: !s.revokedAt && s.expiresAt > now
      }))
    }
  }
}
