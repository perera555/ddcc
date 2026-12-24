// Websites registry (Phase 12 step 4): the sites the administrator manages and protects.
import type { SeverityKey } from './security'

export type SiteEnvironmentKey = 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT' | 'OTHER'
export const SITE_ENVIRONMENTS: Array<{ key: SiteEnvironmentKey; label: string }> = [
  { key: 'PRODUCTION', label: 'Production' },
  { key: 'STAGING', label: 'Staging' },
  { key: 'DEVELOPMENT', label: 'Development' },
  { key: 'OTHER', label: 'Other' }
]

/** Suggestions only; any short text is accepted. */
export const HOSTING_OPTIONS = ['Vercel', 'Cloudflare Pages', 'Netlify', 'VPS', 'Shared hosting', 'This computer (DDCC)', 'GitHub Pages', 'Other'] as const

export interface WebsiteInput {
  url: string
  name?: string
  environment?: SiteEnvironmentKey
  hosting?: string
  projectId?: string | null
  notes?: string
  /** "I own this website or have written permission to test it" – required. */
  ownershipConfirmed?: boolean
}

export interface WebsiteUpdate extends Partial<Omit<WebsiteInput, 'url' | 'ownershipConfirmed'>> {
  id: string
}

export type ProtectionModeKey = 'MONITOR' | 'PROTECTION' | 'REPAIR'

/** None of the modes changes a website by itself. */
export const PROTECTION_MODES: Array<{ key: ProtectionModeKey; label: string; detail: string }> = [
  { key: 'MONITOR', label: 'Monitor', detail: 'Checks and alerts as set in Security › Alerts & schedules.' },
  { key: 'PROTECTION', label: 'Protection', detail: 'Checked at least every 15 minutes, and alerts also for new medium findings.' },
  { key: 'REPAIR', label: 'Repair', detail: 'As Protection, plus a prepared fix for each finding (settings for your hosting) that you apply after review; then check again to verify.' }
]

/** Minutes between automatic checks for sites in Protection or Repair mode. */
export const PROTECTED_INTERVAL = 15

/** One prepared fix. DDCC never applies it to the site. */
export interface RepairStep {
  key: string
  title: string
  severity: import('./security').SeverityKey
  /** Titles of the findings this step fixes. */
  fixes: string[]
  why: string
  steps: string[]
  snippet: { label: string; file: string; code: string } | null
  /** Where the change has to be made by a person (registrar, DNS provider, hosting dashboard...). */
  where: string
}

export interface RepairPlan {
  websiteId: string
  name: string
  url: string
  hosting: string | null
  checkedAt: string | null
  steps: RepairStep[]
}

export type RepairPlanResult = { ok: true; plan: RepairPlan } | { ok: false; error: string }

export interface WebsiteRow {
  id: string
  name: string
  url: string
  domain: string
  environment: SiteEnvironmentKey
  mode: ProtectionModeKey
  /** Linked hosting account resource (read-only checks), if any. */
  hostingLink: { connectionId: string; resourceId: string; resourceName: string } | null
  hosting: string | null
  projectId: string | null
  projectName: string | null
  notes: string | null
  ownershipConfirmedAt: string
  archived: boolean
  createdAt: string
  /** Open findings from the linked project's latest secrets and package checks (real results only). */
  projectFindings: { counts: Record<SeverityKey, number>; checkedAt: string | null; kinds: string[] } | null
  /** Latest website check (real results only), null until checked. */
  lastCheck: { scanId: string; at: string; site: SiteCheckSummary; counts: Record<SeverityKey, number>; newCount: number; resolvedCount: number } | null
  /** Latest OWASP ZAP baseline scan (only when ZAP is installed and verified). */
  lastZap: { scanId: string; at: string; counts: Record<SeverityKey, number>; urls: number; newCount: number } | null
  /** Checks in the last 30 days. */
  uptime: { checks: number; up: number; avgMs: number | null } | null
  /** Phase 13 step 5: is it really online for everyone – from the address and the last real check only. */
  reach: SiteReach
  /** Latest deployments DDCC made for the linked project's apps (newest first). */
  deployments: SiteDeployment[]
}

export type SiteReachState = 'public' | 'local' | 'unreachable' | 'unchecked'
export interface SiteReach {
  state: SiteReachState
  why: string
}

export interface SiteDeployment {
  app: string
  /** VERCEL, NETLIFY, CLOUDFLARE_PAGES, GITHUB_PAGES, VPS */
  target: string
  /** git, upload, ssh */
  method: string
  resourceName: string
  state: string
  production: boolean
  url: string | null
  at: string
  /** the deployment's address is this website's domain */
  sameDomain: boolean
}

/** A live deployment made from DDCC whose address is not in the Websites list yet. */
export interface PublishedSite {
  projectId: string
  projectName: string
  app: string
  target: string
  url: string
  at: string
}

export const REACH_TEXT: Record<SiteReachState, string> = {
  public: 'Publicly online',
  local: 'This computer / local network only',
  unreachable: 'Not reachable at the last check',
  unchecked: 'Not confirmed online yet'
}

/** Loopback, private, link-local and shared (CGNAT) addresses, and names that only work locally. */
export function isLocalAddress(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || /\.(localhost|local|lan|internal|home\.arpa|test|example|invalid)$/.test(h) || !h.includes('.') && !h.includes(':')) return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  if (h.includes(':')) return h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h) || /^::ffff:(10|127|192\.168)\./.test(h)
  return false
}

/**
 * Whether a website may be called publicly online. Never says "public" for an address that only works on this
 * computer or network, and only after a real check reached it.
 */
export function siteReach(domain: string, check: { at: string; site: Pick<SiteCheckSummary, 'status' | 'error' | 'dns'> } | null): SiteReach {
  if (isLocalAddress(domain)) return { state: 'local', why: `${domain} only works on this computer or local network – it is not publicly hosted.` }
  const ips = check?.site.dns ? [...(check.site.dns.records.A ?? []), ...(check.site.dns.records.AAAA ?? [])] : []
  if (ips.length && ips.every(isLocalAddress)) return { state: 'local', why: `${domain} points to a private address (${ips.slice(0, 2).join(', ')}): reachable only inside a local network, not publicly hosted.` }
  if (!check) return { state: 'unchecked', why: 'Not checked yet. DDCC only calls a site publicly online after a check has reached it at its public address.' }
  const when = new Date(check.at).toLocaleString()
  if (check.site.status === 'down') return { state: 'unreachable', why: `Did not answer at the last check (${when})${check.site.error ? `: ${check.site.error}` : ''}.` }
  return { state: 'public', why: `Answered at its public address at the last check (${when}).` }
}

export type WebsiteCheckResult =
  | { ok: true; scanId: string; website: WebsiteRow; findings: import('./security').FindingRow[] }
  | { ok: false; error: string }

export type SiteStatus = 'up' | 'warning' | 'down'
export type HttpsResult = 'ok' | 'missing' | 'not-served' | 'http-site' | 'skipped' | 'error'

export interface HeaderResult {
  name: string
  present: boolean
  ok: boolean
  /** Shortened header value (never cookie values). */
  value: string | null
}

export interface SslSummary {
  valid: boolean
  error: string | null
  subject: string | null
  issuer: string | null
  validFrom: string | null
  validTo: string | null
  daysLeft: number | null
  altNames: string[]
  protocol: string | null
}

export type DnsRecordType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'NS' | 'TXT' | 'CAA'

export interface DnsSummary {
  /** Registrable domain used for NS, MX, TXT, CAA and DMARC. */
  domain: string
  records: Record<DnsRecordType, string[]>
  spf: string | null
  dmarc: string | null
  /** Compared with the previous check. */
  changes: Array<{ type: DnsRecordType; added: string[]; removed: string[] }>
  error: string | null
  /** Set when public resolvers were used instead of the computer's own DNS setting. */
  via: string | null
}

export interface DomainSummary {
  domain: string
  /** False when the registry offers no RDAP data for this domain. */
  available: boolean
  registrar: string | null
  created: string | null
  expires: string | null
  daysLeft: number | null
  status: string[]
  note: string | null
}

/** What one website check saw. Stored in the scan summary. */
export interface SiteCheckSummary {
  status: SiteStatus
  statusCode: number | null
  /** Time until the first answer, in milliseconds. */
  responseMs: number | null
  /** Including redirects. */
  totalMs: number | null
  finalUrl: string | null
  redirects: Array<{ url: string; status: number }>
  https: HttpsResult
  httpsDetail: string
  headers: HeaderResult[]
  cookies: number
  error: string | null
  /** Step 6 additions (absent in older checks; null when skipped, e.g. local or http-only sites). */
  ssl?: SslSummary | null
  dns?: DnsSummary | null
  domain?: DomainSummary | null
  /** What the linked hosting account says (read-only), when the site is linked. */
  hosting?: import('./hosting').HostingFacts
}

export interface WebsiteHistoryRow {
  scanId: string
  at: string
  status: SiteStatus
  statusCode: number | null
  responseMs: number | null
  counts: Record<SeverityKey, number>
}

export type WebsiteResult ={ ok: true; website: WebsiteRow } | { ok: false; error: string; field?: keyof WebsiteInput }

export const MAX_URL = 2048

/** Checks and normalises a website address. Only http(s); no user name or password; a real host name. */
export function normaliseSiteUrl(raw: string): { ok: true; url: string; domain: string } | { ok: false; error: string } {
  let text = String(raw ?? '').trim()
  if (!text) return { ok: false, error: 'Enter the website address.' }
  if (text.length > MAX_URL) return { ok: false, error: 'The address is too long.' }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`
  let u: URL
  try {
    u = new URL(text)
  } catch {
    return { ok: false, error: 'This is not a valid website address.' }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Only http:// and https:// addresses can be added.' }
  if (u.username || u.password) return { ok: false, error: 'Remove the user name or password from the address. Sign-in details are never stored in addresses.' }
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')
  if (!host || (!isIp && host !== 'localhost' && !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(host))) {
    return { ok: false, error: 'The address needs a full host name, such as example.com.' }
  }
  const port = u.port ? `:${u.port}` : ''
  const path = u.pathname.replace(/\/+$/, '')
  return { ok: true, url: `${u.protocol}//${host}${port}${path}`, domain: host }
}

/** "www.shop.example.com" → "Shop". */
export function suggestSiteName(domain: string): string {
  const parts = domain.replace(/^www\./, '').split('.')
  const main = parts.length > 2 ? parts[0]! : parts.length === 2 ? parts[0]! : domain
  return main ? main.charAt(0).toUpperCase() + main.slice(1) : domain
}
