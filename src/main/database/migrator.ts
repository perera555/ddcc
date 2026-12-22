import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import pg from 'pg'

/**
 * Applies the SQL migrations in prisma/migrations/<name>/migration.sql, in name order.
 * - Each migration runs in its own transaction: it either fully applies or not at all.
 * - Applied migrations are recorded with a checksum. If an applied file later changes,
 *   DDCC stops and reports it instead of silently changing the schema.
 * - Migrations are only ever added, never edited or removed.
 */

export interface MigrationResult {
  applied: string[]
  alreadyApplied: number
}

export function migrationsDir(): string {
  // Packaged app: copied next to the app as an extra resource. Development: the repo folder.
  const packaged = join(process.resourcesPath ?? '', 'migrations')
  return app.isPackaged && existsSync(packaged) ? packaged : join(app.getAppPath(), 'prisma', 'migrations')
}

/** Names of the migration files shipped with this version of DDCC, in order. */
export function migrationNames(dir = migrationsDir()): string[] {
  return listMigrations(dir).map((m) => m.name)
}

function listMigrations(dir: string): { name: string; sql: string; checksum: string }[] {
  if (!existsSync(dir)) throw new Error(`Migrations folder not found: ${dir}`)
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'migration.sql')))
    .map((d) => d.name)
    .sort()
    .map((name) => {
      const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8')
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
    })
}

/**
 * Which shipped migrations are not yet applied, and how many are. `applied` 0 means a new, empty database
 * (nothing to protect yet).
 */
export async function pendingMigrations(config: pg.ClientConfig, dir = migrationsDir()): Promise<{ applied: number; pending: string[] }> {
  const names = listMigrations(dir).map((m) => m.name)
  const client = new pg.Client(config)
  await client.connect()
  try {
    const exists = (await client.query<{ t: string | null }>(`SELECT to_regclass('public."_ddcc_migrations"')::text AS t`)).rows[0]?.t
    if (!exists) return { applied: 0, pending: names }
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM "_ddcc_migrations"')).rows.map((r) => r.name))
    return { applied: done.size, pending: names.filter((n) => !done.has(n)) }
  } finally {
    await client.end()
  }
}

export async function runMigrations(config: pg.ClientConfig, dir = migrationsDir()): Promise<MigrationResult> {
  const migrations = listMigrations(dir)
  const client = new pg.Client(config)
  await client.connect()
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS "_ddcc_migrations" (
      name TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`)
    // Only one DDCC process may migrate at a time.
    await client.query('SELECT pg_advisory_lock(72417001)')

    const done = new Map(
      (await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM "_ddcc_migrations"')).rows.map(
        (r) => [r.name, r.checksum]
      )
    )

    const applied: string[] = []
    for (const m of migrations) {
      const previous = done.get(m.name)
      if (previous) {
        if (previous !== m.checksum) {
          throw new Error(`Migration ${m.name} was changed after it was applied. Refusing to continue.`)
        }
        continue
      }
      await client.query('BEGIN')
      try {
        await client.query(m.sql)
        await client.query('INSERT INTO "_ddcc_migrations" (name, checksum) VALUES ($1, $2)', [m.name, m.checksum])
        await client.query('COMMIT')
        applied.push(m.name)
      } catch (err) {
        await client.query('ROLLBACK')
        throw new Error(`Migration ${m.name} failed and was rolled back: ${(err as Error).message}`)
      }
    }
    return { applied, alreadyApplied: done.size }
  } finally {
    await client.query('SELECT pg_advisory_unlock(72417001)').catch(() => undefined)
    await client.end()
  }
}
