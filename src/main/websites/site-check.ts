import { createHash } from 'node:crypto'
import type { SeverityKey } from '../../shared/security'
import type { DnsSummary, HeaderResult, SiteCheckSummary, SiteStatus } from '../../shared/websites'
import type { SecretHit } from '../security/secret-scan'
import { checkDns, checkDomain, checkSsl } from './ssl-dns'

/**
 * Website check: one ordinary visit, like a browser (GET, follows redirects), plus one visit to the
 * http:// address to see whether it moves to https://. Reads the status, timing and response headers.
 * No attack tests, no form posts, no sign-in. Cookie values are never kept, only their names and flags.
 */

const TIMEOUT_MS = 20000
const MAX_REDIRECTS = 10
const USER_AGENT = 'DDCC-SiteCheck/0.1 (website owner check)'

/** Smoke tests only: map "https://good.test" style origins to local test servers. */
let testRoutes: Record<string, string> | null = null
export function setSiteCheckTestRoutes(routes: Record<string, string> | null): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') return
  testRoutes = routes
}
/** The address actually fetched (smoke tests map test origins to local servers). */
export function siteTestTarget(url: string): string {
  const u = new URL(url)
  return testRoutes?.[u.origin] ? testRoutes[u.origin] + u.pathname + u.search : url
}

interface Answer {
  status: number
  headers: Headers
  ms: number
}

/** One request without following redirects. Throws a plain-language error on network problems. */
async function visit(url: string): Promise<Answer> {
  const u = new URL(url)
  const target = testRoutes?.[u.origin] ? testRoutes[u.origin] + u.pathname + u.search : url
  const t0 = performance.now()
  let res: Response
  try {
    res = await fetch(target, { method: 'GET', redirect: 'manual', headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    throw new Error(explainNetworkError(e))
  }
  const ms = Math.round(performance.now() - t0)
  // Only the headers are needed: stop downloading the page.
  void res.body?.cancel().catch(() => undefined)
  return { status: res.status, headers: res.headers, ms }
}

export function explainNetworkError(e: unknown): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } }
  const code = err?.cause?.code ?? ''
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return `No answer within ${TIMEOUT_MS / 1000} seconds.`
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'The domain name could not be found (DNS). Check the address, or the domain may have expired.'
  if (code === 'ECONNREFUSED') return 'The server refused the connection (nothing is listening on that address).'
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return 'The connection was cut off by the server or the network.'
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'Connecting to the server timed out.'
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return `The site's security certificate is not valid (${code}). Browsers will show a warning.`
  return `The site could not be reached (${code || err?.cause?.message || err?.message || 'unknown error'}).`
}

/** Follows redirects by hand so every hop is recorded. */
async function follow(start: string): Promise<{ hops: Array<{ url: string; status: number }>; final: Answer; finalUrl: string; firstMs: number; totalMs: number }> {
  const hops: Array<{ url: string; status: number }> = []
  let url = new URL(start).toString()
  let firstMs = 0
  let totalMs = 0
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const a = await visit(url)
    if (i === 0) firstMs = a.ms
    totalMs += a.ms
    const loc = a.headers.get('location')
    if (a.status >= 300 && a.status < 400 && loc) {
      hops.push({ url, status: a.status })
      const next = new URL(loc, url)
      if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Error(`The site redirects to a non-web address (${next.protocol}).`)
      url = next.toString()
      continue
    }
    return { hops, final: a, finalUrl: url, firstMs, totalMs }
  }
  throw new Error(`More than ${MAX_REDIRECTS} redirects (a redirect loop?).`)
}

const sameSite = (a: string, b: string): boolean => a.replace(/^www\./, '') === b.replace(/^www\./, '')
const short = (v: string | null): string | null => (v === null ? null : v.length > 200 ? `${v.slice(0, 200)}…` : v)
const isLocalHost = (h: string): boolean => h === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[')

type Hit = Omit<SecretHit, 'fingerprint' | 'file' | 'line'>

/** Reviews response headers and cookies. Pure: also used by the tests. */
export function analyseHeaders(headers: Headers, isHttps: boolean, hosting: string | null): { results: HeaderResult[]; hits: Hit[]; cookies: number } {
  const hits: Hit[] = []
  const results: HeaderResult[] = []
  const where = hostingHint(hosting)
  const add = (severity: SeverityKey, rule: string, title: string, evidence: string, recommendation: string): void => {
    hits.push({ severity, rule, title, evidence, recommendation })
  }
  const get = (n: string): string | null => headers.get(n)

  // HSTS (only meaningful over https).
  const hsts = get('strict-transport-security')
  if (isHttps) {
    const maxAge = Number(/max-age=(\d+)/i.exec(hsts ?? '')?.[1] ?? 0)
    const ok = !!hsts && maxAge >= 15552000
    results.push({ name: 'Strict-Transport-Security', present: !!hsts, ok, value: short(hsts) })
    if (!hsts) add('MEDIUM', 'hsts-missing', 'HTTPS is not enforced (HSTS missing)', 'Strict-Transport-Security header not sent', `Browsers may still try plain http first, which can be intercepted. Send "Strict-Transport-Security: max-age=31536000; includeSubDomains" ${where}.`)
    else if (maxAge < 15552000) add('LOW', 'hsts-short', 'HSTS time is short', `max-age=${maxAge} seconds`, `Use at least 6 months (max-age=15552000); one year (31536000) is common.`)
  }

  const csp = get('content-security-policy')
  results.push({ name: 'Content-Security-Policy', present: !!csp, ok: !!csp && !/script-src[^;]*'unsafe-inline'/.test(csp) || (!!csp && /'nonce-|'strict-dynamic'/.test(csp)), value: short(csp) })
  if (!csp) {
    add('MEDIUM', 'csp-missing', 'No Content Security Policy', 'Content-Security-Policy header not sent', `A CSP limits which scripts can run and greatly reduces the damage of cross-site scripting (XSS). Start with a report-only policy ("Content-Security-Policy-Report-Only: default-src 'self'"), fix what it reports, then enforce it ${where}.`)
  } else if (/script-src[^;]*'unsafe-inline'/.test(csp) && !/'nonce-|'strict-dynamic'/.test(csp)) {
    add('LOW', 'csp-unsafe-inline', "CSP allows inline scripts ('unsafe-inline')", short(csp)!, "Inline scripts weaken the policy. Move scripts to files or use nonces/hashes, then remove 'unsafe-inline' from script-src.")
  }

  const xcto = get('x-content-type-options')
  results.push({ name: 'X-Content-Type-Options', present: !!xcto, ok: /nosniff/i.test(xcto ?? ''), value: short(xcto) })
  if (!/nosniff/i.test(xcto ?? '')) add('LOW', 'nosniff-missing', 'X-Content-Type-Options: nosniff missing', xcto ? `value "${short(xcto)}"` : 'header not sent', `Send "X-Content-Type-Options: nosniff" ${where} so browsers do not guess file types.`)

  const xfo = get('x-frame-options')
  const frameAncestors = /frame-ancestors/i.test(csp ?? '')
  results.push({ name: 'X-Frame-Options / frame-ancestors', present: !!xfo || frameAncestors, ok: frameAncestors || /^(deny|sameorigin)$/i.test((xfo ?? '').trim()), value: short(xfo ?? (frameAncestors ? 'CSP frame-ancestors' : null)) })
  if (!xfo && !frameAncestors) add('MEDIUM', 'clickjacking', 'Page can be framed by other sites (clickjacking)', 'no X-Frame-Options and no CSP frame-ancestors', `Another site could show your pages inside a hidden frame and trick visitors into clicking. Send "X-Frame-Options: SAMEORIGIN" or add "frame-ancestors 'self'" to the CSP ${where}.`)

  const ref = get('referrer-policy')
  results.push({ name: 'Referrer-Policy', present: !!ref, ok: !!ref && !/unsafe-url/i.test(ref), value: short(ref) })
  if (!ref) add('LOW', 'referrer-missing', 'Referrer-Policy missing', 'header not sent', `Send "Referrer-Policy: strict-origin-when-cross-origin" ${where} so full page addresses are not passed to other sites.`)
  else if (/unsafe-url/i.test(ref)) add('LOW', 'referrer-unsafe', 'Referrer-Policy sends full addresses everywhere', ref, 'Use "strict-origin-when-cross-origin" instead of "unsafe-url".')

  const pp = get('permissions-policy')
  results.push({ name: 'Permissions-Policy', present: !!pp, ok: !!pp, value: short(pp) })
  if (!pp) add('INFO', 'permissions-missing', 'Permissions-Policy not set', 'header not sent', 'Optional: turn off browser features the site does not use, e.g. "Permissions-Policy: camera=(), microphone=(), geolocation=()".')

  for (const name of ['server', 'x-powered-by', 'x-aspnet-version', 'x-generator']) {
    const v = get(name)
    if (v && /\d/.test(v)) add('LOW', `version-${name}`, 'Server software version is shown', `${name}: ${short(v)}`, `Version numbers help attackers find known holes. Hide it (for example "server_tokens off" in nginx, "expose_php = Off" in PHP, or remove X-Powered-By in the app).`)
  }

  // Cookies: names and flags only.
  const cookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  for (const c of cookies.slice(0, 30)) {
    const name = c.split('=')[0]!.trim().slice(0, 60)
    const flags = c.toLowerCase()
    const missing = [isHttps && !/;\s*secure/.test(flags) ? 'Secure' : null, !/;\s*httponly/.test(flags) ? 'HttpOnly' : null, !/;\s*samesite=/.test(flags) ? 'SameSite' : null].filter(Boolean)
    if (missing.length) {
      const sessionLike = /sess|auth|token|login|sid|jwt/i.test(name)
      add(sessionLike ? 'MEDIUM' : 'LOW', `cookie-${name}`, `Cookie "${name}" is missing ${missing.join(', ')}`, `flags missing: ${missing.join(', ')}`, `Set the cookie with ${missing.map((m) => (m === 'SameSite' ? 'SameSite=Lax' : m)).join('; ')}. HttpOnly keeps scripts from reading it, Secure keeps it off plain http, SameSite helps against cross-site request forgery (CSRF).`)
    }
  }
  return { results, hits, cookies: cookies.length }
}

function hostingHint(hosting: string | null): string {
  const h = (hosting ?? '').toLowerCase()
  if (h.includes('vercel')) return 'from vercel.json ("headers") or your framework config'
  if (h.includes('netlify')) return 'from a _headers file or netlify.toml'
  if (h.includes('cloudflare')) return 'from a _headers file (Pages) or a Cloudflare Transform Rule'
  if (h.includes('vps') || h.includes('shared')) return 'from the web server config (nginx "add_header", Apache "Header set") or the app'
  return 'from the web server, hosting settings or the app'
}

export interface SiteCheck {
  site: SiteCheckSummary
  hits: SecretHit[]
}

/** Runs the check for one website address. Never throws: network problems become a "down" result. */
export async function checkSite(url: string, hosting: string | null, previousDns: DnsSummary | null = null): Promise<SiteCheck> {
  const u = new URL(url)
  const hits: Hit[] = []
  const site: SiteCheckSummary = {
    status: 'down',
    statusCode: null,
    responseMs: null,
    totalMs: null,
    finalUrl: null,
    redirects: [],
    https: 'skipped',
    httpsDetail: '',
    headers: [],
    cookies: 0,
    error: null
  }
  try {
    const r = await follow(url)
    site.statusCode = r.final.status
    site.responseMs = r.firstMs
    site.totalMs = r.totalMs
    site.finalUrl = r.finalUrl
    site.redirects = r.hops
    const status: SiteStatus = r.final.status < 400 ? 'up' : r.final.status < 500 ? 'warning' : 'down'
    site.status = status
    if (status === 'down') {
      hits.push({ severity: 'HIGH', rule: 'site-error', title: `The site answers with an error (${r.final.status})`, evidence: `HTTP ${r.final.status} from ${r.finalUrl}`, recommendation: 'The server or app has a problem. Check the hosting dashboard or server logs; a recent deployment may have failed.' })
    } else if (status === 'warning') {
      hits.push({ severity: 'MEDIUM', rule: 'site-4xx', title: `The site answers "${r.final.status}"`, evidence: `HTTP ${r.final.status} from ${r.finalUrl}`, recommendation: r.final.status === 401 || r.final.status === 403 ? 'The page needs a sign-in or blocks visitors. That is expected for a protected staging site; otherwise check the access settings.' : 'The address may be wrong or the page was removed. Check the address in DDCC or the site\'s routes.' })
    }
    if (status !== 'down') {
      const finalHttps = new URL(r.finalUrl).protocol === 'https:'
      const a = analyseHeaders(r.final.headers, finalHttps, hosting)
      site.headers = a.results
      site.cookies = a.cookies
      hits.push(...a.hits)
      if (r.firstMs > 3000) hits.push({ severity: 'LOW', rule: 'slow', title: 'Slow first answer', evidence: `${r.firstMs} ms`, recommendation: 'Visitors wait more than 3 seconds before anything happens. Check server load, caching or the hosting region.' })
      if (!finalHttps && u.protocol === 'https:') hits.push({ severity: 'HIGH', rule: 'https-downgrade', title: 'The https address redirects to plain http', evidence: r.hops.map((h) => `${h.status} ${h.url}`).join(' → ') + ` → ${r.finalUrl}`, recommendation: 'Visitors end up on an unencrypted page. Fix the redirect rules so the site stays on https.' })
    }
  } catch (e) {
    site.error = e instanceof Error ? e.message : String(e)
    hits.push({ severity: 'HIGH', rule: 'site-down', title: 'The site cannot be reached', evidence: site.error, recommendation: 'Check that the hosting is running, the domain and DNS are correct and the certificate is valid. If it was a short network glitch, check again.' })
  }

  // http → https
  if (isLocalHost(u.hostname)) {
    site.https = 'skipped'
    site.httpsDetail = 'Local address: the https check is skipped.'
  } else if (u.protocol === 'http:') {
    site.https = 'http-site'
    site.httpsDetail = 'The address in DDCC uses plain http.'
    let httpsWorks = false
    try {
      const h = await follow(`https://${u.host}${u.pathname}`)
      httpsWorks = h.final.status < 500
    } catch {
      httpsWorks = false
    }
    hits.push({
      severity: 'HIGH',
      rule: 'no-https',
      title: 'The site uses plain http',
      evidence: httpsWorks ? 'https also answers: change the address in DDCC to https' : 'no working https version found',
      recommendation: httpsWorks
        ? 'The site works over https. Make http redirect to https and edit the address in DDCC (add it again as https).'
        : 'Passwords and data travel unencrypted. Turn on HTTPS at the hosting (most offer free certificates, e.g. Let\'s Encrypt), then redirect http to https.'
    })
  } else {
    try {
      const h = await follow(`http://${u.host}${u.pathname}`)
      const end = new URL(h.finalUrl)
      if (end.protocol === 'https:' && sameSite(end.hostname, u.hostname)) {
        site.https = 'ok'
        site.httpsDetail = `http:// redirects to ${h.finalUrl} (${h.hops.map((x) => x.status).join(' → ')}).`
      } else if (end.protocol === 'https:') {
        site.https = 'ok'
        site.httpsDetail = `http:// redirects to https on another host: ${end.host}.`
      } else {
        site.https = 'missing'
        site.httpsDetail = `http:// answers ${h.final.status} without moving to https.`
        hits.push({ severity: 'MEDIUM', rule: 'no-https-redirect', title: 'http:// does not redirect to https://', evidence: `http://${u.host}${u.pathname} → ${h.final.status}`, recommendation: 'Visitors who type the address without https stay on an unencrypted page. Turn on "Always use HTTPS" / "Force HTTPS" at the hosting or add a 301 redirect.' })
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (/refused|timed out|No answer/i.test(msg)) {
        site.https = 'not-served'
        site.httpsDetail = 'Plain http is not served at all (only https). That is fine.'
      } else {
        site.https = 'error'
        site.httpsDetail = `The http:// check failed: ${msg}`
      }
    }
  }

  // Certificate, DNS and domain registration (public information; skipped for local addresses).
  if (!isLocalHost(u.hostname)) {
    const [ssl, dns, domain] = await Promise.all([
      u.protocol === 'https:' ? checkSsl(u.hostname) : Promise.resolve(null),
      checkDns(u.hostname, previousDns),
      checkDomain(u.hostname)
    ])
    site.ssl = ssl?.ssl ?? null
    site.dns = dns.dns
    site.domain = domain.domain
    hits.push(...(ssl?.hits ?? []), ...dns.hits, ...domain.hits)
  } else {
    site.ssl = null
    site.dns = null
    site.domain = null
  }

  const fp = (h: Hit): string => createHash('sha256').update(`website|${u.origin}${u.pathname}|${h.rule}`).digest('hex')
  return { site, hits: hits.map((h) => ({ ...h, file: site.finalUrl ?? url, line: 0, fingerprint: fp(h) })) }
}
