import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import mysql from 'mysql2/promise'
import type { MariaInstallPlan, MariaStatus } from '../../shared/mariadb'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { readSecretFile, writeSecretFile } from '../core/secret-file'
import { getPrisma } from './client'

/**
 * MariaDB for projects that use MySQL (setup assistant step 4). Same rules as DDCC's PostgreSQL:
 *  - one fixed, official release; downloaded only after the administrator confirms; SHA-256 checked before use;
 *  - unpacked into DDCC's data folder (no Windows service, no installer, nothing outside DDCC's folder);
 *  - listens on 127.0.0.1 only, on its own port (54330, away from the usual 3306);
 *  - the administrator account has a random password stored encrypted (Windows DPAPI);
 *  - started and stopped together with DDCC.
 */

export const MARIADB = {
  version: '11.8.10',
  file: 'mariadb-11.8.10-winx64.zip',
  sha256: '05d04b46763ea3dc9111bfc82dc061e0a158c682a73d31ba34b13f2653c88d17',
  sizeMB: 95,
  // The official archive first; the download service (which sends to a nearby mirror) second.
  urls: [
    'https://archive.mariadb.org/mariadb-11.8.10/winx64-packages/mariadb-11.8.10-winx64.zip',
    'https://downloads.mariadb.org/rest-api/mariadb/11.8.10/mariadb-11.8.10-winx64.zip'
  ]
} as const

const LISTEN = '127.0.0.1'
const DEFAULT_PORT = 54330
const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'

const dir = (): string => join(paths.root, 'mariadb')
const serverDir = (): string => join(dir(), `server-${MARIADB.version}`)
const dataDir = (): string => join(dir(), 'data')
const iniFile = (): string => join(dir(), 'ddcc-mariadb.ini')
const configFile = (): string => join(paths.config, 'mariadb.json')
const secretFile = (): string => join(paths.config, 'mariadb.secret')
const logFile = (): string => join(paths.logs, 'mariadb.log')
const bin = (name: string): string => join(serverDir(), 'bin', `${name}.exe`)
const system32 = (exe: string): string => join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', exe)

let status: MariaStatus = { state: 'notInstalled', version: MARIADB.version, installed: false, port: null, listenAddress: null, percent: null, message: '', error: null }
let child: ChildProcess | null = null
let queue: Promise<unknown> = Promise.resolve()
const tokens = new Map<string, { actorId: string; expires: number }>()

let testSource: string | null = null
/** Test-only: use this local copy of the zip instead of downloading (its SHA-256 is still checked). */
export function setMariaTestSource(zip: string | null): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Only available in the smoke test.')
  testSource = zip
}

function isInstalled(): boolean {
  return existsSync(bin('mariadbd')) && existsSync(join(dataDir(), 'mysql')) && existsSync(secretFile())
}

export function mariaStatus(): MariaStatus {
  if (status.state === 'notInstalled' && isInstalled()) status = { ...status, state: 'stopped', installed: true }
  return { ...status, installed: isInstalled() }
}

function setStatus(change: Partial<MariaStatus>): void {
  status = { ...status, ...change }
}

function serialise<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task)
  queue = next.catch(() => undefined)
  return next
}

function readPort(): number {
  try {
    return Number(JSON.parse(readFileSync(configFile(), 'utf8')).port) || DEFAULT_PORT
  } catch {
    return DEFAULT_PORT
  }
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.listen(port, LISTEN, () => s.close(() => resolve(true)))
  })
}

async function choosePort(preferred: number): Promise<number> {
  for (let p = preferred; p < preferred + 50; p++) if (await portFree(p)) return p
  throw new Error('No free port found for MariaDB.')
}

/** A connection as DDCC's MariaDB administrator (root, 127.0.0.1 only). */
export async function mariaAdmin(database?: string): Promise<mysql.Connection> {
  const password = readSecretFile(secretFile())
  if (!password || !status.port) throw new Error('MariaDB is not running.')
  return mysql.createConnection({ host: LISTEN, port: status.port, user: 'root', password, database, connectTimeout: 10000, multipleStatements: false })
}

function audit(actor: Actor | null, action: string, details: Record<string, unknown>): Promise<unknown> {
  return getPrisma().auditLog.create({ data: { actorId: actor?.id ?? null, action, targetType: 'Database', targetId: 'mariadb', details: details as never } }).catch(() => undefined)
}

// ── Install ────────────────────────────────────────────────────────────────

/**
 * DDCC installs MariaDB from its official Windows download (fixed address and checksum). MariaDB publishes no
 * official Mac download, and the Linux one is a different package: there DDCC explains instead of guessing.
 */
const NOT_ON_THIS_SYSTEM =
  process.platform === 'darwin'
    ? 'DDCC installs MariaDB itself only on Windows. On a Mac, install it with Homebrew ("brew install mariadb", then "brew services start mariadb"), then add it in Databases as an existing database (host 127.0.0.1, port 3306).'
    : 'DDCC installs MariaDB itself only on Windows. On Linux, install it with your package manager (for example "sudo apt install mariadb-server"), then add it in Databases as an existing database (host 127.0.0.1, port 3306).'

export function mariaInstallPlan(actor: Actor): { ok: true; plan: MariaInstallPlan } | { ok: false; error: string } {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators install database servers.' }
  if (process.platform !== 'win32') return { ok: false, error: NOT_ON_THIS_SYSTEM }
  if (isInstalled()) return { ok: false, error: 'MariaDB is already installed.' }
  const confirmToken = randomBytes(18).toString('base64url')
  tokens.set(confirmToken, { actorId: actor.id, expires: Date.now() + 5 * 60 * 1000 })
  return { ok: true, plan: { version: MARIADB.version, url: MARIADB.urls[0], sha256: MARIADB.sha256, sizeMB: MARIADB.sizeMB, folder: dir(), confirmToken } }
}

async function sha256Of(file: string): Promise<string> {
  const h = createHash('sha256')
  await pipeline(createReadStream(file), h)
  return h.digest('hex')
}

async function download(target: string): Promise<void> {
  if (testSource) {
    copyFileSync(testSource, target)
    return
  }
  let lastError = ''
  for (const url of MARIADB.urls) {
    // A server that stops sending for 60 seconds is given up, and the next address is tried.
    const abort = new AbortController()
    let idle: NodeJS.Timeout | null = null
    const touch = (): void => {
      if (idle) clearTimeout(idle)
      idle = setTimeout(() => abort.abort(new Error('the server stopped sending data')), 60000)
    }
    try {
      touch()
      const res = await fetch(url, { redirect: 'follow', signal: abort.signal })
      if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`)
      if (!res.url.startsWith('https://')) throw new Error('the download was redirected to an unencrypted address')
      const total = Number(res.headers.get('content-length')) || MARIADB.sizeMB * 1024 * 1024
      let got = 0
      const counter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          got += chunk.length
          touch()
          setStatus({ percent: Math.min(99, Math.round((got / total) * 100)) })
          cb(null, chunk)
        }
      })
      await pipeline(Readable.fromWeb(res.body as never), counter, createWriteStream(target))
      return
    } catch (e) {
      lastError = `${url}: ${abort.signal.aborted ? 'the server stopped sending data' : (e as Error).message}`
    } finally {
      if (idle) clearTimeout(idle)
    }
  }
  throw new Error(`The download did not work (${lastError}). Check the internet connection and try again.`)
}

function run(file: string, args: string[], timeoutMs = 300000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}${stderr}`.trim() || (err?.message ?? '') }))
  })
}

async function doInstall(actor: Actor): Promise<void> {
  mkdirSync(dir(), { recursive: true })
  const zip = join(dir(), `${MARIADB.file}.part`)
  const unpack = join(dir(), 'unpack-tmp')
  try {
    setStatus({ state: 'downloading', percent: 0, message: `Downloading MariaDB ${MARIADB.version} from the official site…`, error: null })
    await download(zip)
    setStatus({ state: 'installing', percent: null, message: 'Checking the download (SHA-256)…' })
    const sum = await sha256Of(zip)
    if (sum !== MARIADB.sha256) throw new Error(`The download is not the official file (its SHA-256 fingerprint does not match), so it was deleted and not used.`)
    setStatus({ message: 'Unpacking…' })
    rmSync(unpack, { recursive: true, force: true })
    mkdirSync(unpack, { recursive: true })
    const tar = await run(system32('tar.exe'), ['-xf', zip, '-C', unpack])
    if (!tar.ok) throw new Error(`Unpacking failed: ${tar.out.slice(0, 300)}`)
    const inner = readdirSync(unpack).find((n) => existsSync(join(unpack, n, 'bin', 'mariadbd.exe')))
    if (!inner) throw new Error('The download does not contain the MariaDB server.')
    rmSync(serverDir(), { recursive: true, force: true })
    renameSync(join(unpack, inner), serverDir())
    rmSync(unpack, { recursive: true, force: true })
    rmSync(zip, { force: true })

    setStatus({ message: 'Preparing the database folder…' })
    if (existsSync(dataDir()) && readdirSync(dataDir()).length) throw new Error(`The MariaDB data folder already has files (${dataDir()}). DDCC does not overwrite it.`)
    const init = await run(bin('mariadb-install-db'), [`--datadir=${dataDir()}`, '--silent'])
    if (!init.ok || !existsSync(join(dataDir(), 'mysql'))) throw new Error(`Preparing the database folder failed: ${init.out.slice(0, 400)}`)
    // The administrator password is set right after the first start (never on a command line).
    const password = randomBytes(24).toString('base64url')
    writeSecretFile(`${secretFile()}.pending`, password)
    const port = await choosePort(DEFAULT_PORT)
    writeFileSync(configFile(), JSON.stringify({ port, version: MARIADB.version }, null, 2))
    await doStart(true)
    if (status.state !== 'running') throw new Error(status.error ?? 'MariaDB did not start.')
    await audit(actor, 'mariadb.installed', { version: MARIADB.version, port: status.port })
    setStatus({ message: `MariaDB ${MARIADB.version} is installed and running on this computer only.` })
  } catch (e) {
    rmSync(zip, { force: true })
    rmSync(unpack, { recursive: true, force: true })
    await audit(actor, 'mariadb.installFailed', { error: (e as Error).message.slice(0, 300) })
    setStatus({ state: isInstalled() ? 'stopped' : 'error', percent: null, message: '', error: (e as Error).message, installed: isInstalled() })
  }
}

export function startMariaInstall(actor: Actor, req: { confirmToken?: unknown } | undefined): { ok: true } | { ok: false; error: string } {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators install database servers.' }
  if (process.platform !== 'win32') return { ok: false, error: NOT_ON_THIS_SYSTEM }
  const t = tokens.get(String(req?.confirmToken ?? ''))
  if (!t || t.actorId !== actor.id || t.expires < Date.now()) return { ok: false, error: 'Open the install again and confirm (the confirmation is missing or expired).' }
  if (['downloading', 'installing', 'starting'].includes(status.state)) return { ok: false, error: 'MariaDB is already being installed.' }
  if (isInstalled()) return { ok: false, error: 'MariaDB is already installed.' }
  tokens.delete(String(req?.confirmToken))
  setStatus({ state: 'downloading', percent: 0, error: null, message: 'Starting…' })
  void serialise(() => doInstall(actor))
  return { ok: true }
}

// ── Start / stop ───────────────────────────────────────────────────────────

function writeIni(port: number): void {
  const fwd = (p: string): string => p.replace(/\\/g, '/')
  writeFileSync(
    iniFile(),
    [
      '[mysqld]',
      `datadir=${fwd(dataDir())}`,
      `port=${port}`,
      `bind-address=${LISTEN}`,
      'skip-name-resolve',
      'character-set-server=utf8mb4',
      'collation-server=utf8mb4_unicode_ci',
      `log-error=${fwd(logFile())}`,
      'local-infile=0',
      'innodb_buffer_pool_size=128M',
      ''
    ].join('\r\n')
  )
}

async function canConnect(port: number, password: string | null): Promise<boolean> {
  try {
    const c = await mysql.createConnection({ host: LISTEN, port, user: 'root', password: password ?? '', connectTimeout: 2000 })
    await c.end()
    return true
  } catch {
    return false
  }
}

async function doStart(firstStart = false): Promise<void> {
  if (!existsSync(bin('mariadbd')) || !existsSync(join(dataDir(), 'mysql'))) {
    setStatus({ state: 'notInstalled', installed: false })
    return
  }
  const password = readSecretFile(secretFile())
  let port = readPort()
  // Still running from before (e.g. DDCC closed unexpectedly): use it when our password works.
  if (!(await portFree(port)) && password && (await canConnect(port, password))) {
    setStatus({ state: 'running', port, listenAddress: LISTEN, error: null, installed: true })
    return
  }
  if (!(await portFree(port))) {
    port = await choosePort(port + 1)
    writeFileSync(configFile(), JSON.stringify({ port, version: MARIADB.version }, null, 2))
  }
  setStatus({ state: 'starting', port: null, error: null })
  writeIni(port)
  mkdirSync(paths.logs, { recursive: true })
  const proc = spawn(bin('mariadbd'), [`--defaults-file=${iniFile()}`], { windowsHide: true, stdio: 'ignore', detached: false })
  child = proc
  proc.on('exit', (code) => {
    if (child === proc) child = null
    if (status.state === 'running' || status.state === 'starting') setStatus({ state: 'error', port: null, listenAddress: null, error: `MariaDB stopped unexpectedly (code ${code}). See ${logFile()}.` })
  })
  const pending = readSecretFile(`${secretFile()}.pending`)
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 500))
    if (status.state === 'error') return
    if (firstStart && pending && (await canConnect(port, null))) {
      // First start: give root its password, remove anything that is not needed.
      const c = await mysql.createConnection({ host: LISTEN, port, user: 'root', password: '' })
      try {
        // root exists for 127.0.0.1, ::1, localhost and the computer's name: keep the local ones (with the password).
        const [rows] = await c.query<mysql.RowDataPacket[]>("SELECT Host FROM mysql.user WHERE User = 'root'")
        for (const r of rows) {
          const host = String(r['Host'])
          if (['127.0.0.1', '::1', 'localhost'].includes(host)) await c.query('ALTER USER ?@? IDENTIFIED BY ?', ['root', host, pending])
          else await c.query('DROP USER IF EXISTS ?@?', ['root', host])
        }
        await c.query("DROP USER IF EXISTS ''@'localhost'")
        await c.query('DROP DATABASE IF EXISTS test')
        await c.query('FLUSH PRIVILEGES')
      } finally {
        await c.end()
      }
      writeSecretFile(secretFile(), pending)
      rmSync(`${secretFile()}.pending`, { force: true })
    }
    if (await canConnect(port, readSecretFile(secretFile()))) {
      setStatus({ state: 'running', port, listenAddress: LISTEN, installed: true, error: null })
      return
    }
  }
  proc.kill()
  setStatus({ state: 'error', port: null, error: `MariaDB did not start within 60 seconds. See ${logFile()}.` })
}

async function doStop(): Promise<void> {
  if (status.state !== 'running' && !child) return
  setStatus({ state: 'stopping' })
  const proc = child
  try {
    const c = await mariaAdmin()
    await c.query('SHUTDOWN').catch(() => undefined)
    await c.end().catch(() => undefined)
  } catch {
    // not reachable: end the process below
  }
  for (let i = 0; i < 60 && proc && proc.exitCode === null; i++) await new Promise((r) => setTimeout(r, 500))
  if (proc && proc.exitCode === null) proc.kill()
  child = null
  setStatus({ state: 'stopped', port: null, listenAddress: null })
}

export const startMaria = (): Promise<void> => serialise(() => (isInstalled() ? doStart() : Promise.resolve()))
export const stopMaria = (): Promise<void> => serialise(doStop)

export async function mariaStartStop(actor: Actor, req: { start?: unknown } | undefined): Promise<{ ok: true; status: MariaStatus } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators start or stop database servers.' }
  if (!isInstalled()) return { ok: false, error: 'MariaDB is not installed.' }
  if (req?.start === true) await startMaria()
  else await stopMaria()
  await audit(actor, req?.start === true ? 'mariadb.started' : 'mariadb.stopped', {})
  return { ok: true, status: mariaStatus() }
}

/** Size of the installed server and data folders (for the Databases tab). */
export function mariaFolderInfo(): { serverDir: string; dataDir: string } {
  return { serverDir: serverDir(), dataDir: dataDir() }
}

