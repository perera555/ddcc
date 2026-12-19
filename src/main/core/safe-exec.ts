import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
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
  'docker.version': { program: 'docker', args: ['--version'] }
} as const

export type AllowedCommand = keyof typeof ALLOWED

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

/** Finds a program on PATH the way Windows does (PATHEXT), without running a shell. */
export function findOnPath(program: string): string | null {
  const dirs = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean)
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.com'] : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir.replace(/^"|"$/g, ''), program + ext)
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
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
