/** Phase 7: the computers DDCC runs on (up to five, kept in sync later). */

export type ComputerStatusKey = 'PENDING' | 'APPROVED' | 'REVOKED'

export interface ComputerRow {
  id: string
  name: string
  isThisComputer: boolean
  /** The main computer: the one the others will sync with. */
  isCentral: boolean
  status: ComputerStatusKey
  hostname: string | null
  os: string | null
  cpu: string | null
  ramMb: number | null
  lastAddress: string | null
  /** Short fingerprint of the computer's signing key: the same on every screen that shows this computer. */
  fingerprint: string | null
  pairedAt: string | null
  lastSyncAt: string | null
  lastSyncError: string | null
  lastSeenAt: string | null
  createdAt: string
  /** Audit entries and sign-ins recorded on this computer (in this computer's database). */
  activity: { auditEntries: number; signIns: number }
}

export interface ComputersView {
  thisId: string
  /** The data folder was copied from another computer or user, so this computer got a new identity on this start. */
  replacedCopy: boolean
  rows: ComputerRow[]
  /** Open pairing on this computer (it shows the code), or null. */
  pairing: PairingInfo | null
  /** This computer's request to join another one, or null. */
  join: JoinInfo | null
  sync: SyncInfo
  /** How many computers DDCC is planned for. */
  limit: number
}

/** Raised from 3 to 5 at the user's request (2026-12-20). */
export const COMPUTER_LIMIT = 5
export const COMPUTER_NAME_MAX = 60

export interface PairingInfo {
  /** Formatted one-time code, e.g. "K7MQX-3HTPA". Shown only to administrators of this computer. */
  code: string
  /** False after a computer used it (one computer per code). */
  codeUnused: boolean
  expiresAt: string
  port: number
  /** This computer's addresses on your own network, to type on the other computer. */
  addresses: string[]
  wrongAttempts: number
  maxAttempts: number
}

export interface JoinInfo {
  /** The computer this one asked to join. */
  targetId: string | null
  address: string
  state: 'waiting' | 'approved' | 'failed'
  targetName: string | null
  targetFingerprint: string | null
  message: string
  startedAt: string
}

export type PairingResult = { ok: true; pairing: PairingInfo } | { ok: false; error: string }

export interface SyncConflictRow {
  id: string
  table: string
  recordId: string
  peerName: string
  /** both-changed: the newer change won and the other can be restored; rejected: it could not be applied here. */
  kind: 'both-changed' | 'rejected'
  message: string
  summary: string
  createdAt: string
}

export interface SyncRunRow {
  id: string
  peerName: string
  /** member: this computer synced with the main one; main: another computer synced with this one. */
  side: 'main' | 'member'
  at: string
  ok: boolean
  sent: number
  received: number
  conflicts: number
  error: string | null
}

export interface SyncInfo {
  role: 'main' | 'member' | 'off'
  reason: string
  paused: boolean
  listening: boolean
  port: number | null
  running: boolean
  nextRunAt: string | null
  lastSyncAt: string | null
  lastError: string | null
  conflicts: SyncConflictRow[]
  history: SyncRunRow[]
}

export type SyncNowResult = { ok: true; sent: number; received: number; conflicts: number } | { ok: false; error: string }
