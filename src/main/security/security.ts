import { redact, type AuditPage, type AuditQuery, type SecurityCheck, type SecurityReport, type SessionRow } from '../../shared/security'
import { ACTION_LABELS } from '../../shared/user-detail'
import type { ActionResult } from '../../shared/ipc'
import { AUTH_RULES, lockedLogins, unlockLogin, type Actor } from '../auth/auth-service'
import { allowlistSummary } from '../core/safe-exec'
import { getPrisma } from '../database/client'
import { getDbStatus } from '../database/postgres-manager'
import { scanStatus } from './scans'
import { websiteStatus } from '../websites/websites'
import { secureStorageHelp, secureStorageName, secureStorageReady } from '../core/secure-storage'

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1'])

type WindowPrefs = { contextIsolation?: boolean; sandbox?: boolean; nodeIntegration?: boolean; webSecurity?: boolean }
const windowPrefs: WindowPrefs[] = []
/** Called with the exact settings every DDCC window is created with, so the check reports what is really used. */
export function recordWindowPreferences(p: WindowPrefs): void {
  windowPrefs.push({ ...p })
}

/** Security checks, active sessions and sign-in locks. Reads only. */
export async function securityReport(actor: Actor): Promise<SecurityReport> {
  const prisma = getPrisma()
  const now = new Date()
  const dayAgo = new Date(Date.now() - 24 * 3600000)
  const [users, argon, secrets, admins, failedLast24h, failedByLogin, approvedApps, apps, sessionRows] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { passwordHash: { startsWith: '$argon2id$' } } }),
    prisma.secret.count(),
    prisma.user.count({ where: { role: { in: ['OWNER', 'ADMIN'] }, status: 'ACTIVE' } }),
    prisma.auditLog.count({ where: { action: 'auth.loginFailed', createdAt: { gte: dayAgo } } }),
    prisma.auditLog.findMany({ where: { action: 'auth.loginFailed', createdAt: { gte: dayAgo } }, select: { details: true }, take: 5000 }),
    prisma.appUnit.count({ where: { commandsApproved: true } }),
    prisma.appUnit.count(),
    prisma.session.findMany({
      where: { revokedAt: null, expiresAt: { gt: now } },
      include: { user: { select: { id: true, fullName: true, username: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500
    })
  ])

  const counts = new Map<string, number>()
  for (const f of failedByLogin) {
    const login = String((f.details as { login?: unknown } | null)?.login ?? '?')
    counts.set(login, (counts.get(login) ?? 0) + 1)
  }
  const repeated = [...counts.entries()].filter(([, n]) => n >= AUTH_RULES.maxFailures).map(([l]) => l)
  const locked = lockedLogins()
  const db = getDbStatus()
  const [secretStatus, pkgStatus] = await Promise.all([scanStatus('secrets'), scanStatus('packages')])
  const site = await websiteStatus()
  const windowSafe =windowPrefs.length > 0 && windowPrefs.every((p) => p.contextIsolation === true && p.sandbox === true && !p.nodeIntegration && p.webSecurity !== false)
  const allow = allowlistSummary()

  const checks: SecurityCheck[] = [
    {
      key: 'passwords',
      label: 'Password storage',
      status: argon === users ? 'ok' : 'problem',
      detail:
        argon === users
          ? `All ${users} passwords are stored only as Argon2id hashes (a slow, salted one-way scramble). Nobody, including DDCC, can read them back.`
          : `${users - argon} of ${users} accounts have a password stored in an unexpected format.`
    },
    {
      key: 'sign-in',
      label: 'Sign-in protection',
      status: locked.length || repeated.length ? 'warning' : 'ok',
      detail: `After ${AUTH_RULES.maxFailures} wrong passwords a sign-in name is locked for ${AUTH_RULES.lockMinutes} minutes. ${failedLast24h} failed attempt(s) in the last 24 hours${
        repeated.length ? `; repeated for: ${repeated.slice(0, 5).join(', ')}` : ''
      }${locked.length ? `; locked now: ${locked.map((l) => l.login).join(', ')}` : ''}.`
    },
    {
      key: 'sessions',
      label: 'Sessions',
      status: 'ok',
      detail: `${sessionRows.length} active. A session ends after ${AUTH_RULES.sessionHours} hours, on sign-out, or when the account is suspended or its access ends. Only a scrambled (SHA-256) session code is stored.`
    },
    {
      key: 'roles',
      label: 'Permissions',
      status: 'ok',
      detail: `${admins} active administrator account(s). Every request is checked in the backend (role, module access, limits); hiding a button is never relied on.`
    },
    {
      key: 'database',
      label: 'Database access',
      status: db.state === 'running' && LOCAL.has(db.listenAddress ?? '') ? 'ok' : db.state === 'running' ? 'problem' : 'warning',
      detail:
        db.state === 'running'
          ? LOCAL.has(db.listenAddress ?? '')
            ? `PostgreSQL listens on ${db.listenAddress}:${db.port} only: other computers cannot reach it. Every login needs a password.`
            : `PostgreSQL listens on ${db.listenAddress}: other computers may reach it.`
          : `The database is ${db.state}.`
    },
    {
      key: 'secrets',
      label: 'Stored secrets',
      status: secureStorageReady() ? 'ok' : 'problem',
      detail: secureStorageReady()
        ? `${secrets} secret(s) (database logins and similar) are encrypted with ${secureStorageName().replace(/^The /, 'the ')} for this user account and are never shown in the app.`
        : `${secureStorageName()} is not available, so secrets cannot be stored safely.${secureStorageHelp()}`
    },
    {
      key: 'window',
      label: 'App window',
      status: windowSafe ? 'ok' : 'problem',
      detail: windowSafe
        ? 'The interface runs isolated and sandboxed without access to Node.js; pop-ups, navigation and web permission requests are blocked.'
        : 'The window is not fully isolated.'
    },
    {
      key: 'commands',
      label: 'Running programs',
      status: 'ok',
      detail: `DDCC runs other programs only from a fixed list in its code (${allow.checks} version checks, ${allow.installs} winget installs, Git download), without a command shell. Installs need your confirmation.`
    },
    {
      key: 'project-scripts',
      label: 'Project scripts',
      status: 'ok',
      detail: `Imported projects' scripts never run without approval. Approved: ${approvedApps} of ${apps} app(s).`
    },
    {
      key: 'env-files',
      label: 'Project settings files',
      status: 'ok',
      detail: '.env files in projects are never opened or shown; only their names are listed. Tokens are removed from repository addresses.'
    },
    {
      key: 'secret-scan',
      label: 'Secrets in project code',
      status: !secretStatus.scanned ? 'info' : secretStatus.critical ? 'problem' : secretStatus.high || secretStatus.other ? 'warning' : 'ok',
      detail: !secretStatus.projects
        ? 'No projects yet. Add a project, then scan it below.'
        : !secretStatus.scanned
          ? `None of the ${secretStatus.projects} project(s) has been scanned yet. Use "Scan" below.`
          : `${secretStatus.scanned} of ${secretStatus.projects} project(s) scanned. Latest results: ${secretStatus.critical} critical, ${secretStatus.high} high, ${secretStatus.other} medium/low.`
    },
    {
      key: 'dependencies',
      label: 'Package vulnerabilities',
      status: !pkgStatus.scanned ? 'info' : pkgStatus.critical ? 'problem' : pkgStatus.high || pkgStatus.other ? 'warning' : 'ok',
      detail: !pkgStatus.projects
        ? 'No projects yet. Add a project, then check its packages below.'
        : !pkgStatus.scanned
          ? `None of the ${pkgStatus.projects} project(s) has had its packages checked yet. Use "Check packages" below (uses the free OSV.dev database online).`
          : `${pkgStatus.scanned} of ${pkgStatus.projects} project(s) checked against OSV.dev. Latest results: ${pkgStatus.critical} critical, ${pkgStatus.high} high, ${pkgStatus.other} medium/low.`
    },
    {
      key: 'websites',
      label: 'Websites',
      status: !site.sites ? 'info' : !site.checked ? 'info' : site.down || site.critical ? 'problem' : site.high || site.medium || site.warning ? 'warning' : 'ok',
      detail: !site.sites
        ? 'No websites registered yet. Add your sites in the Websites tab.'
        : !site.checked
          ? `${site.sites} website(s) registered, none checked yet. Use "Check now" in the Websites tab.`
          : `${site.checked} of ${site.sites} website(s) checked: ${site.up} up, ${site.warning} with a warning, ${site.down} down. Latest findings: ${site.critical} critical, ${site.high} high, ${site.medium} medium.`
    },
    {
      key: 'backups',
      label: 'Backups and their encryption',
      ...(await (await import('../backup/ddcc-backup')).backupCheck())
    }
  ]

  const isOwner = actor.role === 'OWNER'
  const sessions: SessionRow[] = sessionRows.map((s) => ({
    id: s.id,
    userId: s.user.id,
    userName: s.user.fullName,
    username: s.user.username,
    role: s.user.role,
    createdAt: s.createdAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    current: s.id === actor.sessionId,
    canEnd: s.id !== actor.sessionId && (s.user.role !== 'OWNER' || isOwner)
  }))
  return { checkedAt: now.toISOString(), checks, sessions, locked, failedLast24h }
}

/** Ends another person's session: their window is signed out at its next request. */
export async function endSession(actor: Actor, req: { sessionId?: unknown } | undefined): Promise<ActionResult> {
  const prisma = getPrisma()
  const id = String(req?.sessionId ?? '')
  if (id === actor.sessionId) return { ok: false, error: 'This is your own session. Use "Sign out" instead.' }
  const s = await prisma.session.findUnique({ where: { id }, include: { user: { select: { id: true, role: true, username: true } } } })
  if (!s || s.revokedAt || s.expiresAt <= new Date()) return { ok: false, error: 'That session has already ended.' }
  if (s.user.role === 'OWNER' && actor.role !== 'OWNER') return { ok: false, error: "Only the Owner can end the Owner's sessions." }
  await prisma.$transaction([
    prisma.session.update({ where: { id }, data: { revokedAt: new Date() } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'security.sessionEnded', targetType: 'User', targetId: s.user.id, details: { username: s.user.username } } })
  ])
  return { ok: true }
}

/** Lifts a sign-in lock before its 15 minutes are over. */
export async function unlockSignIn(actor: Actor, req: { login?: unknown } | undefined): Promise<ActionResult> {
  const login = String(req?.login ?? '').trim().toLowerCase()
  if (!login || !unlockLogin(login)) return { ok: false, error: 'That sign-in name is not locked.' }
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'security.signInUnlocked', details: { login } } })
  return { ok: true }
}

const PAGE = 100

/** Audit log, newest first, 100 at a time. Details are shown with secret-looking values removed. */
export async function auditLog(req: AuditQuery | undefined): Promise<AuditPage> {
  const search = String(req?.search ?? '').trim().slice(0, 100)
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req?.from ?? '')) ? new Date(`${req!.from}T00:00:00`) : null
  let cursor: { at: Date; id: string } | null = null
  if (req?.before) {
    const [at, id] = String(req.before).split('|')
    const d = new Date(at ?? '')
    if (!Number.isNaN(d.getTime()) && id) cursor = { at: d, id }
  }
  // Plain names ("Signed in") match their action keys too.
  const labelMatches = search ? Object.entries(ACTION_LABELS).filter(([, l]) => l.toLowerCase().includes(search.toLowerCase())).map(([k]) => k) : []
  const where = {
    AND: [
      search
        ? {
            OR: [
              { action: { contains: search, mode: 'insensitive' as const } },
              { action: { in: labelMatches } },
              { targetId: { contains: search, mode: 'insensitive' as const } },
              { actor: { fullName: { contains: search, mode: 'insensitive' as const } } },
              { actor: { username: { contains: search, mode: 'insensitive' as const } } }
            ]
          }
        : {},
      from ? { createdAt: { gte: from } } : {},
      cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {}
    ]
  }
  const rows = await getPrisma().auditLog.findMany({
    where,
    include: { actor: { select: { fullName: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: PAGE + 1
  })
  const page = rows.slice(0, PAGE)
  const last = page.at(-1)
  return {
    rows: page.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      actorName: r.actor?.fullName ?? null,
      action: r.action,
      label: ACTION_LABELS[r.action] ?? r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      details: redact(r.details)
    })),
    nextCursor: rows.length > PAGE && last ? `${last.createdAt.toISOString()}|${last.id}` : null
  }
}
