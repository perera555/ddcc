// Backup and recovery (Phase 16).

export interface BackupFileRow {
  /** History record id when DDCC made this file here; null for a file found in the folder. */
  id: string | null
  name: string
  /** ddcc = DDCC's own data; project-db = one project database (then `database` is its name). */
  kind: 'ddcc' | 'project-db' | 'project-files'
  /** project-db: database name; project-files: project name. */
  database: string | null
  notCovered: string[]
  /** 'backups' = the chosen backup folder; 'safety' = automatic backups before database updates. */
  folder: 'backups' | 'safety'
  createdAt: string
  reason: 'manual' | 'before-update' | 'scheduled' | 'before-restore'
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
  projectDatabases: Array<{
    id: string
    label: string
    database: string
    project: string | null
    canBackup: boolean
    why: string | null
    lastBackupAt: string | null
    lastFailed: string | null
    /** What the last backup could not include (e.g. row-level security policies). */
    notCovered: string[]
  }>
  schedule: BackupSchedule
  /** When the next scheduled backup is due (null = schedule off). */
  nextRunAt: string | null
  projectFiles: Array<{
    id: string
    name: string
    folders: string[]
    /** At least one of the project's folders exists. */
    found: boolean
    lastBackupAt: string | null
    lastFiles: number | null
    lastBytes: number | null
    lastUnreadable: number
    lastFailed: string | null
  }>
}

export interface BackupSettingsInput {
  folder: string
  mode: 'password' | 'windows'
  /** Empty keeps the saved password. */
  password?: string
  confirmPassword?: string
}

export type BackupRunResult = { ok: true; id: string; path: string; size: number; rows: number; files: number; ms: number; notCovered?: string[]; bytes?: number; skippedDirs?: string[]; skippedDirCount?: number; links?: string[]; unreadable?: string[] } | { ok: false; error: string }

/** What a backup file holds, read and fully checked before restoring. */
export type BackupInspect =
  | {
      ok: true
      name: string
      folder: 'backups' | 'safety'
      kind: 'ddcc' | 'project-db' | 'project-files'
      createdAt: string
      computer: string
      sameComputer: boolean
      reason: BackupFileRow['reason']
      encryption: 'password' | 'windows'
      /** project-db: the database it came from (and whether that database still exists here). */
      database: { id: string; name: string; label: string; project: string | null; existsHere: boolean } | null
      /** project-files: the project and its folders. */
      project: { id: string; name: string; roots: Array<{ label: string; path: string }> } | null
      tables: number
      rows: number
      files: number
      notCovered: string[]
      /** ddcc only: can it be restored here? */
      ddcc: { admins: number; fromNewerVersion: boolean; updatesToApply: number; readable: boolean } | null
    }
  | { ok: false; error: string; needsPassword?: boolean }

export type RestoreTarget =
  /** Replace the contents of an existing project database (on DDCC's server). The old one is kept, renamed. */
  | { kind: 'replace'; databaseId: string; confirmName: string }
  /** Restore into a new project database. */
  | { kind: 'newDatabase'; name: string; label: string; projectId?: string | null }
  /** Restore project files into a new or empty folder. */
  | { kind: 'folder'; path: string }
  /** Replace all of DDCC's own data (confirm must be "RESTORE DDCC"). */
  | { kind: 'ddcc'; confirm: string }

export interface RestoreInput {
  name: string
  folder: 'backups' | 'safety'
  password?: string
  target: RestoreTarget
}

export type RestoreResult =
  | { ok: true; message: string; safetyBackup: string | null; keptAs: string | null; tables?: number; rows?: number; files?: number }
  | { ok: false; error: string }

export const BACKUP_FREQUENCIES = ['off', 'daily', 'weekly'] as const
/** The most scheduled backups that can be kept per item; 0 = keep all. */
export const KEEP_MAX = 365

export interface BackupSchedule {
  frequency: (typeof BACKUP_FREQUENCIES)[number]
  /** Hour of the day (local time, 0–23) from which the backup is due. */
  hour: number
  /** Also back up every project database on DDCC's server / every project's files. */
  projectDbs: boolean
  projectFiles: boolean
  /** Keep only the newest N scheduled backups of each item (0 = keep all). Manual and safety backups are never removed. */
  keep: number
}

export const DEFAULT_BACKUP_SCHEDULE: BackupSchedule = { frequency: 'off', hour: 2, projectDbs: false, projectFiles: false, keep: 0 }
