// Capacity and resource manager (Phase 11).

/** One reading of the whole computer (every 10 seconds while DDCC runs). */
export interface ResourcePoint {
  at: string
  /** % of all processors */
  cpu: number | null
  memoryUsed: number
  /** bytes per second since the previous reading */
  netIn: number | null
  netOut: number | null
}

export interface DriveUse {
  drive: string
  total: number
  free: number
  /** DDCC's own data lives here */
  ddccData: boolean
}

export interface DatabaseUse {
  name: string
  sizeBytes: number
  /** the project this database belongs to, when DDCC created or linked it */
  project: string | null
  system: boolean
}

export interface ProcessGroup {
  name: string
  count: number
  memory: number
  /** % of the whole computer since the previous reading; null on the first one */
  cpu: number | null
}

/** Limits for resource alerts (Phase 11 step 2). */
export interface ResourceLimits {
  /** alert when CPU stays above this % … */
  cpuPercent: number
  /** … or memory stays above this % … */
  memoryPercent: number
  /** … for this many minutes in a row */
  minutes: number
  /** alert when a drive DDCC uses has less free space than this % … */
  diskFreePercent: number
  /** … or less than this many GB */
  diskFreeGB: number
}
export const DEFAULT_RESOURCE_LIMITS: ResourceLimits = { cpuPercent: 90, memoryPercent: 90, minutes: 5, diskFreePercent: 10, diskFreeGB: 5 }
export const RESOURCE_LIMIT_RANGES: Record<keyof ResourceLimits, [number, number]> = {
  cpuPercent: [50, 100],
  memoryPercent: [50, 100],
  minutes: [1, 60],
  diskFreePercent: [1, 50],
  diskFreeGB: [1, 1000]
}

export interface ResourcesView {
  limits: ResourceLimits
  /** drives DDCC uses (its data, projects, backups): watched for low space */
  watchedDrives: string[]
  now: ResourcePoint
  history: ResourcePoint[]
  memoryTotal: number
  processors: number
  drives: DriveUse[]
  databases: DatabaseUse[]
  databasesError: string | null
  /** busiest programs on this computer, grouped by name */
  processes: ProcessGroup[]
  processesError: string | null
  /** apps DDCC started (Running apps tab) */
  ddccApps: { running: number; memory: number }
  /** builds come with the build centre (Phase 10) */
  builds: { running: number; note: string }
}
