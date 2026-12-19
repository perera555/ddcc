import { readdir, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import { formatBytes, type AdminOverview, type DataOverview, type Issue, type NoticeRow, type UserOverview } from '../../shared/overview'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { FREE_POLICY_KEY } from './entitlements'
import { whyNotAllowed } from './user-admin'

/**
 * Overview pages. Everything here is read-only: the "Fix" buttons in the UI call the normal,
 * permission-checked channels (approve, open a tab), never a special back door.
 */

const DAY_MS = 86_400_000
const LIST = 5 // issues listed one by one before they are summarised

const toNotice = (n: { id: string; level: NoticeRow['level']; title: string; message: string; createdAt: Date; readAt: Date | null }): NoticeRow => ({
  id: n.id,
  level: n.level,
  title: n.title,
  message: n.message,
  at: n.createdAt.toISOString(),
  read: n.readAt !== null
})

export async function adminOverview(actor: Actor): Promise<AdminOverview> {
  const prisma = getPrisma()
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const customer = { role: 'USER' as const }

  const [total, admins, active, pending, suspended, disabled, free, paid, pendingPayments] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { role: { in: ['OWNER', 'ADMIN'] } } }),
    prisma.user.count({ where: { ...customer, status: 'ACTIVE' } }),
    prisma.user.count({ where: { ...customer, status: 'PENDING' } }),
    prisma.user.count({ where: { ...customer, status: 'SUSPENDED' } }),
    prisma.user.count({ where: { ...customer, status: 'DISABLED' } }),
    prisma.user.count({ where: { ...customer, accessType: 'FREE' } }),
    prisma.user.count({ where: { ...customer, accessType: 'PAID' } }),
    prisma.payment.count({ where: { status: 'PENDING' } })
  ])

  const approved = await prisma.payment.groupBy({
    by: ['currency'],
    where: { status: 'APPROVED', reviewedAt: { gte: monthStart } },
    _sum: { amount: true },
    _count: { _all: true },
    orderBy: { currency: 'asc' }
  })

  const expiringSoon = await prisma.user.findMany({
    where: { ...customer, status: 'ACTIVE', accessExpiresAt: { gt: now, lte: new Date(now.getTime() + 7 * DAY_MS) } },
    orderBy: { accessExpiresAt: 'asc' },
    take: 10
  })

  // ── Problems, each with a fix where one exists ──
  const issues: Issue[] = []

  const waiting = await prisma.user.findMany({ where: { ...customer, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: LIST })
  for (const u of waiting) {
    const canApprove = whyNotAllowed(actor, u) === null
    issues.push({
      id: `pending-${u.id}`,
      level: 'warning',
      title: `${u.fullName} (${u.username}) is waiting for approval`,
      detail: `Registered ${u.createdAt.toLocaleDateString()}. They cannot sign in until approved.`,
      fix: canApprove ? { kind: 'approveUser', userId: u.id, username: u.username, label: 'Approve' } : null
    })
  }
  if (pending > LIST) {
    issues.push({
      id: 'pending-more',
      level: 'warning',
      title: `${pending - LIST} more registration(s) waiting`,
      detail: 'Review them in the Users tab.',
      fix: { kind: 'open', tab: 'users', filter: 'PENDING', label: 'Review' }
    })
  }

  if (pendingPayments) {
    issues.push({
      id: 'payments-pending',
      level: 'warning',
      title: `${pendingPayments} payment(s) waiting for review`,
      detail: 'Check the bank slip, then approve or reject.',
      fix: { kind: 'open', tab: 'payments', label: 'Review payments' }
    })
  }

  const expired = await prisma.user.findMany({
    where: { ...customer, status: 'ACTIVE', accessExpiresAt: { lte: now } },
    orderBy: { accessExpiresAt: 'desc' },
    take: LIST
  })
  for (const u of expired) {
    issues.push({
      id: `expired-${u.id}`,
      level: 'error',
      title: `${u.fullName}'s access has ended`,
      detail: `Ended ${u.accessExpiresAt!.toLocaleDateString()}. ${u.username} cannot sign in until it is extended (record a payment or change the plan dates).`,
      fix: { kind: 'open', tab: 'users', search: u.username, label: 'Open user' }
    })
  }

  const paidNoPlan = await prisma.user.findMany({ where: { ...customer, accessType: 'PAID', planId: null, status: { not: 'DISABLED' } }, take: LIST })
  for (const u of paidNoPlan) {
    issues.push({
      id: `noplan-${u.id}`,
      level: 'warning',
      title: `${u.fullName} is PAID but has no plan`,
      detail: 'Until a plan is assigned they only get FREE access.',
      fix: { kind: 'open', tab: 'users', search: u.username, label: 'Assign plan' }
    })
  }

  if (free > 0 && !(await prisma.setting.findUnique({ where: { key: FREE_POLICY_KEY } }))) {
    issues.push({
      id: 'free-policy',
      level: 'info',
      title: 'FREE users cannot use any module yet',
      detail: `You have not chosen what FREE users get. ${free} FREE user(s) see no modules.`,
      fix: { kind: 'open', tab: 'plans', label: 'Set FREE access' }
    })
  }

  const failed = await prisma.auditLog.findMany({
    where: { action: 'auth.loginFailed', createdAt: { gte: new Date(now.getTime() - DAY_MS) } },
    select: { details: true },
    take: 2000
  })
  const perLogin = new Map<string, number>()
  for (const f of failed) {
    const login = String((f.details as { login?: unknown } | null)?.login ?? '?')
    perLogin.set(login, (perLogin.get(login) ?? 0) + 1)
  }
  for (const [login, count] of [...perLogin].filter(([, c]) => c >= 5).slice(0, LIST)) {
    issues.push({
      id: `failed-${login}`,
      level: 'warning',
      title: `${count} failed sign-in attempts for "${login}" in the last 24 hours`,
      detail: 'DDCC locks the account for 15 minutes after 5 failures. If this was not the user, consider a password reset.',
      fix: null
    })
  }

  const data = await dataOverview()
  if (data.evidence.missingFile) {
    issues.push({
      id: 'evidence-missing',
      level: 'error',
      title: `${data.evidence.missingFile} bank slip file(s) are missing`,
      detail: `The payment records point to files that are no longer in ${paths.paymentEvidence}. Restore them from a backup if you have one; DDCC never deletes them itself.`,
      fix: { kind: 'open', tab: 'payments', label: 'Open payments' }
    })
  }
  if (data.diskFreeBytes !== null && data.diskFreeBytes < LOW_DISK) {
    issues.push({
      id: 'disk-low',
      level: data.diskFreeBytes < LOW_DISK / 5 ? 'error' : 'warning',
      title: `Low disk space: ${formatBytes(data.diskFreeBytes)} free`,
      detail: `The drive holding ${data.dataFolder} is nearly full. The database stops working if it runs out. Free some space on that drive.`,
      fix: null
    })
  }

  const recent = await prisma.auditLog.findMany({
    orderBy: { createdAt: 'desc' },
    take: 12,
    include: { actor: { select: { username: true } } }
  })
  const notifications = await prisma.notification.findMany({ where: { userId: null }, orderBy: { createdAt: 'desc' }, take: 10 })

  return {
    users: { total, admins, customers: total - admins, active, pending, suspended, disabled, free, paid },
    payments: {
      pending: pendingPayments,
      approvedThisMonth: approved.map((a) => ({ currency: a.currency, total: (a._sum.amount ?? 0).toFixed(2), count: a._count._all }))
    },
    expiringSoon: expiringSoon.map((u) => ({ id: u.id, fullName: u.fullName, username: u.username, expiresAt: u.accessExpiresAt!.toISOString() })),
    issues: issues.sort((a, b) => rank(a.level) - rank(b.level)),
    recent: recent.map((l) => ({
      id: l.id,
      at: l.createdAt.toISOString(),
      action: l.action,
      by: l.action === 'auth.loginFailed' ? null : (l.actor?.username ?? null)
    })),
    notifications: notifications.map(toNotice),
    data
  }
}

const LOW_DISK = 5 * 1024 ** 3 // 5 GB

async function dataOverview(): Promise<DataOverview> {
  const prisma = getPrisma()
  let databaseBytes: number | null = null
  try {
    const rows = await prisma.$queryRaw<Array<{ size: bigint }>>`SELECT pg_database_size(current_database()) AS size`
    databaseBytes = Number(rows[0]?.size ?? 0)
  } catch {
    // leave null: shown as "—"
  }

  const files = new Map<string, number>()
  try {
    for (const name of await readdir(paths.paymentEvidence)) {
      const s = await stat(join(paths.paymentEvidence, name))
      if (s.isFile()) files.set(name, s.size)
    }
  } catch {
    // folder missing: no files
  }

  let diskFreeBytes: number | null = null
  let diskTotalBytes: number | null = null
  try {
    const s = await statfs(paths.root)
    diskFreeBytes = s.bavail * s.bsize
    diskTotalBytes = s.blocks * s.bsize
  } catch {
    // unsupported: leave null
  }

  const [users, plans, payments, projects, devices, sessions, audit, notices] = await Promise.all([
    prisma.user.count(),
    prisma.plan.count(),
    prisma.payment.count(),
    prisma.project.count(),
    prisma.userDevice.count(),
    prisma.session.count(),
    prisma.auditLog.count(),
    prisma.notification.count()
  ])
  const withSlip = await prisma.payment.findMany({ where: { evidencePath: { not: null } }, select: { evidencePath: true } })

  return {
    dataFolder: paths.root,
    databaseBytes,
    evidenceBytes: [...files.values()].reduce((a, b) => a + b, 0),
    evidenceFiles: files.size,
    diskFreeBytes,
    diskTotalBytes,
    records: [
      { label: 'Users', count: users },
      { label: 'Plans', count: plans },
      { label: 'Payments', count: payments },
      { label: 'Projects', count: projects },
      { label: 'Devices', count: devices },
      { label: 'Sign-ins', count: sessions },
      { label: 'Activity log', count: audit },
      { label: 'Notifications', count: notices }
    ],
    evidence: {
      withSlip: withSlip.length,
      missingFile: withSlip.filter((p) => !files.has(p.evidencePath!)).length,
      total: payments
    }
  }
}

const rank = (level: Issue['level']): number => ({ error: 0, warning: 1, info: 2 })[level]

export async function userOverview(actor: Actor): Promise<UserOverview> {
  const prisma = getPrisma()
  const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id }, include: { plan: { select: { name: true } } } })
  const now = new Date()
  const daysLeft = user.accessExpiresAt ? Math.max(0, Math.ceil((user.accessExpiresAt.getTime() - now.getTime()) / DAY_MS)) : null
  const payments = await prisma.payment.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 })
  const notifications = await prisma.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 10 })
  const day = (d: Date | null): string | null =>
    d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null

  const issues: Issue[] = []
  if (daysLeft !== null && daysLeft <= 7) {
    issues.push({
      id: 'ending',
      level: daysLeft <= 2 ? 'error' : 'warning',
      title: `Your access ends in ${daysLeft} day(s)`,
      detail: `On ${user.accessExpiresAt!.toLocaleDateString()}. To continue, pay into the bank account and send the slip to the administrator.`,
      fix: null
    })
  }
  const waiting = payments.filter((p) => p.status === 'PENDING').length
  if (waiting) {
    issues.push({
      id: 'payment-waiting',
      level: 'info',
      title: `${waiting} payment(s) waiting for the administrator`,
      detail: 'Your access is extended as soon as the payment is approved.',
      fix: null
    })
  }

  return {
    accessType: user.accessType,
    planName: user.plan?.name ?? null,
    accessStartsAt: user.accessStartsAt?.toISOString() ?? null,
    accessExpiresAt: user.accessExpiresAt?.toISOString() ?? null,
    daysLeft,
    issues,
    payments: payments.map((p) => ({
      id: p.id,
      amount: p.amount.toFixed(2),
      currency: p.currency,
      status: p.status,
      periodStart: day(p.periodStart),
      periodEnd: day(p.periodEnd),
      createdAt: p.createdAt.toISOString()
    })),
    notifications: notifications.map(toNotice)
  }
}

/** Marks notifications as read: the administrators' shared ones, or the user's own. */
export async function markNotificationsRead(actor: Actor, forAdmins: boolean): Promise<ActionResult> {
  await getPrisma().notification.updateMany({
    where: { userId: forAdmins ? null : actor.id, readAt: null },
    data: { readAt: new Date() }
  })
  return { ok: true }
}
