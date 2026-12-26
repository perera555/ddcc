import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { extname, join } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import { request as httpRequest } from 'node:http'
import type { InstallInput, InstallPlan, ProjectRun, ProjectRunStep, RunningApp, RunningOverview, RunningOverviewRow, RunSettingsInput, RunStatus } from '../../shared/runner'
import { freshProcesses, sampleProcesses, treeOf, usageOf, type Sample } from './resources'
import type { Actor } from '../auth/auth-service'
import { findOnPath } from '../core/safe-exec'
import { getPrisma } from '../database/client'
import { projectRunEnv } from '../projects/readiness'
import { APP_ROLES, APP_ROLE_LABELS, type AppRoleKey } from '../../shared/projects'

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
  task: 'run' | 'install' | 'build'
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
  ready: boolean
  health: RunningApp['health']
  healthNote: string | null
  healthFails: number
  /** values DDCC gave the app (passwords, keys): hidden in its output */
  secrets: string[]
  /** every process seen in its tree (pid → Windows start time), so a program whose parent already ended is still stopped */
  seen: Map<number, number>
}

const runs = new Map<string, Run>()

/**
 * Process tracking. Windows' "end the tree" only follows parent links that still exist: when npm or cmd ends first,
 * the app below it would keep running. So DDCC remembers each process of an app's tree (pid + start time, never a
 * process that merely reuses the pid) and ends all of them – and anything they started – when the app stops.
 */
function remember(run: Run, sample: Sample, portOwners: number[] = []): void {
  if (sample.error) return
  const since = run.startedAt.getTime() - 2000
  for (const p of treeOf(run.pid, sample.procs)) if (p.created >= since) run.seen.set(p.pid, p.created)
  // Started directly by the app's first program while it was running – also when that program has ended since
  // (a reading taken under load can miss the moment both were alive). The time limit keeps a later process that
  // happens to reuse the pid out.
  const until = (run.endedAt?.getTime() ?? Date.now()) + 1000
  for (const p of sample.procs.values()) if (p.ppid === run.pid && p.pid !== run.pid && p.created >= since && p.created <= until) run.seen.set(p.pid, p.created)
  // The program serving the app's own port, if it started while this run was going (not a restarted instance
  // that now uses the same port).
  for (const pid of portOwners) {
    const p = sample.procs.get(pid)
    if (p && p.created >= since && p.created <= until && pid !== process.pid && !newerRunOwns(run, pid)) run.seen.set(pid, p.created)
  }
  // Programs whose parent was one of ours (also after that parent ended), and what they started.
  let grew = true
  while (grew) {
    grew = false
    for (const p of sample.procs.values()) {
      if (run.seen.has(p.pid) || !run.seen.has(p.ppid) || p.created < since || p.created < run.seen.get(p.ppid)!) continue
      run.seen.set(p.pid, p.created)
      grew = true
    }
  }
}

/** A newer run of the same app (a restart) already counts this process as its own. */
function newerRunOwns(run: Run, pid: number): boolean {
  const cur = runs.get(run.appId)
  return !!cur && cur !== run && (cur.pid === pid || cur.seen.has(pid))
}

let trackTimer: NodeJS.Timeout | null = null
function startTracking(): void {
  if (trackTimer) return
  trackTimer = setInterval(() => {
    const active = [...runs.values()].filter((r) => r.status === 'running' || r.status === 'starting')
    if (!active.length) {
      clearInterval(trackTimer!)
      trackTimer = null
      return
    }
    void sampleProcesses().then((sm) => active.forEach((r) => remember(r, sm)))
  }, 10000)
  trackTimer.unref()
}

/** Ends what is left of an app: every remembered process still alive (same pid and start time) and its tree. */
async function endLeftovers(run: Run): Promise<number> {
  let ended = 0
  for (let round = 0; round < 3; round++) {
    const [sample, owners] = await Promise.all([freshProcesses(), run.port ? portOwners(run.port) : Promise.resolve([])])
    if (sample.error) return ended
    remember(run, sample, owners)
    const alive = [...run.seen].filter(([pid, created]) => sample.procs.get(pid)?.created === created).map(([pid]) => pid)
    if (!alive.length) return ended
    await Promise.all(alive.map((pid) => killTree(pid)))
    ended += alive.length
    await new Promise((r) => setTimeout(r, 400))
  }
  return ended
}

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
  let text = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  for (const s of run.secrets) if (s && text.includes(s)) text = text.split(s).join('****')
  run.lines.push(maskLine(text).slice(0, 2000))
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

// ── Mac / Linux: lsof (Mac, most Linux) or ss (Linux), fixed programs and arguments, read-only ──
const firstExisting = (list: string[]): string | null => list.find((p) => existsSync(p)) ?? null
const LSOF = (): string | null => firstExisting(['/usr/sbin/lsof', '/usr/bin/lsof', '/bin/lsof'])
const SS = (): string | null => firstExisting(['/usr/bin/ss', '/usr/sbin/ss', '/bin/ss', '/sbin/ss'])

/** Pure: lsof -F pn output → listening addresses and owner pids. Also used by the tests. */
export function parseLsof(out: string): { addresses: string[]; pids: number[] } {
  const addresses = new Set<string>()
  const pids = new Set<number>()
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('p') && /^p\d+$/.test(line)) pids.add(Number(line.slice(1)))
    else if (line.startsWith('n')) {
      const m = /^n(.*):(\d+)$/.exec(line)
      if (m) addresses.add(m[1] === '*' ? '0.0.0.0' : m[1]!)
    }
  }
  return { addresses: [...addresses], pids: [...pids] }
}

/** Pure: ss -Hltnp output for one port → listening addresses and owner pids. Also used by the tests. */
export function parseSs(out: string, port: number): { addresses: string[]; pids: number[] } {
  const addresses = new Set<string>()
  const pids = new Set<number>()
  for (const line of out.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    const local = cols[3] ?? ''
    const m = /^(.*):(\d+)$/.exec(local)
    if (!m || Number(m[2]) !== port) continue
    addresses.add(m[1] === '*' ? '0.0.0.0' : m[1]!.replace(/%.*$/, ''))
    for (const p of line.matchAll(/pid=(\d+)/g)) pids.add(Number(p[1]))
  }
  return { addresses: [...addresses], pids: [...pids] }
}

function unixListeners(port: number): Promise<{ addresses: string[]; pids: number[] }> {
  return new Promise((resolve) => {
    const lsof = LSOF()
    if (lsof) {
      // lsof exits 1 when nothing listens: that is an empty answer, not an error.
      execFile(lsof, ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'pn'], { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (_err, out) => resolve(parseLsof(String(out ?? ''))))
      return
    }
    const ss = SS()
    if (!ss) return resolve({ addresses: [], pids: [] })
    execFile(ss, ['-H', '-l', '-t', '-n', '-p'], { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (_err, out) => resolve(parseSs(String(out ?? ''), port)))
  })
}

/** The addresses a TCP port listens on: Windows' own netstat, or lsof / ss on Mac and Linux (fixed programs, fixed arguments). */
export function listeningAddresses(port: number): Promise<string[]> {
  if (process.platform !== 'win32') return unixListeners(port).then((r) => r.addresses)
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

/** The processes listening on a TCP port (netstat -o: fixed program, fixed arguments). */
function portOwners(port: number): Promise<number[]> {
  if (process.platform !== 'win32') return unixListeners(port).then((r) => r.pids)
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'NETSTAT.EXE')
  return new Promise((resolve) => {
    execFile(exe, ['-a', '-n', '-o', '-p', 'TCP'], { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      const pids = new Set<number>()
      const scan = (text: string): void => {
        for (const line of text.split(/\r?\n/)) {
          const m = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(line)
          if (m && Number(m[1]) === port && Number(m[2]) > 4) pids.add(Number(m[2]))
        }
      }
      if (!err) scan(String(out))
      execFile(exe, ['-a', '-n', '-o', '-p', 'TCPv6'], { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err6, out6) => {
        if (!err6) scan(String(out6))
        resolve([...pids])
      })
    })
  })
}

const LOCAL_ADDRESSES = new Set(['127.0.0.1', '[::1]'])
function exposureOf(addresses: string[]): RunningApp['exposure'] {
  if (!addresses.length) return 'unknown'
  return addresses.every((a) => LOCAL_ADDRESSES.has(a) || a.startsWith('127.')) ? 'local' : 'network'
}

/** Mac / Linux: is the process group (or, for a single process, the process) still there? (signal 0 only checks) */
const stillThere = (pid: number, group: boolean): boolean => {
  try {
    process.kill(group ? -pid : pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Ends a process and everything it started. Windows: taskkill /T /F. Mac / Linux: the app runs in its own
 * process group; it is asked to stop (SIGTERM) and forced (SIGKILL) if it is still there after 5 seconds.
 */
function killTree(pid: number): Promise<void> {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe')
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      // The app's main process leads its own group; a leftover found later may be a single process.
      let group = true
      try {
        process.kill(-pid, 'SIGTERM')
      } catch {
        group = false
        try {
          process.kill(pid, 'SIGTERM')
        } catch {
          return resolve() // already gone
        }
      }
      let waited = 0
      const tick = setInterval(() => {
        waited += 250
        if (!stillThere(pid, group)) {
          clearInterval(tick)
          return resolve()
        }
        if (waited >= 5000) {
          clearInterval(tick)
          try {
            process.kill(group ? -pid : pid, 'SIGKILL')
          } catch {
            // gone in the meantime
          }
          resolve()
        }
      }, 250)
      return
    }
    execFile(exe, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20000 }, () => resolve())
  })
}

async function audit(actorId: string | null, action: string, targetId: string, details: Record<string, unknown>): Promise<void> {
  const targetType = action.startsWith('project.') ? 'Project' : 'AppUnit'
  await getPrisma()
    .auditLog.create({ data: { actorId, action, targetType, targetId, details: details as never } })
    .catch(() => undefined)
}

export async function startApp(actor: Actor, req: { appId?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators run apps.' }
  return startAppAs(String(req?.appId ?? ''), actor.id, false)
}

/** Starts an app for an administrator (actorId); every check is made again, also for automatic restarts. */
async function startAppAs(appId: string, actorId: string, restart: boolean): Promise<ActionResult> {
  const app = await getPrisma().appUnit.findUnique({ where: { id: appId }, include: { project: { select: { name: true } } } })
  if (!app) return { ok: false, error: 'App not found.' }
  const current = runs.get(appId)
  if (current && (current.status === 'starting' || current.status === 'running' || current.status === 'stopping')) return { ok: false, error: current.task === 'install' ? `${app.name}'s packages are being installed. Wait until that ends.` : current.task === 'build' ? `${app.name} is being built. Wait until that ends.` : `${app.name} is already running.` }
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
  // Settings DDCC gives the app (database, generated keys, values the administrator entered).
  const settings = await projectRunEnv(app.projectId).catch(() => ({ env: {}, secrets: [] as string[] }))

  const run = launch({ appId, name: app.name, project: app.project.name, path: app.path }, 'run', exe, ['run', cmd.script], app.startCommand!, app.port, actorId, settings)
  if (typeof run === 'string') return { ok: false, error: run }
  const given = Object.keys(settings.env)
  pushLine(run, `[DDCC] ${restart ? 'Starting again after it stopped by itself' : 'Starting'} ${app.name}: ${run.command}${app.port ? ` (port ${app.port}, this computer only)` : ''}`)
  if (given.length) pushLine(run, `[DDCC] Settings given to the app: ${given.join(', ')} (values hidden)`)
  await audit(restart ? null : actorId, restart ? 'app.restarted' : 'app.started', appId, { app: app.name, project: app.project.name, command: run.command, port: app.port })
  run.child.once('exit', () => {
    if (run.status === 'crashed') void maybeRestart(appId, actorId)
  })
  startHealthTimer()
  void watchReady(run)
  return { ok: true }
}

/**
 * Phase 10: runs the app's APPROVED build script (exactly the approved text) as a tracked task – output, Stop and
 * leftover clean-up work as for running the app. onDone gets the finished run (exit code, start time).
 */
export async function startBuildTask(appId: string, actorId: string, onDone: (r: { exitCode: number | null; stopped: boolean; startedAt: Date; lines: string[] }) => void): Promise<ActionResult & { command?: string }> {
  const app = await getPrisma().appUnit.findUnique({ where: { id: appId }, include: { project: { select: { name: true } } } })
  if (!app) return { ok: false, error: 'App not found.' }
  const current = runs.get(appId)
  if (current && (current.status === 'starting' || current.status === 'running' || current.status === 'stopping'))
    return { ok: false, error: current.task === 'build' ? `${app.name} is already being built.` : current.task === 'install' ? `${app.name}'s packages are being installed. Wait until that ends.` : `Stop ${app.name} before building it (a build changes the files it runs from).` }
  if (!app.commandsApproved || !app.approvedCommands) return { ok: false, error: `${app.name}'s scripts are not approved. An administrator approves them in Details › Apps first.` }
  const approved = app.approvedCommands as { build?: string | null; buildText?: string | null }
  const cmd = parseCommand(app.buildCommand)
  if (!cmd || approved.build !== app.buildCommand) return { ok: false, error: `${app.name} has no approved build script. Choose it in Details › Apps and approve it.` }
  if (!existsSync(app.path)) return { ok: false, error: `The folder of ${app.name} cannot be found: ${app.path}` }
  let pkg: { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
  try {
    pkg = JSON.parse(readFileSync(join(app.path, 'package.json'), 'utf8'))
  } catch {
    return { ok: false, error: `${app.name}'s package.json cannot be read.` }
  }
  const scriptNow = typeof pkg.scripts?.[cmd.script] === 'string' ? String(pkg.scripts[cmd.script]) : null
  if (scriptNow !== approved.buildText) return { ok: false, error: `The "${cmd.script}" script of ${app.name} changed since it was approved (now: ${scriptNow ?? 'missing'}). Read the project again and approve it again.` }
  const deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }).length
  if (deps > 0 && !existsSync(join(app.path, 'node_modules'))) return { ok: false, error: `${app.name}'s packages are not installed yet (no node_modules folder). Install them first.` }
  const exe = findOnPath(cmd.manager)
  if (!exe) return { ok: false, error: `${cmd.manager} is not installed (see the System tab).` }
  const settings = await projectRunEnv(app.projectId).catch(() => ({ env: {}, secrets: [] as string[] }))
  const run = launch({ appId, name: app.name, project: app.project.name, path: app.path }, 'build', exe, ['run', cmd.script], app.buildCommand!, null, actorId, settings)
  if (typeof run === 'string') return { ok: false, error: run }
  pushLine(run, `[DDCC] Building ${app.name}: ${run.command}`)
  run.child.once('exit', (code) => onDone({ exitCode: code, stopped: run.stopRequested, startedAt: run.startedAt, lines: run.lines.slice(-60) }))
  return { ok: true, command: run.command }
}

/** The environment for a project's program: DDCC's own settings are not passed on; the app is told to stay on this computer. */
function appEnv(port: number | null, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(DDCC_|ELECTRON_|NODE_OPTIONS$)/i.test(k)) env[k] = v
  Object.assign(env, extra)
  Object.assign(env, { HOST: '127.0.0.1', HOSTNAME: '127.0.0.1', BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1', CI: '' })
  Object.assign(env, { npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' })
  if (port) env['PORT'] = String(port)
  return env
}

interface AppRef {
  appId: string
  name: string
  project: string
  path: string
}

/** Starts a package-manager command (fixed program, arguments built by DDCC) and tracks it. Returns an error text on failure. */
function launch(app: AppRef, task: Run['task'], exe: string, args: string[], command: string, port: number | null, actorId: string, settings: { env: Record<string, string>; secrets: string[] } = { env: {}, secrets: [] }): Run | string {
  const isScript = ['.cmd', '.bat'].includes(extname(exe).toLowerCase())
  // Every argument is DDCC's own (script names are checked against [\w:.@/-]), so quoting for cmd.exe is safe.
  const [file, argv, verbatim] = isScript
    ? ([process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `""${exe}" ${args.join(' ')}"`], true] as const)
    : ([exe, args, false] as const)
  let child: ChildProcess
  try {
    child = spawn(file, [...argv], { cwd: app.path, env: appEnv(port, settings.env), windowsHide: true, windowsVerbatimArguments: verbatim, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    return `${app.name} could not be started: ${(err as Error).message}`
  }
  if (!child.pid) return `${app.name} could not be started.`
  const run: Run = { appId: app.appId, task, child, pid: child.pid, status: task === 'run' ? 'starting' : 'running', command, port: task === 'run' ? port : null, startedAt: new Date(), endedAt: null, exitCode: null, stopRequested: false, lines: [], lineCount: 0, exposure: 'unknown', actorId, ready: false, health: 'unknown', healthNote: null, healthFails: 0, secrets: settings.secrets, seen: new Map() }
  runs.set(app.appId, run)
  startTracking()
  const out = { text: '' }
  const err = { text: '' }
  child.stdout?.setEncoding('utf8').on('data', (c: string) => addOutput(run, c, out))
  child.stderr?.setEncoding('utf8').on('data', (c: string) => addOutput(run, c, err))
  child.once('exit', (code) => {
    // Stopped by itself (or its first program ended): whatever it left running is ended too.
    if (!run.stopRequested)
      void endLeftovers(run).then((n) => {
        if (n) pushLine(run, `[DDCC] Ended ${n} program(s) ${app.name} left running.`)
      })
    if (out.text) pushLine(run, out.text)
    if (err.text) pushLine(run, err.text)
    run.endedAt = new Date()
    run.exitCode = code
    const failed = !run.stopRequested && (task === 'run' || code !== 0)
    run.status = failed ? 'crashed' : 'stopped'
    let action: string
    if (task === 'build') {
      action = run.stopRequested ? 'app.buildStopped' : code === 0 ? 'app.built' : 'app.buildFailed'
      pushLine(run, run.stopRequested ? '[DDCC] Build stopped.' : code === 0 ? `[DDCC] ${app.name} built.` : `[DDCC] Build failed (exit code ${code ?? 'none'}). See the lines above.`)
    } else if (task === 'install') {
      action = run.stopRequested ? 'app.installStopped' : code === 0 ? 'app.installed' : 'app.installFailed'
      pushLine(run, run.stopRequested ? '[DDCC] Install stopped.' : code === 0 ? `[DDCC] Packages of ${app.name} installed.` : `[DDCC] Install failed (exit code ${code ?? 'none'}). See the lines above.`)
    } else {
      action = failed ? 'app.crashed' : 'app.stopped'
      pushLine(run, failed ? `[DDCC] ${app.name} stopped by itself (exit code ${code ?? 'none'}).` : `[DDCC] ${app.name} was stopped.`)
    }
    void audit(action === 'app.crashed' ? null : run.actorId, action, app.appId, { app: app.name, project: app.project, command, exitCode: code })
  })
  return run
}

/** "starting" until the port answers (or right away when the app has no port), then checks who can reach it. */
async function watchReady(run: Run): Promise<void> {
  if (!run.port) {
    if (run.status === 'starting') {
      run.status = 'running'
      run.ready = true
    }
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
      run.ready = true
      void Promise.all([freshProcesses(), portOwners(run.port)]).then(([sm, owners]) => remember(run, sm, owners))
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
  return stopAppAs(String(req?.appId ?? ''), actor.id)
}

async function stopAppAs(appId: string, actorId: string): Promise<ActionResult> {
  const run = runs.get(appId)
  if (!run || (run.status !== 'starting' && run.status !== 'running')) return { ok: false, error: 'This app is not running.' }
  if (run.task === 'install') pushLine(run, '[DDCC] Stopping the install…')
  run.stopRequested = true
  run.actorId = actorId
  run.status = 'stopping'
  const [first, owners] = await Promise.all([freshProcesses(), run.port ? portOwners(run.port) : Promise.resolve([])])
  remember(run, first, owners)
  await killTree(run.pid)
  // Wait (briefly) until it is really gone, so "Stopped" on screen is true.
  for (let i = 0; i < 40 && run.endedAt === null; i++) await new Promise((r) => setTimeout(r, 250))
  await endLeftovers(run)
  return run.endedAt ? { ok: true } : { ok: false, error: 'The app did not stop within 10 seconds.' }
}

export async function stopAllApps(): Promise<void> {
  const active = [...runs.values()].filter((r) => r.status === 'starting' || r.status === 'running')
  if (!active.length) return
  for (const r of active) {
    r.stopRequested = true
    r.status = 'stopping'
  }
  const sample = await freshProcesses()
  active.forEach((r) => remember(r, sample))
  await Promise.all(active.map((r) => killTree(r.pid)))
  for (const r of active) await endLeftovers(r)
}

function view(run: Run | undefined, appId: string, settings?: { healthPath: string | null; restartOnCrash: boolean }): RunningApp {
  const extra = { healthPath: settings?.healthPath ?? null, restartOnCrash: settings?.restartOnCrash ?? false, restarts: recentRestarts(appId).length }
  if (!run) return { appId, task: 'run', status: 'stopped', pid: null, command: null, port: null, startedAt: null, endedAt: null, exitCode: null, exposure: 'unknown', url: null, lineCount: 0, ready: false, health: 'unknown', healthNote: null, ...extra }
  const live = run.status === 'running' && run.task === 'run'
  return {
    ...extra,
    ready: run.ready,
    health: live ? run.health : 'unknown',
    healthNote: live ? run.healthNote : null,
    appId,
    task: run.task,
    status: run.status,
    pid: run.status === 'stopped' || run.status === 'crashed' ? null : run.pid,
    command: run.command,
    port: run.port,
    startedAt: run.startedAt.toISOString(),
    endedAt: run.endedAt?.toISOString() ?? null,
    exitCode: run.exitCode,
    exposure: run.exposure,
    url: run.task === 'run' && run.port && run.status === 'running' ? `http://127.0.0.1:${run.port}` : null,
    lineCount: run.lineCount
  }
}

export async function appStatus(actor: Actor, req: { appIds?: unknown } | undefined): Promise<RunningApp[] | null> {
  if (!isAdmin(actor)) return null
  const ids = Array.isArray(req?.appIds) ? req!.appIds.map(String).slice(0, 50) : [...runs.keys()]
  const rows = await getPrisma().appUnit.findMany({ where: { id: { in: ids } }, select: { id: true, healthPath: true, restartOnCrash: true } })
  const byId = new Map(rows.map((r) => [r.id, r]))
  return ids.map((id) => view(runs.get(id), id, byId.get(id)))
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
  if (!run || run.task !== 'run' || run.status !== 'running' || !run.port) return { ok: false, error: 'This app is not running on a known port.' }
  if (process.env['DDCC_SMOKE_TEST'] === '1') return { ok: true }
  const { shell } = await import('electron')
  await shell.openExternal(`http://127.0.0.1:${run.port}/`)
  return { ok: true }
}

// ---------------------------------------------------------------- Installing packages (Phase 6 step 2)

const LOCK_FILES: Record<string, string[]> = {
  npm: ['package-lock.json', 'npm-shrinkwrap.json'],
  pnpm: ['pnpm-lock.yaml'],
  yarn: ['yarn.lock'],
  bun: ['bun.lock', 'bun.lockb']
}
const NEW_LOCK: Record<string, string> = { npm: 'package-lock.json', pnpm: 'pnpm-lock.yaml', yarn: 'yarn.lock', bun: 'bun.lock' }
const INSTALL_SCRIPT_NAMES = ['preinstall', 'install', 'postinstall', 'prepare']

function installArgs(manager: string, lock: boolean, scripts: boolean): string[] {
  const args = manager === 'npm' ? [lock ? 'ci' : 'install', '--no-audit', '--no-fund'] : ['install']
  // A lock file is followed exactly and never rewritten.
  if (lock && manager !== 'npm') args.push('--frozen-lockfile')
  if (!scripts) {
    args.push('--ignore-scripts')
    if (manager === 'pnpm') args.push('--ignore-pnpmfile')
  }
  return args
}

interface PlanFacts {
  plan: InstallPlan
  app: { id: string; name: string; path: string; project: { name: string } }
  exe: string | null
}

async function planFor(appId: string): Promise<PlanFacts | string> {
  const app = await getPrisma().appUnit.findUnique({ where: { id: appId }, include: { project: { select: { name: true } } } })
  if (!app) return 'App not found.'
  if (!existsSync(app.path)) return `The folder of ${app.name} cannot be found: ${app.path}`
  let pkg: { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
  try {
    pkg = JSON.parse(readFileSync(join(app.path, 'package.json'), 'utf8'))
  } catch {
    return `${app.name} has no readable package.json, so there are no packages to install.`
  }
  const manager = app.packageManager && MANAGERS.includes(app.packageManager) ? app.packageManager : 'npm'
  const lockFile = LOCK_FILES[manager]!.find((f) => existsSync(join(app.path, f))) ?? null
  const ownScripts = INSTALL_SCRIPT_NAMES.filter((n) => typeof pkg.scripts?.[n] === 'string').map((n) => `${n}: ${String(pkg.scripts![n])}`)
  const approved = (app.commandsApproved ? (app.approvedCommands as { install?: string[] } | null)?.install : null) ?? null
  const ownScriptsApproved = ownScripts.length === 0 || (!!approved && approved.join('\n') === ownScripts.join('\n'))
  // Settings that make the package manager itself run code from the project.
  const projectCode: string[] = []
  if (manager === 'pnpm' && existsSync(join(app.path, '.pnpmfile.cjs'))) projectCode.push('.pnpmfile.cjs (pnpm runs it while installing)')
  if (manager === 'yarn') {
    try {
      const rc = readFileSync(join(app.path, '.yarnrc.yml'), 'utf8')
      if (/^\s*yarnPath\s*:/m.test(rc)) projectCode.push('.yarnrc.yml yarnPath (Yarn runs the program it names)')
      if (/^\s*plugins\s*:/m.test(rc)) projectCode.push('.yarnrc.yml plugins (Yarn loads them)')
    } catch {
      // no .yarnrc.yml
    }
  }
  const exe = findOnPath(manager)
  const deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }).length
  const nodeModules = existsSync(join(app.path, 'node_modules'))
  const notes: string[] = []
  if (!deps) notes.push('package.json lists no packages; installing does nothing useful.')
  notes.push('Packages are downloaded from the internet (the package registry) into the app\'s node_modules folder.')
  if (lockFile) notes.push(`${lockFile} is followed exactly and not changed.${manager === 'npm' && nodeModules ? ' npm ci first removes the current node_modules folder (it is rebuilt from the lock file).' : ''}`)
  else notes.push(`There is no lock file: the newest allowed versions are installed and a new ${NEW_LOCK[manager]} is created in the app's folder (no existing file is changed).`)
  notes.push('Without install scripts some packages (for example esbuild, Prisma, sharp, bcrypt) may not work; install again with scripts allowed if the app then fails.')
  const plan: InstallPlan = {
    ok: true,
    manager,
    command: `${manager} ${installArgs(manager, !!lockFile, false).join(' ')}`,
    commandWithScripts: `${manager} ${installArgs(manager, !!lockFile, true).join(' ')}`,
    managerFound: !!exe,
    lockFile,
    nodeModules,
    ownScripts,
    ownScriptsApproved,
    projectCode,
    notes
  }
  return { plan, app, exe }
}

const EMPTY_PLAN = (error: string): InstallPlan => ({ ok: false, error, manager: 'npm', command: '', commandWithScripts: '', managerFound: false, lockFile: null, nodeModules: false, ownScripts: [], ownScriptsApproved: false, projectCode: [], notes: [] })

/** What installing would do: shown in the confirmation before anything runs. */
export async function installPlan(actor: Actor, req: { appId?: unknown } | undefined): Promise<InstallPlan> {
  if (!isAdmin(actor)) return EMPTY_PLAN('Only administrators install packages.')
  const f = await planFor(String(req?.appId ?? ''))
  return typeof f === 'string' ? EMPTY_PLAN(f) : f.plan
}

/**
 * Installs an app's packages after the administrator confirmed the plan. Install scripts are off unless asked
 * for; with them on, the app's own install scripts must be exactly the approved ones. The command is DDCC's own.
 */
export async function installApp(actor: Actor, req: Partial<InstallInput> | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators install packages.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm the install first.' }
  const appId = String(req?.appId ?? '')
  const current = runs.get(appId)
  if (current && (current.status === 'starting' || current.status === 'running' || current.status === 'stopping'))
    return { ok: false, error: current.task === 'install' ? 'Packages are already being installed.' : 'Stop the app before installing its packages.' }
  const f = await planFor(appId)
  if (typeof f === 'string') return { ok: false, error: f }
  const { plan, app, exe } = f
  const scripts = req.allowScripts === true
  if (scripts && !plan.ownScriptsApproved)
    return { ok: false, error: `${app.name}'s own install scripts (${plan.ownScripts.join('; ')}) are not approved. Approve the app's scripts in its Details first, or install without scripts.` }
  if (!scripts && plan.projectCode.length) return { ok: false, error: `${plan.manager} would run code from the project (${plan.projectCode.join('; ')}) even without install scripts. Allow scripts to go on.` }
  if (!exe) return { ok: false, error: `${plan.manager} is not installed (see the System tab).` }
  const lock = !!plan.lockFile
  const command = scripts ? plan.commandWithScripts : plan.command
  const run = launch({ appId, name: app.name, project: app.project.name, path: app.path }, 'install', exe, installArgs(plan.manager, lock, scripts), command, null, actor.id)
  if (typeof run === 'string') return { ok: false, error: run }
  pushLine(run, `[DDCC] Installing the packages of ${app.name}: ${command} (in ${app.path})`)
  await audit(actor.id, 'app.installStarted', appId, { app: app.name, project: app.project.name, command, scripts })
  return { ok: true }
}

// ---------------------------------------------------------------- Health checks, restarts, whole projects (Phase 6 step 3)

const HEALTH_EVERY_MS = 15000
const FAILS_BEFORE_FAILING = 3
const RESTART_LIMIT = 3
const RESTART_WINDOW_MS = 10 * 60 * 1000
const restartLog = new Map<string, number[]>()
let healthTimer: NodeJS.Timeout | null = null

function recentRestarts(appId: string): number[] {
  const list = (restartLog.get(appId) ?? []).filter((t) => Date.now() - t < RESTART_WINDOW_MS)
  restartLog.set(appId, list)
  return list
}

/** A path like "/health" or "/api/status?full=1": starts with /, no spaces, no address of another host. */
export function cleanHealthPath(v: unknown): string | null | false {
  const t = String(v ?? '').trim()
  if (!t) return null
  return t.length <= 200 && /^\/(?!\/)[\w\-./~%?=&+:]*$/.test(t) ? t : false
}

export async function saveRunSettings(actor: Actor, req: Partial<RunSettingsInput> | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators change how apps run.' }
  const appId = String(req?.appId ?? '')
  const healthPath = cleanHealthPath(req?.healthPath)
  if (healthPath === false) return { ok: false, error: 'The health address must be a path on the app itself, starting with / (for example /health).' }
  const app = await getPrisma().appUnit.findUnique({ where: { id: appId }, select: { id: true, name: true, port: true } })
  if (!app) return { ok: false, error: 'App not found.' }
  if (healthPath && !app.port) return { ok: false, error: `${app.name} has no port, so DDCC cannot ask it a health address. Set its port first.` }
  const restartOnCrash = req?.restartOnCrash === true
  await getPrisma().appUnit.update({ where: { id: appId }, data: { healthPath, restartOnCrash } })
  await audit(actor.id, 'app.runSettings', appId, { app: app.name, healthPath, restartOnCrash })
  const run = runs.get(appId)
  if (run) {
    run.healthFails = 0
    run.health = 'unknown'
    run.healthNote = null
  }
  return { ok: true }
}

/** One health check: the port must answer; with a health path, http://127.0.0.1:<port><path> must answer below 500. */
async function checkOnce(port: number, path: string | null): Promise<{ ok: boolean; note: string }> {
  if (!path) return (await portAnswers(port)) ? { ok: true, note: `port ${port} answers` } : { ok: false, note: `port ${port} does not answer` }
  return new Promise((resolve) => {
    const r = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', timeout: 5000, headers: { 'user-agent': 'DDCC-health-check' } }, (res) => {
      res.resume()
      const code = res.statusCode ?? 0
      resolve(code > 0 && code < 500 ? { ok: true, note: `${path} answered ${code}` } : { ok: false, note: `${path} answered ${code}` })
    })
    r.on('timeout', () => r.destroy(new Error('no answer within 5 s')))
    r.on('error', (e) => resolve({ ok: false, note: `${path}: ${e.message}` }))
    r.end()
  })
}

/** Checks every running app once (also called directly by the tests). */
export async function runHealthChecks(): Promise<void> {
  const live = [...runs.values()].filter((r) => r.task === 'run' && r.status === 'running' && r.ready && r.port)
  if (!live.length) return
  const rows = await getPrisma().appUnit.findMany({ where: { id: { in: live.map((r) => r.appId) } }, select: { id: true, name: true, healthPath: true } })
  for (const run of live) {
    const row = rows.find((x) => x.id === run.appId)
    const res = await checkOnce(run.port!, row?.healthPath ?? null)
    if (run.status !== 'running') continue
    run.healthNote = res.note
    if (res.ok) {
      if (run.health === 'failing') pushLine(run, `[DDCC] Health check passes again (${res.note}).`)
      run.health = 'ok'
      run.healthFails = 0
    } else {
      run.healthFails++
      if (run.healthFails >= FAILS_BEFORE_FAILING && run.health !== 'failing') {
        run.health = 'failing'
        pushLine(run, `[DDCC] Health check failing ${run.healthFails} times in a row: ${res.note}.`)
        await audit(null, 'app.unhealthy', run.appId, { app: row?.name, note: res.note })
      } else if (run.health === 'unknown' && run.healthFails < FAILS_BEFORE_FAILING) {
        // keep "unknown" until it either passes or fails three times
      }
    }
  }
}

function startHealthTimer(): void {
  if (healthTimer || process.env['DDCC_SMOKE_TEST'] === '1') return
  healthTimer = setInterval(() => {
    if (![...runs.values()].some((r) => r.status === 'running' || r.status === 'starting')) {
      clearInterval(healthTimer!)
      healthTimer = null
      return
    }
    void runHealthChecks().catch(() => undefined)
  }, HEALTH_EVERY_MS)
  healthTimer.unref()
}

/** After a crash: start again when the administrator turned that on, at most 3 times in 10 minutes. */
async function maybeRestart(appId: string, actorId: string): Promise<void> {
  const app = await getPrisma().appUnit.findUnique({ where: { id: appId }, select: { name: true, restartOnCrash: true } }).catch(() => null)
  const run = runs.get(appId)
  if (!app?.restartOnCrash || !run || run.status !== 'crashed') return
  const recent = recentRestarts(appId)
  if (recent.length >= RESTART_LIMIT) {
    pushLine(run, `[DDCC] Not starting ${app.name} again: it already stopped by itself ${RESTART_LIMIT} times in 10 minutes. Check its output.`)
    await audit(null, 'app.restartGaveUp', appId, { app: app.name, restarts: recent.length })
    return
  }
  pushLine(run, `[DDCC] ${app.name} will be started again in 3 seconds (restart ${recent.length + 1} of ${RESTART_LIMIT}).`)
  await new Promise((r) => setTimeout(r, process.env['DDCC_SMOKE_TEST'] === '1' ? 500 : 3000))
  // Stopped, started or changed meanwhile: leave it alone.
  if (runs.get(appId) !== run || run.status !== 'crashed') return
  recent.push(Date.now())
  restartLog.set(appId, recent)
  const previous = run.lines.slice(-50)
  const r = await startAppAs(appId, actorId, true)
  if (!r.ok) {
    pushLine(run, `[DDCC] Could not start ${app.name} again: ${r.error}`)
    return
  }
  // Keep the last lines of the crashed run above the new output.
  const next = runs.get(appId)
  if (next && next !== run) {
    next.lines.unshift(...previous, '[DDCC] ---- started again ----')
    next.lineCount += previous.length + 1
  }
}

// Whole projects: one sequence per project.
const projectRuns = new Map<string, ProjectRun>()

/** The project's apps in start order: apps they need first, then by start order and name. Null when they need each other. */
async function startOrderOf(projectId: string) {
  const apps = await getPrisma().appUnit.findMany({ where: { projectId }, include: { dependsOn: true }, orderBy: [{ startOrder: 'asc' }, { name: 'asc' }] })
  const ids = new Set(apps.map((a) => a.id))
  const done = new Set<string>()
  const order: typeof apps = []
  let left = [...apps]
  while (left.length) {
    const next = left.find((a) => a.dependsOn.every((d) => done.has(d.dependsOnId) || !ids.has(d.dependsOnId)))
    if (!next) return null
    order.push(next)
    done.add(next.id)
    left = left.filter((a) => a !== next)
  }
  return order
}

const isActive = (r: Run | undefined): boolean => !!r && (r.status === 'starting' || r.status === 'running' || r.status === 'stopping')

/**
 * Start the project in order (Phase 6 step 3). Phase 5 step 2: `roles` starts only the apps with those roles plus
 * the apps they need first; `restart` stops those apps first (last started first), then starts them again.
 */
export async function startProject(actor: Actor, req: { projectId?: unknown; roles?: unknown; restart?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators start projects.' }
  const projectId = String(req?.projectId ?? '')
  const project = await getPrisma().project.findUnique({ where: { id: projectId }, select: { id: true, name: true } })
  if (!project) return { ok: false, error: 'Project not found.' }
  const current = projectRuns.get(projectId)
  if (current && (current.state === 'starting' || current.state === 'stopping')) return { ok: false, error: `${project.name} is already ${current.state === 'starting' ? 'starting' : 'stopping'}.` }
  const all = await startOrderOf(projectId)
  if (!all) return { ok: false, error: 'Some apps need each other, so there is no start order. Fix "Needs running first" in the Details.' }
  if (!all.length) return { ok: false, error: `${project.name} has no apps.` }
  const roles = Array.isArray(req?.roles) ? req.roles.map(String) : []
  if (roles.some((r) => !APP_ROLES.includes(r as AppRoleKey))) return { ok: false, error: 'Unknown role.' }
  let order = all
  if (roles.length) {
    const want = new Set(all.filter((a) => roles.includes(a.role)).map((a) => a.id))
    if (!want.size) return { ok: false, error: `${project.name} has no ${roles.map((r) => APP_ROLE_LABELS[r as AppRoleKey]).join(' / ')} app.` }
    for (let grew = true; grew; ) {
      grew = false
      for (const a of all)
        for (const d of want.has(a.id) ? a.dependsOn : [])
          if (!want.has(d.dependsOnId) && all.some((x) => x.id === d.dependsOnId)) {
            want.add(d.dependsOnId)
            grew = true
          }
    }
    order = all.filter((a) => want.has(a.id))
  }
  const restart = req?.restart === true
  const pr: ProjectRun = {
    projectId,
    state: 'starting',
    steps: order.map((a) => ({ appId: a.id, name: a.name, state: 'waiting', note: null })),
    message: null,
    startedAt: new Date().toISOString(),
    endedAt: null
  }
  projectRuns.set(projectId, pr)
  await audit(actor.id, restart ? 'project.restartAll' : 'project.startAll', projectId, { project: project.name, order: order.map((a) => a.name), roles })
  void (async () => {
    if (restart) {
      for (const app of [...order].reverse()) {
        const run = runs.get(app.id)
        if (!isActive(run) || run!.task !== 'run') continue
        const step = pr.steps.find((x) => x.appId === app.id)!
        step.note = 'stopping first'
        const r = await stopAppAs(app.id, actor.id)
        step.note = r.ok ? null : `could not stop: ${r.error}`
      }
    }
    await runSequence(pr, order, actor.id, project.name)
  })()
  return { ok: true }
}

async function runSequence(pr: ProjectRun, order: NonNullable<Awaited<ReturnType<typeof startOrderOf>>>, actorId: string, projectName: string): Promise<void> {
  const stepOf = (id: string): ProjectRunStep | undefined => pr.steps.find((s) => s.appId === id)
  const up = (s: ProjectRunStep | undefined): boolean => !!s && (s.state === 'running' || s.state === 'already')
  for (const app of order) {
    if (pr.state !== 'starting') return
    const step = stepOf(app.id)!
    const blocker = app.dependsOn.map((d) => stepOf(d.dependsOnId)).find((s) => s && !up(s))
    if (blocker) {
      step.state = 'skipped'
      step.note = `needs ${blocker.name}, which is not running`
      continue
    }
    if (!app.startCommand) {
      step.state = 'skipped'
      step.note = 'has no start script'
      continue
    }
    if (!app.commandsApproved) {
      step.state = 'skipped'
      step.note = 'its start script is not approved'
      continue
    }
    if (isActive(runs.get(app.id)) && runs.get(app.id)!.task === 'run') {
      step.state = 'already'
      step.note = 'was already running'
      continue
    }
    step.state = 'starting'
    const r = await startAppAs(app.id, actorId, false)
    if (!r.ok) {
      step.state = 'failed'
      step.note = r.error ?? 'could not start'
      continue
    }
    // Ready: the port answers (or, without a port, it keeps running for 3 seconds); then the health path, if set.
    const until = Date.now() + READY_TIMEOUT_MS + 5000
    let run = runs.get(app.id)!
    if (!app.port) await new Promise((res) => setTimeout(res, 3000))
    while (pr.state === 'starting' && !run.ready && run.status === 'starting' && Date.now() < until) {
      await new Promise((res) => setTimeout(res, 300))
      run = runs.get(app.id)!
    }
    if (run.status === 'crashed' || run.status === 'stopped') {
      step.state = 'failed'
      step.note = `stopped by itself (exit code ${run.exitCode ?? 'none'})`
      continue
    }
    if (!run.ready) {
      step.state = 'failed'
      step.note = `port ${app.port} did not answer within ${READY_TIMEOUT_MS / 1000} s`
      continue
    }
    if (app.healthPath && app.port) {
      let res = await checkOnce(app.port, app.healthPath)
      const healthUntil = Date.now() + 60000
      while (!res.ok && pr.state === 'starting' && run.status === 'running' && Date.now() < healthUntil) {
        await new Promise((r2) => setTimeout(r2, 1000))
        res = await checkOnce(app.port, app.healthPath)
      }
      run.healthNote = res.note
      run.health = res.ok ? 'ok' : 'failing'
      if (!res.ok) {
        step.state = 'failed'
        step.note = `health check failing: ${res.note}`
        continue
      }
    }
    step.state = 'running'
    step.note = app.healthPath ? `healthy (${run.healthNote})` : app.port ? `answers on port ${app.port}` : 'running (no port to check)'
  }
  if (pr.state !== 'starting') return
  const failed = pr.steps.filter((s) => s.state === 'failed')
  const skipped = pr.steps.filter((s) => s.state === 'skipped')
  const running = pr.steps.filter((s) => s.state === 'running' || s.state === 'already')
  pr.state = failed.length ? 'failed' : 'started'
  pr.endedAt = new Date().toISOString()
  pr.message = `${running.length} of ${pr.steps.length} running.${failed.length ? ` Did not start: ${failed.map((s) => s.name).join(', ')}.` : ''}${skipped.length ? ` Skipped: ${skipped.map((s) => s.name).join(', ')}.` : ''}`
  await audit(actorId, failed.length ? 'project.startFailed' : 'project.started', pr.projectId, { project: projectName, message: pr.message })
}

/** Stops the project's apps, last started first. */
export async function stopProject(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators stop projects.' }
  const projectId = String(req?.projectId ?? '')
  const order = (await startOrderOf(projectId)) ?? (await getPrisma().appUnit.findMany({ where: { projectId }, include: { dependsOn: true } }))
  const pr: ProjectRun = projectRuns.get(projectId) ?? { projectId, state: 'idle', steps: order.map((a) => ({ appId: a.id, name: a.name, state: 'waiting', note: null })), message: null, startedAt: null, endedAt: null }
  pr.state = 'stopping'
  projectRuns.set(projectId, pr)
  const errors: string[] = []
  for (const app of [...order].reverse()) {
    const step = pr.steps.find((s) => s.appId === app.id)
    if (!isActive(runs.get(app.id))) continue
    const r = await stopAppAs(app.id, actor.id)
    if (!r.ok) errors.push(`${app.name}: ${r.error}`)
    else if (step) {
      step.state = 'stopped'
      step.note = null
    }
  }
  pr.state = 'stopped'
  pr.endedAt = new Date().toISOString()
  pr.message = errors.length ? `Some apps did not stop: ${errors.join('; ')}` : 'All apps of the project are stopped.'
  await audit(actor.id, 'project.stopped', projectId, { errors })
  return errors.length ? { ok: false, error: pr.message } : { ok: true }
}

export async function projectRunStatus(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ProjectRun | null> {
  if (!isAdmin(actor)) return null
  const projectId = String(req?.projectId ?? '')
  return projectRuns.get(projectId) ?? { projectId, state: 'idle', steps: [], message: null, startedAt: null, endedAt: null }
}

// ---------------------------------------------------------------- "Running apps" overview (Phase 6 step 4)

/** Everything DDCC started on this computer: running ones first, then those that stopped by themselves. */
export async function runningOverview(actor: Actor): Promise<RunningOverview | null> {
  if (!isAdmin(actor)) return null
  const shown = [...runs.values()].filter((r) => isActive(r) || r.status === 'crashed')
  const apps = await getPrisma().appUnit.findMany({
    where: { id: { in: shown.map((r) => r.appId) } },
    select: { id: true, name: true, healthPath: true, restartOnCrash: true, project: { select: { id: true, name: true } } }
  })
  const byId = new Map(apps.map((a) => [a.id, a]))
  const active = shown.filter((r) => isActive(r))
  const sample = active.length ? await sampleProcesses() : null
  const rows: RunningOverviewRow[] = []
  for (const run of shown) {
    const app = byId.get(run.appId)
    if (!app) continue
    const use = sample && isActive(run) ? usageOf(run.appId, run.pid, sample) : { memory: null, cpu: null, processes: 0 }
    rows.push({
      ...view(run, run.appId, app),
      appName: app.name,
      projectId: app.project.id,
      projectName: app.project.name,
      memory: use.memory,
      cpu: use.cpu,
      processes: use.processes,
      uptimeSeconds: isActive(run) ? Math.round((Date.now() - run.startedAt.getTime()) / 1000) : null
    })
  }
  rows.sort((x, y) => Number(isActive(runs.get(y.appId))) - Number(isActive(runs.get(x.appId))) || x.projectName.localeCompare(y.projectName) || x.appName.localeCompare(y.appName))
  const live = rows.filter((r) => r.memory !== null)
  const cpus = live.map((r) => r.cpu).filter((c): c is number => c !== null)
  return {
    rows,
    totals: { running: active.length, memory: live.reduce((n, r) => n + (r.memory ?? 0), 0), cpu: cpus.length ? Math.round(cpus.reduce((n, c) => n + c, 0) * 10) / 10 : null },
    sampledAt: sample ? new Date(sample.at).toISOString() : null,
    sampleError: sample?.error ?? null
  }
}

/** "Stop all": every app and install DDCC started, by an administrator. */
export async function stopEverything(actor: Actor): Promise<ActionResult & { stopped?: number }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators stop apps.' }
  const active = [...runs.values()].filter((r) => r.status === 'starting' || r.status === 'running')
  const results = await Promise.all(active.map((r) => stopAppAs(r.appId, actor.id)))
  const failed = results.filter((r) => !r.ok).length
  await getPrisma()
    .auditLog.create({ data: { actorId: actor.id, action: 'app.stoppedAll', targetType: 'AppUnit', targetId: null, details: { stopped: active.length - failed, failed } as never } })
    .catch(() => undefined)
  return failed ? { ok: false, error: `${failed} app(s) did not stop within 10 seconds.` } : { ok: true, stopped: active.length }
}

/** Folders of apps that are running or installing now (cleanup must not touch their packages). */
export async function activeAppFolders(): Promise<string[]> {
  const ids = [...runs.values()].filter((r) => isActive(r)).map((r) => r.appId)
  if (!ids.length) return []
  const apps = await getPrisma().appUnit.findMany({ where: { id: { in: ids } }, select: { path: true } })
  return apps.map((a) => a.path)
}
