// Plans: shared types and validation (UI gives instant feedback, backend does the real check).

export const PLAN_TIERS = ['FREE', 'STARTER', 'PROFESSIONAL', 'BUSINESS', 'ENTERPRISE', 'CUSTOM'] as const
export type PlanTier = (typeof PLAN_TIERS)[number]

export const BILLING_PERIODS = ['NONE', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'LIFETIME'] as const
export type BillingPeriod = (typeof BILLING_PERIODS)[number]

export const BILLING_LABELS: Record<BillingPeriod, string> = {
  NONE: 'None (free)',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  QUARTERLY: 'Every 3 months',
  HALF_YEARLY: 'Every 6 months',
  YEARLY: 'Yearly',
  LIFETIME: 'Lifetime'
}

/** DDCC modules a plan can unlock. Enforcement in the backend arrives with each module. */
export const MODULES = [
  { key: 'projects', label: 'Projects' },
  { key: 'hosting', label: 'Local hosting' },
  { key: 'websites', label: 'Websites' },
  { key: 'databases', label: 'Databases' },
  { key: 'git', label: 'GitHub & version control' },
  { key: 'builds', label: 'Build centre' },
  { key: 'deployments', label: 'Deployments' },
  { key: 'backups', label: 'Backups' },
  { key: 'resources', label: 'Resource monitor' },
  { key: 'sync', label: 'Computer sync' }
] as const
export type ModuleKey = (typeof MODULES)[number]['key']

export const LIMIT_FIELDS = [
  { key: 'maxProjects', label: 'Max projects' },
  { key: 'maxStorageMb', label: 'Max storage (MB)' },
  { key: 'maxDevices', label: 'Max devices' },
  { key: 'maxBuildsPerMonth', label: 'Max builds / month' }
] as const
export type LimitKey = (typeof LIMIT_FIELDS)[number]['key']

export interface PlanInput {
  id?: string
  name: string
  tier: PlanTier
  description: string
  /** Decimal as text, e.g. "2500" or "2500.00", so no rounding happens on the way. */
  price: string
  currency: string
  billingPeriod: BillingPeriod
  modules: ModuleKey[]
  /** Empty = no limit. */
  limits: Record<LimitKey, number | null>
  isActive: boolean
}

export interface PlanRow extends PlanInput {
  id: string
  userCount: number
  paymentCount: number
}

export type PlanErrors = Partial<Record<'name' | 'price' | 'currency' | 'limits' | 'billingPeriod', string>>

export function validatePlan(p: PlanInput): PlanErrors {
  const e: PlanErrors = {}
  const name = p.name.trim()
  if (name.length < 2 || name.length > 50) e.name = 'Enter a plan name (2–50 characters).'
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(p.price.trim())) e.price = 'Enter a price such as 2500 or 2500.00.'
  if (!/^[A-Z]{3}$/.test(p.currency.trim().toUpperCase())) e.currency = 'Use a 3-letter currency code, e.g. LKR or USD.'
  if (!BILLING_PERIODS.includes(p.billingPeriod)) e.billingPeriod = 'Choose a billing period.'
  else if (Number(p.price) > 0 && p.billingPeriod === 'NONE') e.billingPeriod = 'A paid plan needs a billing period.'
  for (const { key, label } of LIMIT_FIELDS) {
    const v = p.limits[key]
    if (v !== null && (!Number.isInteger(v) || v < 0 || v > 1_000_000_000)) e.limits = `${label} must be a whole number of 0 or more.`
  }
  return e
}
