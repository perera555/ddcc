import { createHash, randomBytes } from 'node:crypto'
import type { ChangePasswordRequest, CurrentUser, FormResult, LoginRequest, LoginResult, SetupResult } from '../../shared/ipc'
import { normaliseAccount, validateAccount, validatePassword, type AccountInput } from '../../shared/validation'
import { thisDevice } from '../core/device'
import { getPrisma } from '../database/client'
import { getDbStatus } from '../database/postgres-manager'
import { hashPassword, verifyPassword } from './password'

/**
 * Sessions live in the backend, tied to the window (webContents id) that signed in.
 * The UI never receives a token, so it has nothing it could leak or forge.
 * Every request re-checks the session and the account in the database.
 */

const SESSION_HOURS = 12
const MAX_FAILURES = 5
const LOCK_MINUTES = 15

const sessionsByWindow = new Map<number, string>() // webContents id -> Session.id
const failures = new Map<string, { count: number; lockedUntil: number }>()

// A real Argon2id hash used when the account does not exist, so response time does not reveal it.
let dummyHash: Promise<string> | null = null
const getDummyHash = (): Promise<string> => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')))

export interface Actor extends CurrentUser {
  sessionId: string
}

const isAdminRole = (role: string): boolean => role === 'OWNER' || role === 'ADMIN'

function toCurrentUser(u: {
  id: string
  fullName: string
  username: string
  email: string
  role: CurrentUser['role']
  accessType: CurrentUser['accessType']
  mustChangePassword: boolean
}): CurrentUser {
  return {
    id: u.id,
    fullName: u.fullName,
    username: u.username,
    email: u.email,
    role: u.role,
    accessType: u.accessType,
    mustChangePassword: u.mustChangePassword
  }
}

/** Signed-in user changes their own password (required after an administrator reset). */
export async function changePassword(actor: Actor, raw: ChangePasswordRequest): Promise<FormResult> {
  const current = String(raw?.currentPassword ?? '')
  const next = String(raw?.newPassword ?? '')
  const prisma = getPrisma()
  const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } })
  if (!(await verifyPassword(current, user.passwordHash))) {
    return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: { password: 'The current password is not correct.' } }
  }
  const problem =
    validatePassword(next) ??
    (next === current ? 'Choose a password different from the current one.' : null) ??
    (next.toLowerCase().includes(user.username) ? 'The password must not contain the username.' : null)
  if (problem) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: { password: problem } }

  const passwordHash = await hashPassword(next)
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false } }),
    // Other sessions of this user end; the current one continues.
    prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null, NOT: { id: actor.sessionId } },
      data: { revokedAt: new Date() }
    }),
    prisma.auditLog.create({ data: { actorId: user.id, action: 'auth.passwordChanged', targetType: 'User', targetId: user.id } })
  ])
  return { ok: true }
}

/** Returns the signed-in account for this window, or null. Ends sessions that are no longer valid. */
export async function getActor(windowId: number): Promise<Actor | null> {
  const sessionId = sessionsByWindow.get(windowId)
  if (!sessionId || getDbStatus().state !== 'running') return null
  const session = await getPrisma().session.findUnique({ where: { id: sessionId }, include: { user: true } })
  const user = session?.user
  const now = new Date()
  const valid =
    session &&
    user &&
    !session.revokedAt &&
    session.expiresAt > now &&
    user.status === 'ACTIVE' &&
    (user.role === 'OWNER' || !user.accessExpiresAt || user.accessExpiresAt > now)
  if (!valid) {
    // Only forget the session this check looked at: a sign-in may have happened while it was reading.
    if (sessionsByWindow.get(windowId) === sessionId) sessionsByWindow.delete(windowId)
    if (session && !session.revokedAt) {
      await getPrisma().session.update({ where: { id: session.id }, data: { revokedAt: now } })
    }
    return null
  }
  return { ...toCurrentUser(user), sessionId: session.id }
}

/** Sign-in names currently locked after too many wrong passwords. */
export function lockedLogins(): Array<{ login: string; minutesLeft: number }> {
  return [...failures.keys()].map((login) => ({ login, ...lockState(login) })).filter((l) => l.locked).map((l) => ({ login: l.login, minutesLeft: l.minutes }))
}

/** Lifts a sign-in lock early (administrator action). Returns false when it was not locked. */
export function unlockLogin(login: string): boolean {
  const key = login.trim().toLowerCase()
  if (!lockState(key).locked) return false
  failures.delete(key)
  return true
}

export const AUTH_RULES = { sessionHours: SESSION_HOURS, maxFailures: MAX_FAILURES, lockMinutes: LOCK_MINUTES }

function lockState(key: string): { locked: boolean; minutes: number } {
  const f = failures.get(key)
  if (!f || f.lockedUntil <= Date.now()) return { locked: false, minutes: 0 }
  return { locked: true, minutes: Math.ceil((f.lockedUntil - Date.now()) / 60000) }
}

function recordFailure(key: string): void {
  const f = failures.get(key)
  const count = (f && f.lockedUntil <= Date.now() && f.count >= MAX_FAILURES ? 0 : (f?.count ?? 0)) + 1
  failures.set(key, { count, lockedUntil: count >= MAX_FAILURES ? Date.now() + LOCK_MINUTES * 60000 : 0 })
}

export async function login(windowId: number, raw: LoginRequest): Promise<LoginResult> {
  if (getDbStatus().state !== 'running') return { ok: false, error: 'The database is not running yet.' }
  const mode = raw?.mode === 'admin' ? 'admin' : 'user'
  const loginName = String(raw?.login ?? '').trim().toLowerCase()
  const password = String(raw?.password ?? '')
  if (!loginName || !password) return { ok: false, error: 'Enter your username and password.' }

  const lock = lockState(loginName)
  if (lock.locked) {
    return { ok: false, error: `Too many failed attempts. Try again in ${lock.minutes} minute(s).` }
  }

  const prisma = getPrisma()
  const user = await prisma.user.findFirst({ where: { OR: [{ username: loginName }, { email: loginName }] } })
  const passwordOk = await verifyPassword(password, user?.passwordHash ?? (await getDummyHash()))

  if (!user || !passwordOk) {
    recordFailure(loginName)
    await prisma.auditLog.create({
      data: { actorId: user?.id ?? null, action: 'auth.loginFailed', details: { mode, login: loginName } }
    })
    return { ok: false, error: 'Incorrect username or password.' }
  }
  failures.delete(loginName)

  // Password is correct: now explain account problems honestly.
  if (mode === 'admin' && !isAdminRole(user.role)) {
    return { ok: false, error: 'This is not an administrator account. Use USER LOGIN.' }
  }
  if (mode === 'user' && isAdminRole(user.role)) {
    return { ok: false, error: 'This is an administrator account. Use ADMINISTRATOR LOGIN.' }
  }
  if (user.status === 'PENDING') return { ok: false, error: 'Your account is waiting for administrator approval.' }
  if (user.status === 'SUSPENDED') return { ok: false, error: 'Your account is suspended. Contact the administrator.' }
  if (user.status === 'DISABLED') return { ok: false, error: 'Your account is disabled. Contact the administrator.' }
  if (user.role !== 'OWNER' && user.accessExpiresAt && user.accessExpiresAt <= new Date()) {
    return { ok: false, error: 'Your access has expired. Contact the administrator.' }
  }
  // Device limit (plan or FREE policy), counted over every paired computer once they have synced.
  // A limit of 0 is not applied to sign-in: it would lock the account out completely.
  if (user.role === 'USER') {
    const dev = thisDevice()
    const known = await prisma.userDevice.findUnique({ where: { userId_fingerprint: { userId: user.id, fingerprint: dev.fingerprint } } })
    if (!known || known.revokedAt) {
      const max = (await (await import('../users/entitlements')).getEntitlements(user.id))?.limits.maxDevices ?? null
      const used = await prisma.userDevice.count({ where: { userId: user.id, revokedAt: null } })
      if (max !== null && max >= 1 && used >= max) {
        await prisma.auditLog.create({ data: { actorId: user.id, action: 'auth.deviceLimit', details: { device: dev.name, used, max } } })
        return { ok: false, error: `This account can be used on ${max} device(s) and is already used on ${used}. Ask the administrator to remove an old device or raise the limit.` }
      }
    }
  }

  await logout(windowId)
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
      expiresAt: new Date(Date.now() + SESSION_HOURS * 3600000)
    }
  })
  const now = new Date()
  const device = thisDevice()
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } })
  await prisma.userDevice.upsert({
    where: { userId_fingerprint: { userId: user.id, fingerprint: device.fingerprint } },
    create: { userId: user.id, name: device.name, fingerprint: device.fingerprint },
    update: { name: device.name, lastSeenAt: now }
  })
  await prisma.auditLog.create({ data: { actorId: user.id, action: 'auth.login', details: { mode, device: device.name } } })
  sessionsByWindow.set(windowId, session.id)
  return { ok: true, user: toCurrentUser(user) }
}

export async function logout(windowId: number): Promise<true> {
  const sessionId = sessionsByWindow.get(windowId)
  sessionsByWindow.delete(windowId)
  if (sessionId && getDbStatus().state === 'running') {
    await getPrisma().session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } })
  }
  return true
}

/** Public registration. Always creates a normal, FREE, PENDING user, whatever the request contains. */
export async function register(raw: AccountInput): Promise<SetupResult> {
  if (getDbStatus().state !== 'running') return { ok: false, error: 'The database is not running yet.' }
  const input = normaliseAccount({
    fullName: String(raw?.fullName ?? ''),
    email: String(raw?.email ?? ''),
    username: String(raw?.username ?? ''),
    password: String(raw?.password ?? '')
  })
  const fieldErrors = validateAccount(input)
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors }

  const prisma = getPrisma()
  const taken = await prisma.user.findFirst({
    where: { OR: [{ username: input.username }, { email: input.email }] },
    select: { username: true }
  })
  if (taken) {
    return {
      ok: false,
      error: 'Please correct the highlighted fields.',
      fieldErrors:
        taken.username === input.username
          ? { username: 'This username is already taken.' }
          : { email: 'An account with this email already exists.' }
    }
  }

  const user = await prisma.user.create({
    data: {
      fullName: input.fullName,
      email: input.email,
      username: input.username,
      passwordHash: await hashPassword(input.password),
      role: 'USER',
      status: 'PENDING',
      accessType: 'FREE'
    },
    select: { id: true, username: true }
  })
  await prisma.auditLog.create({
    data: { actorId: user.id, action: 'auth.registered', targetType: 'User', targetId: user.id }
  })
  await prisma.notification.create({
    data: {
      category: 'account',
      title: 'New registration',
      message: `${user.username} registered and is waiting for approval.`
    }
  })
  return { ok: true }
}

/** Used when a window closes. */
export function forgetWindow(windowId: number): void {
  void logout(windowId).catch(() => undefined)
}
