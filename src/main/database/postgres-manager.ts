import { app } from 'electron'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import pg from 'pg'
import type { DbStatus } from '../../shared/ipc'
import { paths } from '../core/paths'
import { readSecretFile, writeSecretFile } from '../core/secret-file'
import { disconnectPrisma } from './client'
import { pendingMigrations, runMigrations } from './migrator'

/** DDCC's own PostgreSQL server: bundled, local-only (127.0.0.1), password protected. */

const DB_USER = 'ddcc_admin'
export const APP_DATABASE = 'ddcc'
const LISTEN_ADDRESS = '127.0.0.1'
const DEFAULT_PORT = 54329 // away from the usual 5432 so it never clashes with another PostgreSQL

const passwordFile = (): string => join(paths.config, 'db.secret')
const configFile = (): string => join(paths.config, 'database.json')

const STOPPED: DbStatus = {
  state: 'stopped',
  port: null,
  version: null,
  listenAddress: null,
  schemaVersion: null,
  error: null
}
let status: DbStatus = { ...STOPPED }
let queue: Promise<unknown> = Promise.resolve()

export function getDbStatus(): DbStatus {
  return { ...status }
}

/** The bundled PostgreSQL package for this computer (only the matching one is installed). */
export function postgresPackage(platform: string = process.platform, arch: string = process.arch): string | null {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : platform === 'linux' ? 'linux' : null
  if (!os || (arch !== 'x64' && arch !== 'arm64') || (os === 'windows' && arch !== 'x64')) return null
  return `${os}-${arch}`
}

function binDir(): string {
  // In the installed app the binaries sit outside the asar archive (app.asar.unpacked).
  const base = app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked')
  const pkg = postgresPackage()
  if (!pkg) throw new Error(`DDCC has no bundled PostgreSQL for ${process.platform} (${process.arch}).`)
  return join(base, 'node_modules', '@embedded-postgres', pkg, 'native', 'bin')
}

function exe(name: string): string {
  return join(binDir(), process.platform === 'win32' ? `${name}.exe` : name)
}

/** Runs a PostgreSQL tool. stdio is ignored for pg_ctl start, because the server it launches would hold pipes open. */
function run(file: string, args: string[], captureOutput = true): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: true,
      stdio: captureOutput ? ['ignore', 'pipe', 'pipe'] : 'ignore'
    })
    let output = ''
    child.stdout?.on('data', (d: Buffer) => (output += d.toString()))
    child.stderr?.on('data', (d: Buffer) => (output += d.toString()))
    child.on('error', reject)
    child.on('exit', (code) => resolve({ code: code ?? -1, output }))
  })
}

function readConfig(): { port: number } {
  try {
    return JSON.parse(readFileSync(configFile(), 'utf8')) as { port: number }
  } catch {
    return { port: DEFAULT_PORT }
  }
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer()
    srv.once('error', () => resolve(false))
    srv.listen(port, LISTEN_ADDRESS, () => srv.close(() => resolve(true)))
  })
}

async function choosePort(preferred: number): Promise<number> {
  for (let port = preferred; port < preferred + 50; port++) {
    if (await isPortFree(port)) return port
  }
  throw new Error(`No free port found between ${preferred} and ${preferred + 49}`)
}

function isInitialised(): boolean {
  return existsSync(join(paths.postgresData, 'PG_VERSION'))
}

async function initialise(): Promise<void> {
  const password = randomBytes(24).toString('base64url')
  const pwFile = join(paths.config, `initdb-${process.pid}.tmp`)
  writeFileSync(pwFile, password, { mode: 0o600 })
  try {
    const { code, output } = await run(exe('initdb'), [
      '-D', paths.postgresData,
      '-U', DB_USER,
      `--pwfile=${pwFile}`,
      '--auth=scram-sha-256',
      '--encoding=UTF8',
      '--locale=C'
    ])
    if (code !== 0) throw new Error(`initdb failed (code ${code}): ${output.trim().slice(-500)}`)
  } finally {
    rmSync(pwFile, { force: true })
  }
  writeSecretFile(passwordFile(), password)
}

async function serverIsRunning(): Promise<boolean> {
  if (!isInitialised()) return false
  const { code } = await run(exe('pg_ctl'), ['status', '-D', paths.postgresData])
  return code === 0 // 3 = not running
}

/** Connection settings for DDCC's own code. Never sent to the UI. */
export function connectionConfig(database = APP_DATABASE): pg.ClientConfig {
  const password = readSecretFile(passwordFile())
  if (!password || !status.port) throw new Error('Database is not ready')
  return { host: LISTEN_ADDRESS, port: status.port, user: DB_USER, password, database }
}

async function query<T extends pg.QueryResultRow>(sql: string, database = 'postgres'): Promise<T[]> {
  const client = new pg.Client({ ...connectionConfig(database), connectionTimeoutMillis: 10000 })
  await client.connect()
  try {
    return (await client.query<T>(sql)).rows
  } finally {
    await client.end()
  }
}

/** Written just before a restore switches DDCC's database, removed right after (see ddcc-backup.ts). */
export const restoreMarkerFile = (): string => join(paths.config, 'restore-in-progress.json')

/**
 * If DDCC stopped in the middle of switching its database during a restore, put the previous database
 * back under its name before anything else (otherwise an empty database would be created).
 */
export async function recoverInterruptedRestore(): Promise<string | null> {
  if (!existsSync(restoreMarkerFile())) return null
  let note: string | null = null
  try {
    const m = JSON.parse(readFileSync(restoreMarkerFile(), 'utf8')) as { keptAs?: string }
    const names = new Set((await query<{ datname: string }>('SELECT datname FROM pg_database')).map((r) => r.datname))
    if (!names.has(APP_DATABASE) && m.keptAs && /^ddcc_before_\d{14}$/.test(m.keptAs) && names.has(m.keptAs)) {
      await query(`ALTER DATABASE ${pg.escapeIdentifier(m.keptAs)} RENAME TO ${pg.escapeIdentifier(APP_DATABASE)}`)
      await query(`ALTER DATABASE ${pg.escapeIdentifier(APP_DATABASE)} WITH ALLOW_CONNECTIONS true`)
      note = `An interrupted restore was undone: DDCC's previous data (${m.keptAs}) is back in place.`
      console.warn(`[backup] ${note}`)
    }
  } catch (err) {
    console.error('[backup] could not check an interrupted restore', err)
    return null
  }
  rmSync(restoreMarkerFile(), { force: true })
  return note
}

async function ensureAppDatabase(): Promise<void> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${APP_DATABASE}') AS exists`
  )
  if (!rows[0]?.exists) await query(`CREATE DATABASE ${APP_DATABASE}`)
}

/** Health check: a real query, not just "process exists". */
export async function checkDbHealth(): Promise<DbStatus> {
  try {
    const [row] = await query<{ version: string; listen: string }>(
      "SELECT current_setting('server_version') AS version, current_setting('listen_addresses') AS listen"
    )
    status = { ...status, state: 'running', version: row.version, listenAddress: row.listen, error: null }
  } catch (err) {
    status = { ...status, state: 'error', error: `Health check failed: ${(err as Error).message}` }
  }
  return getDbStatus()
}

async function doStart(): Promise<DbStatus> {
  try {
    if (!existsSync(exe('pg_ctl'))) throw new Error(`PostgreSQL files are missing at ${binDir()}. Use Repair.`)

    if (!isInitialised()) {
      status = { ...status, state: 'initialising', error: null }
      await initialise()
    }

    status = { ...status, state: 'starting', error: null }
    const port = (await serverIsRunning()) ? readConfig().port : await choosePort(readConfig().port)
    writeFileSync(configFile(), JSON.stringify({ port }, null, 2))
    status.port = port

    if (!(await serverIsRunning())) {
      const { code } = await run(
        exe('pg_ctl'),
        [
          'start', '-D', paths.postgresData, '-l', paths.postgresLog, '-w', '-t', '90',
          // Mac / Linux: no socket file in a system folder; DDCC connects only over 127.0.0.1.
          '-o', `-p ${port} -c listen_addresses=${LISTEN_ADDRESS}${process.platform === 'win32' ? '' : " -c unix_socket_directories=''"}`
        ],
        false
      )
      if (code !== 0) {
        const log = existsSync(paths.postgresLog) ? readFileSync(paths.postgresLog, 'utf8').slice(-800) : ''
        throw new Error(`PostgreSQL did not start (code ${code}). ${log}`)
      }
    }

    await recoverInterruptedRestore()
    await ensureAppDatabase()

    const result = await migrateWithSafetyBackup(connectionConfig())
    if (result.applied.length) console.log(`[db] applied migrations: ${result.applied.join(', ')}`)
    const [latest] = await query<{ name: string }>(
      'SELECT name FROM "_ddcc_migrations" ORDER BY name DESC LIMIT 1',
      APP_DATABASE
    )
    status.schemaVersion = latest?.name ?? null

    const health = await checkDbHealth()
    if (health.state === 'running') {
      try {
        await (await import('../backup/ddcc-backup')).recordSafetyBackups()
      } catch (err) {
        console.error('[backup] could not record the safety backup in the history', err)
      }
      // Record this computer (name, hardware, last seen). A failure here must not stop DDCC.
      try {
        await (await import('../computers/computers')).registerThisComputer()
        await (await import('../computers/sync')).refreshSync()
      } catch (err) {
        console.error('[computers] could not record this computer', err)
      }
    }
    return health
  } catch (err) {
    status = { ...status, state: 'error', error: (err as Error).message }
    console.error('[db] start failed', err)
    return getDbStatus()
  }
}

/**
 * Applies DDCC's database updates. When the database already holds data and updates are waiting, a
 * safety backup is made first; if it cannot be made, no update is applied (DDCC reports the error).
 */
export async function migrateWithSafetyBackup(config: pg.ClientConfig, dir?: string): Promise<{ applied: string[]; safetyBackup: string | null }> {
  const { applied, pending } = await pendingMigrations(config, dir)
  let safetyBackup: string | null = null
  if (applied > 0 && pending.length > 0) {
    try {
      safetyBackup = await (await import('../backup/ddcc-backup')).safetyBackupBeforeUpdate(config, pending)
    } catch (err) {
      throw new Error(`DDCC did not update its database because the safety backup before the update failed: ${(err as Error).message}`)
    }
  }
  const result = await runMigrations(config, dir)
  return { applied: result.applied, safetyBackup }
}

async function doStop(): Promise<DbStatus> {
  try {
    ;(await import('../computers/sync')).stopSync()
    await disconnectPrisma()
    if (await serverIsRunning()) {
      status = { ...status, state: 'stopping' }
      const { code, output } = await run(exe('pg_ctl'), ['stop', '-D', paths.postgresData, '-m', 'fast', '-w', '-t', '60'])
      if (code !== 0) throw new Error(`PostgreSQL did not stop (code ${code}): ${output.trim()}`)
    }
    status = { ...STOPPED }
  } catch (err) {
    status = { ...status, state: 'error', error: (err as Error).message }
  }
  return getDbStatus()
}

/** Start/stop are serialised so two requests can never race each other. */
function serialise(task: () => Promise<DbStatus>): Promise<DbStatus> {
  const next = queue.then(task, task)
  queue = next.catch(() => undefined)
  return next
}

export const startDatabase = (): Promise<DbStatus> => serialise(doStart)
export const stopDatabase = (): Promise<DbStatus> => serialise(doStop)
