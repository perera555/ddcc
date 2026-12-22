// Backup and recovery (Phase 16).

export interface BackupFileRow {
  /** History record id when DDCC made this file here; null for a file found in the folder. */
  id: string | null
  name: string
  /** 'backups' = the chosen backup folder; 'safety' = automatic backups before database updates. */
  folder: 'backups' | 'safety'
  createdAt: string
  reason: 'manual' | 'before-update' | 'scheduled'
  computer: string
  schemaVersion: string | null
  /** password = opens on any computer with the backup password; windows = only this computer and Windows account. */
  encryption: 'password' | 'windows'
  size: number
  verifiedAt: string | null
  verifyOk: boolean | null
  verifyError: string | null
  rows: number | null
}

export interface BackupsView {
  folder: string | null
  folderFound: boolean
  mode: 'password' | 'windows'
  hasPassword: boolean
  safetyFolder: string
  /** The backup folder is on the same drive as DDCC's data (a failing drive takes both). */
  sameDrive: boolean
  lastBackupAt: string | null
  files: BackupFileRow[]
  failures: Array<{ at: string; error: string }>
}

export interface BackupSettingsInput {
  folder: string
  mode: 'password' | 'windows'
  /** Empty keeps the saved password. */
  password?: string
  confirmPassword?: string
}

export type BackupRunResult = { ok: true; id: string; path: string; size: number; rows: number; files: number; ms: number } | { ok: false; error: string }
