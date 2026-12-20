import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SeverityKey } from '../../shared/security'
import { SKIP_DIRS } from '../projects/analyzer'
import type { SecretHit } from './secret-scan'

/**
 * Package vulnerability check. Reads lock files itself (never runs npm, composer or pip in the project)
 * and asks the free OSV.dev database (osv.dev, run by Google, no account) about the exact versions.
 * Only package names, versions and ecosystems are sent – no file names, paths or project details.
 */

export type Ecosystem = 'npm' | 'Packagist' | 'PyPI'

export interface Pkg {
  ecosystem: Ecosystem
  name: string
  version: string
  /** Lock file (project-relative) it was found in. */
  file: string
  /** Listed by the project itself (true), pulled in by another package (false), unknown (null). */
  direct: boolean | null
  dev: boolean
}

const LOCK_NAMES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'composer.lock', 'poetry.lock'])
const isRequirements = (n: string): boolean => /^requirements([-_.][\w.-]*)?\.txt$/i.test(n)
const MAX_LOCK_BYTES = 30 * 1024 * 1024
const LOCK_DEPTH = 4

let osvBase = 'https://api.osv.dev'
/** Smoke tests only: point at a local stand-in for OSV.dev. */
export function setOsvTestServer(url: string | null): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') return
  osvBase = url ?? 'https://api.osv.dev'
}

async function readJsonFile(path: string): Promise<any | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** Lock files up to a few folders deep, plus folders that list packages without a lock file. */
export async function findLockFiles(root: string): Promise<{ locks: string[]; unlocked: string[] }> {
  const locks: string[] = []
  const unlocked: string[] = []
  const queue: Array<{ dir: string; rel: string; depth: number }> = [{ dir: root, rel: '', depth: 0 }]
  while (queue.length) {
    const { dir, rel, depth } = queue.shift()!
    let entries: Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    const names = new Set(entries.filter((e) => e.isFile()).map((e) => e.name))
    const here = [...names].filter((n) => LOCK_NAMES.has(n) || isRequirements(n))
    for (const n of here) locks.push(rel ? `${rel}/${n}` : n)
    const hasNodeLock = here.some((n) => n === 'package-lock.json' || n === 'npm-shrinkwrap.json' || n === 'pnpm-lock.yaml' || n === 'yarn.lock')
    if (names.has('package.json') && !hasNodeLock) unlocked.push(rel ? `${rel}/package.json` : 'package.json')
    if (names.has('composer.json') && !names.has('composer.lock')) unlocked.push(rel ? `${rel}/composer.json` : 'composer.json')
    if (depth >= LOCK_DEPTH) continue
    for (const e of entries) {
      if (e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) {
        queue.push({ dir: join(dir, e.name), rel: rel ? `${rel}/${e.name}` : e.name, depth: depth + 1 })
      }
    }
  }
  // A workspace member uses the lock file of its workspace root: not "unlocked".
  const workspaceRoots: string[] = []
  for (const l of locks.filter((x) => /(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(x))) {
    const d = l.split('/').slice(0, -1).join('/')
    const dir = join(root, ...d.split('/').filter(Boolean))
    const p = await readJsonFile(join(dir, 'package.json'))
    const pnpmWs = await stat(join(dir, 'pnpm-workspace.yaml')).then(() => true, () => false)
    if (p?.workspaces || pnpmWs) workspaceRoots.push(d)
  }
  return {
    locks: locks.sort(),
    unlocked: unlocked.filter((u) => {
      const d = u.split('/').slice(0, -1).join('/')
      return !(u.endsWith('package.json') && workspaceRoots.some((w) => w === '' || d.startsWith(`${w}/`)))
    })
  }
}

/** Package names a manifest lists itself (package.json / composer.json next to the lock file). */
async function directNames(root: string, lock: string): Promise<Set<string> | null> {
  const dir = join(root, ...lock.split('/').slice(0, -1))
  if (/composer\.lock$/.test(lock)) {
    const c = await readJsonFile(join(dir, 'composer.json'))
    return c ? new Set(Object.keys({ ...c.require, ...c['require-dev'] }).map((n) => n.toLowerCase())) : null
  }
  const p = await readJsonFile(join(dir, 'package.json'))
  if (!p) return null
  const names = new Set(Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies, ...p.peerDependencies }))
  // Workspace members' own dependencies count as direct too.
  const ws: string[] = Array.isArray(p.workspaces) ? p.workspaces : Array.isArray(p.workspaces?.packages) ? p.workspaces.packages : []
  if (ws.length) {
    for (const pattern of ws.slice(0, 50)) {
      const base = String(pattern).replace(/\/\*+$/, '')
      const folders = String(pattern).endsWith('*') ? await readdir(join(dir, base)).catch(() => [] as string[]) : ['']
      for (const f of folders.slice(0, 200)) {
        const m = await readJsonFile(join(dir, base, f, 'package.json'))
        if (m) for (const n of Object.keys({ ...m.dependencies, ...m.devDependencies })) names.add(n)
      }
    }
  }
  return names
}

/** npm package-lock.json / npm-shrinkwrap.json (versions 1, 2 and 3). */
export function parsePackageLock(text: string, file: string): Pkg[] {
  const j = JSON.parse(text)
  const out: Pkg[] = []
  if (j.packages && typeof j.packages === 'object') {
    for (const [key, v] of Object.entries<any>(j.packages)) {
      if (!key || v?.link || typeof v?.version !== 'string') continue
      const i = key.lastIndexOf('node_modules/')
      if (i === -1) continue // a workspace folder, not a package
      // An alias ("my-lodash": "npm:lodash@…") is installed under the alias; the real name is in "name".
      const name = typeof v.name === 'string' && v.name ? v.name : key.slice(i + 13)
      if (/^(file|link|git|https?):/.test(v.version)) continue
      out.push({ ecosystem: 'npm', name, version: v.version, file, direct: !key.slice(0, i).includes('node_modules/') ? null : false, dev: !!v.dev })
    }
    return out
  }
  const walk = (deps: Record<string, any> | undefined, nested: boolean): void => {
    for (const [name, v] of Object.entries<any>(deps ?? {})) {
      if (typeof v?.version === 'string' && !/^(file|link|git|https?):/.test(v.version)) out.push({ ecosystem: 'npm', name, version: v.version, file, direct: nested ? false : null, dev: !!v.dev })
      walk(v?.dependencies, true)
    }
  }
  walk(j.dependencies, false)
  return out
}

/** pnpm-lock.yaml (lock versions 5, 6 and 9): the "packages:" section keys. */
export function parsePnpmLock(text: string, file: string): Pkg[] {
  const out: Pkg[] = []
  let inPackages = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) inPackages = /^packages:\s*$/.test(line)
    if (!inPackages) continue
    const m = /^ {2}['"]?\/?(@?[^@\s'"(/]+(?:\/[^@\s'"(/]+)?)[@/](\d[^\s'"(:_]*)/.exec(line)
    if (m) out.push({ ecosystem: 'npm', name: m[1]!, version: m[2]!, file, direct: null, dev: false })
  }
  return out
}

/** yarn.lock, classic (v1) and Berry (v2+). */
export function parseYarnLock(text: string, file: string): Pkg[] {
  const out: Pkg[] = []
  let names: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (/^\S.*:\s*$/.test(line) && !line.startsWith('#') && !line.startsWith('__metadata')) {
      names = line
        .replace(/:\s*$/, '')
        .split(/,\s*/)
        .map((s) => s.trim().replace(/^"|"$/g, ''))
        .map((spec) => {
          const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0)
          return at > 0 ? spec.slice(0, at) : spec
        })
      continue
    }
    const v = /^ {2}version:? "?([^"\s]+)"?\s*$/.exec(line)
    if (v && names.length) {
      if (!/^0\.0\.0-use\.local$/.test(v[1]!)) out.push({ ecosystem: 'npm', name: names[0]!, version: v[1]!, file, direct: null, dev: false })
      names = []
    }
  }
  return out
}

export function parseComposerLock(text: string, file: string): Pkg[] {
  const j = JSON.parse(text)
  const list = (arr: any[], dev: boolean): Pkg[] =>
    (Array.isArray(arr) ? arr : [])
      .filter((p) => typeof p?.name === 'string' && typeof p?.version === 'string' && !/^dev-/.test(p.version))
      .map((p) => ({ ecosystem: 'Packagist' as const, name: p.name, version: p.version.replace(/^v/, ''), file, direct: null, dev }))
  return [...list(j.packages, false), ...list(j['packages-dev'], true)]
}

/** requirements.txt: only exact pins (name==version) have a known version. */
export function parseRequirements(text: string, file: string): { pkgs: Pkg[]; unpinned: number } {
  const pkgs: Pkg[] = []
  let unpinned = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim()
    if (!line || line.startsWith('#') || line.startsWith('-')) continue
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*===?\s*([0-9][^\s;,]*)/.exec(line)
    if (m) pkgs.push({ ecosystem: 'PyPI', name: m[1]!.toLowerCase().replace(/[._]+/g, '-'), version: m[2]!, file, direct: true, dev: false })
    else if (/^[A-Za-z0-9]/.test(line)) unpinned++
  }
  return { pkgs, unpinned }
}

export function parsePoetryLock(text: string, file: string): Pkg[] {
  const out: Pkg[] = []
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1]
    const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1]
    if (name && version) out.push({ ecosystem: 'PyPI', name: name.toLowerCase().replace(/[._]+/g, '-'), version, file, direct: null, dev: false })
  }
  return out
}

export interface PackageList {
  pkgs: Pkg[]
  locks: string[]
  notes: string[]
}

/** All exact package versions a project uses. Read-only. */
export async function collectPackages(root: string): Promise<PackageList> {
  const { locks, unlocked } = await findLockFiles(root)
  const pkgs: Pkg[] = []
  const notes: string[] = []
  for (const lock of locks) {
    const path = join(root, ...lock.split('/'))
    let text: string
    try {
      if ((await stat(path)).size > MAX_LOCK_BYTES) {
        notes.push(`${lock} is larger than 30 MB and was not checked.`)
        continue
      }
      text = await readFile(path, 'utf8')
    } catch {
      notes.push(`${lock} could not be read.`)
      continue
    }
    const name = lock.split('/').pop()!
    try {
      let found: Pkg[]
      if (name === 'package-lock.json' || name === 'npm-shrinkwrap.json') found = parsePackageLock(text, lock)
      else if (name === 'pnpm-lock.yaml') found = parsePnpmLock(text, lock)
      else if (name === 'yarn.lock') found = parseYarnLock(text, lock)
      else if (name === 'composer.lock') found = parseComposerLock(text, lock)
      else if (name === 'poetry.lock') found = parsePoetryLock(text, lock)
      else {
        const r = parseRequirements(text, lock)
        found = r.pkgs
        if (r.unpinned) notes.push(`${lock}: ${r.unpinned} package(s) without an exact version (name==1.2.3) could not be checked.`)
      }
      if (!found.length && !isRequirements(name)) notes.push(`${lock}: no packages could be read from it.`)
      const direct = name.endsWith('.lock') || name.endsWith('.json') || name.endsWith('.yaml') ? await directNames(root, lock) : null
      for (const p of found) {
        if (p.direct === null && direct) p.direct = direct.has(p.ecosystem === 'Packagist' ? p.name.toLowerCase() : p.name)
        pkgs.push(p)
      }
    } catch {
      notes.push(`${lock} is not in a format DDCC can read.`)
    }
  }
  for (const u of unlocked) notes.push(`${u} has no lock file, so the exact package versions are unknown and were not checked. Running the install once creates it.`)
  // Same package and version in several lock files: check once, keep the first file.
  const seen = new Map<string, Pkg>()
  for (const p of pkgs) {
    const k = `${p.ecosystem}|${p.name}|${p.version}`
    const prev = seen.get(k)
    if (!prev) seen.set(k, p)
    else {
      if (p.direct) prev.direct = true
      if (!p.dev) prev.dev = false
    }
  }
  return { pkgs: [...seen.values()], locks, notes }
}

// ---------- Versions and severity ----------

/** Loose version compare: 1.2.10 > 1.2.9; 1.0.0-beta < 1.0.0. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string): { nums: number[]; pre: string } => {
    const clean = v.replace(/^v/i, '').split('+')[0]!
    const dash = clean.search(/[-]|(?<=\d)(?=[a-z])/i)
    const main = dash === -1 ? clean : clean.slice(0, dash)
    return { nums: main.split('.').map((n) => parseInt(n, 10) || 0), pre: dash === -1 ? '' : clean.slice(dash).replace(/^-/, '') }
  }
  const x = split(a)
  const y = split(b)
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0)
    if (d) return Math.sign(d)
  }
  if (x.pre === y.pre) return 0
  if (!x.pre) return 1
  if (!y.pre) return -1
  return x.pre.localeCompare(y.pre, undefined, { numeric: true })
}

/** CVSS 3.x base score from a vector string ("CVSS:3.1/AV:N/AC:L/…"). Null when it cannot be read. */
export function cvss3Score(vector: string): number | null {
  const m: Record<string, string> = {}
  for (const part of vector.split('/').slice(1)) {
    const [k, v] = part.split(':')
    if (k && v) m[k] = v
  }
  const W: Record<string, Record<string, number>> = {
    AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
    AC: { L: 0.77, H: 0.44 },
    UI: { N: 0.85, R: 0.62 },
    C: { H: 0.56, L: 0.22, N: 0 },
    I: { H: 0.56, L: 0.22, N: 0 },
    A: { H: 0.56, L: 0.22, N: 0 }
  }
  const changed = m['S'] === 'C'
  const pr = { N: 0.85, L: changed ? 0.68 : 0.62, H: changed ? 0.5 : 0.27 }[m['PR'] ?? ''] as number | undefined
  const get = (k: string): number | undefined => W[k]![m[k] ?? '']
  const [av, ac, ui, c, i, a] = ['AV', 'AC', 'UI', 'C', 'I', 'A'].map(get)
  if ([av, ac, ui, c, i, a, pr].some((x) => x === undefined) || !/^CVSS:3/.test(vector)) return null
  const iss = 1 - (1 - c!) * (1 - i!) * (1 - a!)
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15) : 6.42 * iss
  const exploit = 8.22 * av! * ac! * pr! * ui!
  if (impact <= 0) return 0
  const roundUp = (x: number): number => {
    const n = Math.round(x * 100000)
    return n % 10000 === 0 ? n / 100000 : (Math.floor(n / 10000) + 1) / 10
  }
  return roundUp(Math.min(changed ? 1.08 * (impact + exploit) : impact + exploit, 10))
}

const fromScore = (s: number): SeverityKey => (s >= 9 ? 'CRITICAL' : s >= 7 ? 'HIGH' : s >= 4 ? 'MEDIUM' : s > 0 ? 'LOW' : 'INFO')

/** Severity from the advisory: its own rating first, then a CVSS 3 score. */
export function severityOf(v: any): { severity: SeverityKey; rated: boolean; score: number | null } {
  const own = String(v?.database_specific?.severity ?? '').toUpperCase()
  const map: Record<string, SeverityKey> = { CRITICAL: 'CRITICAL', HIGH: 'HIGH', MODERATE: 'MEDIUM', MEDIUM: 'MEDIUM', LOW: 'LOW' }
  const cv = (Array.isArray(v?.severity) ? v.severity : []).find((s: any) => s?.type === 'CVSS_V3' && typeof s.score === 'string')
  const score = cv ? cvss3Score(cv.score) : null
  if (map[own]) return { severity: map[own]!, rated: true, score }
  if (score !== null) return { severity: fromScore(score), rated: true, score }
  return { severity: 'MEDIUM', rated: false, score: null }
}

/** Lowest version that fixes the problem and is newer than the one in use. */
export function fixedVersion(v: any, pkg: Pkg): string | null {
  const norm = (n: string): string => (pkg.ecosystem === 'PyPI' ? n.toLowerCase().replace(/[._]+/g, '-') : pkg.ecosystem === 'Packagist' ? n.toLowerCase() : n)
  const fixes: string[] = []
  for (const a of Array.isArray(v?.affected) ? v.affected : []) {
    if (a?.package?.ecosystem !== pkg.ecosystem || norm(String(a?.package?.name ?? '')) !== norm(pkg.name)) continue
    for (const r of Array.isArray(a.ranges) ? a.ranges : []) {
      if (r?.type === 'GIT') continue
      for (const e of Array.isArray(r.events) ? r.events : []) if (typeof e?.fixed === 'string') fixes.push(e.fixed)
    }
  }
  const newer = fixes.filter((f) => compareVersions(f, pkg.version) > 0).sort(compareVersions)
  return newer[0] ?? null
}

// ---------- OSV.dev ----------

async function osvFetch(path: string, body?: unknown): Promise<any> {
  let last: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${osvBase}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60000)
      })
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`OSV.dev answered ${res.status}`)
      return await res.json()
    } catch (e) {
      last = e
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
  throw last instanceof Error ? last : new Error(String(last))
}

const details = new Map<string, { modified: string; data: any }>()
const MAX_ADVISORIES = 600

export interface VulnResult {
  hits: SecretHit[]
  advisories: number
  notes: string[]
}

/** Asks OSV.dev about every package; returns one finding per advisory and package version. */
export async function checkWithOsv(pkgs: Pkg[]): Promise<VulnResult> {
  const notes: string[] = []
  const matches: Array<{ pkg: Pkg; id: string; modified: string }> = []
  for (let i = 0; i < pkgs.length; i += 1000) {
    const chunk = pkgs.slice(i, i + 1000)
    const res = await osvFetch('/v1/querybatch', { queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })) })
    const results: any[] = Array.isArray(res?.results) ? res.results : []
    if (results.length !== chunk.length) throw new Error('OSV.dev sent an incomplete answer.')
    results.forEach((r, k) => {
      for (const v of Array.isArray(r?.vulns) ? r.vulns : []) if (typeof v?.id === 'string') matches.push({ pkg: chunk[k]!, id: v.id, modified: String(v.modified ?? '') })
      if (r?.next_page_token) notes.push(`${chunk[k]!.name} has more advisories than OSV.dev lists at once; only the first ones are shown.`)
    })
  }
  const ids = [...new Map(matches.map((m) => [m.id, m.modified])).entries()]
  if (ids.length > MAX_ADVISORIES) notes.push(`${ids.length} advisories found; details were loaded for the first ${MAX_ADVISORIES}.`)
  const todo = ids.slice(0, MAX_ADVISORIES).filter(([id, mod]) => details.get(id)?.modified !== mod)
  let next = 0
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < todo.length) {
        const [id, mod] = todo[next++]!
        const data = await osvFetch(`/v1/vulns/${encodeURIComponent(id)}`)
        if (data) details.set(id, { modified: mod, data })
      }
    })
  )

  const hits: SecretHit[] = []
  for (const m of matches) {
    const v = details.get(m.id)?.data
    if (!v || v.withdrawn) continue
    const p = m.pkg
    const sev = severityOf(v)
    const fixed = fixedVersion(v, p)
    const cves = (Array.isArray(v.aliases) ? v.aliases : []).filter((a: unknown) => typeof a === 'string' && /^CVE-/.test(a)).slice(0, 3)
    const evidence = [
      `${p.ecosystem} ${p.name} ${p.version}`,
      p.direct === true ? 'used directly' : p.direct === false ? 'pulled in by another package' : null,
      p.dev ? 'development only' : null,
      cves.length ? cves.join(', ') : null,
      sev.score !== null ? `CVSS ${sev.score}` : sev.rated ? null : 'no severity published (shown as Medium)'
    ]
      .filter(Boolean)
      .join(' · ')
    hits.push({
      severity: sev.severity,
      rule: m.id,
      title: `${p.name} ${p.version}: ${String(v.summary ?? v.details ?? 'known security problem').split('\n')[0]!.slice(0, 160)}`,
      file: p.file,
      line: 0,
      evidence,
      fingerprint: createHash('sha256').update(`${m.id}|${p.ecosystem}|${p.name}|${p.version}`).digest('hex'),
      recommendation: advice(p, fixed) + ` Details: https://osv.dev/vulnerability/${m.id}`
    })
  }
  return { hits, advisories: ids.length, notes }
}

function advice(p: Pkg, fixed: string | null): string {
  if (!fixed) return `No fixed version of ${p.name} has been published yet. Check whether the problem affects how you use it, look for a replacement package, or limit what it can reach.`
  const cmd =
    p.ecosystem === 'npm'
      ? `npm install ${p.name}@${fixed}`
      : p.ecosystem === 'Packagist'
        ? `composer require ${p.name}:^${fixed}`
        : `pip install "${p.name}>=${fixed}"`
  if (p.ecosystem === 'npm' && p.direct === false)
    return `Fixed in ${p.name} ${fixed}. It comes in through another package: updating that package (or "npm audit fix") usually brings the fix. Test the app afterwards.`
  return `Update ${p.name} to ${fixed} or newer (command: ${cmd}), then test the app. DDCC will offer this as an approved repair in a later step.`
}
