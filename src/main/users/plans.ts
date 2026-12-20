import type { ActionResult, AssignPlanRequest, PlanSaveResult } from '../../shared/ipc'
import {
  BILLING_PERIODS,
  LIMIT_FIELDS,
  MODULES,
  PLAN_TIERS,
  validatePlan,
  type PlanInput,
  type PlanRow
} from '../../shared/plans'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/** Plans are fully configured by administrators: no prices or limits are hard-coded. */

export async function listPlans(): Promise<PlanRow[]> {
  const plans = await getPrisma().plan.findMany({
    orderBy: [{ isActive: 'desc' }, { price: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { users: true, payments: true } } }
  })
  return plans.map((p) => ({
    id: p.id,
    name: p.name,
    tier: p.tier,
    description: p.description ?? '',
    price: p.price.toFixed(2),
    currency: p.currency,
    billingPeriod: p.billingPeriod,
    modules: p.modules.filter((m): m is PlanRow['modules'][number] => MODULES.some((x) => x.key === m)),
    limits: {
      maxProjects: p.maxProjects,
      maxStorageMb: p.maxStorageMb,
      maxDevices: p.maxDevices,
      maxBuildsPerMonth: p.maxBuildsPerMonth
    },
    isActive: p.isActive,
    userCount: p._count.users,
    paymentCount: p._count.payments
  }))
}

/** Cleans untrusted input into a PlanInput (unknown values dropped or defaulted). */
function sanitise(raw: PlanInput): PlanInput {
  const limits = {} as PlanInput['limits']
  for (const { key } of LIMIT_FIELDS) {
    const v = raw?.limits?.[key]
    limits[key] = v === null || v === undefined || (v as unknown) === '' ? null : Number(v)
  }
  return {
    id: raw?.id ? String(raw.id) : undefined,
    name: String(raw?.name ?? '').trim(),
    tier: PLAN_TIERS.includes(raw?.tier) ? raw.tier : 'CUSTOM',
    description: String(raw?.description ?? '').trim().slice(0, 500),
    price: String(raw?.price ?? '').trim(),
    currency: String(raw?.currency ?? '').trim().toUpperCase(),
    billingPeriod: BILLING_PERIODS.includes(raw?.billingPeriod) ? raw.billingPeriod : ('' as PlanInput['billingPeriod']),
    modules: [...new Set((Array.isArray(raw?.modules) ? raw.modules : []).filter((m) => MODULES.some((x) => x.key === m)))],
    limits,
    isActive: raw?.isActive !== false
  }
}

export async function savePlan(actor: Actor, raw: PlanInput): Promise<PlanSaveResult> {
  const input = sanitise(raw)
  const fieldErrors = validatePlan(input)
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors }

  const prisma = getPrisma()
  const clash = await prisma.plan.findFirst({
    where: { name: { equals: input.name, mode: 'insensitive' }, ...(input.id ? { id: { not: input.id } } : {}) }
  })
  if (clash) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: { name: 'A plan with this name exists.' } }

  const data = {
    name: input.name,
    tier: input.tier,
    description: input.description || null,
    price: input.price,
    currency: input.currency,
    billingPeriod: input.billingPeriod,
    modules: input.modules,
    ...input.limits,
    isActive: input.isActive
  }

  if (input.id) {
    const before = await prisma.plan.findUnique({ where: { id: input.id } })
    if (!before) return { ok: false, error: 'Plan not found.' }
    await prisma.$transaction([
      prisma.plan.update({ where: { id: input.id }, data }),
      prisma.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'plan.updated',
          targetType: 'Plan',
          targetId: input.id,
          // syncVersion is an internal change number (BigInt), not plan data: left out of the log.
          details: { before: { ...(({ syncVersion: _v, ...rest }) => rest)(before), price: before.price.toFixed(2) }, after: data }
        }
      })
    ])
    return { ok: true, id: input.id }
  }

  const created = await prisma.plan.create({ data })
  await prisma.auditLog.create({
    data: { actorId: actor.id, action: 'plan.created', targetType: 'Plan', targetId: created.id, details: data }
  })
  return { ok: true, id: created.id }
}

/** Only unused plans can be deleted; plans in use are deactivated instead. */
export async function deletePlan(actor: Actor, raw: { id: string }): Promise<ActionResult> {
  const prisma = getPrisma()
  const plan = await prisma.plan.findUnique({
    where: { id: String(raw?.id ?? '') },
    include: { _count: { select: { users: true, payments: true } } }
  })
  if (!plan) return { ok: false, error: 'Plan not found.' }
  if (plan._count.users || plan._count.payments) {
    return {
      ok: false,
      error: `This plan is used by ${plan._count.users} user(s) and ${plan._count.payments} payment(s). Deactivate it instead.`
    }
  }
  await prisma.$transaction([
    prisma.auditLog.create({
      data: { actorId: actor.id, action: 'plan.deleted', targetType: 'Plan', targetId: plan.id, details: { name: plan.name } }
    }),
    prisma.plan.delete({ where: { id: plan.id } })
  ])
  return { ok: true }
}

function parseDate(value: unknown): Date | null | 'invalid' {
  if (value === null || value === undefined || value === '') return null
  const s = String(value)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'invalid'
  const d = new Date(`${s}T00:00:00`)
  return Number.isNaN(d.getTime()) ? 'invalid' : d
}

/** Assigns a plan and access dates to a user. Access FREE/PAID is set separately, by the administrator. */
export async function assignPlan(
  actor: Actor,
  raw: AssignPlanRequest,
  whyNotAllowed: (actor: Actor, target: { id: string; role: 'OWNER' | 'ADMIN' | 'USER' }) => string | null
): Promise<ActionResult> {
  const prisma = getPrisma()
  const target = await prisma.user.findUnique({ where: { id: String(raw?.userId ?? '') } })
  if (!target) return { ok: false, error: 'User not found.' }
  const denied = whyNotAllowed(actor, target)
  if (denied) return { ok: false, error: denied }

  const planId = raw?.planId ? String(raw.planId) : null
  if (planId) {
    const plan = await prisma.plan.findUnique({ where: { id: planId } })
    if (!plan) return { ok: false, error: 'Plan not found.' }
    if (!plan.isActive && plan.id !== target.planId) return { ok: false, error: 'This plan is not active.' }
  }
  const startsAt = parseDate(raw?.startsAt)
  const expiresAt = parseDate(raw?.expiresAt)
  if (startsAt === 'invalid' || expiresAt === 'invalid') return { ok: false, error: 'Enter dates as yyyy-mm-dd.' }
  if (startsAt && expiresAt && expiresAt <= startsAt) return { ok: false, error: 'The expiry date must be after the start date.' }

  // Expiry is the END of the chosen day.
  const expiresEnd = expiresAt ? new Date(expiresAt.getTime() + 86_399_999) : null
  await prisma.$transaction([
    prisma.user.update({
      where: { id: target.id },
      data: { planId, accessStartsAt: startsAt, accessExpiresAt: expiresEnd }
    }),
    prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'user.planAssigned',
        targetType: 'User',
        targetId: target.id,
        details: {
          from: { planId: target.planId, startsAt: target.accessStartsAt, expiresAt: target.accessExpiresAt },
          to: { planId, startsAt, expiresAt: expiresEnd }
        }
      }
    })
  ])
  return { ok: true }
}
