// Local hosting: running a project's apps on this computer (Phase 6).

export type RunStatus = 'starting' | 'running' | 'stopping' | 'stopped' | 'crashed'

export interface RunningApp {
  appId: string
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
}
