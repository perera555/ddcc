// Overview pages: administrator dashboard and the user's own dashboard.
import type { AccountStatus } from './ipc'
import type { PaymentStatus } from './payments'

export type AdminTab = 'overview' | 'projects' | 'users' | 'plans' | 'payments' | 'system' | 'databases' | 'websites' | 'security' | 'computers' | 'backups' | 'running' | 'resources' | 'products' | 'marketplace' | 'marketing'

/** What a "Fix" button does. Changes go through the normal, permission-checked channels. */
export type IssueFix =
  | { kind: 'approveUser'; userId: string; username: string; label: string }
  | { kind: 'open'; tab: Exclude<AdminTab, 'overview'>; filter?: AccountStatus; search?: string; label: string }

export interface Issue {
  id: string
  level: 'error' | 'warning' | 'info'
  title: string
  detail: string
  fix: IssueFix | null
}

export interface NoticeRow {
  id: string
  level: 'INFO' | 'WARNING' | 'ERROR'
  title: string
  message: string
  at: string
  read: boolean
}

export interface AdminOverview {
  users: {
    total: number
    admins: number
    customers: number
    active: number
    pending: number
    suspended: number
    disabled: number
    free: number
    paid: number
  }
  payments: {
    pending: number
    /** Approved since the 1st of this month, per currency (amounts as exact text). */
    approvedThisMonth: Array<{ currency: string; total: string; count: number }>
  }
  expiringSoon: Array<{ id: string; fullName: string; username: string; expiresAt: string }>
  issues: Issue[]
  recent: Array<{ id: string; at: string; action: string; by: string | null }>
  notifications: NoticeRow[]
  data: DataOverview
}

/** Where DDCC's data lives and how much there is. Sizes in bytes; null when it could not be read. */
export interface DataOverview {
  dataFolder: string
  databaseBytes: number | null
  evidenceBytes: number
  evidenceFiles: number
  diskFreeBytes: number | null
  diskTotalBytes: number | null
  records: Array<{ label: string; count: number }>
  /** Payments that have a bank slip on file, out of all payments. */
  evidence: { withSlip: number; missingFile: number; total: number }
}

export function formatBytes(n: number | null): string {
  if (n === null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(i === 0 || v >= 100 ? 0 : 1)} ${units[i]}`
}

export interface UserOverview {
  accessType: 'FREE' | 'PAID'
  planName: string | null
  accessStartsAt: string | null
  accessExpiresAt: string | null
  /** Whole days left, or null when access has no end date. */
  daysLeft: number | null
  issues: Issue[]
  payments: Array<{ id: string; amount: string; currency: string; status: PaymentStatus; periodStart: string | null; periodEnd: string | null; createdAt: string }>
  notifications: NoticeRow[]
}
