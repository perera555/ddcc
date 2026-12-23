import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { GitBranch, GitBranchRequest, GitBranchResult, GitChange, GitCommitRequest, GitCommitResult, GitCommitRow, GitCommitWarning, GitProjectView, GitRemoteRequest, GitRemoteResult, GitRepoView, GitTag, GitTagRequest, GitTagResult } from '../../shared/git'
import { githubAccounts } from '../hosting/hosting'
import { githubAuth, maskToken, type GitAuth } from './github-auth'
import { activeAppFolders } from '../runner/app-runner'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { findOnPath } from '../core/safe-exec'
import { getPrisma } from '../database/client'
import { scanText } from '../security/secret-scan'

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
      const from = line.startsWith('2 ') ? parts[++i] : undefined // the original name of a rename follows
      if (xy[0] !== '.') r.changes.push({ path, state: STATE[xy[0]!] ?? xy[0]!, staged: true, ...(from ? { from } : {}) })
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
  const view: GitRepoView = { path: top, apps, branch: null, detached: false, upstream: null, ahead: 0, behind: 0, changes: [], changesTotal: 0, commits: [], remotes: [], blocked: [], error: null, identity: null, branches: [], remoteBranches: [], tags: [] }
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
  view.identity = await identityOf(top)
  const b = await branchesOf(top)
  view.branches = b.local
  view.remoteBranches = b.remote
  view.tags = await tagsOf(top)
  return view
}

async function tagsOf(top: string): Promise<GitTag[]> {
  const head = (await runGit(top, ['rev-parse', '--verify', '--quiet', 'HEAD'])).out.trim()
  const r = await runGit(top, ['for-each-ref', '--sort=-creatordate', '--count=50', '--format=%(refname:short)%1f%(objectname)%1f%(*objectname)%1f%(creatordate:iso-strict)%1f%(contents:subject)', 'refs/tags'])
  if (!r.ok) return []
  return r.out
    .split(/\r?\n/)
    .map((l) => l.split('\x1f'))
    .filter(([n]) => n)
    .map(([name, obj, peeled, date, subject]) => {
      const commit = peeled || obj || ''
      return { name: name!, commit: commit.slice(0, 7), date: date ?? '', message: peeled ? (subject ?? '').trim() : '', atHead: !!head && commit === head }
    })
}

async function branchesOf(top: string): Promise<{ local: GitBranch[]; remote: string[] }> {
  const local: GitBranch[] = []
  const heads = await runGit(top, ['for-each-ref', '--format=%(HEAD)%1f%(refname:short)%1f%(upstream:short)%1f%(objectname:short)%1f%(committerdate:iso-strict)', 'refs/heads'])
  if (heads.ok) {
    for (const line of heads.out.split(/\r?\n/)) {
      const [head, name, upstream, commit, date] = line.split('\x1f')
      if (!name) continue
      local.push({ name, current: head === '*', upstream: upstream || null, lastCommit: commit ?? '', lastDate: date ?? '' })
    }
  }
  local.sort((x, y) => Number(y.current) - Number(x.current) || y.lastDate.localeCompare(x.lastDate))
  const remotes = await runGit(top, ['for-each-ref', '--format=%(refname:short)%1f%(symref)', 'refs/remotes'])
  const remote = remotes.ok
    ? remotes.out
        .split(/\r?\n/)
        .map((l) => l.split('\x1f'))
        .filter(([n, sym]) => n && !sym && !/\/HEAD$/.test(n))
        .map(([n]) => n!)
    : []
  return { local: local.slice(0, 200), remote: remote.slice(0, 200) }
}

/** Branch names DDCC accepts (Git's rules are checked as well). */
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\.lock$)(?!.*\/$)(?!.*\.$)[A-Za-z0-9._\/-]{1,100}$/

/**
 * Creates a branch from the current commit, or switches to another branch. Switching is refused while there is
 * uncommitted work in tracked files (nothing is ever overwritten) and while the project's apps run from this
 * folder. Hooks never run.
 */
export async function branchAction(actor: Actor, req: Partial<GitBranchRequest> | undefined): Promise<GitBranchResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators change branches.' }
  const action = req?.action
  if (action !== 'create' && action !== 'switch') return { ok: false, error: 'Unknown branch action.' }
  const name = String(req?.name ?? '').trim()
  const top = await chosenRepo(req?.projectId, req?.repo)
  if (typeof top !== 'string') return { ok: false, error: top.error }
  const { local, remote } = await branchesOf(top)
  const current = local.find((b) => b.current)?.name ?? null

  const switching = action === 'switch' || req?.switchTo === true
  if (switching) {
    const st = await runGit(top, ['status', '--porcelain=v2', '-z', '--untracked-files=no'])
    if (!st.ok) return { ok: false, error: st.err.trim().split('\n').pop() || 'git status failed' }
    const changed = parseStatus(st.out).changes
    if (changed.length) {
      const list = [...new Set(changed.map((c) => c.path))]
      return { ok: false, error: `There is uncommitted work (${list.slice(0, 5).join(', ')}${list.length > 5 ? ' …' : ''}). Commit it first, so switching cannot overwrite or carry it along.` }
    }
    const running = (await activeAppFolders()).filter((f) => (resolve(f) + sep).toLowerCase().startsWith((top + sep).toLowerCase()) || resolve(f).toLowerCase() === top.toLowerCase())
    if (running.length) return { ok: false, error: 'An app of this project is running from this folder. Stop it first, so its files do not change under it.' }
  }

  let args: string[]
  let message: string
  let auditAction: string
  if (action === 'create') {
    if (!BRANCH.test(name)) return { ok: false, error: 'Use letters, digits, ".", "_", "-" and "/" (up to 100), not starting with "-" and without "..".' }
    const check = await runGit(top, ['check-ref-format', '--branch', name])
    if (!check.ok) return { ok: false, error: `Git does not accept "${name}" as a branch name.` }
    if (local.some((b) => b.name === name)) return { ok: false, error: `A branch called ${name} already exists.` }
    if (!(await runGit(top, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok) return { ok: false, error: 'The repository has no commits yet: commit once before creating branches.' }
    args = switching ? ['switch', '--no-guess', '-c', name] : ['branch', '--no-track', name, 'HEAD']
    message = switching ? `Created ${name} and switched to it.` : `Created ${name} (still on ${current ?? 'the same commit'}).`
    auditAction = 'git.branchCreated'
  } else {
    if (name === current) return { ok: false, error: `Already on ${name}.` }
    if (local.some((b) => b.name === name)) {
      args = ['switch', '--no-guess', name]
      message = `Switched to ${name}.`
    } else if (remote.includes(name)) {
      // A remote branch: a local branch with the same short name follows it.
      const short = name.slice(name.indexOf('/') + 1)
      if (!BRANCH.test(short)) return { ok: false, error: 'That remote branch name cannot be used here.' }
      if (local.some((b) => b.name === short)) return { ok: false, error: `A local branch ${short} already exists: switch to it instead.` }
      args = ['switch', '--no-guess', '-c', short, '--track', name]
      message = `Switched to ${short}, following ${name}.`
    } else return { ok: false, error: `No branch called ${name}. Read the Git details again.` }
    auditAction = 'git.switched'
  }
  const r = await runGit(top, args)
  if (!r.ok) return { ok: false, error: `Git did not do it: ${(r.err.trim() || r.out.trim()).split('\n').pop()}` }
  const now = (await branchesOf(top)).local.find((b) => b.current)?.name ?? name
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: auditAction, targetType: 'Project', targetId: String(req?.projectId), details: { repo: top, branch: now, from: current } } })
  return { ok: true, branch: now, message }
}

const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

/** Git's message about a network command in plain words (with any token removed). */
function explainRemote(r: GitRun, auth: GitAuth | null): string {
  const text = maskToken(`${r.err}\n${r.out}`, auth)
  if (/Authentication failed|could not read Username|terminal prompts disabled|Permission to .* denied|returned error: 40[13]|Invalid username or (password|token)/i.test(text))
    return auth
      ? 'GitHub refused the sign-in: the token may be expired, or lack "Contents" access to this repository (Read for pull, Read and write for push). Check it in Websites › Hosting accounts.'
      : 'GitHub wants a sign-in for this repository. Choose a GitHub connection (Websites › Hosting accounts) and try again.'
  if (/Repository not found|returned error: 404|does not appear to be a git repository/i.test(text)) return 'The repository was not found – or it is private and the chosen sign-in cannot see it.'
  if (/Could not resolve host|Failed to connect|unable to access|timed out|Connection refused/i.test(text)) return 'Could not reach the server. Check the internet connection and try again.'
  if (/\[rejected\]|non-fast-forward|fetch first/i.test(text)) return 'GitHub has commits that this computer does not have. Pull first, then push again.'
  if (/transport '.*' not allowed|protocol '.*' is not supported/i.test(text)) return 'This remote does not use https. DDCC only talks to remotes over https.'
  const last = text.trim().split(/\r?\n/).filter((l) => l.trim()).pop()
  return last ? `Git said: ${last.slice(0, 300)}` : 'Git did not finish.'
}

/**
 * Fetch, pull and push for the current branch. Pull is fast-forward only: when both sides have new commits DDCC
 * does not merge, and Git itself stops (changing nothing) when local edits or new files would be overwritten.
 * Push never forces and is refused while the remote has commits this computer lacks. Hooks never run.
 */
export async function remoteAction(actor: Actor, req: Partial<GitRemoteRequest> | undefined): Promise<GitRemoteResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators pull and push.' }
  const action = req?.action
  if (action !== 'fetch' && action !== 'pull' && action !== 'push') return { ok: false, error: 'Unknown action.' }
  const top = await chosenRepo(req?.projectId, req?.repo)
  if (typeof top !== 'string') return { ok: false, error: top.error }
  let auth: GitAuth | null = null
  if (req?.connectionId) {
    const a = await githubAuth(req.connectionId)
    if ('error' in a) return { ok: false, error: a.error }
    auth = a
  }
  const env = auth?.env ?? {}
  const branch = (await runGit(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out.trim()
  if (!branch) return { ok: false, error: 'No branch is checked out (detached HEAD). Switch to a branch first.' }
  const cfg = async (key: string): Promise<string> => (await runGit(top, ['config', '--get', key])).out.trim()
  const remotes = (await runGit(top, ['remote'])).out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  const upRemote = await cfg(`branch.${branch}.remote`)
  const upMerge = await cfg(`branch.${branch}.merge`)
  const hasUpstream = !!upRemote && upRemote !== '.' && /^refs\/heads\/./.test(upMerge) && remotes.includes(upRemote)
  const remote = hasUpstream ? upRemote : remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0]! : ''
  if (!remote) return { ok: false, error: remotes.length ? `This branch does not follow a remote branch and there is no "origin" (remotes: ${remotes.join(', ')}).` : 'This repository has no remote (such as GitHub) to pull from or push to.' }
  if (!REMOTE_NAME.test(remote)) return { ok: false, error: 'DDCC does not use a remote with that name.' }
  if (action === 'pull' && !hasUpstream) return { ok: false, error: `${branch} does not follow a remote branch yet, so there is nothing to pull. Push it first.` }

  const fetched = await runGit(top, ['fetch', '--no-recurse-submodules', '--no-write-fetch-head', '--', remote], env, 600000)
  if (!fetched.ok) return { ok: false, error: explainRemote(fetched, auth) }
  let upstream = hasUpstream ? `${remote}/${upMerge.slice('refs/heads/'.length)}` : null
  let ahead = 0
  let behind = 0
  if (upstream) {
    const c = await runGit(top, ['rev-list', '--left-right', '--count', `HEAD...refs/remotes/${upstream}`])
    if (c.ok) [ahead, behind] = c.out.trim().split(/\s+/).map((n) => Number(n) || 0) as [number, number]
    else if (action === 'push') upstream = null // deleted on the remote: pushing creates it again
    else return { ok: false, error: `${upstream} was not found on the remote. It may have been deleted there.` }
  }
  const audit = async (what: string, details: Record<string, unknown>): Promise<void> => {
    await getPrisma().auditLog.create({ data: { actorId: actor.id, action: what, targetType: 'Project', targetId: String(req?.projectId), details: { repo: top, branch, remote, signedIn: !!auth, ...details } } })
  }
  const plural = (n: number): string => `${n} commit${n === 1 ? '' : 's'}`

  if (action === 'fetch') {
    if (!upstream) return { ok: true, message: `Checked ${remote}. ${branch} is not on the remote yet.` }
    return { ok: true, message: behind || ahead ? `Checked ${remote}: ${behind ? `${plural(behind)} to pull` : 'nothing to pull'}, ${ahead ? `${plural(ahead)} to push` : 'nothing to push'}.` : `Checked ${remote}: up to date with ${upstream}.` }
  }

  if (action === 'pull') {
    if (!behind) return { ok: true, message: `Already up to date with ${upstream}.` }
    if (ahead) return { ok: false, error: `Both sides have new commits (${plural(ahead)} here, ${plural(behind)} on ${upstream}). DDCC only pulls when nothing has to be merged, so nothing was changed. Merge them in your editor or with Git.` }
    const m = await runGit(top, ['merge', '--ff-only', '--no-edit', '--no-verify', `refs/remotes/${upstream}`])
    if (!m.ok) {
      const text = `${m.err}\n${m.out}`
      const files = [...text.matchAll(/^\t(.+)$/gm)].map((x) => x[1]!.trim())
      if (/would be overwritten|untracked working tree files/i.test(text))
        return { ok: false, error: `Nothing was changed: the new commits touch files with uncommitted work here (${files.slice(0, 5).join(', ') || 'see Git'}${files.length > 5 ? ' …' : ''}). Commit that work first (or move new files away), then pull again.` }
      return { ok: false, error: explainRemote(m, auth) }
    }
    await audit('git.pulled', { commits: behind, from: upstream })
    return { ok: true, message: `Pulled ${plural(behind)} from ${upstream}.` }
  }

  // push
  if (!(await runGit(top, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok) return { ok: false, error: 'There are no commits to push yet.' }
  if (behind) return { ok: false, error: `${upstream} has ${plural(behind)} that this computer does not have. Pull first, then push.` }
  if (upstream && !ahead) return { ok: true, message: `Nothing to push: ${upstream} already has every commit.` }
  const target = hasUpstream ? upMerge : `refs/heads/${branch}`
  const p = await runGit(top, ['push', '--no-verify', '--no-follow-tags', ...(hasUpstream ? [] : ['--set-upstream']), remote, `refs/heads/${branch}:${target}`], env, 600000)
  if (!p.ok) return { ok: false, error: explainRemote(p, auth) }
  const dest = `${remote}/${target.slice('refs/heads/'.length)}`
  await audit('git.pushed', { commits: upstream ? ahead : null, to: dest, newBranch: !hasUpstream })
  return { ok: true, message: upstream ? `Pushed ${plural(ahead)} to ${dest}.` : `Pushed ${branch} to ${dest} (new there); it now follows it.` }
}

/** The remote a branch follows, else "origin", else the only remote. */
async function remoteFor(top: string): Promise<string> {
  const branch = (await runGit(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out.trim()
  const remotes = (await runGit(top, ['remote'])).out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  const up = branch ? (await runGit(top, ['config', '--get', `branch.${branch}.remote`])).out.trim() : ''
  const remote = up && remotes.includes(up) ? up : remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0]! : ''
  return REMOTE_NAME.test(remote) ? remote : ''
}

/** Release tags: an annotated tag on the current commit (never moved or replaced), optionally sent to the remote (never forced). */
export async function tagAction(actor: Actor, req: Partial<GitTagRequest> | undefined): Promise<GitTagResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators make release tags.' }
  const action = req?.action
  if (action !== 'create' && action !== 'push') return { ok: false, error: 'Unknown tag action.' }
  const name = String(req?.name ?? '').trim()
  if (!BRANCH.test(name)) return { ok: false, error: 'Use a tag name such as v1.2.0: letters, digits, ".", "_", "-" and "/", not starting with "-".' }
  const top = await chosenRepo(req?.projectId, req?.repo)
  if (typeof top !== 'string') return { ok: false, error: top.error }
  const exists = (await runGit(top, ['rev-parse', '--verify', '--quiet', `refs/tags/${name}`])).ok
  const audit = async (what: string, details: Record<string, unknown>): Promise<void> => {
    await getPrisma().auditLog.create({ data: { actorId: actor.id, action: what, targetType: 'Project', targetId: String(req?.projectId), details: { repo: top, tag: name, ...details } } })
  }
  let created = ''
  if (action === 'create') {
    if (!(await runGit(top, ['check-ref-format', `refs/tags/${name}`])).ok) return { ok: false, error: `Git does not accept "${name}" as a tag name.` }
    if (exists) return { ok: false, error: `A tag called ${name} already exists. DDCC never moves or replaces a release tag; choose the next version.` }
    const message = String(req?.message ?? '').replace(/\r\n/g, '\n').trim()
    if (!message) return { ok: false, error: 'Write a short release note (what is in this version).' }
    if (message.length > 5000 || message.includes('\0')) return { ok: false, error: 'The release note is too long (5000 characters at most).' }
    const head = (await runGit(top, ['rev-parse', '--verify', '--quiet', 'HEAD'])).out.trim()
    if (!head) return { ok: false, error: 'The repository has no commits yet: commit once before tagging a release.' }
    const identityArgs: string[] = []
    if (!(await identityOf(top))) {
      const n = String(req?.identity?.name ?? '').trim()
      const e = String(req?.identity?.email ?? '').trim()
      if (!n || !e) return { ok: false, error: 'Git does not know who is tagging on this computer. Enter the name and email to record in the tag.', needIdentity: true }
      if (n.length > 100 || /[<>\n\0]/.test(n) || e.length > 200 || !EMAIL.test(e)) return { ok: false, error: 'Enter a valid name and email address.', needIdentity: true }
      identityArgs.push('-c', `user.name=${n}`, '-c', `user.email=${e}`)
    }
    const t = await runGit(top, [...identityArgs, 'tag', '-a', '--no-sign', '-m', message, name, head])
    if (!t.ok) return { ok: false, error: `Git did not make the tag: ${(t.err.trim() || t.out.trim()).split('\n').pop()}` }
    const dirty = parseStatus((await runGit(top, ['status', '--porcelain=v2', '-z', '--untracked-files=no'])).out).changes.length > 0
    await audit('git.tagged', { commit: head.slice(0, 12), note: message.split('\n')[0]!.slice(0, 200) })
    created = `Tagged ${head.slice(0, 7)} as ${name}.${dirty ? ' Uncommitted changes are not part of it.' : ''}`
    if (req?.push !== true) return { ok: true, message: created }
  } else if (!exists) return { ok: false, error: `There is no tag called ${name}. Read the Git details again.` }

  // Send the tag (never forced: an existing tag with the same name on the remote is not replaced).
  const remote = await remoteFor(top)
  if (!remote) return created ? { ok: true, message: `${created} Not sent: this repository has no remote.` } : { ok: false, error: 'This repository has no remote to send the tag to.' }
  let auth: GitAuth | null = null
  if (req?.connectionId) {
    const a = await githubAuth(req.connectionId)
    if ('error' in a) return created ? { ok: true, message: `${created} Not sent: ${a.error}` } : { ok: false, error: a.error }
    auth = a
  }
  const p = await runGit(top, ['push', '--no-verify', remote, `refs/tags/${name}:refs/tags/${name}`], auth?.env ?? {}, 600000)
  if (!p.ok) {
    const text = `${p.err}\n${p.out}`
    const why = /already exists|\[rejected\]/i.test(text) ? `${remote} already has a tag called ${name} (pointing elsewhere). DDCC does not replace it; use another version number.` : explainRemote(p, auth)
    return created ? { ok: true, message: `${created} Not sent: ${why}` } : { ok: false, error: why }
  }
  await audit('git.tagPushed', { remote, signedIn: !!auth })
  return { ok: true, message: `${created ? created + ' ' : ''}Sent ${name} to ${remote}.` }
}

async function identityOf(top: string): Promise<{ name: string; email: string } | null> {
  const name = (await runGit(top, ['config', '--get', 'user.name'])).out.trim()
  const email = (await runGit(top, ['config', '--get', 'user.email'])).out.trim()
  return name && email ? { name, email } : null
}

/** The project's repository folders (its own folder and its apps' folders) and the folders outside Git. */
async function projectRepos(projectId: unknown): Promise<{ tops: Map<string, string[]>; notInGit: string[] } | null> {
  const p = await getPrisma().project.findUnique({ where: { id: String(projectId ?? '') }, select: { rootPath: true, apps: { select: { name: true, path: true } } } })
  if (!p) return null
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
  return { tops, notInGit: outside }
}

/** The project's Git repositories (its folder and its apps' folders), read-only. */
export async function projectGit(actor: Actor, req: { projectId?: unknown } | undefined): Promise<GitProjectView | null> {
  if (!isAdmin(actor)) return null
  const found = await projectRepos(req?.projectId)
  if (!found) return null
  const git = findOnPath('git')
  const version = git ? (await runGit(paths.root, ['--version'])).out.trim() || null : null
  const repos = git ? await Promise.all([...found.tops.entries()].map(([top, apps]) => repoView(top, apps))) : []
  return { gitFound: !!git, gitVersion: version, repos, notInGit: found.notInGit, githubAccounts: await githubAccounts() }
}

/** Finds the repository folder of a request among the project's own repositories (never any other folder). */
async function chosenRepo(projectId: unknown, repo: unknown): Promise<string | { error: string }> {
  const found = await projectRepos(projectId)
  if (!found) return { error: 'Project not found.' }
  const top = [...found.tops.keys()].find((t) => t.toLowerCase() === resolve(String(repo ?? '')).toLowerCase())
  if (!top) return { error: 'That Git repository is not part of this project. Read the Git details again.' }
  const blocked = riskySettings(top)
  if (blocked.length) return { error: `DDCC does not run Git in this folder: its Git settings would make Git start programs (${blocked.join(', ')}).` }
  return top
}

const KEY_FILE = /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx|asc)|credentials(\..+)?\.json|service[-_]?account.*\.json|\.npmrc|\.pypirc|\.netrc|\.htpasswd|\.git-credentials)$/i
const ENV_FILE = /(^|\/)\.env(\.[^/]*)?$/i
const ENV_EXAMPLE = /\.(example|sample|template|dist)$/i

/**
 * Checks files about to be committed: settings files (.env – never opened), key and credential files (by name)
 * and secrets written in the text (DDCC's secret rules, values masked).
 */
export function commitWarnings(top: string, files: string[]): GitCommitWarning[] {
  const out: GitCommitWarning[] = []
  for (const f of files) {
    if (ENV_FILE.test(f) && !ENV_EXAMPLE.test(f)) {
      out.push({ file: f, line: 0, why: 'Settings file (.env) – it usually holds passwords and keys and should be listed in .gitignore, not committed. (Not opened.)' })
      continue
    }
    if (KEY_FILE.test(f)) out.push({ file: f, line: 0, why: 'Key or credentials file (by its name) – usually must not be committed.' })
    const full = join(top, f)
    try {
      const st = lstatSync(full)
      if (!st.isFile() || st.size > 1024 * 1024) continue
      const buf = readFileSync(full)
      if (buf.subarray(0, 8000).includes(0)) continue
      for (const h of scanText(f, buf.toString('utf8'))) {
        if (h.severity === 'INFO' || h.severity === 'LOW') continue
        out.push({ file: f, line: h.line, why: `${h.title} (${h.evidence})` })
      }
    } catch {
      // deleted or unreadable: nothing to check
    }
    if (out.length >= 100) break
  }
  return out
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

/**
 * Commits exactly the files the administrator chose (other staged work stays staged, not committed).
 * Hooks never run (--no-verify and an empty hooks folder); paths are passed in a file, literally (no wildcards).
 */
export async function commitFiles(actor: Actor, req: Partial<GitCommitRequest> | undefined): Promise<GitCommitResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators commit.' }
  const message = String(req?.message ?? '').replace(/\r\n/g, '\n').trim()
  if (!message) return { ok: false, error: 'Write a commit message: what changed and why.' }
  if (message.length > 5000 || message.includes('\0')) return { ok: false, error: 'The commit message is too long (5000 characters at most).' }
  const files = Array.isArray(req?.files) ? [...new Set(req.files.map((f) => String(f)))] : []
  if (!files.length) return { ok: false, error: 'Tick at least one file to commit.' }
  if (files.length > 5000 || files.some((f) => !f || f.length > 1000 || f.includes('\0'))) return { ok: false, error: 'The list of files is not valid.' }
  const top = await chosenRepo(req?.projectId, req?.repo)
  if (typeof top !== 'string') return { ok: false, error: top.error }

  // Only files Git currently lists as changed can be committed.
  const st = await runGit(top, ['status', '--porcelain=v2', '-z', '--untracked-files=all'])
  if (!st.ok) return { ok: false, error: st.err.trim().split('\n').pop() || 'git status failed' }
  const changes = parseStatus(st.out).changes
  const byPath = new Map<string, GitChange[]>()
  for (const c of changes) byPath.set(c.path, [...(byPath.get(c.path) ?? []), c])
  const missing = files.filter((f) => !byPath.has(f))
  if (missing.length) return { ok: false, error: `No longer changed (read the Git details again): ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' …' : ''}` }
  const conflicted = files.filter((f) => byPath.get(f)!.some((c) => c.state === 'conflict'))
  if (conflicted.length) return { ok: false, error: `Unresolved conflict – fix these files first: ${conflicted.slice(0, 5).join(', ')}` }

  const warnings = commitWarnings(top, files)
  if (warnings.length && req?.acceptWarnings !== true) return { ok: false, error: 'Check these before committing.', warnings }

  const identityArgs: string[] = []
  if (!(await identityOf(top))) {
    const name = String(req?.identity?.name ?? '').trim()
    const email = String(req?.identity?.email ?? '').trim()
    if (!name || !email) return { ok: false, error: 'Git does not know who is committing on this computer. Enter the name and email to record in the commit.', needIdentity: true }
    if (name.length > 100 || /[<>\n\0]/.test(name) || email.length > 200 || !EMAIL.test(email)) return { ok: false, error: 'Enter a valid name and email address.', needIdentity: true }
    identityArgs.push('-c', `user.name=${name}`, '-c', `user.email=${email}`)
  }

  // A renamed file is committed together with its old name (the old name is removed in the same commit).
  const specs = [...new Set(files.flatMap((f) => [f, ...byPath.get(f)!.flatMap((c) => (c.from ? [c.from] : []))]))]
  const tmp = join(paths.root, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const id = randomBytes(6).toString('hex')
  const list = join(tmp, `git-paths-${id}.txt`)
  writeFileSync(list, specs.join('\0') + '\0')
  // Only files with changes not yet staged need adding (a staged rename's old name no longer exists anywhere).
  const toAdd = files.filter((f) => byPath.get(f)!.some((c) => !c.staged))
  const addList = join(tmp, `git-add-${id}.txt`)
  writeFileSync(addList, toAdd.join('\0') + '\0')
  const lit = { GIT_LITERAL_PATHSPECS: '1' }
  try {
    if (toAdd.length) {
      const add = await runGit(top, ['add', '-A', `--pathspec-from-file=${addList}`, '--pathspec-file-nul'], lit)
      if (!add.ok) return { ok: false, error: `Git could not add the files: ${add.err.trim().split('\n').pop()}` }
    }
    const commit = await runGit(top, [...identityArgs, 'commit', '--no-verify', '--only', '-m', message, `--pathspec-from-file=${list}`, '--pathspec-file-nul'], lit)
    if (!commit.ok) return { ok: false, error: `Git did not commit: ${(commit.err.trim() || commit.out.trim()).split('\n').pop()}` }
  } finally {
    rmSync(list, { force: true })
    rmSync(addList, { force: true })
  }
  const head = await runGit(top, ['rev-parse', 'HEAD'])
  const hash = head.out.trim()
  await getPrisma().auditLog.create({
    data: {
      actorId: actor.id,
      action: 'git.commit',
      targetType: 'Project',
      targetId: String(req?.projectId),
      details: { repo: top, files: files.length, commit: hash.slice(0, 12), warningsAccepted: warnings.length, message: message.split('\n')[0]!.slice(0, 200) }
    }
  })
  return { ok: true, hash, short: hash.slice(0, 7) }
}
