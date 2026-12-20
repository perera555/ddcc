import { execFile, spawn } from 'node:child_process'
import { existsSync, lstatSync, statSync } from 'node:fs'
import { delimiter, extname, join } from 'node:path'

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
  'winget.version': { program: 'winget', args: ['--version'] }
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
  'install.docker': 'Docker.DockerDesktop'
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

export function runAllowed(id: AllowedCommand): Promise<ExecResult> {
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
      { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true, windowsVerbatimArguments: verbatim, shell: false },
      (err, stdout, stderr) => {
        const output = `${stdout ?? ''}${stderr ?? ''}`.trim().slice(0, 2000)
        const timedOut = err && 'killed' in err && err.killed
        resolve({
          path,
          ok: !err,
          output,
          error: err ? (timedOut ? `No answer within ${TIMEOUT_MS / 1000} s.` : `Exited with an error${'code' in err ? ` (${String(err.code)})` : ''}.`) : null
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
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' }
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
