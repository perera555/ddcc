import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { extname, join } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import type { RunningApp, RunStatus } from '../../shared/runner'
import type { Actor } from '../auth/auth-service'
import { findOnPath } from '../core/safe-exec'
import { getPrisma } from '../database/client'

/**
 * Local hosting (Phase 6 step 1): runs a project's app on this computer.
 *  - Only the start script the administrator approved, through the app's package manager ("npm run dev"):
 *    the command line is built from the approval, never from typed text. Just before starting, the app's
 *    package.json is read again; if the script changed since the approval, DDCC refuses.
 *  - Local only by default: PORT, HOST and HOSTNAME tell the app to listen on 127.0.0.1. Many frameworks
 *    follow these; some do not, so after starting DDCC looks at what the port really listens on and says
 *    so when other devices could reach it.
 *  - Stop ends the app and every program it started (Windows process tree).
 *  - Output is kept in memory (last 1000 lines), with passwords in connection addresses hidden.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const MANAGERS = ['npm', 'pnpm', 'yarn', 'bun']
const MAX_LINES = 1000
const READY_TIMEOUT_MS = 90000

interface Run {
  appId: string
  child: ChildProcess
  pid: number
  status: RunStatus
  command: string
  port: number | null
  startedAt: Date
  endedAt: Date | null
  exitCode: number | null
  stopRequested: boolean
  lines: string[]
  /** Total lines ever received; the UI asks for lines after a number it already has. */
  lineCount: number
  exposure: RunningApp['exposure']
  actorId: string | null
}

const runs = new Map<string, Run>()

/** Hides passwords in addresses like postgres://user:password@host and KEY=value secrets in output. */
export function maskLine(line: string): string {
  return line
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^:/\s@]+:)([^@\s]+)(@)/gi, '$1****$3')
    .replace(/\b([A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*)(\S+)/gi, '$1****')
}

function addOutput(run: Run, chunk: string, rest: { text: string }): void {
  rest.text += chunk
  const parts = rest.text.split(/\r?\n/)
  rest.text = parts.pop() ?? ''
  for (const p of parts) pushLine(run, p)
}
function pushLine(run: Run, line: string): void {
  // Colour codes and other terminal control sequences are dropped.
  // eslint-disable-next-line no-control-regex
  run.lines.push(maskLine(line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).slice(0, 2000))
  run.lineCount++
  if (run.lines.length > MAX_LINES) run.lines.splice(0, run.lines.length - MAX_LINES)
}

/** "npm run dev" → { manager: 'npm', script: 'dev' } (only commands DDCC itself wrote have this form). */
function parseCommand(cmd: string | null): { manager: string; script: string } | null {
  const m = cmd ? /^(npm|pnpm|yarn|bun) run ([\w:.@/-]+)$/.exec(cmd) : null
  return m && MANAGERS.includes(m[1]!) ? { manager: m[1]!, script: m[2]! } : null
}

const portAnswers = (port: number, host = '127.0.0.1'): Promise<boolean> =>
  new Promise((resolve) => {
    const s = connect({ port, host })
    const done = (v: boolean): void => {
      s.destroy()
      resolve(v)
    }
    s.setTimeout(1000, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })

/** The addresses a TCP port listens on, from Windows' own netstat (fixed program, fixed arguments). */
export function listeningAddresses(port: number): Promise<string[]> {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'NETSTAT.EXE')
  return new Promise((resolve) => {
    execFile(exe, ['-a', '-n', '-p', 'TCP'], { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve([])
      const found = new Set<string>()
      for (const line of String(out).split(/\r?\n/)) {
        const m = /^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING/i.exec(line)
        if (m && Number(m[2]) === port) found.add(m[1]!)
      }
      // IPv6 too
      execFile(exe, ['-a', '-n', '-p', 'TCPv6'], { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err6, out6) => {
        if (!err6) {
          for (const line of String(out6).split(/\r?\n/)) {
            const m = /^\s*TCP\s+\[(\S+)\]:(\d+)\s+\S+\s+LISTENING/i.exec(line)
            if (m && Number(m[2]) === port) found.add(`[${m[1]}]`)
          }
        }
        resolve([...found])
      })
    })
  })
}

const LOCAL_ADDRESSES = new Set(['127.0.0.1', '[::1]'])
function exposureOf(addresses: string[]): RunningApp['exposure'] {
  if (!addresses.length) return 'unknown'
  return addresses.every((a) => LOCAL_ADDRESSES.has(a) || a.startsWith('127.')) ? 'local' : 'network'
}

/** Ends a process and everything it started (Windows: taskkill /T /F). */
function killTree(pid: number): Promise<void> {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe')
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try {
        process.kill(-pid, 'SIGTERM')
      } catch {
        // already gone
      }
      return resolve()
    }
    execFile(exe, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20000 }, () => resolve())
  })
}

async function audit(actorId: string | null, action: string, appId: string, details: Record<string, unknown>): Promise<void> {
  await getPrisma()
    .auditLog.create({ data: { actorId, action, targetType: 'AppUnit', targetId: appId, details: details as never } })
    .catch(() => undefined)
}

export async function startApp(actor: Actor, req: { appId?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators run apps.' }
  const appId = String(req?.appId ?? '')
  const app = await getPrisma().appUnit.findUnique({ where: { id: appId }, include: { project: { select: { name: true } } } })
  if (!app) return { ok: false, error: 'App not found.' }
  const current = runs.get(appId)
  if (current && (current.status === 'starting' || current.status === 'running' || current.status === 'stopping')) return { ok: false, error: `${app.name} is already running.` }
  if (!app.commandsApproved || !app.approvedCommands) return { ok: false, error: `${app.name}'s scripts are not approved. An administrator approves them in the project's Details first.` }
  const approved = app.approvedCommands as { start?: string | null; startText?: string | null }
  const cmd = parseCommand(app.startCommand)
  if (!cmd || approved.start !== app.startCommand) return { ok: false, error: `${app.name} has no approved start script.` }
  if (!existsSync(app.path)) return { ok: false, error: `The folder of ${app.name} cannot be found: ${app.path}` }
  // The script must still be exactly what was approved.
  let pkg: { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
  try {
    pkg = JSON.parse(readFileSync(join(app.path, 'package.json'), 'utf8'))
  } catch {
    return { ok: false, error: `${app.name}'s package.json cannot be read.` }
  }
  const scriptNow = typeof pkg.scripts?.[cmd.script] === 'string' ? String(pkg.scripts[cmd.script]) : null
  if (scriptNow !== approved.startText) return { ok: false, error: `The "${cmd.script}" script of ${app.name} changed since it was approved (now: ${scriptNow ?? 'missing'}). Read the project again and approve it again.` }
  const deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }).length
  if (deps > 0 && !existsSync(join(app.path, 'node_modules'))) return { ok: false, error: `${app.name}'s packages are not installed yet (no node_modules folder).` }
  if (app.port && (await portAnswers(app.port))) return { ok: false, error: `Port ${app.port} is already in use on this computer. Stop what uses it, or give ${app.name} another port.` }
  const exe = findOnPath(cmd.manager)
  if (!exe) return { ok: false, error: `${cmd.manager} is not installed (see the System tab).` }

  // Environment: DDCC's own settings are not passed on; the app is told to stay on this computer.
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(DDCC_|ELECTRON_|NODE_OPTIONS$)/i.test(k)) env[k] = v
  Object.assign(env, { HOST: '127.0.0.1', HOSTNAME: '127.0.0.1', BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1', CI: '' })
  if (app.port) env['PORT'] = String(app.port)

  const isScript = ['.cmd', '.bat'].includes(extname(exe).toLowerCase())
  const [file, args, verbatim] = isScript
    ? ([process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `""${exe}" run ${cmd.script}"`], true] as const)
    : ([exe, ['run', cmd.script], false] as const)
  let child: ChildProcess
  try {
    child = spawn(file, [...args], { cwd: app.path, env, windowsHide: true, windowsVerbatimArguments: verbatim, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    return { ok: false, error: `${app.name} could not be started: ${(err as Error).message}` }
  }
  if (!child.pid) return { ok: false, error: `${app.name} could not be started.` }
  const run: Run = { appId, child, pid: child.pid, status: 'starting', command: app.startCommand!, port: app.port, startedAt: new Date(), endedAt: null, exitCode: null, stopRequested: false, lines: [], lineCount: 0, exposure: 'unknown', actorId: actor.id }
  runs.set(appId, run)
  const out = { text: '' }
  const err = { text: '' }
  child.stdout?.setEncoding('utf8').on('data', (c: string) => addOutput(run, c, out))
  child.stderr?.setEncoding('utf8').on('data', (c: string) => addOutput(run, c, err))
  child.once('exit', (code) => {
    if (out.text) pushLine(run, out.text)
    if (err.text) pushLine(run, err.text)
    run.endedAt = new Date()
    run.exitCode = code
    const crashed = !run.stopRequested
    run.status = crashed ? 'crashed' : 'stopped'
    pushLine(run, crashed ? `[DDCC] ${app.name} stopped by itself (exit code ${code ?? 'none'}).` : `[DDCC] ${app.name} was stopped.`)
    void audit(crashed ? null : run.actorId, crashed ? 'app.crashed' : 'app.stopped', appId, { app: app.name, project: app.project.name, exitCode: code })
  })
  pushLine(run, `[DDCC] Starting ${app.name}: ${run.command}${app.port ? ` (port ${app.port}, this computer only)` : ''}`)
  await audit(actor.id, 'app.started', appId, { app: app.name, project: app.project.name, command: run.command, port: app.port })
  void watchReady(run)
  return { ok: true }
}

/** "starting" until the port answers (or right away when the app has no port), then checks who can reach it. */
async function watchReady(run: Run): Promise<void> {
  if (!run.port) {
    if (run.status === 'starting') run.status = 'running'
    return
  }
  const until = Date.now() + READY_TIMEOUT_MS
  while (run.status === 'starting' && Date.now() < until) {
    if (await portAnswers(run.port)) {
      // Who can reach it is known before "Running" is shown.
      const addrs = await listeningAddresses(run.port)
      if (run.status !== 'starting') return
      run.exposure = exposureOf(addrs)
      run.status = 'running'
      pushLine(run, run.exposure === 'network' ? `[DDCC] Warning: port ${run.port} listens on ${addrs.join(', ')} – other devices on your network may reach it if Windows Firewall allows. Set the app to listen on 127.0.0.1.` : `[DDCC] Ready on http://127.0.0.1:${run.port} (this computer only).`)
      return
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  if (run.status === 'starting') {
    run.status = 'running'
    pushLine(run, `[DDCC] ${run.port} does not answer yet after ${READY_TIMEOUT_MS / 1000} s; the app may use another port. Check its output.`)
  }
}

export async function stopApp(actor: Actor, req: { appId?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators stop apps.' }
  const run = runs.get(String(req?.appId ?? ''))
  if (!run || (run.status !== 'starting' && run.status !== 'running')) return { ok: false, error: 'This app is not running.' }
  run.stopRequested = true
  run.actorId = actor.id
  run.status = 'stopping'
  await killTree(run.pid)
  // Wait (briefly) until it is really gone, so "Stopped" on screen is true.
  for (let i = 0; i < 40 && run.endedAt === null; i++) await new Promise((r) => setTimeout(r, 250))
  return run.endedAt ? { ok: true } : { ok: false, error: 'The app did not stop within 10 seconds.' }
}

export async function stopAllApps(): Promise<void> {
  await Promise.all(
    [...runs.values()]
      .filter((r) => r.status === 'starting' || r.status === 'running')
      .map(async (r) => {
        r.stopRequested = true
        r.status = 'stopping'
        await killTree(r.pid)
      })
  )
}

function view(run: Run | undefined, appId: string): RunningApp {
  if (!run) return { appId, status: 'stopped', pid: null, command: null, port: null, startedAt: null, endedAt: null, exitCode: null, exposure: 'unknown', url: null, lineCount: 0 }
  return {
    appId,
    status: run.status,
    pid: run.status === 'stopped' || run.status === 'crashed' ? null : run.pid,
    command: run.command,
    port: run.port,
    startedAt: run.startedAt.toISOString(),
    endedAt: run.endedAt?.toISOString() ?? null,
    exitCode: run.exitCode,
    exposure: run.exposure,
    url: run.port && run.status === 'running' ? `http://127.0.0.1:${run.port}` : null,
    lineCount: run.lineCount
  }
}

export async function appStatus(actor: Actor, req: { appIds?: unknown } | undefined): Promise<RunningApp[] | null> {
  if (!isAdmin(actor)) return null
  const ids = Array.isArray(req?.appIds) ? req!.appIds.map(String).slice(0, 50) : [...runs.keys()]
  return ids.map((id) => view(runs.get(id), id))
}

/** Output lines after `after` (a line number the screen already has). */
export async function appOutput(actor: Actor, req: { appId?: unknown; after?: unknown } | undefined): Promise<{ lines: string[]; lineCount: number } | null> {
  if (!isAdmin(actor)) return null
  const run = runs.get(String(req?.appId ?? ''))
  if (!run) return { lines: [], lineCount: 0 }
  const after = Math.max(0, Number(req?.after) || 0)
  const firstKept = run.lineCount - run.lines.length
  const from = Math.max(after, firstKept) - firstKept
  return { lines: run.lines.slice(from), lineCount: run.lineCount }
}

/** Opens a running app in the browser: only its own http://127.0.0.1:<port> address. */
export async function openApp(actor: Actor, req: { appId?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators open apps.' }
  const run = runs.get(String(req?.appId ?? ''))
  if (!run || run.status !== 'running' || !run.port) return { ok: false, error: 'This app is not running on a known port.' }
  if (process.env['DDCC_SMOKE_TEST'] === '1') return { ok: true }
  const { shell } = await import('electron')
  await shell.openExternal(`http://127.0.0.1:${run.port}/`)
  return { ok: true }
}
