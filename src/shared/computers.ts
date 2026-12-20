/** Phase 7: the computers DDCC runs on (up to three, kept in sync later). */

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
  /** How many computers DDCC is planned for. */
  limit: number
}

export const COMPUTER_LIMIT = 3
export const COMPUTER_NAME_MAX = 60
