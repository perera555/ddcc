import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { safeStorage } from 'electron'
import pg from 'pg'
import type { DataLoadInput, DataLoadResult, DataPreview, DataPreviewTable, DataSource, DataSourcesView, DataTarget } from '../../shared/projects'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { getDbStatus } from '../database/postgres-manager'
import { copyAsInserts, readSqlScript, type SqlItem } from './sql-script'

/**
 * Loading a project's own data into its database (Phase 4 step 4).
 *
 *  - Only files the project scan found (or Prisma migrations of its apps) can be chosen; the screen
 *    sends an id, never a path. Files are read only; nothing in the project is changed.
 *  - Preview first: what the file creates, fills, changes or removes, what is skipped and what blocks it.
 *  - Loading needs an administrator, a ticked confirmation and the very file that was previewed (SHA-256).
 *  - It runs as the project's OWN database login (cannot create logins or databases, cannot read server
 *    files or reach DDCC's data), in ONE transaction: if any statement fails, nothing is changed.
 *  - psql backslash commands are never run. Seed scripts (project code) are not run here.
 */

const MAX_BYTES = 100 * 1024 * 1024
const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'

interface ProjectRef {
  id: string
  name: string
  ownerId: string
  rootPath: string | null
  analysis: unknown
  apps: Array<{ id: string; name: string; path: string; role: string }>
}

async function loadProject(actor: Actor, id: unknown): Promise<ProjectRef | null> {
  if (typeof id !== 'string' || !id) return null
  const p = await getPrisma().project.findUnique({ where: { id }, include: { apps: { select: { id: true, name: true, path: true, role: true }, orderBy: { startOrder: 'asc' } } } })
  if (!p || (!isAdmin(actor) && p.ownerId !== actor.id)) return null
  return p
}

/** Resolves a path written relative to a folder, refusing anything that ends up outside it (.., links). */
function inside(base: string, rel: string): string | null {
  const full = resolve(base, ...rel.split('/').filter(Boolean))
  if (!(full + sep).toLowerCase().startsWith(resolve(base).toLowerCase() + sep)) return null
  try {
    const real = realpathSync(full)
    const realBase = realpathSync(base)
    if (!(real + sep).toLowerCase().startsWith(realBase.toLowerCase() + sep)) return null
    return real
  } catch {
    return null
  }
}

interface ResolvedSource extends DataSource {
  /** SQL files in loading order (one for a file; one per pending-or-not migration for Prisma). */
  files: Array<{ path: string; name: string }>
}

/** Every data source of the project, resolved on this computer. */
function resolveSources(p: ProjectRef): ResolvedSource[] {
  const a = (p.analysis ?? {}) as { dataFiles?: string[]; layout?: string; parts?: Array<{ role: string; path: string }> }
  const out: ResolvedSource[] = []
  const baseFor = (rel: string): { base: string; rest: string } | null => {
    if (a.layout === 'parts') {
      const [first, ...rest] = rel.split('/')
      const part = a.parts?.find((x) => x.role.toLowerCase() === first)
      return part ? { base: part.path, rest: rest.join('/') } : null
    }
    return p.rootPath ? { base: p.rootPath, rest: rel } : null
  }
  const addFile = (id: string, label: string, full: string): void => {
    const ext = extname(full).toLowerCase()
    let size: number | null = null
    try {
      size = statSync(full).size
    } catch {
      // Gone since the scan.
    }
    const head = size ? readHead(full) : ''
    const reason =
      size === null
        ? 'The file is no longer there. Read the project again.'
        : ext === '.sqlite' || ext === '.db'
          ? 'A SQLite file: the project uses it directly, no loading needed.'
          : head.startsWith('PGDMP')
            ? 'A pg_dump file in custom format. Save it as plain SQL (pg_dump --format=plain) to load it here.'
            : ['.js', '.ts', '.mjs', '.cjs', '.py'].includes(ext)
              ? "A seed script runs the project's own code. DDCC runs project code only with local hosting (Phase 6)."
              : ext === '.bak'
                ? 'A backup file of unknown type.'
                : size > MAX_BYTES
                  ? 'Larger than 100 MB: too big to load here.'
                  : null
    out.push({ id, label, kind: reason ? 'other' : 'sql', loadable: !reason, reason, size, files: reason ? [] : [{ path: full, name: label }] })
  }
  for (const rel of a.dataFiles ?? []) {
    const b = baseFor(rel)
    if (!b) continue
    if (rel.endsWith('/')) {
      const dir = inside(b.base, b.rest)
      if (!dir) continue
      let names: string[] = []
      try {
        names = readdirSync(dir).sort()
      } catch {
        continue
      }
      const listed = names.filter((n) => /\.(sql|js|ts|py|json)$/i.test(n)).slice(0, 25)
      if (!listed.length) out.push({ id: `file:${rel}`, label: rel, kind: 'other', loadable: false, reason: 'No files DDCC can load in this folder.', size: null, files: [] })
      for (const n of listed) {
        const full = inside(dir, n)
        if (full && /\.json$/i.test(n)) out.push({ id: `file:${rel}${n}`, label: `${rel}${n}`, kind: 'other', loadable: false, reason: "Fixture data for the project's own tools; not SQL.", size: null, files: [] })
        else if (full) addFile(`file:${rel}${n}`, `${rel}${n}`, full)
      }
      continue
    }
    const full = inside(b.base, b.rest)
    if (full) addFile(`file:${rel}`, rel, full)
    else out.push({ id: `file:${rel}`, label: rel, kind: 'other', loadable: false, reason: 'The file is no longer there. Read the project again.', size: null, files: [] })
  }
  for (const app of p.apps) {
    const dir = join(app.path, 'prisma', 'migrations')
    if (!existsSync(dir)) continue
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'migration.sql')))
      .map((d) => d.name)
      .sort()
      .map((name) => ({ path: join(dir, name, 'migration.sql'), name }))
    if (!files.length) continue
    const size = files.reduce((n, f) => n + statSync(f.path).size, 0)
    out.push({ id: `prisma:${app.id}`, label: `${app.name}: Prisma migrations (${files.length})`, kind: 'prisma', loadable: true, reason: null, size, files })
  }
  return out
}

function readHead(path: string): string {
  try {
    const fd = openSync(path, 'r')
    try {
      const buf = Buffer.alloc(8)
      const n = readSync(fd, buf, 0, 8, 0)
      return buf.subarray(0, n).toString('latin1')
    } finally {
      closeSync(fd)
    }
  } catch {
    return ''
  }
}

async function targets(projectId: string): Promise<DataTarget[]> {
  const rows = await getPrisma().projectDatabase.findMany({ where: { projectId, kind: 'LOCAL', engine: 'postgresql' }, orderBy: { createdAt: 'asc' } })
  return rows.map((r) => ({ id: r.id, label: r.label, database: r.database }))
}

export async function dataSources(actor: Actor, req: { projectId?: unknown } | undefined): Promise<DataSourcesView | null> {
  const p = await loadProject(actor, req?.projectId)
  if (!p) return null
  const logs = await getPrisma().auditLog.findMany({
    where: { action: { in: ['project.dataLoaded', 'project.dataLoadFailed'] }, targetType: 'Project', targetId: p.id },
    orderBy: { createdAt: 'desc' },
    take: 10,
    include: { actor: { select: { fullName: true } } }
  })
  return {
    sources: resolveSources(p).map(({ files: _f, ...s }) => s),
    databases: await targets(p.id),
    canLoad: isAdmin(actor),
    history: logs.map((l) => {
      const d = (l.details ?? {}) as Record<string, unknown>
      return {
        at: l.createdAt.toISOString(),
        by: l.actor?.fullName ?? '—',
        source: String(d['source'] ?? ''),
        database: String(d['database'] ?? ''),
        ok: l.action === 'project.dataLoaded',
        summary: String(d['summary'] ?? d['error'] ?? '')
      }
    })
  }
}

/** Connects with the project's own login to its database on DDCC's PostgreSQL. */
async function projectClient(databaseId: string, projectId: string): Promise<{ client: pg.Client; name: string; id: string } | { error: string }> {
  const row = await getPrisma().projectDatabase.findUnique({ where: { id: databaseId }, include: { secret: true } })
  if (!row || row.projectId !== projectId || row.kind !== 'LOCAL' || row.engine !== 'postgresql') return { error: "Choose one of this project's databases on DDCC's PostgreSQL." }
  const status = getDbStatus()
  if (status.state !== 'running' || !status.port) return { error: 'The database is not running.' }
  const client = new pg.Client({
    host: '127.0.0.1',
    port: status.port,
    user: row.username,
    password: safeStorage.decryptString(Buffer.from(row.secret.encryptedValue)),
    database: row.database,
    connectionTimeoutMillis: 8000,
    application_name: 'DDCC data load'
  })
  try {
    await client.connect()
  } catch (err) {
    return { error: `Could not sign in to ${row.database}: ${(err as Error).message}` }
  }
  return { client, name: row.database, id: row.id }
}

interface Prepared {
  source: ResolvedSource
  sha256: string
  size: number
  /** Per file: its items (and for Prisma its checksum). */
  files: Array<{ name: string; checksum: string; items: SqlItem[] }>
  fileProblems: string[]
}

function prepare(source: ResolvedSource): Prepared | { error: string } {
  const hash = createHash('sha256')
  let size = 0
  const files: Prepared['files'] = []
  const fileProblems: string[] = []
  for (const f of source.files) {
    let buf: Buffer
    try {
      buf = readFileSync(f.path)
    } catch {
      return { error: `${f.name} could not be read.` }
    }
    size += buf.length
    if (size > MAX_BYTES) return { error: 'Larger than 100 MB: too big to load here.' }
    hash.update(`${f.name}\n`).update(buf)
    const text = buf.toString('utf8')
    if (text.includes('\u0000')) return { error: `${f.name} is not a text file.` }
    const script = readSqlScript(text)
    fileProblems.push(...script.fileProblems)
    files.push({ name: f.name, checksum: createHash('sha256').update(buf).digest('hex'), items: script.items })
  }
  return { source, sha256: hash.digest('hex'), size, files, fileProblems: [...new Set(fileProblems)] }
}

async function findSource(actor: Actor, projectId: unknown, sourceId: unknown): Promise<{ p: ProjectRef; source: ResolvedSource } | { error: string }> {
  const p = await loadProject(actor, projectId)
  if (!p) return { error: 'Project not found.' }
  const source = resolveSources(p).find((s) => s.id === sourceId)
  if (!source) return { error: 'That data source is not part of this project (read the project again).' }
  if (!source.loadable) return { error: source.reason ?? 'This file cannot be loaded here.' }
  return { p, source }
}

async function appliedMigrations(c: pg.Client): Promise<Map<string, string> | null> {
  const has = await c.query<{ t: string | null }>(`SELECT to_regclass('public._prisma_migrations')::text AS t`)
  if (!has.rows[0]?.t) return null
  const r = await c.query<{ migration_name: string; checksum: string }>('SELECT migration_name, checksum FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')
  return new Map(r.rows.map((x) => [x.migration_name, x.checksum]))
}

export async function dataPreview(actor: Actor, req: { projectId?: unknown; sourceId?: unknown; databaseId?: unknown } | undefined): Promise<DataPreview> {
  const found = await findSource(actor, req?.projectId, req?.sourceId)
  if ('error' in found) return { ok: false, error: found.error }
  const prep = prepare(found.source)
  if ('error' in prep) return { ok: false, error: prep.error }

  let database: { id: string; name: string; tables: number } | null = null
  let migrationState: Map<string, string> | null = null
  if (typeof req?.databaseId === 'string' && req.databaseId) {
    const conn = await projectClient(req.databaseId, found.p.id)
    if ('error' in conn) return { ok: false, error: conn.error }
    try {
      const t = await conn.client.query<{ n: string }>(`SELECT count(*)::text AS n FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') AND tablename <> '_prisma_migrations'`)
      database = { id: conn.id, name: conn.name, tables: Number(t.rows[0]?.n ?? 0) }
      if (found.source.kind === 'prisma') migrationState = await appliedMigrations(conn.client)
    } finally {
      await conn.client.end().catch(() => undefined)
    }
  }

  const migrations =
    found.source.kind === 'prisma'
      ? prep.files.map((f) => {
          const done = migrationState?.get(f.name)
          return { name: f.name, state: done === undefined ? ('pending' as const) : done === f.checksum ? ('applied' as const) : ('changed' as const) }
        })
      : null
  const run = found.source.kind === 'prisma' ? prep.files.filter((f) => migrations!.find((m) => m.name === f.name)!.state === 'pending') : prep.files
  const items = run.flatMap((f) => f.items)
  const counts: Record<string, number> = {}
  const tables = new Map<string, DataPreviewTable>()
  const touch = (name: string, action: string, rows = 0): void => {
    const key = name.replace(/"/g, '')
    const t = tables.get(key) ?? { name: key, actions: [], rows: 0 }
    if (!t.actions.includes(action)) t.actions.push(action)
    t.rows += rows
    tables.set(key, t)
  }
  for (const x of items) {
    counts[x.kind] = (counts[x.kind] ?? 0) + 1
    const target = x.target?.replace(/^table /, '') ?? null
    if (x.kind === 'copy') touch(x.copy!.table, 'rows added', x.copy!.rows.length)
    else if (x.kind === 'insert' && target) touch(target, 'rows added', (x.text.match(/\)\s*,\s*\(/g)?.length ?? 0) + 1)
    else if (x.kind === 'create' && x.target?.startsWith('table ')) touch(target!, 'created')
    else if (x.kind === 'alter' && x.target?.startsWith('table ')) touch(target!, 'changed')
    else if (x.kind === 'update' && target) touch(target, 'rows changed')
    else if (x.kind === 'delete' && target) touch(target, 'rows removed')
    else if (x.kind === 'truncate' && target) touch(target, 'emptied')
    else if (x.kind === 'drop' && x.target?.startsWith('table ')) touch(target!, 'REMOVED')
  }
  const short = (t: string): string => (t.length > 160 ? `${t.slice(0, 160)}…` : t).replace(/\s+/g, ' ')
  const warnings: string[] = [...prep.fileProblems]
  const destructive = (counts['drop'] ?? 0) + (counts['truncate'] ?? 0) + (counts['delete'] ?? 0)
  if (destructive) warnings.push(`It removes things: ${counts['drop'] ?? 0} DROP, ${counts['truncate'] ?? 0} TRUNCATE, ${counts['delete'] ?? 0} DELETE statement(s). Check the tables marked below.`)
  if (counts['update']) warnings.push(`${counts['update']} UPDATE statement(s) change existing rows.`)
  if (database && database.tables > 0 && found.source.kind !== 'prisma') warnings.push(`${database.name} already has ${database.tables} table(s). Loading may clash with them (then nothing is changed) or add to them.`)
  if (migrations?.some((m) => m.state === 'changed')) warnings.push('Some migrations were changed after they were applied to this database. They are not run again; check them with the project.')
  if (found.source.kind === 'prisma' && migrationState === null && database && database.tables > 0) warnings.push('This database has tables but no record of Prisma migrations. Running them may clash with what is there.')
  if (found.source.kind === 'prisma' && migrations && !migrations.some((m) => m.state === 'pending') && database) warnings.push('Every migration is already applied. Nothing to do.')
  const blocked = items.filter((x) => x.kind === 'blocked').map((x) => ({ line: x.line, text: short(x.text), why: x.why ?? '' }))
  return {
    ok: true,
    sourceId: found.source.id,
    label: found.source.label,
    sha256: prep.sha256,
    size: prep.size,
    statements: items.length,
    counts,
    tables: [...tables.values()].slice(0, 200),
    skipped: items.filter((x) => x.kind === 'skip').slice(0, 100).map((x) => ({ line: x.line, text: short(x.text), why: x.why ?? '' })),
    blocked,
    warnings,
    migrations,
    database,
    canLoad: isAdmin(actor) && !!database && !blocked.length && !prep.fileProblems.length && run.length > 0 && items.length > 0
  }
}

export async function dataLoad(actor: Actor, req: DataLoadInput | undefined): Promise<DataLoadResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators load data into databases.' }
  if (req?.confirm !== true) return { ok: false, error: 'Tick the box to confirm you approve loading this data.' }
  const found = await findSource(actor, req?.projectId, req?.sourceId)
  if ('error' in found) return { ok: false, error: found.error }
  const prep = prepare(found.source)
  if ('error' in prep) return { ok: false, error: prep.error }
  if (prep.sha256 !== req.sha256) return { ok: false, error: 'The file changed after the preview. Preview it again before loading.' }
  if (prep.fileProblems.length) return { ok: false, error: prep.fileProblems[0]! }
  const blocked = prep.files.flatMap((f) => f.items).find((x) => x.kind === 'blocked')
  if (blocked) return { ok: false, error: `Line ${blocked.line} is not allowed: ${blocked.why}`, line: blocked.line }

  const conn = await projectClient(String(req.databaseId ?? ''), found.p.id)
  if ('error' in conn) return { ok: false, error: conn.error }
  const c = conn.client
  const started = Date.now()
  let statements = 0
  let rows = 0
  let skipped = 0
  let migrations = 0
  let current: { line: number; file: string } | null = null
  const audit = (ok: boolean, details: Record<string, unknown>): Promise<unknown> =>
    getPrisma().auditLog.create({
      data: { actorId: actor.id, action: ok ? 'project.dataLoaded' : 'project.dataLoadFailed', targetType: 'Project', targetId: found.p.id, details: { source: found.source.label, database: conn.name, sha256: prep.sha256, ...details } as never }
    })
  try {
    await c.query('BEGIN')
    await c.query(`SET LOCAL statement_timeout = '10min'`)
    let files = prep.files
    if (found.source.kind === 'prisma') {
      const done = await appliedMigrations(c)
      files = files.filter((f) => !done?.has(f.name))
      if (!files.length) {
        await c.query('ROLLBACK')
        return { ok: false, error: 'Every migration is already applied. Nothing to do.' }
      }
      await c.query(
        `CREATE TABLE IF NOT EXISTS public."_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ, "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`
      )
    }
    for (const f of files) {
      const startedAt = new Date()
      for (const x of f.items) {
        current = { line: x.line, file: f.name }
        if (x.kind === 'skip') {
          skipped++
          continue
        }
        if (x.kind === 'copy') {
          for (const sql of copyAsInserts(x.copy!, pg.escapeLiteral)) await c.query(sql)
          rows += x.copy!.rows.length
          statements++
          continue
        }
        const r = await c.query(x.text)
        statements++
        if (x.kind === 'insert') rows += (r as pg.QueryResult).rowCount ?? 0
      }
      if (found.source.kind === 'prisma') {
        await c.query('INSERT INTO public."_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES ($1, $2, now(), $3, $4, 1)', [randomUUID(), f.checksum, f.name, startedAt])
        migrations++
      }
    }
    current = null
    await c.query('COMMIT')
    const ms = Date.now() - started
    const summary = found.source.kind === 'prisma' ? `${migrations} migration(s) applied` : `${statements} statement(s), ${rows} row(s), ${skipped} skipped`
    await audit(true, { statements, rows, skipped, migrations, ms, summary })
    return { ok: true, statements, rows, skipped, migrations, ms }
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined)
    const e = err as { message?: string; position?: string }
    const where = current ? `${prep.files.length > 1 ? `${current.file}, ` : ''}line ${current.line}` : 'preparing'
    const error = `Stopped at ${where}: ${String(e.message ?? 'unknown error').slice(0, 300)}. Nothing was changed in ${conn.name}.`
    await audit(false, { error, line: current?.line ?? null })
    return { ok: false, error, ...(current ? { line: current.line } : {}) }
  } finally {
    await c.end().catch(() => undefined)
  }
}
