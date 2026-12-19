import { statfs } from 'node:fs/promises'
import type { DatabaseCentre, DatabaseCentreResult, HealthCheck } from '../../shared/databases'
import { formatBytes } from '../../shared/overview'
import { paths } from '../core/paths'
import { getPrisma } from './client'
import { migrationNames } from './migrator'
import { APP_DATABASE, getDbStatus } from './postgres-manager'

/**
 * Read-only inspection of the bundled PostgreSQL. Only SELECT statements on system views;
 * no settings, data or schemas are changed here. Passwords are never read or returned.
 */

type Row = Record<string, unknown>
const num = (v: unknown): number => Number(v ?? 0)

export async function inspectDatabases(): Promise<DatabaseCentreResult> {
  const db = getDbStatus()
  if (db.state !== 'running') return { ok: false, error: `The database is ${db.state}.` }
  const prisma = getPrisma()
  const q = <T extends Row>(sql: TemplateStringsArray): Promise<T[]> => prisma.$queryRaw<T[]>(sql)

  const t0 = performance.now()
  await q`SELECT 1`
  const latencyMs = performance.now() - t0

  const [server] = await q<{ version: string; listen: string; port: string; started: Date | null; max: string; active: bigint }>`
    SELECT current_setting('server_version') AS version,
           current_setting('listen_addresses') AS listen,
           current_setting('port') AS port,
           pg_postmaster_start_time() AS started,
           current_setting('max_connections') AS max,
           (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend') AS active`
  const databases = await q<{ name: string; owner: string; size: bigint; conns: bigint; allow: boolean }>`
    SELECT d.datname AS name, pg_get_userbyid(d.datdba) AS owner, pg_database_size(d.datname) AS size,
           (SELECT count(*) FROM pg_stat_activity a WHERE a.datname = d.datname) AS conns, d.datallowconn AS allow
    FROM pg_database d WHERE NOT d.datistemplate ORDER BY d.datname`
  const tables = await q<{ name: string; rows: bigint; size: bigint }>`
    SELECT c.relname AS name, GREATEST(c.reltuples, 0)::bigint AS rows, pg_total_relation_size(c.oid) AS size
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname`
  const migrations = await q<{ name: string; applied_at: Date }>`SELECT name, applied_at FROM "_ddcc_migrations" ORDER BY name`
  const [cache] = await q<{ hit: bigint | null; read: bigint | null }>`
    SELECT sum(blks_hit) AS hit, sum(blks_read) AS read FROM pg_stat_database`
  const [slow] = await q<{ n: bigint }>`
    SELECT count(*) AS n FROM pg_stat_activity
    WHERE state = 'active' AND backend_type = 'client backend' AND now() - query_start > interval '5 minutes'`
  let trustRules: number | null = null
  try {
    const [r] = await q<{ n: bigint }>`SELECT count(*) AS n FROM pg_hba_file_rules WHERE auth_method = 'trust'`
    trustRules = num(r?.n)
  } catch {
    // view needs superuser rights; reported as unknown
  }

  const shipped = migrationNames()
  const applied = new Set(migrations.map((m) => m.name))
  const pendingMigrations = shipped.filter((m) => !applied.has(m))

  let disk: { free: number; total: number } | null = null
  try {
    const s = await statfs(paths.postgresData)
    disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }
  } catch {
    // unsupported
  }

  const max = num(server?.max)
  const active = num(server?.active)
  const hits = num(cache?.hit)
  const reads = num(cache?.read)
  const ratio = hits + reads > 0 ? hits / (hits + reads) : null

  const health: HealthCheck[] = [
    {
      key: 'responds',
      label: 'Responds',
      state: latencyMs < 250 ? 'pass' : 'warn',
      detail: `Answered a test query in ${latencyMs.toFixed(0)} ms.`
    },
    {
      key: 'local-only',
      label: 'This computer only',
      state: server?.listen === '127.0.0.1' ? 'pass' : 'fail',
      detail: server?.listen === '127.0.0.1' ? 'Listens on 127.0.0.1: other computers cannot connect.' : `Listens on "${server?.listen}": reachable from the network.`
    },
    {
      key: 'passwords',
      label: 'Password required',
      state: trustRules === null ? 'warn' : trustRules === 0 ? 'pass' : 'fail',
      detail:
        trustRules === null
          ? 'Could not read the access rules.'
          : trustRules === 0
            ? 'Every connection needs a password (SCRAM-SHA-256).'
            : `${trustRules} access rule(s) allow connecting without a password.`
    },
    {
      key: 'connections',
      label: 'Connections',
      state: max && active / max > 0.8 ? 'warn' : 'pass',
      detail: `${active} of ${max} in use.`
    },
    {
      key: 'schema',
      label: 'Structure up to date',
      state: pendingMigrations.length ? 'fail' : 'pass',
      detail: pendingMigrations.length
        ? `${pendingMigrations.length} update(s) not applied: ${pendingMigrations.join(', ')}. Restart DDCC to apply them.`
        : `All ${shipped.length} structure updates applied (latest ${shipped.at(-1) ?? '—'}).`
    },
    {
      key: 'cache',
      label: 'Memory cache',
      state: ratio === null || reads < 1000 || ratio >= 0.9 ? 'pass' : 'warn',
      detail: ratio === null ? 'No reads yet.' : `${(ratio * 100).toFixed(1)}% of reads served from memory.`
    },
    {
      key: 'slow',
      label: 'Long-running queries',
      state: num(slow?.n) ? 'warn' : 'pass',
      detail: num(slow?.n) ? `${num(slow?.n)} query(ies) running for over 5 minutes.` : 'None running for over 5 minutes.'
    },
    {
      key: 'disk',
      label: 'Disk space',
      state: !disk ? 'warn' : disk.free < 1024 ** 3 ? 'fail' : disk.free < 5 * 1024 ** 3 ? 'warn' : 'pass',
      detail: disk ? `${formatBytes(disk.free)} free of ${formatBytes(disk.total)} on the database drive.` : 'Could not read disk space.'
    }
  ]

  const centre: DatabaseCentre = {
    checkedAt: new Date().toISOString(),
    server: {
      version: server?.version ?? db.version ?? '?',
      listen: server?.listen ?? '?',
      port: num(server?.port),
      startedAt: server?.started ? new Date(server.started).toISOString() : null,
      maxConnections: max,
      activeConnections: active,
      dataFolder: paths.postgresData
    },
    health,
    databases: databases.map((d) => ({
      name: d.name,
      owner: d.owner,
      sizeBytes: num(d.size),
      connections: num(d.conns),
      system: d.name === APP_DATABASE || d.name === 'postgres',
      acceptsConnections: d.allow
    })),
    tables: tables.map((t) => ({ name: t.name, rows: num(t.rows), sizeBytes: num(t.size) })),
    migrations: migrations.map((m) => ({ name: m.name, appliedAt: new Date(m.applied_at).toISOString() })),
    pendingMigrations
  }
  return { ok: true, centre }
}
