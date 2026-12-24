// Local hosting: running a project's apps on this computer (Phase 6).

export type RunStatus = 'starting' | 'running' | 'stopping' | 'stopped' | 'crashed'

export interface RunningApp {
  appId: string
  /** run = the app's start script; install = installing its packages; build = its approved build script (Build centre). */
  task: 'run' | 'install' | 'build'
  status: RunStatus
  pid: number | null
  command: string | null
  port: number | null
  startedAt: string | null
  endedAt: string | null
  exitCode: number | null
  /** local = only this computer can reach it; network = it listens on a network address; unknown = not checked. */
  exposure: 'local' | 'network' | 'unknown'
  url: string | null
  lineCount: number
  /** The port answered (or the app has no port). */
  ready: boolean
  /** Regular checks while it runs: the port, and the health path when one is set. */
  health: 'ok' | 'failing' | 'unknown'
  healthNote: string | null
  healthPath: string | null
  restartOnCrash: boolean
  /** Automatic restarts in the last 10 minutes. */
  restarts: number
}

export interface RunSettingsInput {
  appId: string
  /** "/health" or "" for none. */
  healthPath: string
  restartOnCrash: boolean
}

export type ProjectStepState = 'waiting' | 'starting' | 'running' | 'already' | 'failed' | 'skipped' | 'stopped'
export interface ProjectRunStep {
  appId: string
  name: string
  state: ProjectStepState
  note: string | null
}
export interface ProjectRun {
  projectId: string
  state: 'idle' | 'starting' | 'started' | 'failed' | 'stopping' | 'stopped'
  steps: ProjectRunStep[]
  message: string | null
  startedAt: string | null
  endedAt: string | null
}

/** What "Install packages" would do, shown before anything runs (Phase 6 step 2). */
export interface InstallPlan {
  ok: boolean
  error?: string
  manager: string
  /** The command with install scripts off and on. */
  command: string
  commandWithScripts: string
  managerFound: boolean
  lockFile: string | null
  nodeModules: boolean
  /** The app's own install scripts ("postinstall: node setup.js"), read from package.json now. */
  ownScripts: string[]
  /** True when the app's own install scripts are exactly the approved ones (or there are none). */
  ownScriptsApproved: boolean
  /** Settings files that make the package manager run project code (pnpmfile, yarnPath, plugins). */
  projectCode: string[]
  notes: string[]
}

export interface InstallInput {
  appId: string
  /** Run install scripts (the app's own and its packages'). Off by default. */
  allowScripts: boolean
  confirm: boolean
}

/** One row of the "Running apps" tab (Phase 6 step 4). */
export interface RunningOverviewRow extends RunningApp {
  appName: string
  projectId: string
  projectName: string
  /** bytes, whole process tree; null when not running or not readable */
  memory: number | null
  /** % of the whole computer since the previous reading; null on the first reading */
  cpu: number | null
  processes: number
  uptimeSeconds: number | null
}

export interface RunningOverview {
  rows: RunningOverviewRow[]
  totals: { running: number; memory: number; cpu: number | null }
  sampledAt: string | null
  sampleError: string | null
}
