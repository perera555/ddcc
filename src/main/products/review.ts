import { existsSync, readdirSync, readFileSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import type { LicenceCategory, ProductReview, SbomComponent } from '../../shared/products'
import type { SeverityKey } from '../../shared/security'
import { scanFolder } from '../security/secret-scan'

/**
 * Phase 14 step 1: is a product ready to be sold? Read-only: credentials (masked), private files (names only,
 * never opened), dependency licences and the parts list (SBOM). Sorting licences is automatic and is never
 * legal clearance; anything unclear is flagged for a person to review.
 */

const PERMISSIVE = /^(MIT|MIT-0|ISC|BSD-2-Clause|BSD-3-Clause|BSD-3-Clause-Clear|0BSD|Apache-2\.0|Unlicense|CC0-1\.0|Zlib|BlueOak-1\.0\.0|Python-2\.0|PSF-2\.0|BSL-1\.0|CC-BY-3\.0|CC-BY-4\.0|X11|WTFPL|Artistic-2\.0|PostgreSQL|OFL-1\.1|W3C|Unicode-DFS-2016|Unicode-3\.0|BSD)$/i
const WEAK = /^(LGPL|MPL|EPL|CDDL|CPL|MS-RL|EUPL)/i
const STRONG = /^(GPL|AGPL|OSL)/i
const RESTRICTED = /(-NC\b|-NC-|NonCommercial|BUSL|Business Source|Elastic|SSPL|Commons Clause|^UNLICENSED$|Proprietary|SEE LICENSE IN)/i

/** One licence id (no expression). */
function categoryOfId(id: string): LicenceCategory {
  const t = id.trim().replace(/^\(|\)$/g, '').replace(/\+$/, '').replace(/-(only|or-later)$/i, '')
  if (!t) return 'unknown'
  if (RESTRICTED.test(t)) return 'restricted'
  if (STRONG.test(t)) return 'strong-copyleft'
  if (WEAK.test(t)) return 'weak-copyleft'
  if (PERMISSIVE.test(t)) return 'permissive'
  return 'unknown'
}

const RANK: LicenceCategory[] = ['permissive', 'weak-copyleft', 'strong-copyleft', 'restricted', 'unknown']

/** SPDX expressions: with OR the friendliest choice counts, with AND the strictest. */
export function licenceCategory(licence: string | null | undefined): LicenceCategory {
  if (!licence) return 'unknown'
  const ors = licence.replace(/[()]/g, ' ').split(/\s+OR\s+|\s*\/\s*/i)
  const cat = (part: string): LicenceCategory =>
    part
      .split(/\s+AND\s+/i)
      .map(categoryOfId)
      .reduce((a, b) => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a), 'permissive' as LicenceCategory)
  return ors.map(cat).reduce((a, b) => (RANK.indexOf(b) < RANK.indexOf(a) ? b : a))
}

const licenceOf = (v: unknown): string | null => {
  if (typeof v === 'string') return v.trim() || null
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : (x as { type?: string })?.type)).filter(Boolean).join(' OR ') || null
  if (v && typeof v === 'object' && typeof (v as { type?: unknown }).type === 'string') return (v as { type: string }).type
  return null
}

const readJson = (p: string): any => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** Production npm packages of an app: package-lock (app folder or the project root), else node_modules. */
function npmComponents(app: string, path: string, root: string | null): { list: SbomComponent[]; why: string | null } {
  const lock = [path, root].filter((p): p is string => !!p).map((p) => join(p, 'package-lock.json')).find((p) => existsSync(p))
  const list: SbomComponent[] = []
  if (lock) {
    const l = readJson(lock)
    if (l?.packages && typeof l.packages === 'object') {
      for (const [key, v] of Object.entries<any>(l.packages)) {
        if (!key || v?.link || v?.dev || v?.devOptional) continue
        const name = v.name ?? key.slice(key.lastIndexOf('node_modules/') + 13)
        if (!key.includes('node_modules/')) continue
        const licence = licenceOf(v.license)
        list.push({ name, version: String(v.version ?? '?'), licence, category: licenceCategory(licence), app, ecosystem: 'npm' })
      }
      return { list, why: null }
    }
  }
  const nm = join(path, 'node_modules')
  if (!existsSync(nm)) return { list, why: 'no package-lock.json and the packages are not installed, so the licences of its npm packages cannot be read' }
  const dev = new Set(Object.keys(readJson(join(path, 'package.json'))?.devDependencies ?? {}))
  const add = (dir: string, name: string): void => {
    if (dev.has(name)) return
    const pj = readJson(join(dir, 'package.json'))
    if (!pj) return
    const licence = licenceOf(pj.license ?? pj.licenses)
    list.push({ name, version: String(pj.version ?? '?'), licence, category: licenceCategory(licence), app, ecosystem: 'npm' })
  }
  let entries: Dirent[] = []
  try {
    entries = readdirSync(nm, { withFileTypes: true })
  } catch {
    /* unreadable */
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue
    if (e.name.startsWith('@')) {
      try {
        for (const s of readdirSync(join(nm, e.name), { withFileTypes: true })) if (s.isDirectory()) add(join(nm, e.name, s.name), `${e.name}/${s.name}`)
      } catch {
        /* unreadable */
      }
    } else add(join(nm, e.name), e.name)
  }
  return { list, why: 'no package-lock.json: only the packages installed at the top level were read (development packages left out by name)' }
}

function composerComponents(app: string, path: string): SbomComponent[] | null {
  const l = readJson(join(path, 'composer.lock'))
  if (!l || !Array.isArray(l.packages)) return null
  return l.packages.map((p: any) => {
    const licence = licenceOf(p.license)
    return { name: String(p.name), version: String(p.version ?? '?'), licence, category: licenceCategory(licence), app, ecosystem: 'composer' as const }
  })
}

export const PRIVATE: { re: RegExp; why: string }[] = [
  { re: /^\.env(\..+)?$/i, why: 'environment settings (passwords, keys)' },
  { re: /\.(pem|key|p12|pfx|jks|keystore|ppk|asc|gpg)$/i, why: 'key or certificate file' },
  { re: /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, why: 'SSH key' },
  { re: /^\.(npmrc|pypirc|netrc|git-credentials)$/i, why: 'can hold a sign-in token' },
  { re: /^(credentials|secrets?|service[-_]account.*|.*firebase-adminsdk.*|google-services|GoogleService-Info)\.(json|plist|ya?ml)$/i, why: 'credentials file' },
  { re: /^(keystore|key)\.properties$/i, why: 'signing settings' },
  { re: /\.(sqlite3?|db)$/i, why: 'database file (may hold real customer data)' }
]
export const EXAMPLE = /\.(example|sample|template|dist)$/i
const SKIP = new Set(['node_modules', '.git', 'vendor', 'venv', '.venv', '__pycache__', '.next', '.nuxt', 'dist', 'build', 'out', 'coverage', '.turbo', '.cache'])

function privateFiles(app: string, root: string): { app: string; file: string; why: string }[] {
  const found: { app: string; file: string; why: string }[] = []
  const queue = [{ dir: root, rel: '' }]
  let seen = 0
  while (queue.length && seen < 30000) {
    const { dir, rel } = queue.shift()!
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      seen++
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) queue.push({ dir: join(dir, e.name), rel: r })
      } else if (e.isFile() && !EXAMPLE.test(e.name)) {
        const hit = PRIVATE.find((p) => p.re.test(e.name))
        if (hit) found.push({ app, file: r, why: hit.why })
      }
    }
  }
  return found
}

export async function reviewApps(apps: { id: string; name: string; path: string }[], projectRoot: string | null, ownLicence: string | null): Promise<ProductReview> {
  const counts: Record<SeverityKey, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 }
  const review: ProductReview = {
    at: new Date().toISOString(),
    apps: apps.map((a) => ({ id: a.id, name: a.name, path: a.path, missing: !existsSync(a.path) })),
    secrets: { counts, hits: [], filesChecked: 0, truncated: false },
    privateFiles: [],
    components: [],
    licenceCounts: { permissive: 0, 'weak-copyleft': 0, 'strong-copyleft': 0, restricted: 0, unknown: 0 },
    notAnalysed: [],
    ownLicence,
    blockers: [],
    warnings: []
  }
  const seen = new Set<string>()
  for (const a of apps) {
    if (!existsSync(a.path)) {
      review.blockers.push(`${a.name}: its folder ${a.path} cannot be found.`)
      continue
    }
    const s = await scanFolder(a.path)
    review.secrets.filesChecked += s.filesChecked
    review.secrets.truncated ||= s.truncated
    for (const h of s.hits) {
      counts[h.severity]++
      if (review.secrets.hits.length < 200) review.secrets.hits.push({ app: a.name, severity: h.severity, title: h.title, file: h.file, line: h.line, evidence: h.evidence })
    }
    review.privateFiles.push(...privateFiles(a.name, a.path))
    const hasNode = existsSync(join(a.path, 'package.json'))
    if (hasNode) {
      const n = npmComponents(a.name, a.path, projectRoot)
      if (n.why) review.notAnalysed.push({ app: a.name, why: n.why })
      for (const c of n.list) {
        const key = `${c.ecosystem}:${c.name}@${c.version}`
        if (seen.has(key)) continue
        seen.add(key)
        review.components.push(c)
      }
    }
    const comp = existsSync(join(a.path, 'composer.json')) ? composerComponents(a.name, a.path) : null
    if (comp) {
      for (const c of comp) {
        const key = `composer:${c.name}@${c.version}`
        if (seen.has(key)) continue
        seen.add(key)
        review.components.push(c)
      }
    } else if (existsSync(join(a.path, 'composer.json'))) review.notAnalysed.push({ app: a.name, why: 'composer.json without composer.lock: PHP package licences not read' })
    const other = ['requirements.txt', 'pyproject.toml', 'Pipfile', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'Gemfile', 'pubspec.yaml', '*.csproj'].filter((f) => (f.startsWith('*') ? safeList(a.path).some((x) => x.endsWith(f.slice(1))) : existsSync(join(a.path, f))))
    if (other.length) review.notAnalysed.push({ app: a.name, why: `${other.join(', ')}: licences of these packages are not read by DDCC yet – check them by hand` })
    if (!hasNode && !comp && !other.length) review.notAnalysed.push({ app: a.name, why: 'no package list found (no package.json, composer.json…)' })
  }
  review.components.sort((x, y) => RANK.indexOf(y.category) - RANK.indexOf(x.category) || x.name.localeCompare(y.name))
  for (const c of review.components) review.licenceCounts[c.category]++
  const lc = review.licenceCounts
  if (counts.CRITICAL + counts.HIGH) review.blockers.push(`${counts.CRITICAL + counts.HIGH} critical/high credential finding(s) in the code. Move them to settings that are not shipped, and revoke the exposed values.`)
  if (counts.MEDIUM) review.warnings.push(`${counts.MEDIUM} medium credential finding(s) to look at.`)
  if (lc['strong-copyleft']) review.blockers.push(`${lc['strong-copyleft']} package(s) under GPL/AGPL-style licences. Review with a person before selling closed-source.`)
  if (lc.restricted) review.blockers.push(`${lc.restricted} package(s) with commercial restrictions or no licence. Review or replace before selling.`)
  if (lc.unknown) review.warnings.push(`${lc.unknown} package(s) whose licence could not be read.`)
  if (lc['weak-copyleft']) review.warnings.push(`${lc['weak-copyleft']} package(s) under weak copyleft (LGPL/MPL…): keep them as separate libraries and share changes to them.`)
  if (review.privateFiles.length) review.warnings.push(`${review.privateFiles.length} private file(s) found. They are never put into a customer package.`)
  if (review.notAnalysed.length) review.warnings.push('Some package lists could not be read; see "Not analysed".')
  if (!ownLicence) review.warnings.push('The project names no licence of its own; DDCC will write the product licence in the packaging step.')
  return review
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}
