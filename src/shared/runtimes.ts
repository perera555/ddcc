// Runtime detection and health: which tools are installed on this computer, and how to fix them.

/** ok: usable · old: below DDCC's minimum · broken: present but not working · missing: not installed. */
export type RuntimeStatus = 'ok' | 'old' | 'broken' | 'missing'

export interface RuntimeInfo {
  key: string
  label: string
  /** What DDCC or projects use it for. */
  purpose: string
  found: boolean
  version: string | null
  /** Full path of the program that answered. */
  path: string | null
  /** Plain explanation, e.g. "Only the Microsoft Store shortcut is present". */
  note: string | null
  status: RuntimeStatus
  /** Needed for DDCC's everyday project work (Node.js, npm, Git); the rest only when a project uses them. */
  required: boolean
  /** Lowest version DDCC recommends, or null when any version will do. */
  minVersion: string | null
  /** True when "How to fix" has something to offer (not ok). */
  fixable: boolean
}

export interface BundledRuntime {
  label: string
  version: string
  note: string
}

export interface WingetInfo {
  available: boolean
  version: string | null
  note: string
}

export interface RuntimeReport {
  checkedAt: string
  /** Shipped inside DDCC: nothing to install. */
  bundled: BundledRuntime[]
  runtimes: RuntimeInfo[]
  winget: WingetInfo
}

export interface FixPlan {
  key: string
  label: string
  status: RuntimeStatus
  /** Plain-language explanation of the problem. */
  problem: string
  /** What to do, in order. */
  steps: string[]
  /** Official download or instructions page. */
  downloadUrl: string
  /** Automatic install through winget, when DDCC offers one for this tool. */
  install: {
    packageId: string
    /** The exact command DDCC will run. */
    command: string
    /** Why it is not offered right now (winget missing, nvm in use…), or null. */
    unavailableReason: string | null
    /** One-time confirmation code, valid 5 minutes; only present when the install is available. */
    confirmToken: string | null
  } | null
}

export interface InstallRequest {
  key: string
  confirmToken: string
  /** The administrator ticked "I accept the package licence and want DDCC to run this command". */
  acceptLicence: boolean
}

export type InstallJobState = 'running' | 'succeeded' | 'failed'

export interface InstallJob {
  id: string
  key: string
  label: string
  packageId: string
  state: InstallJobState
  startedAt: string
  finishedAt: string | null
  /** Plain result, e.g. what to do next. */
  message: string
  /** Last part of winget's output, for troubleshooting. */
  outputTail: string
}

export type StartInstallResult = { ok: true; job: InstallJob } | { ok: false; error: string }
