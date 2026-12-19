// Manual payments (bank transfer etc.): shared types and validation.

export const PAYMENT_METHODS = ['BANK_TRANSFER', 'CASH', 'GATEWAY', 'OTHER'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]
export type PaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REFUNDED'

export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024
export const EVIDENCE_TYPES = ['png', 'jpg', 'webp', 'pdf'] as const
export type EvidenceType = (typeof EVIDENCE_TYPES)[number]

export interface EvidenceUpload {
  fileName: string
  /** File content, base64-encoded. */
  dataBase64: string
}

export interface RecordPaymentInput {
  userId: string
  planId: string | null
  amount: string
  currency: string
  method: PaymentMethod
  reference: string
  notes: string
  /** yyyy-mm-dd: the period this payment pays for. */
  periodStart: string
  periodEnd: string
  evidence: EvidenceUpload | null
}

export interface PaymentRow {
  id: string
  userId: string
  userName: string
  username: string
  planId: string | null
  planName: string | null
  amount: string
  currency: string
  method: PaymentMethod
  reference: string | null
  notes: string | null
  evidenceType: EvidenceType | null
  status: PaymentStatus
  periodStart: string | null
  periodEnd: string | null
  reviewedBy: string | null
  reviewedAt: string | null
  refundAmount: string | null
  refundedAt: string | null
  createdAt: string
}

export type PaymentErrors = Partial<Record<'userId' | 'amount' | 'currency' | 'period' | 'reference' | 'evidence', string>>

export const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

export function validatePayment(p: RecordPaymentInput): PaymentErrors {
  const e: PaymentErrors = {}
  if (!p.userId) e.userId = 'Choose a user.'
  if (!AMOUNT.test(p.amount.trim()) || Number(p.amount) <= 0) e.amount = 'Enter an amount greater than 0, e.g. 2500.00.'
  if (!/^[A-Z]{3}$/.test(p.currency.trim().toUpperCase())) e.currency = 'Use a 3-letter currency code.'
  if (!DAY.test(p.periodStart) || !DAY.test(p.periodEnd)) e.period = 'Enter the paid period (start and end dates).'
  else if (p.periodEnd < p.periodStart) e.period = 'The period end must be on or after the start.'
  if (p.reference.length > 100) e.reference = 'At most 100 characters.'
  if (p.method === 'BANK_TRANSFER' && !p.reference.trim()) e.reference = 'Enter the bank reference.'
  return e
}

/** Access lengths an administrator can grant after a payment. */
export const ACCESS_DURATIONS = [
  { key: 'WEEKLY', label: '1 week' },
  { key: 'MONTHLY', label: '1 month' },
  { key: 'QUARTERLY', label: '3 months' },
  { key: 'HALF_YEARLY', label: '6 months' },
  { key: 'YEARLY', label: '1 year' }
] as const
export type AccessDuration = (typeof ACCESS_DURATIONS)[number]['key']

const MONTHS: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12, LIFETIME: 1200 }

/**
 * Adds one billing period to a yyyy-mm-dd date and returns the last day covered.
 * 1 week from Monday ends on Sunday; 1 month from 15 Jan ends on 14 Feb.
 * If the target month is too short (1 month from 31 Jan), access runs to that month's last day (28/29 Feb).
 */
export function periodEndFor(start: string, period: string): string {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number]
  if (period === 'WEEKLY') return localDay(new Date(y, m - 1, d + 6))
  const months = MONTHS[period] ?? 1
  const lastDayOfTarget = new Date(y, m - 1 + months + 1, 0).getDate()
  if (d > lastDayOfTarget) return localDay(new Date(y, m - 1 + months, lastDayOfTarget))
  return localDay(new Date(y, m - 1 + months, d - 1))
}

export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
