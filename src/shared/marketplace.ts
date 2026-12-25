// Phase 15 step 2: marketplace administration. DDCC records orders, payments and refunds; it never moves money.
import type { LicenceType } from './licences'

export type OrderStatus = 'pending' | 'paid' | 'refunded' | 'cancelled'
export type PaymentMethodKey = 'bank-transfer' | 'cash' | 'other' | 'free'

export const PAYMENT_METHODS: Record<PaymentMethodKey, string> = {
  'bank-transfer': 'Bank transfer (checked by you)',
  cash: 'Cash',
  other: 'Other (e.g. a payment provider you use yourself)',
  free: 'Free – no payment'
}

export interface OrderRow {
  id: string
  number: string
  productId: string
  productName: string
  customerId: string
  customerName: string
  licenceType: LicenceType
  devices: number
  expiresOn: string | null
  /** As text with 2 decimals, e.g. "149.00". */
  amount: string
  currency: string
  status: OrderStatus
  method: PaymentMethodKey
  reference: string | null
  hasEvidence: boolean
  approvedAt: string | null
  licenceId: string | null
  refundAmount: string | null
  refundReason: string | null
  refundedAt: string | null
  notes: string | null
  createdAt: string
  deliveries: { id: string; packageFile: string; sha256: string | null; destination: string; createdAt: string }[]
}

export interface OrderInput {
  productId: string
  customerId: string
  licenceType: LicenceType
  devices: number
  expiresOn?: string
  amount: string
  currency: string
  method: PaymentMethodKey
  notes?: string
}

export interface TicketMessage {
  at: string
  from: 'customer' | 'you'
  text: string
}

export interface TicketRow {
  id: string
  productId: string
  productName: string
  customerId: string | null
  customerName: string | null
  orderId: string | null
  subject: string
  status: 'open' | 'answered' | 'closed'
  messages: TicketMessage[]
  createdAt: string
  updatedAt: string
}

export interface MarketSummary {
  products: number
  customers: number
  orders: Record<OrderStatus, number>
  /** Recorded paid amounts minus refunds, per currency (only what was entered in DDCC). */
  revenue: { currency: string; paid: string; refunded: string }[]
  openTickets: number
}

export interface ReleaseRow {
  id: string
  version: string
  notes: string | null
  createdAt: string
}

export const CURRENCY_RE = /^[A-Z]{3}$/
export const AMOUNT_RE = /^\d{1,10}(\.\d{1,2})?$/
