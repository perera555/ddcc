import { randomInt } from 'node:crypto'
import type {
  ActionResult,
  DeleteUserRequest,
  FormResult,
  ResetPasswordResult,
  SetAccessRequest,
  SetStatusRequest,
  UpdateUserRequest,
  UserRow
} from '../../shared/ipc'
import { normaliseAccount, validateProfile } from '../../shared/validation'
import type { Actor } from '../auth/auth-service'
import { hashPassword } from '../auth/password'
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

export function whyNotAllowed(actor: Actor, target: Target): string | null {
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
  return users.map((u) => toUserRow(actor, u))
}

type UserRecord = {
  id: string
  fullName: string
  email: string
  username: string
  role: UserRow['role']
  accessType: UserRow['accessType']
  status: UserRow['status']
  planId: string | null
  plan: { name: string } | null
  accessStartsAt: Date | null
  createdAt: Date
  lastLoginAt: Date | null
  accessExpiresAt: Date | null
}

export function toUserRow(actor: Actor, u: UserRecord): UserRow {
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    username: u.username,
    role: u.role,
    accessType: u.accessType,
    status: u.status,
    planId: u.planId,
    planName: u.plan?.name ?? null,
    accessStartsAt: u.accessStartsAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    accessExpiresAt: u.accessExpiresAt?.toISOString() ?? null,
    canManage: whyNotAllowed(actor, u) === null
  }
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

type ManagedUser = NonNullable<Awaited<ReturnType<ReturnType<typeof getPrisma>['user']['findUnique']>>>

async function findManageable(
  actor: Actor,
  userId: unknown
): Promise<{ target: ManagedUser; error?: never } | { error: string; target?: never }> {
  const target = await getPrisma().user.findUnique({ where: { id: String(userId ?? '') } })
  if (!target) return { error: 'User not found.' }
  const denied = whyNotAllowed(actor, target)
  return denied ? { error: denied } : { target }
}

export async function updateUser(actor: Actor, raw: UpdateUserRequest): Promise<FormResult> {
  const found = await findManageable(actor, raw?.userId)
  if (found.error !== undefined) return { ok: false, error: found.error }
  const { target } = found
  const input = normaliseAccount({
    fullName: String(raw?.fullName ?? ''),
    email: String(raw?.email ?? ''),
    username: String(raw?.username ?? '')
  })
  const fieldErrors = validateProfile(input)
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors }

  const prisma = getPrisma()
  const clash = await prisma.user.findFirst({
    where: { id: { not: target.id }, OR: [{ username: input.username }, { email: input.email }] },
    select: { username: true }
  })
  if (clash) {
    return {
      ok: false,
      error: 'Please correct the highlighted fields.',
      fieldErrors:
        clash.username === input.username
          ? { username: 'This username is already taken.' }
          : { email: 'Another account uses this email.' }
    }
  }

  const changes: Record<string, { from: string; to: string }> = {}
  for (const key of ['fullName', 'email', 'username'] as const) {
    if (target[key] !== input[key]) changes[key] = { from: target[key], to: input[key] }
  }
  if (!Object.keys(changes).length) return { ok: true }
  await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: input }),
    prisma.auditLog.create({
      data: { actorId: actor.id, action: 'user.edited', targetType: 'User', targetId: target.id, details: changes }
    })
  ])
  return { ok: true }
}

/** Readable temporary password: 3 groups of 4 from an alphabet without look-alike characters. */
function temporaryPassword(): string {
  const groups = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789']
  const all = groups.join('')
  const chars = groups.map((g) => g[randomInt(g.length)]) // at least one of each kind
  while (chars.length < 12) chars.push(all[randomInt(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  const s = chars.join('')
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`
}

export async function resetPassword(actor: Actor, raw: { userId: string }): Promise<ResetPasswordResult> {
  const found = await findManageable(actor, raw?.userId)
  if (found.error !== undefined) return { ok: false, error: found.error }
  const { target } = found
  const temp = temporaryPassword()
  const passwordHash = await hashPassword(temp)
  const prisma = getPrisma()
  await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { passwordHash, mustChangePassword: true } }),
    prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.auditLog.create({
      data: { actorId: actor.id, action: 'user.passwordReset', targetType: 'User', targetId: target.id }
    })
  ])
  return { ok: true, temporaryPassword: temp }
}

/**
 * Deletes an account only when nothing else depends on it.
 * Projects and payment records are never deleted with a user: the administrator is told to
 * disable the account instead (or, later, to reassign the projects).
 */
export async function deleteUser(actor: Actor, raw: DeleteUserRequest): Promise<ActionResult> {
  const found = await findManageable(actor, raw?.userId)
  if (found.error !== undefined) return { ok: false, error: found.error }
  const { target } = found
  if (String(raw?.confirmUsername ?? '').trim().toLowerCase() !== target.username) {
    return { ok: false, error: `Type the username "${target.username}" to confirm.` }
  }
  const prisma = getPrisma()
  const [projects, payments] = await Promise.all([
    prisma.project.count({ where: { ownerId: target.id } }),
    prisma.payment.count({ where: { OR: [{ userId: target.id }, { reviewedById: target.id }] } })
  ])
  if (projects || payments) {
    return {
      ok: false,
      error: `This account has ${projects} project(s) and ${payments} payment record(s), which must be kept. Disable the account instead.`
    }
  }
  await prisma.$transaction([
    prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'user.deleted',
        targetType: 'User',
        targetId: target.id,
        details: { username: target.username, email: target.email, role: target.role }
      }
    }),
    prisma.user.delete({ where: { id: target.id } })
  ])
  return { ok: true }
}

/**
 * User request 2026-12-25: administrators can add administrators.
 * - Promote: an active normal user becomes an administrator (Owner or administrator may do this).
 * - Demote: an administrator becomes a normal user again – Owner only (the existing rule for changing administrators).
 * The Owner account and your own account cannot be changed. Every change is audit-logged and signs the person out,
 * so their next sign-in uses the new role.
 */
export async function setUserRole(actor: Actor, raw: { userId?: unknown; role?: unknown; confirm?: unknown }): Promise<ActionResult> {
  if (raw?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const role = String(raw?.role ?? '')
  if (role !== 'ADMIN' && role !== 'USER') return { ok: false, error: 'Choose administrator or normal user.' }
  const prisma = getPrisma()
  const target = await prisma.user.findUnique({ where: { id: String(raw?.userId ?? '') }, select: { id: true, role: true, status: true, username: true } })
  if (!target) return { ok: false, error: 'User not found.' }
  if (target.role === 'OWNER') return { ok: false, error: 'The Owner account cannot be changed here.' }
  if (target.id === actor.id) return { ok: false, error: 'You cannot change your own account.' }
  if (target.role === role) return { ok: false, error: role === 'ADMIN' ? 'Already an administrator.' : 'Already a normal user.' }
  if (role === 'USER' && actor.role !== 'OWNER') return { ok: false, error: 'Only the Owner can change administrator accounts.' }
  if (role === 'ADMIN' && target.status !== 'ACTIVE') return { ok: false, error: 'Approve or reactivate the account first; only active accounts can become administrators.' }
  await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { role } }),
    prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: role === 'ADMIN' ? 'user.madeAdmin' : 'user.adminRemoved', targetType: 'User', targetId: target.id, details: { username: target.username } } })
  ])
  return { ok: true }
}

/** Creates a new administrator account with a temporary password shown once; they must change it at first sign-in. */
export async function createAdmin(actor: Actor, raw: { fullName?: unknown; email?: unknown; username?: unknown }): Promise<{ ok: true; temporaryPassword: string } | { ok: false; error: string; fieldErrors?: Record<string, string> }> {
  const input = normaliseAccount({ fullName: String(raw?.fullName ?? ''), email: String(raw?.email ?? ''), username: String(raw?.username ?? '') })
  const fieldErrors = validateProfile(input)
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: fieldErrors as Record<string, string> }
  const prisma = getPrisma()
  const clash = await prisma.user.findFirst({ where: { OR: [{ username: input.username }, { email: input.email }] }, select: { username: true } })
  if (clash) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: clash.username === input.username ? { username: 'This username is already taken.' } : { email: 'Another account uses this email.' } }
  const temp = temporaryPassword()
  const u = await prisma.user.create({ data: { ...input, passwordHash: await hashPassword(temp), role: 'ADMIN', status: 'ACTIVE', mustChangePassword: true } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'user.adminCreated', targetType: 'User', targetId: u.id, details: { username: u.username } } })
  return { ok: true, temporaryPassword: temp }
}
