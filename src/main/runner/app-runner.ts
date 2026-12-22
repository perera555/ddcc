import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { extname, join } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import type { InstallInput, InstallPlan, RunningApp, RunStatus } from '../../shared/runner'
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
  task: 'run' | 'install'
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
  if (current && (current.status === 'starting' || current.status === 'running' || current.status === 'stopping')) return { ok: false, error: current.task === 'install' ? `${app.name}'s packages are being installed. Wait until that ends.` : `${app.name} is already running.` }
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

  const run = launch({ appId, name: app.name, project: app.project.name, path: app.path }, 'run', exe, ['run', cmd.script], app.startCommand!, app.port, actor.id)
  if (typeof run === 'string') return { ok: false, error: run }
  pushLine(run, `[DDCC] Starting ${app.name}: ${run.command}${app.port ? ` (port ${app.port}, this computer only)` : ''}`)
  await audit(actor.id, 'app.started', appId, { app: app.name, project: app.project.name, command: run.command, port: app.port })
  void watchReady(run)
  return { ok: true }
}

/** The environment for a project's program: DDCC's own settings are not passed on; the app is told to stay on this computer. */
function appEnv(port: number | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(DDCC_|ELECTRON_|NODE_OPTIONS$)/i.test(k)) env[k] = v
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
function launch(app: AppRef, task: Run['task'], exe: string, args: string[], command: string, port: number | null, actorId: string): Run | string {
  const isScript = ['.cmd', '.bat'].includes(extname(exe).toLowerCase())
  // Every argument is DDCC's own (script names are checked against [\w:.@/-]), so quoting for cmd.exe is safe.
  const [file, argv, verbatim] = isScript
    ? ([process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `""${exe}" ${args.join(' ')}"`], true] as const)
    : ([exe, args, false] as const)
  let child: ChildProcess
  try {
    child = spawn(file, [...argv], { cwd: app.path, env: appEnv(port), windowsHide: true, windowsVerbatimArguments: verbatim, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    return `${app.name} could not be started: ${(err as Error).message}`
  }
  if (!child.pid) return `${app.name} could not be started.`
  const run: Run = { appId: app.appId, task, child, pid: child.pid, status: task === 'install' ? 'running' : 'starting', command, port: task === 'install' ? null : port, startedAt: new Date(), endedAt: null, exitCode: null, stopRequested: false, lines: [], lineCount: 0, exposure: 'unknown', actorId }
  runs.set(app.appId, run)
  const out = { text: '' }
  const err = { text: '' }
  child.stdout?.setEncoding('utf8').on('data', (c: string) => addOutput(run, c, out))
  child.stderr?.setEncoding('utf8').on('data', (c: string) => addOutput(run, c, err))
  child.once('exit', (code) => {
    if (out.text) pushLine(run, out.text)
    if (err.text) pushLine(run, err.text)
    run.endedAt = new Date()
    run.exitCode = code
    const failed = !run.stopRequested && (task === 'run' || code !== 0)
    run.status = failed ? 'crashed' : 'stopped'
    let action: string
    if (task === 'install') {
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
  if (run.task === 'install') pushLine(run, '[DDCC] Stopping the install…')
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
  if (!run) return { appId, task: 'run', status: 'stopped', pid: null, command: null, port: null, startedAt: null, endedAt: null, exitCode: null, exposure: 'unknown', url: null, lineCount: 0 }
  return {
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
