import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { SeverityKey } from '../../shared/security'

/**
 * File integrity: fingerprints (SHA-256) of a project's files, compared with an approved baseline.
 * Read-only. .env files are never opened (they are skipped completely). Dependency and build folders
 * that are re-created all the time are skipped; "vendor" and "bin" are included because injected code
 * often hides there on PHP and similar sites.
 */

export const INTEGRITY_SKIP = new Set([
  'node_modules', '.git', '.hg', '.svn', '.next', '.nuxt', '.svelte-kit', '.output', '.turbo', '.cache', '.parcel-cache', 'coverage',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.gradle', '.idea', '.vs', 'venv', '.venv', 'tmp', 'temp', 'logs', 'dist', 'build', 'out', 'target', 'obj', '.expo'
])
const MAX_FILES = 50000
const MAX_HASH_BYTES = 50 * 1024 * 1024
const MAX_TOTAL_BYTES = 3 * 1024 * 1024 * 1024
const isEnv = (name: string): boolean => /^\.env(\..*)?$/i.test(name)

export type Manifest = Record<string, [hash: string, size: number]>

export interface ManifestResult {
  manifest: Manifest
  files: number
  bytes: number
  /** Files larger than 50 MB: compared by size only. */
  largeFiles: number
  envSkipped: number
  truncated: boolean
}

async function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

export async function buildManifest(root: string): Promise<ManifestResult> {
  const manifest: Manifest = {}
  const out: ManifestResult = { manifest, files: 0, bytes: 0, largeFiles: 0, envSkipped: 0, truncated: false }
  const queue: Array<{ dir: string; rel: string }> = [{ dir: root, rel: '' }]
  while (queue.length) {
    const { dir, rel } = queue.shift()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (!INTEGRITY_SKIP.has(e.name)) queue.push({ dir: join(dir, e.name), rel: childRel })
        continue
      }
      if (!e.isFile()) continue
      if (isEnv(e.name)) {
        out.envSkipped++
        continue
      }
      if (out.files >= MAX_FILES || out.bytes >= MAX_TOTAL_BYTES) {
        out.truncated = true
        return out
      }
      try {
        const st = await stat(join(dir, e.name))
        const large = st.size > MAX_HASH_BYTES
        manifest[childRel] = [large ? `size-only` : await hashFile(join(dir, e.name)), st.size]
        out.files++
        out.bytes += st.size
        if (large) out.largeFiles++
      } catch {
        // unreadable (locked) file: skipped
      }
    }
  }
  return out
}

export interface ManifestDiff {
  added: string[]
  removed: string[]
  modified: string[]
}

export function diffManifest(base: Manifest, now: Manifest): ManifestDiff {
  const added: string[] = []
  const removed: string[] = []
  const modified: string[] = []
  for (const [p, [h, s]] of Object.entries(now)) {
    const b = base[p]
    if (!b) added.push(p)
    else if (b[1] !== s || (b[0] !== h && b[0] !== 'size-only' && h !== 'size-only')) modified.push(p)
  }
  for (const p of Object.keys(base)) if (!now[p]) removed.push(p)
  return { added: added.sort(), removed: removed.sort(), modified: modified.sort() }
}

export interface IntegrityHit {
  severity: SeverityKey
  rule: string
  title: string
  file: string
  line: number
  evidence: string
  fingerprint: string
  recommendation: string
}

const SCRIPT_EXT = new Set(['.php', '.phtml', '.php5', '.php7', '.phar', '.jsp', '.jspx', '.asp', '.aspx', '.ashx', '.cgi', '.pl', '.py', '.sh', '.exe', '.dll', '.bat', '.cmd', '.ps1', '.vbs', '.scr'])
const PUBLIC_DIR = /(^|\/)(uploads?|public|static|assets|images?|img|media|files|wp-content\/uploads|storage\/app\/public|www|htdocs|public_html)(\/|$)/i
const SENSITIVE = /(^|\/)(\.htaccess|web\.config|nginx\.conf|php\.ini|\.user\.ini|wp-config\.php|\.github\/workflows\/[^/]+|Dockerfile|docker-compose\.ya?ml|package\.json|composer\.json|vercel\.json|netlify\.toml|_headers|_redirects)$/i

/** Typical web-shell / injected-code markers (checked only in added or changed text files up to 1 MB). */
const SHELL_MARKERS: Array<[RegExp, string]> = [
  [/eval\s*\(\s*(base64_decode|gzinflate|gzuncompress|str_rot13)\s*\(/i, 'eval of decoded data'],
  [/(assert|eval|system|shell_exec|passthru|exec|popen|proc_open)\s*\(\s*\$_(GET|POST|REQUEST|COOKIE|SERVER)/i, 'runs code or commands from the request'],
  [/preg_replace\s*\(\s*['"].*\/e['"]/i, 'preg_replace /e code execution'],
  [/\$\w+\s*=\s*str_replace\([^)]*\)\s*;\s*\$\w+\s*\(/i, 'obfuscated function call'],
  // Names of well-known web shells, stored encoded so antivirus does not flag DDCC's own files.
  [new RegExp(`(${Buffer.from('RmlsZXNNYW58V1NPXHMqXGR8Yzk5c2hlbGx8cjU3c2hlbGx8YjM3NGt8d2VldmVseQ==', 'base64').toString()})`, 'i'), 'known web-shell name'],
  [/Runtime\.getRuntime\(\)\.exec\(\s*request\.getParameter/i, 'JSP command execution from the request'],
  [/child_process['"]\)\.exec\(\s*req\.(query|body|params)/i, 'Node command execution from the request'],
  [/<script[^>]+src=["']https?:\/\/[^"']+\.(tk|top|xyz|ru|cn)\/[^"']*["']/i, 'script loaded from a suspicious domain']
]

const fp = (...p: string[]): string => createHash('sha256').update(p.join('|')).digest('hex')

async function readStart(path: string, max: number): Promise<string | null> {
  try {
    const st = await stat(path)
    if (st.size > max) return null
    const fh = await open(path, 'r')
    try {
      const buf = Buffer.alloc(st.size)
      await fh.read(buf, 0, st.size, 0)
      if (buf.includes(0)) return null // binary
      return buf.toString('utf8')
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

/** Turns a diff into findings. Unexpected script files and injected-code markers stand out; ordinary changes are listed as information. */
export async function analyseIntegrity(root: string, diff: ManifestDiff, now: Manifest): Promise<IntegrityHit[]> {
  const hits: IntegrityHit[] = []
  const changed = [...diff.added.map((p) => ({ p, kind: 'added' as const })), ...diff.modified.map((p) => ({ p, kind: 'modified' as const }))]
  for (const { p, kind } of changed) {
    const hash = now[p]?.[0] ?? ''
    const text = await readStart(join(root, ...p.split('/')), 1024 * 1024)
    const marker = text ? SHELL_MARKERS.find(([re]) => re.test(text)) : undefined
    if (marker) {
      hits.push({
        severity: 'CRITICAL',
        rule: 'integrity-injected-code',
        title: `Possible injected code (${marker[1]}) in ${kind === 'added' ? 'an added' : 'a changed'} file`,
        file: p,
        line: text ? text.slice(0, text.search(marker[0])).split('\n').length : 0,
        evidence: `${kind} since the baseline; pattern: ${marker[1]}`,
        fingerprint: fp('integrity-code', p, hash),
        recommendation: 'Do not run or deploy this. Compare it with your Git history or last good backup; if you did not write it, treat the site as compromised: restore clean files, change all passwords and keys, and look for how it got in. DDCC never deletes files.'
      })
      continue
    }
    if (SCRIPT_EXT.has(extname(p).toLowerCase()) && PUBLIC_DIR.test(p)) {
      hits.push({
        severity: 'HIGH',
        rule: 'integrity-script-in-public',
        title: `Program or script file ${kind} in a public/upload folder`,
        file: p,
        line: 0,
        evidence: `${kind} since the baseline`,
        fingerprint: fp('integrity-public', p, hash),
        recommendation: 'Upload and public folders should only hold images and documents. If you did not put this file there, check it before anything else (it may be a web shell).'
      })
      continue
    }
    if (SENSITIVE.test(p)) {
      hits.push({
        severity: 'MEDIUM',
        rule: 'integrity-sensitive-changed',
        title: `Server, build or deploy settings ${kind}`,
        file: p,
        line: 0,
        evidence: `${kind} since the baseline`,
        fingerprint: fp('integrity-sensitive', p, hash),
        recommendation: 'This file controls how the site is served, built or deployed. If the change was yours, press "Accept current files"; if not, compare it with Git and revert it.'
      })
      continue
    }
    hits.push({ severity: 'INFO', rule: `integrity-${kind}`, title: `File ${kind}`, file: p, line: 0, evidence: `${kind} since the baseline`, fingerprint: fp('integrity', kind, p, hash), recommendation: 'Expected if you or your team changed it. Press "Accept current files" when all changes are yours.' })
  }
  for (const p of diff.removed) {
    hits.push({
      severity: SENSITIVE.test(p) ? 'MEDIUM' : 'INFO',
      rule: 'integrity-removed',
      title: 'File removed',
      file: p,
      line: 0,
      evidence: 'removed since the baseline',
      fingerprint: fp('integrity-removed', p),
      recommendation: 'Expected if it was deleted on purpose. Press "Accept current files" when all changes are yours.'
    })
  }
  // Keep the list readable: every serious finding, plus up to 300 informational ones.
  const serious = hits.filter((h) => h.severity !== 'INFO')
  return [...serious, ...hits.filter((h) => h.severity === 'INFO').slice(0, 300)]
}
