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

// ---------------------------------------------------------------- Project storage (Phase 11 step 3)

export type StorageKind = 'source' | 'dependencies' | 'build' | 'cache' | 'temp' | 'git'
export const STORAGE_KIND_LABELS: Record<StorageKind, string> = {
  source: 'Project files',
  dependencies: 'Installed packages (node_modules)',
  build: 'Build output',
  cache: 'Caches',
  temp: 'Temporary files',
  git: 'Git history (.git)'
}

/** Something that can be made again (step 4 offers it for cleanup; nothing is removed in step 3). */
export interface CleanupItem {
  path: string
  relative: string
  kind: StorageKind
  bytes: number
  files: number
  /** why it is safe to remove, and how it comes back */
  reason: string
  /** the app will not run until its packages are installed again */
  needsReinstall: boolean
}

export interface StorageReport {
  projectId: string
  projectName: string
  scannedAt: string
  durationMs: number
  roots: string[]
  totalBytes: number
  files: number
  byKind: Record<StorageKind, { bytes: number; files: number }>
  largest: Array<{ path: string; relative: string; bytes: number; kind: StorageKind }>
  duplicates: Array<{ bytes: number; wasted: number; paths: string[] }>
  duplicateWaste: number
  /** duplicates are looked for among project files of 64 KB or more */
  duplicatesNote: string
  cleanup: CleanupItem[]
  cleanupBytes: number
  /** stopped early (very large project) */
  truncated: boolean
  unreadable: number
  skippedLinks: number
}

export interface StorageScanState {
  projectId: string
  state: 'idle' | 'scanning' | 'done' | 'failed'
  files: number
  error: string | null
  report: StorageReport | null
}

/** Phase 11 step 4: moving chosen made-again items to the Recycle Bin. */
export interface CleanupRequest {
  projectId: string
  /** absolute paths, exactly as listed in the latest report */
  paths: string[]
  confirm: boolean
}
export interface CleanupResult {
  ok: boolean
  error?: string
  moved: Array<{ path: string; bytes: number }>
  failed: Array<{ path: string; error: string }>
  bytes: number
}
