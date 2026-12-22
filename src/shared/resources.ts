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

export interface ResourcesView {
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
