// Project databases: each project gets its own database and login. Passwords never leave the backend.

export interface ProjectDatabaseRow {
  id: string
  label: string
  kind: 'LOCAL' | 'EXTERNAL'
  database: string
  username: string
  /** "DDCC's server (127.0.0.1:54329)" or "host:port". */
  server: string
  projectId: string | null
  projectName: string | null
  sizeBytes: number | null
  lastCheckedAt: string | null
  lastCheckOk: boolean | null
  lastCheckMessage: string | null
  createdAt: string
}

export interface CreateDatabaseInput {
  label: string
  /** Database name: lowercase letters, digits and _, starting with a letter. */
  name: string
  projectId: string | null
}

export type DatabaseErrors = Partial<Record<'label' | 'name' | 'projectId', string>>

export type CreateDatabaseResult = { ok: true; id: string } | { ok: false; error: string; fieldErrors?: DatabaseErrors }

export type TestDatabaseResult = { ok: true; message: string } | { ok: false; error: string }

export const DB_NAME = /^[a-z][a-z0-9_]{2,39}$/
/** Names DDCC uses itself or PostgreSQL reserves. */
export const RESERVED_DB_NAMES = ['postgres', 'ddcc', 'template0', 'template1']

export function validateDatabase(input: CreateDatabaseInput): DatabaseErrors {
  const e: DatabaseErrors = {}
  const label = input.label.trim()
  if (label.length < 2 || label.length > 60) e.label = 'Enter a name for people (2–60 characters).'
  if (!DB_NAME.test(input.name)) e.name = 'Use 3–40 lowercase letters, digits or _, starting with a letter (e.g. shop_db).'
  else if (RESERVED_DB_NAMES.includes(input.name) || input.name.startsWith('pg_') || input.name.startsWith('ddcc_')) {
    e.name = 'This name is reserved. Choose another.'
  }
  return e
}

/** Suggests a database name from a label: "My Shop!" → "my_shop". */
export function suggestDbName(label: string): string {
  const s = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
  return /^[a-z]/.test(s) ? s : s ? `db_${s}`.slice(0, 40) : ''
}
