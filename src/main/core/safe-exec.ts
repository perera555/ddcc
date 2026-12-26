import { execFile, spawn } from 'node:child_process'
import { existsSync, lstatSync, statSync } from 'node:fs'
import { basename, delimiter, extname, isAbsolute, join } from 'node:path'

/**
 * The ONLY way DDCC runs external programs. Rules:
 *  - commands come from the allowlist below, by id; callers cannot pass a program or arguments;
 *  - no shell (except cmd.exe for .cmd/.bat launchers, with fixed arguments only);
 *  - a time limit, hidden window and capped output.
 * New commands are added here, in code review, never at run time.
 */
const ALLOWED = {
  'node.version': { program: 'node', args: ['--version'] },
  'npm.version': { program: 'npm', args: ['--version'] },
  'pnpm.version': { program: 'pnpm', args: ['--version'] },
  'yarn.version': { program: 'yarn', args: ['--version'] },
  'git.version': { program: 'git', args: ['--version'] },
  'python.version': { program: 'python', args: ['--version'] },
  'py.version': { program: 'py', args: ['-3', '--version'] },
  'php.version': { program: 'php', args: ['--version'] },
  'java.version': { program: 'java', args: ['-version'] },
  'dotnet.version': { program: 'dotnet', args: ['--version'] },
  'docker.version': { program: 'docker', args: ['--version'] },
  'winget.version': { program: 'winget', args: ['--version'] },
  // Windows' saved program search path (read-only), so newly installed programs are found without restarting DDCC.
  'reg.pathMachine': { program: 'reg', args: ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', '/v', 'Path'] },
  'reg.pathUser': { program: 'reg', args: ['query', 'HKCU\\Environment', '/v', 'Path'] }
} as const

/**
 * Installs through Windows Package Manager (winget), from its official "winget" source only.
 * Fixed package ids; never run without the administrator's confirmation (enforced by the
 * caller with a one-time token). Licence acceptance is part of that confirmation.
 */
const WINGET_INSTALL_ARGS = ['--exact', '--source', 'winget', '--silent', '--disable-interactivity', '--accept-package-agreements', '--accept-source-agreements']
export const INSTALLS = {
  'install.node': 'OpenJS.NodeJS.LTS',
  'install.git': 'Git.Git',
  'install.python': 'Python.Python.3.13',
  'install.java': 'EclipseAdoptium.Temurin.21.JDK',
  'install.dotnet': 'Microsoft.DotNet.SDK.10',
  'install.pnpm': 'pnpm.pnpm',
  'install.yarn': 'Yarn.Yarn',
  'install.php': 'PHP.PHP.NTS.8.4',
  'install.docker': 'Docker.DockerDesktop',
  'install.gitleaks': 'Gitleaks.Gitleaks',
  'install.trivy': 'AquaSecurity.Trivy',
  'install.clamav': 'Cisco.ClamAV',
  'install.zap': 'ZAP.ZAP'
} as const
export type AllowedInstall = keyof typeof INSTALLS

/** The exact command line shown to the administrator before they confirm. */
export function installCommandLine(id: AllowedInstall): string {
  return ['winget', 'install', '--id', INSTALLS[id], ...WINGET_INSTALL_ARGS].join(' ')
}

export type AllowedCommand = keyof typeof ALLOWED

/** For the security centre: how many fixed commands exist. */
export function allowlistSummary(): { checks: number; installs: number } {
  return { checks: Object.keys(ALLOWED).length, installs: Object.keys(INSTALLS).length }
}

export interface ExecResult {
  /** null when the program was not found. */
  path: string | null
  ok: boolean
  /** stdout and stderr together (some tools, e.g. java, print versions on stderr). */
  output: string
  error: string | null
}

const TIMEOUT_MS = 8000
const MAX_OUTPUT = 64 * 1024

/**
 * A runnable file. Windows "app execution aliases" (winget.exe, the Store python.exe in
 * WindowsApps) are reparse points that refuse stat() with EACCES, but they do run.
 */
function isProgram(candidate: string): boolean {
  if (!existsSync(candidate)) {
    try {
      return lstatSync(candidate).isSymbolicLink()
    } catch {
      return false
    }
  }
  try {
    return statSync(candidate).isFile()
  } catch {
    return lstatSync(candidate).isSymbolicLink()
  }
}

/** Finds a program on PATH the way Windows does (PATHEXT), without running a shell. */
export function findOnPath(program: string): string | null {
  const dirs = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean)
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.com'] : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir.replace(/^"|"$/g, ''), program + ext)
      try {
        if (isProgram(candidate)) return candidate
      } catch {
        // unreadable folder on PATH: skip
      }
    }
  }
  return null
}

/**
 * Runs an allowlisted version check. A check that gives no answer in time is tried once more with
 * more time: on a busy or slow PC (e.g. a program on a USB drive) the first start can be slow, and
 * reporting a working tool as "not working" would send people to fix something that is fine.
 */
export async function runAllowed(id: AllowedCommand): Promise<ExecResult> {
  const first = await runAllowedOnce(id, TIMEOUT_MS)
  return first.timedOut ? runAllowedOnce(id, TIMEOUT_MS * 3) : first
}

function runAllowedOnce(id: AllowedCommand, timeoutMs: number): Promise<ExecResult & { timedOut?: boolean }> {
  const entry = Object.hasOwn(ALLOWED, id) ? ALLOWED[id] : undefined
  if (!entry) return Promise.resolve({ path: null, ok: false, output: '', error: 'Command not allowed.' })
  const path = findOnPath(entry.program)
  if (!path) return Promise.resolve({ path: null, ok: false, output: '', error: 'Not found.' })

  const isScript = ['.cmd', '.bat'].includes(extname(path).toLowerCase())
  // .cmd/.bat launchers (npm, yarn, pnpm) need cmd.exe. The command line is built only from
  // the allowlist and the resolved path; nothing comes from the user or a project.
  const [file, args, verbatim] = isScript
    ? ([process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `""${path}" ${entry.args.join(' ')}"`], true] as const)
    : ([path, [...entry.args], false] as const)

  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: MAX_OUTPUT, windowsHide: true, windowsVerbatimArguments: verbatim, shell: false },
      (err, stdout, stderr) => {
        const output = `${stdout ?? ''}${stderr ?? ''}`.trim().slice(0, 2000)
        const timedOut = !!(err && 'killed' in err && err.killed)
        resolve({
          path,
          ok: !err,
          output,
          error: err ? (timedOut ? `No answer within ${timeoutMs / 1000} s.` : `Exited with an error${'code' in err ? ` (${String(err.code)})` : ''}.`) : null,
          timedOut
        })
      }
    )
  })
}

export interface CloneOptions {
  /** Canonical https address from parseRepoUrl (checked again here). */
  url: string
  branch: string | null
  /** New folder; must not exist yet. */
  dest: string
  /** GitHub sign-in (GIT_CONFIG_* header settings from git/github-auth.ts); never on the command line */
  authEnv?: Record<string, string>
}

export interface CloneResult {
  ok: boolean
  /** Last part of git's output, for explanations. */
  outputTail: string
  error: string | null
}

const CLONE_TIMEOUT_MS = 20 * 60 * 1000
let extraGitConfig: string[] = []
/** Test-only: extra "-c key=value" settings (e.g. to serve a GitHub address from a local folder). */
export function setGitTestConfig(config: string[]): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Only available in the smoke test.')
  extraGitConfig = config
}

/**
 * git clone with fixed, safe options:
 *  - https only (every other transport, including ext:: and file, is blocked, also for submodules);
 *  - submodules not fetched; no prompts for passwords (stored Windows Git sign-ins may be used silently);
 *  - "--" before the address and folder so neither can be read as an option; no shell.
 * Cloning never runs code from the repository (hooks are not cloned).
 */
export function runGitClone(opts: CloneOptions, onProgress: (line: string) => void): Promise<CloneResult> {
  if (!/^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.git$/.test(opts.url)) {
    return Promise.resolve({ ok: false, outputTail: '', error: 'Address not allowed.' })
  }
  if (opts.branch !== null && (!/^[A-Za-z0-9._/-]{1,100}$/.test(opts.branch) || opts.branch.startsWith('-'))) {
    return Promise.resolve({ ok: false, outputTail: '', error: 'Branch not allowed.' })
  }
  if (existsSync(opts.dest)) return Promise.resolve({ ok: false, outputTail: '', error: 'The folder already exists.' })
  const git = findOnPath('git')
  if (!git) return Promise.resolve({ ok: false, outputTail: '', error: 'Git is not installed. See the System tab.' })

  const config = ['protocol.allow=never', 'protocol.https.allow=always', 'core.longpaths=true', 'credential.interactive=never', ...extraGitConfig]
  const args = [
    ...config.flatMap((c) => ['-c', c]),
    'clone',
    '--progress',
    '--no-recurse-submodules',
    ...(opts.branch ? ['--branch', opts.branch, '--single-branch'] : []),
    '--',
    opts.url,
    opts.dest
  ]
  return new Promise((resolve) => {
    let tail = ''
    const child = spawn(git, args, {
      windowsHide: true,
      shell: false,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', ...(opts.authEnv ?? {}) }
    })
    const timer = setTimeout(() => child.kill(), CLONE_TIMEOUT_MS)
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString('utf8')
      tail = (tail + text).slice(-4000)
      for (const line of text.split(/\r|\n/)) if (line.trim()) onProgress(line.trim())
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, outputTail: tail, error: `Could not start Git: ${e.message}` })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, outputTail: tail, error: code === 0 ? null : signal ? 'Stopped after 20 minutes.' : `Git finished with code ${code}.` })
    })
  })
}

export interface InstallResult {
  ok: boolean
  exitCode: number | null
  /** The last part of winget's output (progress bars removed). */
  outputTail: string
  error: string | null
}

const INSTALL_TIMEOUT_MS = 30 * 60 * 1000
const TAIL_CHARS = 4000

/** Runs one allowlisted winget install. Long-running; output kept to a short tail. */
export function runInstall(id: AllowedInstall): Promise<InstallResult> {
  const packageId = Object.hasOwn(INSTALLS, id) ? INSTALLS[id] : undefined
  if (!packageId) return Promise.resolve({ ok: false, exitCode: null, outputTail: '', error: 'Install not allowed.' })
  if (process.platform !== 'win32') {
    const how = process.platform === 'darwin' ? 'with Homebrew (brew.sh) or the maker’s installer' : 'with your system’s package manager (for example apt or dnf) or the maker’s installer'
    return Promise.resolve({ ok: false, exitCode: null, outputTail: '', error: `Automatic installs use Windows Package Manager and are only available on Windows. Install it ${how}, then click Check again.` })
  }
  const winget = findOnPath('winget')
  if (!winget) return Promise.resolve({ ok: false, exitCode: null, outputTail: '', error: 'Windows Package Manager (winget) is not available.' })

  return new Promise((resolve) => {
    let tail = ''
    const keep = (chunk: Buffer): void => {
      tail = (tail + chunk.toString('utf8')).slice(-TAIL_CHARS * 2)
    }
    const child = spawn(winget, ['install', '--id', packageId, ...WINGET_INSTALL_ARGS], { windowsHide: true, shell: false })
    const timer = setTimeout(() => child.kill(), INSTALL_TIMEOUT_MS)
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const clean = (): string =>
      tail
        .split(/\r?\n|\r/)
        .map((l) => l.replace(/[█▒░\u2580-\u259f]+/g, '').trim())
        .filter((l) => l && !/^[-\\|/]$/.test(l) && !/^\d+(\.\d+)? ?[KMG]?B \/ /.test(l))
        .join('\n')
        .slice(-TAIL_CHARS)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, exitCode: null, outputTail: clean(), error: `Could not start winget: ${e.message}` })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      const timedOut = signal !== null
      resolve({
        ok: code === 0,
        exitCode: code,
        outputTail: clean(),
        error: code === 0 ? null : timedOut ? 'Stopped after 30 minutes without finishing.' : `winget finished with code ${code}.`
      })
    })
  })
}

// ── Security tools (Phase 12 step 10) ────────────────────────────────────────

/**
 * Optional security tools. The program is a file DDCC found itself (known install folders, PATH) or an
 * administrator-chosen file with the expected name; arguments come only from the fixed templates below.
 * Parameters are absolute paths checked here (never starting with "-"), so nothing from a project or a
 * request can add options. These tools only read files (Gitleaks, Trivy, ClamAV) or visit a website the
 * administrator confirmed they own, passively (ZAP: spider + passive scan, no attacks).
 */
export type ToolCommand =
  | 'gitleaks.version'
  | 'gitleaks.dir'
  | 'trivy.version'
  | 'trivy.config'
  | 'clamscan.version'
  | 'clamscan.stdin'
  | 'clamscan.dir'
  | 'zap.version'
  | 'zap.autorun'

export interface ToolParams {
  target?: string
  out?: string
  cache?: string
  jar?: string
  home?: string
  plan?: string
  config?: string
}

// Windows programs end in .exe; on Mac and Linux the same programs have no ending.
const TOOL_PROGRAM: Record<ToolCommand, RegExp> = {
  'gitleaks.version': /^gitleaks(\.exe)?$/i,
  'gitleaks.dir': /^gitleaks(\.exe)?$/i,
  'trivy.version': /^trivy(\.exe)?$/i,
  'trivy.config': /^trivy(\.exe)?$/i,
  'clamscan.version': /^clamscan(\.exe)?$/i,
  'clamscan.stdin': /^clamscan(\.exe)?$/i,
  'clamscan.dir': /^clamscan(\.exe)?$/i,
  'zap.version': /^java(\.exe)?$/i,
  'zap.autorun': /^java(\.exe)?$/i
}

const need = (p: ToolParams, k: keyof ToolParams): string => {
  const v = p[k]
  if (!v) throw new Error(`missing ${k}`)
  return v
}

function toolArgs(id: ToolCommand, p: ToolParams): string[] {
  switch (id) {
    case 'gitleaks.version':
      return ['version']
    case 'gitleaks.dir':
      return ['dir', need(p, 'target'), '--config', need(p, 'config'), '--report-format', 'json', '--report-path', need(p, 'out'), '--redact', '--no-banner', '--exit-code', '0', '--max-target-megabytes', '5', '--log-level', 'error', '--timeout', '1200']
    case 'trivy.version':
      return ['--version']
    case 'trivy.config':
      return ['fs', '--scanners', 'misconfig', '--format', 'json', '--output', need(p, 'out'), '--cache-dir', need(p, 'cache'), '--quiet', '--timeout', '15m', '--skip-dirs', '**/node_modules', '--skip-dirs', '**/.git', need(p, 'target')]
    case 'clamscan.version':
      return ['--version']
    case 'clamscan.stdin':
      return ['--no-summary', '-']
    case 'clamscan.dir':
      return ['--recursive', '--infected', '--no-summary', '--max-filesize=100M', '--max-scansize=400M', need(p, 'target')]
    case 'zap.version':
      return ['-Xmx512m', '-jar', need(p, 'jar'), '-cmd', '-version', '-dir', need(p, 'home')]
    case 'zap.autorun':
      return ['-Xmx1g', '-jar', need(p, 'jar'), '-cmd', '-autorun', need(p, 'plan'), '-dir', need(p, 'home')]
  }
}

export interface ToolExecResult {
  ok: boolean
  exitCode: number | null
  stdout: string
  stderr: string
  error: string | null
}

/** The normal environment, minus variables that would point a tool at another configuration. */
function toolEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' }
  for (const k of ['GITLEAKS_CONFIG', 'GITLEAKS_CONFIG_TOML', 'TRIVY_CONFIG', 'TRIVY_IGNOREFILE']) delete env[k]
  return env
}

export function runToolCommand(id: ToolCommand, program: string, params: ToolParams, opts: { timeoutMs: number; stdin?: Buffer; cwd?: string }): Promise<ToolExecResult> {
  const fail = (error: string): Promise<ToolExecResult> => Promise.resolve({ ok: false, exitCode: null, stdout: '', stderr: '', error })
  if (!Object.hasOwn(TOOL_PROGRAM, id)) return fail('Command not allowed.')
  if (!isAbsolute(program) || !TOOL_PROGRAM[id].test(basename(program)) || !isProgram(program)) return fail('Program not allowed.')
  for (const v of Object.values(params)) {
    if (typeof v !== 'string' || !isAbsolute(v) || v.startsWith('-') || /["\r\n\0]/.test(v)) return fail('Parameter not allowed.')
  }
  let args: string[]
  try {
    args = toolArgs(id, params)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  return new Promise((resolve) => {
    const child = execFile(
      program,
      args,
      { timeout: opts.timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true, shell: false, cwd: opts.cwd, env: toolEnv() },
      (err, stdout, stderr) => {
        const code = err && typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : err ? null : 0
        const timedOut = !!err && 'killed' in err && err.killed
        resolve({
          ok: !err,
          exitCode: code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '').slice(-8000),
          error: err ? (timedOut ? `Stopped after ${Math.round(opts.timeoutMs / 60000) || 1} minute(s) without finishing.` : (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'The program could not be started.' : `Exited with code ${code ?? 'unknown'}.`) : null
        })
      }
    )
    if (opts.stdin) {
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(opts.stdin)
    }
  })
}
