import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { GitChange, GitCommitRow, GitProjectView, GitRepoView } from '../../shared/git'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { findOnPath } from '../core/safe-exec'
import { getPrisma } from '../database/client'

/**
 * Git for projects (Phase 9). Every command:
 *  - is git itself with arguments built by DDCC (no shell, "--" before paths);
 *  - runs with hooks switched off (core.hooksPath = an empty DDCC folder), no file monitor, no pager, no colours,
 *    no password prompts, https-only transports and no automatic maintenance;
 *  - is refused when the repository's own settings would make Git run programs (filters, diff programs,
 *    ssh commands, credential helpers, included settings files …), so opening a project never runs its code.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'

let extraConfig: string[] = []
/** Test-only: extra "-c key=value" settings (a local folder standing in for GitHub). */
export function setGitTestConfig(config: string[]): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Only available in the smoke test.')
  extraConfig = config
}

function emptyHooksDir(): string {
  const d = join(paths.root, 'git-no-hooks')
  mkdirSync(d, { recursive: true })
  return d
}

function baseConfig(): string[] {
  return [
    'core.hooksPath=' + emptyHooksDir(),
    'core.fsmonitor=false',
    'core.untrackedCache=false',
    'core.quotepath=false',
    'core.pager=cat',
    'color.ui=false',
    'credential.interactive=never',
    'protocol.allow=never',
    'protocol.https.allow=always',
    'gc.auto=0',
    'maintenance.auto=false',
    'advice.detachedHead=false',
    'commit.gpgSign=false',
    'tag.gpgSign=false',
    'core.sshCommand=ssh-not-allowed',
    ...extraConfig
  ]
}

export interface GitRun {
  ok: boolean
  code: number | null
  out: string
  err: string
}

/** Runs git in a repository folder; extraEnv may carry a token through GIT_CONFIG_* (never on the command line). */
export function runGit(cwd: string, args: string[], extraEnv: Record<string, string> = {}, timeoutMs = 120000): Promise<GitRun> {
  const git = findOnPath('git')
  if (!git) return Promise.resolve({ ok: false, code: null, out: '', err: 'Git is not installed. See the System tab.' })
  const full = [...baseConfig().flatMap((c) => ['-c', c]), '--no-pager', ...args]
  return new Promise((resolveRun) => {
    let out = ''
    let err = ''
    const child = spawn(git, full, {
      cwd,
      windowsHide: true,
      shell: false,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...extraEnv }
    })
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.on('data', (c: Buffer) => {
      if (out.length < 8_000_000) out += c.toString('utf8')
    })
    child.stderr.on('data', (c: Buffer) => {
      err = (err + c.toString('utf8')).slice(-8000)
    })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolveRun({ ok: false, code: null, out, err: e.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolveRun({ ok: code === 0, code, out, err })
    })
  })
}

/** The repository's own .git/config (and the shared one of a worktree): read as text, never through git. */
function gitDirOf(top: string): string | null {
  const dotGit = join(top, '.git')
  try {
    const s = statSync(dotGit)
    if (s.isDirectory()) return dotGit
    const m = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(dotGit, 'utf8'))
    if (!m) return null
    const g = m[1]!.trim()
    return isAbsolute(g) ? g : resolve(top, g)
  } catch {
    return null
  }
}

/**
 * Repository settings that make Git start programs and that DDCC cannot switch off from outside. (Hooks, the file
 * monitor, the pager, signing and ssh are switched off or blocked for every command DDCC runs, so e.g. a Husky
 * hooks folder does not block a project.)
 */
const RISKY = [
  /^filter\..+\.(clean|smudge|process)$/,
  /^diff\..+\.(textconv|command)$/,
  /^diff\.external$/,
  /^merge\..+\.driver$/,
  /^core\.(askpass|alternaterefscommand)$/,
  /^credential\./,
  /^include(if\..+)?\.path$/,
  /^remote\..+\.(uploadpack|receivepack|vcs)$/,
  /^uploadpack\.packobjectshook$/
]

/** Reads git config text (simple INI form) into "section.sub.key" names. */
export function configKeys(text: string): string[] {
  const keys: string[] = []
  let section = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s+/, '')
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const sec = /^\[\s*([^\s\]"]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line)
    if (sec) {
      section = sec[2] !== undefined ? `${sec[1]!.toLowerCase()}.${sec[2]}` : sec[1]!.toLowerCase().replace(/^([^.]+)\./, '$1.')
      continue
    }
    const kv = /^([A-Za-z][A-Za-z0-9-]*)\s*(=|$)/.exec(line)
    if (kv && section) keys.push(`${section}.${kv[1]!.toLowerCase()}`)
  }
  return keys
}

/** What in this repository's settings would make Git run something; empty = safe to run git here. */
export function riskySettings(top: string): string[] {
  const gd = gitDirOf(top)
  if (!gd) return ['.git cannot be read']
  const files = [join(gd, 'config')]
  try {
    const common = readFileSync(join(gd, 'commondir'), 'utf8').trim()
    if (common) files.push(join(isAbsolute(common) ? common : resolve(gd, common), 'config'))
  } catch {
    // not a worktree
  }
  const found: string[] = []
  for (const f of files) {
    let text = ''
    try {
      text = readFileSync(f, 'utf8')
    } catch {
      continue
    }
    for (const k of configKeys(text)) if (RISKY.some((r) => r.test(k))) found.push(k)
  }
  return [...new Set(found)]
}

/** Nearest folder at or above `p` that holds .git (at most 6 levels up). */
export function repoTopOf(p: string): string | null {
  let d = resolve(p)
  for (let i = 0; i < 7; i++) {
    if (existsSync(join(d, '.git'))) return d
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  return null
}

/** "https://user:token@github.com/a/b.git" → "https://github.com/a/b.git" */
export function cleanRemote(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/i, '$1')
}

const STATE: Record<string, string> = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', T: 'type changed', U: 'conflict' }

/** git status --porcelain=v2 --branch -z */
export function parseStatus(out: string): Pick<GitRepoView, 'branch' | 'detached' | 'upstream' | 'ahead' | 'behind'> & { changes: GitChange[] } {
  const r = { branch: null as string | null, detached: false, upstream: null as string | null, ahead: 0, behind: 0, changes: [] as GitChange[] }
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!
    if (!line) continue
    if (line.startsWith('# branch.head ')) {
      const h = line.slice(14)
      r.detached = h === '(detached)'
      r.branch = r.detached ? null : h
    } else if (line.startsWith('# branch.upstream ')) r.upstream = line.slice(18)
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line)
      if (m) {
        r.ahead = Number(m[1])
        r.behind = Number(m[2])
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const f = line.split(' ')
      const xy = f[1]!
      const path = line.startsWith('1 ') ? f.slice(8).join(' ') : f.slice(9).join(' ')
      if (line.startsWith('2 ')) i++ // the original name of a rename follows
      if (xy[0] !== '.') r.changes.push({ path, state: STATE[xy[0]!] ?? xy[0]!, staged: true })
      if (xy[1] !== '.') r.changes.push({ path, state: STATE[xy[1]!] ?? xy[1]!, staged: false })
    } else if (line.startsWith('u ')) r.changes.push({ path: line.split(' ').slice(10).join(' '), state: 'conflict', staged: false })
    else if (line.startsWith('? ')) r.changes.push({ path: line.slice(2), state: 'untracked', staged: false })
  }
  return r
}

export function parseLog(out: string): GitCommitRow[] {
  return out
    .split('\x1e')
    .map((s) => s.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((rec) => {
      const [hash, short, author, date, subject] = rec.split('\x1f')
      return { hash: hash ?? '', short: short ?? '', author: author ?? '', date: date ?? '', subject: (subject ?? '').trim() }
    })
}

export async function repoView(top: string, apps: string[]): Promise<GitRepoView> {
  const view: GitRepoView = { path: top, apps, branch: null, detached: false, upstream: null, ahead: 0, behind: 0, changes: [], changesTotal: 0, commits: [], remotes: [], blocked: [], error: null }
  view.blocked = riskySettings(top)
  if (view.blocked.length) return view
  const st = await runGit(top, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
  if (!st.ok) {
    view.error = st.err.trim().split('\n').pop() || 'git status failed'
    return view
  }
  const s = parseStatus(st.out)
  Object.assign(view, { branch: s.branch, detached: s.detached, upstream: s.upstream, ahead: s.ahead, behind: s.behind })
  view.changesTotal = s.changes.length
  view.changes = s.changes.slice(0, 200)
  const log = await runGit(top, ['log', '-n', '30', '--no-show-signature', '--pretty=format:%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e'])
  // A new repository has no commits yet: that is not an error.
  if (log.ok) view.commits = parseLog(log.out)
  const rem = await runGit(top, ['remote', '-v'])
  if (rem.ok) {
    const seen = new Set<string>()
    for (const line of rem.out.split(/\r?\n/)) {
      const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim())
      if (m && !seen.has(m[1]!)) {
        seen.add(m[1]!)
        view.remotes.push({ name: m[1]!, url: cleanRemote(m[2]!) })
      }
    }
  }
  return view
}

/** The project's Git repositories (its folder and its apps' folders), read-only. */
export async function projectGit(actor: Actor, req: { projectId?: unknown } | undefined): Promise<GitProjectView | null> {
  if (!isAdmin(actor)) return null
  const p = await getPrisma().project.findUnique({ where: { id: String(req?.projectId ?? '') }, select: { rootPath: true, apps: { select: { name: true, path: true } } } })
  if (!p) return null
  const git = findOnPath('git')
  const version = git ? (await runGit(paths.root, ['--version'])).out.trim() || null : null
  const tops = new Map<string, string[]>()
  const notInGit: string[] = []
  const places: Array<{ path: string; app: string | null }> = [...(p.rootPath ? [{ path: p.rootPath, app: null }] : []), ...p.apps.map((a) => ({ path: a.path, app: a.name }))]
  for (const pl of places) {
    if (!existsSync(pl.path)) continue
    const top = repoTopOf(pl.path)
    if (!top) {
      if (!notInGit.includes(pl.path)) notInGit.push(pl.path)
      continue
    }
    const key = [...tops.keys()].find((k) => k.toLowerCase() === top.toLowerCase()) ?? top
    const list = tops.get(key) ?? []
    if (pl.app && !list.includes(pl.app)) list.push(pl.app)
    tops.set(key, list)
  }
  // Folders inside a repository found from another place are not "outside Git".
  const outside = notInGit.filter((n) => ![...tops.keys()].some((t) => (resolve(n) + sep).toLowerCase().startsWith((t + sep).toLowerCase()) || relative(t, n) === ''))
  const repos = git ? await Promise.all([...tops.entries()].map(([top, apps]) => repoView(top, apps))) : []
  return { gitFound: !!git, gitVersion: version, repos, notInGit: outside }
}
