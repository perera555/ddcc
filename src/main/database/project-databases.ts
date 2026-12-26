import { randomBytes } from 'node:crypto'
import { safeStorage } from 'electron'
import pg from 'pg'
import {
  SSL_MODES,
  validateDatabase,
  validateExternal,
  type AddExternalResult,
  type CreateDatabaseInput,
  type CreateDatabaseResult,
  type ExternalDatabaseInput,
  type ExternalTestResult,
  type ProjectDatabaseRow,
  type SslMode,
  type TestDatabaseResult
} from '../../shared/project-databases'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from './client'
import { APP_DATABASE, connectionConfig, getDbStatus } from './postgres-manager'
import { createMariaDatabase, mariaSizes, testMariaDatabase } from './mariadb-projects'
import { mariaStatus } from './mariadb-manager'
import { secureStorageReady, secureStorageName, secureStorageHelp } from '../core/secure-storage'

/**
 * Databases for projects on the PostgreSQL inside DDCC.
 *  - Each database gets its OWN login role, which owns only that database. It cannot create
 *    databases or roles, and cannot connect to DDCC's own data or to other projects' databases.
 *  - The password is random, stored encrypted (Windows DPAPI) in Secret, never sent to the UI.
 *  - Nothing is ever dropped automatically. If creation fails halfway, only what this call just
 *    created (still empty) is removed again.
 */

const { escapeIdentifier: ident, escapeLiteral: literal } = pg

function encrypt(value: string): Buffer {
  if (!secureStorageReady()) throw new Error(`${secureStorageName()} is not available; refusing to store a password.${secureStorageHelp()}`)
  return safeStorage.encryptString(value)
}

async function asAdmin<T>(database: string, work: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ ...connectionConfig(database), connectionTimeoutMillis: 10000 })
  await client.connect()
  try {
    return await work(client)
  } finally {
    await client.end()
  }
}

/** Makes sure no login can reach DDCC's own database unless explicitly allowed. Safe to repeat. */
async function hardenServer(c: pg.Client): Promise<void> {
  await c.query(`REVOKE CONNECT ON DATABASE ${ident(APP_DATABASE)} FROM PUBLIC`)
  await c.query('REVOKE CONNECT ON DATABASE postgres FROM PUBLIC')
}

export async function listProjectDatabases(): Promise<ProjectDatabaseRow[]> {
  const prisma = getPrisma()
  const rows = await prisma.projectDatabase.findMany({ orderBy: { createdAt: 'desc' }, include: { project: { select: { name: true } } } })
  const local = rows.filter((r) => r.kind === 'LOCAL' && r.engine === 'postgresql').map((r) => r.database)
  const sizes = new Map<string, number>()
  const mariaNames = rows.filter((r) => r.engine === 'mariadb').map((r) => r.database)
  const mSizes = await mariaSizes(mariaNames).catch(() => new Map<string, number>())
  const mPort = mariaStatus().port
  if (local.length && getDbStatus().state === 'running') {
    const found = await prisma.$queryRaw<Array<{ name: string; size: bigint }>>`
      SELECT datname AS name, pg_database_size(datname) AS size FROM pg_database WHERE datname = ANY(${local})`
    for (const f of found) sizes.set(f.name, Number(f.size))
  }
  const port = getDbStatus().port
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    kind: r.kind,
    engine: r.engine,
    database: r.database,
    username: r.username,
    server: r.engine === 'mariadb' ? `DDCC's MariaDB (127.0.0.1:${mPort ?? '—'})` : r.kind === 'LOCAL' ? `DDCC's server (127.0.0.1:${port ?? '—'})` : `${r.host}:${r.port}`,
    sslMode: r.sslMode,
    projectId: r.projectId,
    projectName: r.project?.name ?? null,
    sizeBytes: (r.engine === 'mariadb' ? mSizes.get(r.database) : sizes.get(r.database)) ?? null,
    lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
    lastCheckOk: r.lastCheckOk,
    lastCheckMessage: r.lastCheckMessage,
    createdAt: r.createdAt.toISOString()
  }))
}

export async function createLocalDatabase(actor: Actor, raw: CreateDatabaseInput): Promise<CreateDatabaseResult> {
  if (raw?.engine === 'mariadb') return createMariaDatabase(actor, raw)
  const input: CreateDatabaseInput = {
    label: String(raw?.label ?? '').trim(),
    name: String(raw?.name ?? '').trim(),
    projectId: raw?.projectId ? String(raw.projectId) : null
  }
  const fieldErrors = validateDatabase(input)
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors }
  if (getDbStatus().state !== 'running') return { ok: false, error: 'The database is not running.' }

  const prisma = getPrisma()
  if (input.projectId && !(await prisma.project.findUnique({ where: { id: input.projectId } }))) {
    return { ok: false, error: 'Project not found.', fieldErrors: { projectId: 'Project not found.' } }
  }
  const role = `${input.name}_user`
  const taken = await asAdmin('postgres', async (c) => {
    const r = await c.query<{ db: boolean; role: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS db, EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $2) AS role',
      [input.name, role]
    )
    return r.rows[0]
  })
  if (taken?.db || taken?.role) {
    return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: { name: 'A database or login with this name already exists.' } }
  }

  const password = randomBytes(24).toString('base64url')
  let createdRole = false
  let createdDb = false
  try {
    await asAdmin('postgres', async (c) => {
      await hardenServer(c)
      await c.query(
        `CREATE ROLE ${ident(role)} LOGIN PASSWORD ${literal(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20`
      )
      createdRole = true
      // CREATE DATABASE cannot run inside a transaction; each statement stands alone.
      await c.query(`CREATE DATABASE ${ident(input.name)} OWNER ${ident(role)} ENCODING 'UTF8' TEMPLATE template0`)
      createdDb = true
      await c.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${ident(input.name)} FROM PUBLIC`)
      await c.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${ident(input.name)} TO ${ident(role)}`)
    })

    const id = await prisma.$transaction(async (tx) => {
      const secret = await tx.secret.create({
        data: { scope: `database:${input.name}`, name: 'password', encryptedValue: new Uint8Array(encrypt(password)) }
      })
      const row = await tx.projectDatabase.create({
        data: {
          label: input.label,
          kind: 'LOCAL',
          database: input.name,
          username: role,
          secretId: secret.id,
          projectId: input.projectId,
          createdById: actor.id
        }
      })
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'database.created',
          targetType: 'ProjectDatabase',
          targetId: row.id,
          details: { label: input.label, database: input.name, username: role, projectId: input.projectId }
        }
      })
      return row.id
    })
    return { ok: true, id }
  } catch (err) {
    // Undo only what this call created a moment ago (empty). Never touches anything older.
    await asAdmin('postgres', async (c) => {
      if (createdDb) await c.query(`DROP DATABASE IF EXISTS ${ident(input.name)}`)
      if (createdRole) await c.query(`DROP ROLE IF EXISTS ${ident(role)}`)
    }).catch(() => undefined)
    console.error('[databases] create failed', err)
    return { ok: false, error: 'The database could not be created. Nothing was left behind.' }
  }
}

/**
 * Signs in with the project's own login and checks it works, and (for local databases) that it
 * CANNOT reach DDCC's own data. Records the result; never returns the password.
 */
export async function testProjectDatabase(raw: { id: string }): Promise<TestDatabaseResult> {
  const prisma = getPrisma()
  const row = await prisma.projectDatabase.findUnique({ where: { id: String(raw?.id ?? '') }, include: { secret: true } })
  if (!row) return { ok: false, error: 'Database not found.' }
  if (row.engine === 'mariadb') return testMariaDatabase(row)
  if (row.kind === 'EXTERNAL') {
    const result = await tryExternal({
      label: row.label,
      host: row.host ?? '',
      port: row.port ?? 5432,
      database: row.database,
      username: row.username,
      password: safeStorage.decryptString(Buffer.from(row.secret.encryptedValue)),
      sslMode: (row.sslMode ?? 'verify-full') as SslMode,
      projectId: row.projectId
    })
    await prisma.projectDatabase.update({
      where: { id: row.id },
      data: { lastCheckedAt: new Date(), lastCheckOk: result.ok, lastCheckMessage: result.ok ? result.message : result.error }
    })
    return result.ok ? { ok: true, message: result.message } : { ok: false, error: result.error }
  }
  const status = getDbStatus()
  if (status.state !== 'running' || !status.port) return { ok: false, error: 'The database is not running.' }

  const password = safeStorage.decryptString(Buffer.from(row.secret.encryptedValue))
  const config = { host: '127.0.0.1', port: status.port, user: row.username, password, connectionTimeoutMillis: 5000 }
  let ok = false
  let message: string
  try {
    const own = new pg.Client({ ...config, database: row.database })
    await own.connect()
    const r = await own.query<{ who: string; db: string }>('SELECT current_user AS who, current_database() AS db')
    await own.end()
    const reachable = await Promise.all(
      [APP_DATABASE, 'postgres'].map(async (other) => {
        const c = new pg.Client({ ...config, database: other })
        try {
          await c.connect()
          await c.end()
          return other
        } catch {
          return null
        }
      })
    )
    const leaks = reachable.filter(Boolean)
    if (leaks.length) message = `Signed in, but this login can also open: ${leaks.join(', ')}. That should not be possible.`
    else {
      ok = true
      message = `Signed in as ${r.rows[0]?.who} to ${r.rows[0]?.db}. It cannot open DDCC's own data.`
    }
  } catch (err) {
    message = `Could not sign in: ${err instanceof Error ? err.message : 'unknown error'}`
  }
  await prisma.projectDatabase.update({
    where: { id: row.id },
    data: { lastCheckedAt: new Date(), lastCheckOk: ok, lastCheckMessage: message }
  })
  return ok ? { ok: true, message } : { ok: false, error: message }
}

// ─────────────────────────────── External PostgreSQL ───────────────────────────────

function cleanExternal(raw: ExternalDatabaseInput): ExternalDatabaseInput {
  return {
    label: String(raw?.label ?? '').trim(),
    host: String(raw?.host ?? '').trim(),
    port: Number(raw?.port),
    database: String(raw?.database ?? '').trim(),
    username: String(raw?.username ?? '').trim(),
    password: String(raw?.password ?? ''),
    sslMode: (SSL_MODES.some((m) => m.key === raw?.sslMode) ? raw.sslMode : 'verify-full') as SslMode,
    projectId: raw?.projectId ? String(raw.projectId) : null
  }
}

function sslOption(mode: SslMode, host: string): pg.ClientConfig['ssl'] {
  if (mode === 'disable') return false
  if (mode === 'require') return { rejectUnauthorized: false }
  return { rejectUnauthorized: true, servername: host.replace(/^\[|\]$/g, '') }
}

/** Turns driver errors into plain sentences. Never includes the password. */
function explainConnectionError(err: unknown, host: string, port: number): string {
  const e = err as { code?: string; message?: string }
  const msg = e?.message ?? ''
  if (e?.code === '28P01' || /password authentication failed/i.test(msg)) return 'The user name or password is wrong.'
  if (e?.code === '3D000') return 'The server has no database with that name.'
  if (e?.code === '28000') return 'The server does not allow this user to connect from here.'
  if (e?.code === 'ECONNREFUSED') return `Nothing answered at ${host}:${port}. Check the address, the port and that the server is running.`
  if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_AGAIN') return `The host name "${host}" could not be found.`
  if (/timeout|ETIMEDOUT/i.test(`${e?.code} ${msg}`)) return `No answer from ${host}:${port} within 8 seconds (firewall or wrong address?).`
  if (/does not support SSL/i.test(msg)) return 'The server does not support encrypted connections. Choose "Off" only if the network is trusted.'
  if (/self[- ]signed|certificate|altnames|UNABLE_TO_VERIFY/i.test(`${e?.code} ${msg}`)) {
    return 'The server certificate could not be verified. Use "Required" if you trust this server, or fix its certificate.'
  }
  return `Could not connect: ${msg.replace(/password[^,;]*/gi, 'password …').slice(0, 200) || 'unknown error'}`
}

async function tryExternal(input: ExternalDatabaseInput): Promise<ExternalTestResult> {
  const client = new pg.Client({
    host: input.host.replace(/^\[|\]$/g, ''),
    port: input.port,
    database: input.database,
    user: input.username,
    password: input.password,
    ssl: sslOption(input.sslMode, input.host),
    connectionTimeoutMillis: 8000,
    query_timeout: 8000
  })
  client.on('error', () => undefined) // a dropped connection must not crash DDCC
  try {
    await client.connect()
    const r = await client.query<{ v: string; who: string; db: string }>(
      `SELECT current_setting('server_version') AS v, current_user AS who, current_database() AS db`
    )
    const row = r.rows[0]
    // Some hosted servers hide statistics views; fall back to what we asked for.
    const ssl = await client
      .query<{ ssl: boolean }>('SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()')
      .then((x) => x.rows[0]?.ssl ?? null)
      .catch(() => null)
    const enc = ssl === null ? (input.sslMode === 'disable' ? 'not encrypted' : 'encrypted') : ssl ? 'encrypted' : 'not encrypted'
    return { ok: true, serverVersion: row?.v ?? '?', message: `Connected as ${row?.who} to ${row?.db} (PostgreSQL ${row?.v}, ${enc}).` }
  } catch (err) {
    return { ok: false, error: explainConnectionError(err, input.host, input.port) }
  } finally {
    await client.end().catch(() => undefined)
  }
}

/** Tests details typed in the form, before saving. Nothing is stored. */
export async function testExternalDetails(raw: ExternalDatabaseInput): Promise<ExternalTestResult> {
  const input = cleanExternal(raw)
  const errors = validateExternal(input, true)
  if (Object.keys(errors).length) return { ok: false, error: Object.values(errors)[0]! }
  return tryExternal(input)
}

/** Saves an external connection (password encrypted), then tests it and records the result. */
export async function addExternalDatabase(actor: Actor, raw: ExternalDatabaseInput): Promise<AddExternalResult> {
  const input = cleanExternal(raw)
  const fieldErrors = validateExternal(input)
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors }
  const prisma = getPrisma()
  if (input.projectId && !(await prisma.project.findUnique({ where: { id: input.projectId } }))) {
    return { ok: false, error: 'Project not found.', fieldErrors: { projectId: 'Project not found.' } }
  }
  const clash = await prisma.projectDatabase.findFirst({
    where: { kind: 'EXTERNAL', host: input.host, port: input.port, database: input.database }
  })
  if (clash) return { ok: false, error: `This database is already saved as "${clash.label}".` }

  // Only working details are saved (a saved connection cannot be edited yet, so a typo would be stuck).
  const test = await tryExternal(input)
  if (!test.ok) return { ok: false, error: `Not saved. ${test.error}` }
  const id = await prisma.$transaction(async (tx) => {
    const secret = await tx.secret.create({
      data: {
        scope: `database-external:${input.host}:${input.port}/${input.database}`,
        name: 'password',
        encryptedValue: new Uint8Array(encrypt(input.password))
      }
    })
    const row = await tx.projectDatabase.create({
      data: {
        label: input.label,
        kind: 'EXTERNAL',
        host: input.host,
        port: input.port,
        database: input.database,
        username: input.username,
        sslMode: input.sslMode,
        secretId: secret.id,
        projectId: input.projectId,
        createdById: actor.id,
        lastCheckedAt: new Date(),
        lastCheckOk: true,
        lastCheckMessage: test.message
      }
    })
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'database.externalAdded',
        targetType: 'ProjectDatabase',
        targetId: row.id,
        details: { label: input.label, host: input.host, port: input.port, database: input.database, username: input.username, sslMode: input.sslMode }
      }
    })
    return row.id
  })
  return { ok: true, id, test }
}

export async function listProjectsBrief(): Promise<Array<{ id: string; name: string }>> {
  return getPrisma().project.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
}
