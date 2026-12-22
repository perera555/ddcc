// Project databases: each project gets its own database and login. Passwords never leave the backend.

export interface ProjectDatabaseRow {
  id: string
  label: string
  kind: 'LOCAL' | 'EXTERNAL'
  /** postgresql or mariadb (MySQL projects) */
  engine: string
  database: string
  username: string
  /** "DDCC's server (127.0.0.1:54329)" or "host:port". */
  server: string
  /** External only: disable / require / verify-full. */
  sslMode: string | null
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
  /** default postgresql; mariadb for MySQL projects (DDCC's MariaDB) */
  engine?: 'postgresql' | 'mariadb'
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

// ── External PostgreSQL ──

export const SSL_MODES = [
  { key: 'disable', label: 'Off (only for this computer or a trusted network)' },
  { key: 'require', label: 'Required (encrypted, certificate not checked)' },
  { key: 'verify-full', label: 'Required and verified (recommended for the internet)' }
] as const
export type SslMode = (typeof SSL_MODES)[number]['key']

export interface ExternalDatabaseInput {
  label: string
  host: string
  port: number
  database: string
  username: string
  /** Sent once to the backend, stored encrypted, never sent back. */
  password: string
  sslMode: SslMode
  projectId: string | null
}

export type ExternalErrors = Partial<Record<'label' | 'host' | 'port' | 'database' | 'username' | 'password' | 'sslMode' | 'projectId', string>>

export type ExternalTestResult = { ok: true; message: string; serverVersion: string } | { ok: false; error: string }

export type AddExternalResult = { ok: true; id: string; test: ExternalTestResult } | { ok: false; error: string; fieldErrors?: ExternalErrors }

const HOST = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$|^\[?[0-9A-Fa-f:]+\]?$/
const PG_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/

/** `forTest` skips the label (testing does not need one). */
export function validateExternal(input: ExternalDatabaseInput, forTest = false): ExternalErrors {
  const e: ExternalErrors = {}
  if (!forTest && (input.label.trim().length < 2 || input.label.trim().length > 60)) e.label = 'Enter a name for people (2–60 characters).'
  if (!HOST.test(input.host.trim())) e.host = 'Enter a host name or IP address, e.g. db.example.com.'
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) e.port = 'Enter a port between 1 and 65535 (usually 5432).'
  if (!PG_NAME.test(input.database)) e.database = 'Enter the database name (letters, digits, _ . -).'
  if (!PG_NAME.test(input.username)) e.username = 'Enter the user name (letters, digits, _ . -).'
  if (!input.password || input.password.length > 500) e.password = 'Enter the password.'
  if (!SSL_MODES.some((m) => m.key === input.sslMode)) e.sslMode = 'Choose an encryption setting.'
  return e
}

/** True for addresses that never leave this computer. */
export const isLoopback = (host: string): boolean => /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(host.trim())

/** Suggests a database name from a label: "My Shop!" → "my_shop". */
export function suggestDbName(label: string): string {
  const s = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
  return /^[a-z]/.test(s) ? s : s ? `db_${s}`.slice(0, 40) : ''
}
