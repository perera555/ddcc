// Database centre: read-only view of the PostgreSQL server that ships inside DDCC.

export type CheckState = 'pass' | 'warn' | 'fail'

export interface HealthCheck {
  key: string
  label: string
  state: CheckState
  detail: string
}

export interface DatabaseRow {
  name: string
  owner: string
  sizeBytes: number
  connections: number
  /** DDCC's own database (users, payments...). Never changed from this page. */
  system: boolean
  acceptsConnections: boolean
}

export interface TableRow {
  name: string
  /** PostgreSQL's estimate; exact counts would need a full scan. */
  rows: number
  sizeBytes: number
}

export interface DatabaseCentre {
  checkedAt: string
  server: {
    version: string
    listen: string
    port: number
    startedAt: string | null
    maxConnections: number
    activeConnections: number
    dataFolder: string
  }
  health: HealthCheck[]
  databases: DatabaseRow[]
  /** Tables in DDCC's own database. */
  tables: TableRow[]
  migrations: Array<{ name: string; appliedAt: string }>
  pendingMigrations: string[]
}

export type DatabaseCentreResult = { ok: true; centre: DatabaseCentre } | { ok: false; error: string }
