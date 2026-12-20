import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SeverityKey } from '../../shared/security'
import { SKIP_DIRS } from '../projects/analyzer'

/**
 * Built-in, offline secret scan (rules modelled on the open-source Gitleaks rule set, a subset).
 * Read-only. Never opens .env files. Never returns a secret: only a masked hint and a one-way fingerprint.
 */

export interface SecretHit {
  severity: SeverityKey
  rule: string
  title: string
  file: string
  line: number
  evidence: string
  fingerprint: string
  recommendation: string
}

interface Rule {
  id: string
  title: string
  severity: SeverityKey
  re: RegExp
  /** Capture group holding the secret (0 = whole match). */
  group?: number
  /** Where to revoke / what to do. */
  fix: string
  /** Extra check on the captured value (placeholders, too simple). */
  accept?: (value: string) => boolean
}

const ROTATE = 'Treat it as leaked: revoke it and create a new one, keep the new value in an environment variable (.env, not committed), and remove the old value from the code and from Git history.'

/** Shannon entropy in bits per character: real keys are random, placeholders are not. */
export function entropy(s: string): number {
  const counts = new Map<string, number>()
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1)
  let h = 0
  for (const n of counts.values()) h -= (n / s.length) * Math.log2(n / s.length)
  return h
}

const PLACEHOLDER = /^(x+|\*+|\.+|-+|0+|changeme|change_me|password|passwd|secret|example|sample|dummy|test|testing|todo|tbd|none|null|undefined|your[_-]?.*|my[_-]?.*|<.*>|\$\{.*\}|\{\{.*\}\}|%.*%|process\.env.*|env\(.*|.*placeholder.*|.*example.*)$/i
const realLooking = (v: string, minEntropy = 3): boolean => !PLACEHOLDER.test(v) && entropy(v) >= minEntropy

export const RULES: Rule[] = [
  { id: 'private-key', title: 'Private key', severity: 'CRITICAL', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY( BLOCK)?-----/, fix: `A private key gives full access to whatever it protects. ${ROTATE}` },
  { id: 'aws-access-key', title: 'AWS access key', severity: 'CRITICAL', re: /\b((?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16})\b/, group: 1, fix: `Deactivate it in AWS IAM. ${ROTATE}` },
  { id: 'github-token', title: 'GitHub token', severity: 'CRITICAL', re: /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})\b/, group: 1, fix: `Revoke it in GitHub → Settings → Developer settings. ${ROTATE}` },
  { id: 'gitlab-token', title: 'GitLab token', severity: 'CRITICAL', re: /\b(glpat-[A-Za-z0-9_-]{20,})\b/, group: 1, fix: `Revoke it in GitLab → Access tokens. ${ROTATE}` },
  { id: 'stripe-live', title: 'Stripe live secret key', severity: 'CRITICAL', re: /\b((?:sk|rk)_live_[0-9A-Za-z]{20,})\b/, group: 1, fix: `Roll the key in the Stripe dashboard. ${ROTATE}` },
  { id: 'stripe-test', title: 'Stripe test key', severity: 'LOW', re: /\b((?:sk|rk)_test_[0-9A-Za-z]{20,})\b/, group: 1, fix: 'Test keys cannot move real money, but keep them out of the code too: move it to an environment variable.' },
  { id: 'anthropic-key', title: 'Anthropic API key', severity: 'HIGH', re: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/, group: 1, fix: `Delete it in the Anthropic Console. ${ROTATE}` },
  { id: 'openai-key', title: 'OpenAI API key', severity: 'HIGH', re: /\b(sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}|sk-proj-[A-Za-z0-9_-]{40,})\b/, group: 1, fix: `Delete it in the OpenAI dashboard. ${ROTATE}` },
  { id: 'slack-token', title: 'Slack token', severity: 'HIGH', re: /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/, group: 1, fix: `Revoke it in the Slack app settings. ${ROTATE}` },
  { id: 'slack-webhook', title: 'Slack webhook address', severity: 'MEDIUM', re: /(https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,})/, group: 1, fix: `Anyone with it can post to your Slack. Regenerate it. ${ROTATE}` },
  { id: 'sendgrid-key', title: 'SendGrid API key', severity: 'HIGH', re: /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/, group: 1, fix: `Delete it in SendGrid → API keys. ${ROTATE}` },
  { id: 'google-api-key', title: 'Google API key', severity: 'MEDIUM', re: /\b(AIza[0-9A-Za-z_-]{35})\b/, group: 1, fix: 'If this key is meant for a public web page, restrict it in Google Cloud (allowed websites and APIs). Otherwise rotate it and move it to an environment variable.' },
  {
    id: 'connection-string',
    title: 'Database address with password',
    severity: 'HIGH',
    re: /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?|mssql):\/\/[^:\s/'"`@]+:([^@\s'"`]{3,})@[^\s'"`]+)/,
    group: 1,
    accept: (v) => {
      const pw = /:\/\/[^:]+:([^@]+)@/.exec(v)?.[1] ?? ''
      return realLooking(pw, 2.5) && !/^(pass|password|secret|postgres|root|admin|user)$/i.test(pw)
    },
    fix: `Change this database password, keep the address in DATABASE_URL in .env (not committed), and read it with process.env. ${ROTATE}`
  },
  { id: 'jwt', title: 'JSON Web Token', severity: 'MEDIUM', re: /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/, group: 1, fix: 'A saved sign-in token may still be valid. Remove it from the code; if it is a service token, revoke it.' },
  {
    id: 'generic-secret',
    title: 'Password or key written in the code',
    severity: 'MEDIUM',
    re: /(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*["'`]([^"'`\s]{8,200})["'`]/i,
    group: 1,
    accept: (v) => realLooking(v, 3.2),
    fix: 'Move the value to an environment variable (for example in .env, not committed) and read it with process.env / getenv. If it is a real password or key, change it.'
  }
]

/** "AKIAIOSFODNN7EXAMPLE" → "AKIA…LE". Short values are hidden completely. */
export function mask(value: string): string {
  if (value.length < 12) return '•'.repeat(Math.min(value.length, 8))
  const head = value.startsWith('-----') ? 0 : Math.min(4, Math.floor(value.length / 6))
  return `${value.slice(0, head)}…${value.slice(-2)} (${value.length} characters)`
}

/** Finds secrets in one file's text. */
export function scanText(file: string, text: string): SecretHit[] {
  const hits: SecretHit[] = []
  const lines = text.split(/\r?\n/)
  const lowered = file.toLowerCase()
  const inTests = /(^|\/)(tests?|__tests__|spec|fixtures?|examples?|docs?|samples?)\//.test(lowered) || /\.(test|spec)\.[jt]sx?$/.test(lowered)
  for (let i = 0; i < lines.length && hits.length < 200; i++) {
    const line = lines[i]!
    if (line.length > 5000) continue // minified code: skip the line
    for (const rule of RULES) {
      const m = rule.re.exec(line)
      if (!m) continue
      const value = m[rule.group ?? 0] ?? m[0]
      if (rule.accept && !rule.accept(value)) continue
      if (rule.id === 'generic-secret' && hits.some((h) => h.line === i + 1)) continue
      if (/\bEXAMPLE\b|AKIAIOSFODNN7EXAMPLE/.test(value)) continue // AWS documentation sample
      const severity: SeverityKey = inTests && rule.severity !== 'CRITICAL' ? lower(rule.severity) : rule.severity
      hits.push({
        severity,
        rule: rule.id,
        title: rule.title,
        file,
        line: i + 1,
        evidence: rule.id === 'private-key' ? 'private key block' : mask(value),
        fingerprint: createHash('sha256').update(`${rule.id}|${file}|${value}`).digest('hex'),
        recommendation: inTests ? `${rule.fix} (Found in a test or example file.)` : rule.fix
      })
    }
  }
  return hits
}

function lower(s: SeverityKey): SeverityKey {
  return s === 'CRITICAL' ? 'HIGH' : s === 'HIGH' ? 'MEDIUM' : s === 'MEDIUM' ? 'LOW' : 'INFO'
}

/** Minimal .gitignore matching for one file name at the project root (*, ?, leading /, negation). */
export function gitIgnores(gitignore: string, name: string): boolean {
  let ignored = false
  for (const raw of gitignore.split(/\r?\n/)) {
    let p = raw.trim()
    if (!p || p.startsWith('#')) continue
    const negate = p.startsWith('!')
    if (negate) p = p.slice(1)
    p = p.replace(/^\//, '').replace(/\/$/, '').replace(/^\*\*\//, '')
    if (p.includes('/')) continue
    const re = new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
    if (re.test(name)) ignored = !negate
  }
  return ignored
}

const TEXT_SKIP = /\.(png|jpe?g|gif|webp|ico|svg|bmp|tiff?|pdf|zip|gz|tgz|7z|rar|exe|dll|so|dylib|bin|woff2?|ttf|otf|eot|mp[34]|mov|avi|webm|wav|ogg|psd|ai|sketch|fig|lock|map|min\.js|min\.css|db|sqlite|class|jar|pyc)$/i
const LOCK_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'composer.lock', 'poetry.lock', 'Pipfile.lock', 'bun.lock', 'Cargo.lock', 'go.sum'])
const MAX_FILES = 20000
const MAX_FILE_BYTES = 1024 * 1024
const MAX_MS = 30000

export interface FolderScan {
  hits: SecretHit[]
  filesChecked: number
  truncated: boolean
  envFiles: string[]
}

/** Scans a project folder (already checked to be a real project folder). */
export async function scanFolder(root: string): Promise<FolderScan> {
  const started = Date.now()
  const hits: SecretHit[] = []
  const envFiles: string[] = []
  let filesChecked = 0
  let truncated = false
  const queue: Array<{ dir: string; rel: string }> = [{ dir: root, rel: '' }]
  while (queue.length && !truncated) {
    const { dir, rel } = queue.shift()!
    let entries: Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (filesChecked >= MAX_FILES || Date.now() - started > MAX_MS) {
        truncated = true
        break
      }
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) queue.push({ dir: join(dir, e.name), rel: childRel })
        continue
      }
      if (!e.isFile()) continue
      // .env files hold the real settings: never opened, only listed.
      if (/^\.env(\..+)?$/i.test(e.name) && !/\.(example|sample|template|dist)$/i.test(e.name)) {
        envFiles.push(childRel)
        continue
      }
      if (TEXT_SKIP.test(e.name) || LOCK_FILES.has(e.name)) continue
      const path = join(dir, e.name)
      try {
        if ((await stat(path)).size > MAX_FILE_BYTES) continue
        const buf = await readFile(path)
        if (buf.subarray(0, 8000).includes(0)) continue // binary
        filesChecked++
        hits.push(...scanText(childRel, buf.toString('utf8')))
      } catch {
        // unreadable file: skip
      }
      if (hits.length >= 1000) {
        truncated = true
        break
      }
    }
  }
  return { hits, filesChecked, truncated, envFiles }
}

/** Is a project-relative file listed in Git's index (committed or staged)? Reads .git/index only. */
export async function trackedByGit(root: string, relPaths: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  let index: Buffer
  try {
    index = await readFile(join(root, '.git', 'index'))
  } catch {
    return out
  }
  for (const p of relPaths) {
    // Index entries (versions 2 and 3) store a 2-byte flags field whose low 12 bits are the path
    // length, then the path and a NUL byte. Checking the length avoids matching "apps/web/.env" for ".env".
    const needle = Buffer.from(`${p}\0`, 'utf8')
    const len = needle.length - 1
    for (let pos = index.indexOf(needle); pos !== -1; pos = index.indexOf(needle, pos + 1)) {
      if (pos >= 2 && (index.readUInt16BE(pos - 2) & 0x0fff) === Math.min(len, 0x0fff)) {
        out.add(p)
        break
      }
    }
  }
  return out
}
