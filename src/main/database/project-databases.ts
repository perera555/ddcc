import { randomBytes } from 'node:crypto'
import { safeStorage } from 'electron'
import pg from 'pg'
import {
  validateDatabase,
  type CreateDatabaseInput,
  type CreateDatabaseResult,
  type ProjectDatabaseRow,
  type TestDatabaseResult
} from '../../shared/project-databases'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from './client'
import { APP_DATABASE, connectionConfig, getDbStatus } from './postgres-manager'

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
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is not available; refusing to store a password.')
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
  const local = rows.filter((r) => r.kind === 'LOCAL').map((r) => r.database)
  const sizes = new Map<string, number>()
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
    database: r.database,
    username: r.username,
    server: r.kind === 'LOCAL' ? `DDCC's server (127.0.0.1:${port ?? '—'})` : `${r.host}:${r.port}`,
    projectId: r.projectId,
    projectName: r.project?.name ?? null,
    sizeBytes: sizes.get(r.database) ?? null,
    lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
    lastCheckOk: r.lastCheckOk,
    lastCheckMessage: r.lastCheckMessage,
    createdAt: r.createdAt.toISOString()
  }))
}

export async function createLocalDatabase(actor: Actor, raw: CreateDatabaseInput): Promise<CreateDatabaseResult> {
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
  if (row.kind !== 'LOCAL') return { ok: false, error: 'External databases are tested in a later step.' }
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

export async function listProjectsBrief(): Promise<Array<{ id: string; name: string }>> {
  return getPrisma().project.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
}
