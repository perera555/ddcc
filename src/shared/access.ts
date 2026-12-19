// What a user may use: modules and limits. Decided by the administrator, enforced in the backend.
import { LIMIT_FIELDS, MODULES, type LimitKey, type ModuleKey } from './plans'

export type Limits = Record<LimitKey, number | null>

/** Modules and limits for FREE users (set by the administrator in the Plans tab). */
export interface FreeAccessPolicy {
  modules: ModuleKey[]
  /** null = no limit. */
  limits: Limits
}

/** Per-user exception to the plan / FREE policy. */
export type ModuleOverride = 'default' | 'allow' | 'deny'

export interface Usage {
  projects: number
  devices: number
}

export interface Entitlements {
  /** Where the access comes from. */
  source: 'administrator' | 'plan' | 'free'
  planName: string | null
  /** Effective modules after per-user exceptions. */
  modules: ModuleKey[]
  limits: Limits
  usage: Usage
  overrides: Partial<Record<ModuleKey, Exclude<ModuleOverride, 'default'>>>
  /** Plain explanation, e.g. "PAID without a plan: FREE access applies." */
  note: string | null
}

export interface SetPermissionsRequest {
  userId: string
  overrides: Partial<Record<ModuleKey, ModuleOverride>>
}

export const NO_LIMITS: Limits = { maxProjects: null, maxStorageMb: null, maxDevices: null, maxBuildsPerMonth: null }

/** Safe default until the administrator decides: no modules, nothing allowed. */
export const DEFAULT_FREE_POLICY: FreeAccessPolicy = {
  modules: [],
  limits: { maxProjects: 0, maxStorageMb: 0, maxDevices: 0, maxBuildsPerMonth: 0 }
}

export const isModule = (m: unknown): m is ModuleKey => MODULES.some((x) => x.key === m)
export const moduleLabel = (m: ModuleKey): string => MODULES.find((x) => x.key === m)?.label ?? m

/** Cleans untrusted input. Returns an error message for invalid limits. */
export function sanitisePolicy(raw: unknown): { policy: FreeAccessPolicy } | { error: string } {
  const r = (raw ?? {}) as { modules?: unknown; limits?: Record<string, unknown> }
  const modules = [...new Set((Array.isArray(r.modules) ? r.modules : []).filter(isModule))]
  const limits = { ...NO_LIMITS }
  for (const { key, label } of LIMIT_FIELDS) {
    const v = r.limits?.[key]
    if (v === null || v === undefined || v === '') continue
    const n = Number(v)
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000_000) return { error: `${label} must be a whole number of 0 or more.` }
    limits[key] = n
  }
  return { policy: { modules, limits } }
}

/** Message when a limit is reached, or null if there is room. */
export function limitMessage(limits: Limits, key: LimitKey, used: number, adding = 1): string | null {
  const max = limits[key]
  if (max === null || used + adding <= max) return null
  const label = LIMIT_FIELDS.find((x) => x.key === key)?.label ?? key
  return `Limit reached: ${label.toLowerCase()} is ${max} and you are using ${used}. Ask an administrator for more.`
}
