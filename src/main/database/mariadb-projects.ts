import { randomBytes } from 'node:crypto'
import { safeStorage } from 'electron'
import mysql from 'mysql2/promise'
import { validateDatabase, type CreateDatabaseInput, type CreateDatabaseResult, type TestDatabaseResult } from '../../shared/project-databases'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from './client'
import { mariaAdmin, mariaStatus } from './mariadb-manager'
import { secureStorageReady, secureStorageName, secureStorageHelp } from '../core/secure-storage'

/**
 * Project databases on DDCC's MariaDB (for MySQL projects). Same rules as the PostgreSQL ones:
 * each database has its OWN login that can only use that database (connecting from this computer only);
 * the random password is stored encrypted and never sent to the screen; if creation fails halfway,
 * only what this call just created (still empty) is removed again. Nothing is ever dropped otherwise.
 */

const HOSTS = ['127.0.0.1', '::1']

function encrypt(value: string): Buffer {
  if (!secureStorageReady()) throw new Error(`${secureStorageName()} is not available; refusing to store a password.${secureStorageHelp()}`)
  return safeStorage.encryptString(value)
}

export async function createMariaDatabase(actor: Actor, raw: CreateDatabaseInput): Promise<CreateDatabaseResult> {
  const input: CreateDatabaseInput = { label: String(raw?.label ?? '').trim(), name: String(raw?.name ?? '').trim(), projectId: raw?.projectId ? String(raw.projectId) : null }
  const fieldErrors = validateDatabase(input)
  if (['mysql', 'sys', 'information_schema', 'performance_schema', 'test'].includes(input.name)) fieldErrors.name = 'This name is reserved. Choose another.'
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors }
  if (mariaStatus().state !== 'running') return { ok: false, error: 'MariaDB is not running. Install or start it on the Databases tab.' }
  const prisma = getPrisma()
  if (input.projectId && !(await prisma.project.findUnique({ where: { id: input.projectId } }))) return { ok: false, error: 'Project not found.', fieldErrors: { projectId: 'Project not found.' } }
  const user = `${input.name}_user`.slice(0, 80)
  const c = await mariaAdmin()
  let createdDb = false
  let createdUser = false
  try {
    const [dbs] = await c.query<mysql.RowDataPacket[]>('SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [input.name])
    const [users] = await c.query<mysql.RowDataPacket[]>('SELECT 1 FROM mysql.user WHERE User = ?', [user])
    if (dbs.length || users.length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors: { name: 'A database or login with this name already exists.' } }
    const password = randomBytes(24).toString('base64url')
    await c.query(`CREATE DATABASE ${mysql.escapeId(input.name)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
    createdDb = true
    for (const host of HOSTS) {
      await c.query('CREATE USER ?@? IDENTIFIED BY ? WITH MAX_USER_CONNECTIONS 20', [user, host, password])
      createdUser = true
      await c.query(`GRANT ALL PRIVILEGES ON ${mysql.escapeId(input.name)}.* TO ?@?`, [user, host])
    }
    const id = await prisma.$transaction(async (tx) => {
      const secret = await tx.secret.create({ data: { scope: `mariadb:${input.name}`, name: 'password', encryptedValue: new Uint8Array(encrypt(password)) } })
      const row = await tx.projectDatabase.create({
        data: { label: input.label, kind: 'LOCAL', engine: 'mariadb', database: input.name, username: user, secretId: secret.id, projectId: input.projectId, createdById: actor.id }
      })
      await tx.auditLog.create({
        data: { actorId: actor.id, action: 'database.created', targetType: 'ProjectDatabase', targetId: row.id, details: { label: input.label, database: input.name, username: user, projectId: input.projectId, engine: 'mariadb' } }
      })
      return row.id
    })
    return { ok: true, id }
  } catch (err) {
    if (createdDb) await c.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(input.name)}`).catch(() => undefined)
    if (createdUser) for (const host of HOSTS) await c.query('DROP USER IF EXISTS ?@?', [user, host]).catch(() => undefined)
    console.error('[mariadb] create failed', err)
    return { ok: false, error: 'The database could not be created. Nothing was left behind.' }
  } finally {
    await c.end().catch(() => undefined)
  }
}

/** Signs in with the project's own login; checks it sees its own database and nothing else. */
export async function testMariaDatabase(row: { id: string; database: string; username: string; secret: { encryptedValue: Uint8Array } }): Promise<TestDatabaseResult> {
  const st = mariaStatus()
  if (st.state !== 'running' || !st.port) return { ok: false, error: 'MariaDB is not running.' }
  const password = safeStorage.decryptString(Buffer.from(row.secret.encryptedValue))
  let ok = false
  let message: string
  try {
    const c = await mysql.createConnection({ host: '127.0.0.1', port: st.port, user: row.username, password, database: row.database, connectTimeout: 5000 })
    const [dbs] = await c.query<mysql.RowDataPacket[]>('SHOW DATABASES')
    await c.end()
    const others = dbs.map((d) => String(d['Database'])).filter((d) => d !== row.database && d !== 'information_schema')
    if (others.length) message = `Signed in, but this login can also see: ${others.join(', ')}. That should not be possible.`
    else {
      ok = true
      message = `Signed in as ${row.username} to ${row.database} (MariaDB). It cannot see other databases.`
    }
  } catch (err) {
    message = `Could not sign in: ${err instanceof Error ? err.message : 'unknown error'}`
  }
  await getPrisma().projectDatabase.update({ where: { id: row.id }, data: { lastCheckedAt: new Date(), lastCheckOk: ok, lastCheckMessage: message } })
  return ok ? { ok: true, message } : { ok: false, error: message }
}

/** Sizes of DDCC's MariaDB databases (bytes), when it runs. */
export async function mariaSizes(names: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!names.length || mariaStatus().state !== 'running') return out
  const c = await mariaAdmin().catch(() => null)
  if (!c) return out
  try {
    const [rows] = await c.query<mysql.RowDataPacket[]>('SELECT table_schema AS name, SUM(data_length + index_length) AS size FROM information_schema.TABLES WHERE table_schema IN (?) GROUP BY table_schema', [names])
    for (const r of rows) out.set(String(r['name']), Number(r['size']))
    for (const n of names) if (!out.has(n)) out.set(n, 0)
  } finally {
    await c.end().catch(() => undefined)
  }
  return out
}
