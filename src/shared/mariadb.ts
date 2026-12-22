// Setup assistant step 4: MariaDB (MySQL-compatible) server managed by DDCC, for projects that use MySQL.

export type MariaState = 'notInstalled' | 'downloading' | 'installing' | 'stopped' | 'starting' | 'running' | 'stopping' | 'error'

export interface MariaStatus {
  state: MariaState
  /** version DDCC installs / has installed */
  version: string
  installed: boolean
  port: number | null
  /** always 127.0.0.1 when running */
  listenAddress: string | null
  /** download progress 0–100 while downloading */
  percent: number | null
  message: string
  error: string | null
}

export interface MariaInstallPlan {
  version: string
  /** official download address */
  url: string
  sha256: string
  sizeMB: number
  /** where DDCC puts it */
  folder: string
  /** one-time confirmation (5 minutes) */
  confirmToken: string
}
