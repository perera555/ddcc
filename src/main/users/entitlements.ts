import {
  DEFAULT_FREE_POLICY,
  NO_LIMITS,
  isModule,
  limitMessage,
  moduleLabel,
  sanitisePolicy,
  type Entitlements,
  type FreeAccessPolicy,
  type SetPermissionsRequest
} from '../../shared/access'
import type { ActionResult } from '../../shared/ipc'
import { MODULES, type LimitKey, type ModuleKey } from '../../shared/plans'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Effective access for a user, worked out in the backend on every request:
 *   Owner / administrators → every module, no limits (their own use of DDCC is always free).
 *   PAID with a plan that has started → the plan's modules and limits.
 *   FREE (or PAID without a usable plan) → the FREE policy the administrator configured.
 * Then per-user exceptions (allow / deny a module) are applied.
 */

export const FREE_POLICY_KEY = 'access.free'
const ALL_MODULES = MODULES.map((m) => m.key) as ModuleKey[]

export async function getFreePolicy(): Promise<FreeAccessPolicy> {
  const row = await getPrisma().setting.findUnique({ where: { key: FREE_POLICY_KEY } })
  if (!row) return DEFAULT_FREE_POLICY
  const clean = sanitisePolicy(row.value)
  return 'policy' in clean ? clean.policy : DEFAULT_FREE_POLICY
}

export async function saveFreePolicy(actor: Actor, raw: FreeAccessPolicy): Promise<ActionResult> {
  const clean = sanitisePolicy(raw)
  if ('error' in clean) return { ok: false, error: clean.error }
  const before = await getFreePolicy()
  const value = clean.policy as unknown as object
  const prisma = getPrisma()
  await prisma.$transaction([
    prisma.setting.upsert({ where: { key: FREE_POLICY_KEY }, create: { key: FREE_POLICY_KEY, value }, update: { value } }),
    prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'access.freePolicyUpdated',
        targetType: 'Setting',
        targetId: FREE_POLICY_KEY,
        details: { before, after: value } as object
      }
    })
  ])
  return { ok: true }
}

export async function getEntitlements(userId: string): Promise<Entitlements | null> {
  const prisma = getPrisma()
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { plan: true, permissions: true } })
  if (!user) return null
  const usage = {
    projects: await prisma.project.count({ where: { ownerId: user.id } }),
    devices: await prisma.userDevice.count({ where: { userId: user.id, revokedAt: null } })
  }

  if (user.role === 'OWNER' || user.role === 'ADMIN') {
    return { source: 'administrator', planName: null, modules: ALL_MODULES, limits: NO_LIMITS, usage, overrides: {}, note: null }
  }

  const now = new Date()
  const planStarted = !user.accessStartsAt || user.accessStartsAt <= now
  let source: Entitlements['source'] = 'free'
  let note: string | null = null
  let modules: ModuleKey[]
  let limits = NO_LIMITS

  if (user.accessType === 'PAID' && user.plan && planStarted) {
    source = 'plan'
    modules = user.plan.modules.filter(isModule)
    limits = {
      maxProjects: user.plan.maxProjects,
      maxStorageMb: user.plan.maxStorageMb,
      maxDevices: user.plan.maxDevices,
      maxBuildsPerMonth: user.plan.maxBuildsPerMonth
    }
  } else {
    const free = await getFreePolicy()
    modules = free.modules
    limits = free.limits
    if (user.accessType === 'PAID' && !user.plan) note = 'PAID without a plan: FREE access applies until a plan is assigned.'
    else if (user.accessType === 'PAID' && !planStarted) note = 'The plan has not started yet: FREE access applies until then.'
    else if (user.accessType === 'FREE' && user.plan) note = 'A plan is assigned but the user is FREE: FREE access applies.'
  }

  const overrides: Entitlements['overrides'] = {}
  const set = new Set(modules)
  for (const p of user.permissions) {
    if (!isModule(p.module)) continue
    overrides[p.module] = p.allowed ? 'allow' : 'deny'
    if (p.allowed) set.add(p.module)
    else set.delete(p.module)
  }
  return {
    source,
    planName: user.plan?.name ?? null,
    modules: ALL_MODULES.filter((m) => set.has(m)),
    limits,
    usage,
    overrides,
    note
  }
}

/** Error message when the user may not use a module, or null when allowed. Called by the IPC router. */
export async function moduleDenied(actor: Actor, module: ModuleKey): Promise<string | null> {
  const ent = await getEntitlements(actor.id)
  if (ent?.modules.includes(module)) return null
  return `Your access does not include ${moduleLabel(module)}. Ask an administrator.`
}

/**
 * Error message when adding `adding` more of something would pass the user's limit, or null when there is room.
 * Features call this before creating anything that counts towards a limit.
 */
export async function limitDenied(userId: string, key: LimitKey, used: number, adding = 1): Promise<string | null> {
  const ent = await getEntitlements(userId)
  if (!ent) return 'User not found.'
  return limitMessage(ent.limits, key, used, adding)
}

/** Per-user exceptions: allow or deny single modules on top of the plan / FREE policy. */
export async function setPermissions(
  actor: Actor,
  raw: SetPermissionsRequest,
  whyNotAllowed: (actor: Actor, target: { id: string; role: 'OWNER' | 'ADMIN' | 'USER' }) => string | null
): Promise<ActionResult> {
  const prisma = getPrisma()
  const target = await prisma.user.findUnique({ where: { id: String(raw?.userId ?? '') }, include: { permissions: true } })
  if (!target) return { ok: false, error: 'User not found.' }
  const denied = whyNotAllowed(actor, target)
  if (denied) return { ok: false, error: denied }
  if (target.role !== 'USER') return { ok: false, error: 'Administrators always have every module.' }

  const wanted: Array<{ module: ModuleKey; allowed: boolean }> = []
  for (const [module, value] of Object.entries(raw?.overrides ?? {})) {
    if (!isModule(module)) continue
    if (value === 'allow' || value === 'deny') wanted.push({ module, allowed: value === 'allow' })
    else if (value !== 'default') return { ok: false, error: 'Invalid permission value.' }
  }
  const before = target.permissions.map((p) => ({ module: p.module, allowed: p.allowed }))
  await prisma.$transaction([
    prisma.userPermission.deleteMany({ where: { userId: target.id } }),
    prisma.userPermission.createMany({ data: wanted.map((w) => ({ userId: target.id, ...w })) }),
    prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'user.permissionsChanged',
        targetType: 'User',
        targetId: target.id,
        details: { before, after: wanted }
      }
    })
  ])
  return { ok: true }
}

/** The signed-in user's own projects (requires the Projects module, checked by the router). */
export async function myProjects(actor: Actor): Promise<Array<{ id: string; name: string; slug: string; createdAt: string }>> {
  const rows = await getPrisma().project.findMany({ where: { ownerId: actor.id }, orderBy: { createdAt: 'desc' }, take: 500 })
  return rows.map((p) => ({ id: p.id, name: p.name, slug: p.slug, createdAt: p.createdAt.toISOString() }))
}
