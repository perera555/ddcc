import { promises as dnsp } from 'node:dns'
import * as tls from 'node:tls'
import type { SeverityKey } from '../../shared/security'
import type { DnsRecordType, DnsSummary, DomainSummary, SslSummary } from '../../shared/websites'

/**
 * Certificate, DNS and domain-registration checks. All read public information only:
 *  - TLS: one handshake to port 443 (the certificate is read even when invalid, to explain why);
 *  - DNS: ordinary lookups through the computer's normal DNS servers;
 *  - domain: the public registry's RDAP service (free, no account), found through IANA's official list.
 */

export type Hit = { severity: SeverityKey; rule: string; title: string; evidence: string; recommendation: string }

// ---------- Test hooks (smoke tests only) ----------

export interface CertInfo {
  authorized: boolean
  authError: string | null
  identityError: string | null
  subject: string | null
  issuer: string | null
  validFrom: string | null
  validTo: string | null
  altNames: string[]
  protocol: string | null
}
type DnsApi = Pick<dnsp.Resolver, 'resolve4' | 'resolve6' | 'resolveCname' | 'resolveMx' | 'resolveNs' | 'resolveTxt' | 'resolveCaa'>
let tlsProbe: ((host: string) => Promise<CertInfo>) | null = null
let dnsApi: DnsApi | null = null
let rdapBootstrapUrl = 'https://data.iana.org/rdap/dns.json'

export function setNetworkTestFakes(f: { tls?: ((host: string) => Promise<CertInfo>) | null; dns?: DnsApi | null; rdapBootstrap?: string | null } | null): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') return
  tlsProbe = f?.tls ?? null
  dnsApi = f?.dns ?? null
  rdapBootstrapUrl = f?.rdapBootstrap ?? 'https://data.iana.org/rdap/dns.json'
  bootstrap = null
  rdapCache.clear()
}

// ---------- SSL ----------

const nameOf = (o: unknown): string | null => {
  const x = o as Record<string, string | string[]> | undefined
  const v = x?.['CN'] ?? x?.['O']
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
}

/** One TLS handshake; never sends a request. */
export function probeTls(host: string, port = 443): Promise<CertInfo> {
  if (tlsProbe) return tlsProbe(host)
  return new Promise((resolve, reject) => {
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
    const socket = tls.connect({ host, port, servername: isIp ? undefined : host, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] })
    socket.setTimeout(15000, () => socket.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate()
      const identity = cert && Object.keys(cert).length ? tls.checkServerIdentity(host, cert) : new Error('no certificate')
      const authErr = socket.authorizationError as unknown
      resolve({
        authorized: socket.authorized,
        authError: authErr ? String((authErr as { code?: string }).code ?? authErr) : null,
        identityError: identity ? String((identity as { reason?: string }).reason ?? identity.message) : null,
        subject: nameOf(cert?.subject),
        issuer: nameOf(cert?.issuer),
        validFrom: cert?.valid_from ? new Date(cert.valid_from).toISOString() : null,
        validTo: cert?.valid_to ? new Date(cert.valid_to).toISOString() : null,
        altNames: (cert?.subjectaltname ?? '')
          .split(/,\s*/)
          .filter((s) => s.startsWith('DNS:'))
          .map((s) => s.slice(4))
          .slice(0, 20),
        protocol: socket.getProtocol()
      })
      socket.end()
    })
    socket.once('error', (e) => reject(e))
  })
}

const CERT_ERRORS: Record<string, { severity: SeverityKey; title: string; fix: string }> = {
  CERT_HAS_EXPIRED: { severity: 'CRITICAL', title: 'The SSL certificate has expired', fix: 'Browsers block the site with a full-page warning. Renew the certificate now (most hosts renew Let\'s Encrypt certificates automatically: check why renewal stopped).' },
  CERT_NOT_YET_VALID: { severity: 'HIGH', title: 'The SSL certificate is not valid yet', fix: 'The certificate start date is in the future, or the server clock is wrong. Check the server time and the certificate.' },
  DEPTH_ZERO_SELF_SIGNED_CERT: { severity: 'HIGH', title: 'Self-signed certificate', fix: 'Browsers do not trust it and show a warning. Use a certificate from a public authority (Let\'s Encrypt is free; most hosts set it up with one click).' },
  SELF_SIGNED_CERT_IN_CHAIN: { severity: 'HIGH', title: 'Certificate chain ends in an untrusted certificate', fix: 'Use a certificate from a public authority and install its full chain.' },
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: { severity: 'MEDIUM', title: 'Certificate chain is incomplete', fix: 'The server does not send the intermediate certificate. Some browsers and apps will fail. Install the full chain ("fullchain.pem") on the server.' },
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: { severity: 'MEDIUM', title: 'Certificate issuer cannot be verified', fix: 'Install the full certificate chain on the server, or use a certificate from a widely trusted authority.' },
  CERT_REVOKED: { severity: 'CRITICAL', title: 'The SSL certificate was revoked', fix: 'The authority cancelled this certificate. Get a new one immediately.' }
}

export function analyseCert(info: CertInfo, host: string, now = new Date()): { ssl: SslSummary; hits: Hit[] } {
  const hits: Hit[] = []
  const daysLeft = info.validTo ? Math.floor((Date.parse(info.validTo) - now.getTime()) / 86400000) : null
  const ssl: SslSummary = {
    valid: info.authorized && !info.identityError,
    error: info.authError ?? info.identityError,
    subject: info.subject,
    issuer: info.issuer,
    validFrom: info.validFrom,
    validTo: info.validTo,
    daysLeft,
    altNames: info.altNames,
    protocol: info.protocol
  }
  // A wrong host name is reported once, as a name mismatch.
  const nameError = info.authError === 'ERR_TLS_CERT_ALTNAME_INVALID' || info.authError === 'Hostname/IP does not match certificate\'s altnames'
  if (nameError && !info.identityError) info.identityError = info.authError
  const known = info.authError ? CERT_ERRORS[info.authError] : undefined
  if (nameError) {
    // handled below
  } else if (info.authError && known) hits.push({ severity: known.severity, rule: `ssl-${info.authError.toLowerCase()}`, title: known.title, evidence: `${info.authError}${info.issuer ? ` · issuer ${info.issuer}` : ''}`, recommendation: known.fix })
  else if (info.authError) hits.push({ severity: 'HIGH', rule: 'ssl-invalid', title: 'The SSL certificate is not trusted', evidence: info.authError, recommendation: 'Browsers will warn visitors. Check the certificate and its chain at the hosting.' })
  if (info.identityError) {
    hits.push({ severity: 'HIGH', rule: 'ssl-name-mismatch', title: 'The certificate is for a different name', evidence: `${host} not in ${info.altNames.slice(0, 5).join(', ') || info.subject || 'the certificate'}`, recommendation: `Browsers show a warning. Issue a certificate that includes ${host} (and www.${host.replace(/^www\./, '')} if used).` })
  }
  if (daysLeft !== null && info.authError !== 'CERT_HAS_EXPIRED') {
    if (daysLeft < 0) hits.push({ severity: 'CRITICAL', rule: 'ssl-cert_has_expired', title: 'The SSL certificate has expired', evidence: `expired ${-daysLeft} day(s) ago`, recommendation: CERT_ERRORS['CERT_HAS_EXPIRED']!.fix })
    else if (daysLeft <= 7) hits.push({ severity: 'HIGH', rule: 'ssl-expiring', title: `SSL certificate expires in ${daysLeft} day(s)`, evidence: `valid until ${info.validTo!.slice(0, 10)}`, recommendation: 'Renew it now. If renewal is automatic, it should have happened already: check the hosting or certbot logs.' })
    else if (daysLeft <= 14) hits.push({ severity: 'MEDIUM', rule: 'ssl-expiring', title: `SSL certificate expires in ${daysLeft} days`, evidence: `valid until ${info.validTo!.slice(0, 10)}`, recommendation: 'Automatic renewal usually happens 30 days before expiry, so it may be failing. Check the renewal.' })
    else if (daysLeft <= 21) hits.push({ severity: 'LOW', rule: 'ssl-expiring', title: `SSL certificate expires in ${daysLeft} days`, evidence: `valid until ${info.validTo!.slice(0, 10)}`, recommendation: 'Make sure automatic renewal is working.' })
  }
  if (info.protocol && /^(SSLv3|TLSv1|TLSv1\.1)$/.test(info.protocol)) {
    hits.push({ severity: 'HIGH', rule: 'tls-old', title: `Old encryption protocol (${info.protocol})`, evidence: info.protocol, recommendation: 'TLS 1.0/1.1 are no longer considered safe and modern browsers refuse them. Enable TLS 1.2 and 1.3 only.' })
  }
  return { ssl, hits }
}

/** Certificate check for a host. Network failures are reported in the summary (the website check already reports the site as down). */
export async function checkSsl(host: string): Promise<{ ssl: SslSummary; hits: Hit[] }> {
  try {
    return analyseCert(await probeTls(host), host)
  } catch (e) {
    const code = String((e as { code?: string }).code ?? (e as Error).message ?? e)
    const hits: Hit[] = []
    if (/PROTOCOL|VERSION|HANDSHAKE|SSL/i.test(code)) {
      hits.push({ severity: 'HIGH', rule: 'tls-handshake', title: 'Secure connection could not be set up', evidence: code, recommendation: 'The server may only offer old protocols (TLS 1.0/1.1) or weak settings. Enable TLS 1.2 and 1.3 with a valid certificate.' })
    }
    return { ssl: { valid: false, error: code, subject: null, issuer: null, validFrom: null, validTo: null, daysLeft: null, altNames: [], protocol: null }, hits }
  }
}

// ---------- DNS ----------

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'ltd', 'plc', 'sch', 'nic', 'or', 'ne', 'go', 'mil', 'web', 'int', 'gob'])

/** "shop.example.co.uk" → "example.co.uk" (approximate public-suffix rule, good for common domains). */
export function registrableDomain(host: string): string {
  const p = host.toLowerCase().replace(/\.$/, '').split('.')
  if (p.length <= 2) return p.join('.')
  const n = p.length >= 3 && p[p.length - 1]!.length === 2 && SECOND_LEVEL.has(p[p.length - 2]!) ? 3 : 2
  return p.slice(-n).join('.')
}

const FALLBACK_DNS = ['1.1.1.1', '8.8.8.8']
let useFallback = false

/**
 * The computer's own DNS servers first. Some Windows set-ups expose a server Node cannot use
 * (for example 127.0.0.1 from a stopped VPN or filter); then public resolvers are used and the summary says so.
 */
async function resolver(host: string): Promise<{ api: DnsApi; via: string | null }> {
  if (dnsApi) return { api: dnsApi, via: null }
  const fallback = (): { api: DnsApi; via: string } => {
    const r = new dnsp.Resolver({ timeout: 5000, tries: 2 })
    r.setServers(FALLBACK_DNS)
    return { api: r, via: `public resolvers ${FALLBACK_DNS.join(' / ')} (this computer's DNS setting could not be used)` }
  }
  if (useFallback) return fallback()
  const system = new dnsp.Resolver({ timeout: 5000, tries: 2 })
  try {
    await system.resolve4(host)
    return { api: system, via: null }
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'ENODATA' || code === 'ENOTFOUND') return { api: system, via: null } // the server works; the name just has no A record
    useFallback = true
    return fallback()
  }
}

async function lookup<T>(fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn()
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'ENODATA' || code === 'ENOTFOUND' || code === 'NOTFOUND' || code === 'ESERVFAIL') return []
    throw e
  }
}

export async function lookupDns(host: string): Promise<{ domain: string; records: Record<DnsRecordType, string[]>; dmarc: string | null; via: string | null }> {
  const { api: r, via } = await resolver(host)
  const domain = registrableDomain(host)
  const [a, aaaa, cname, mx, ns, txt, caa, dmarcTxt] = await Promise.all([
    lookup(() => r.resolve4(host)),
    lookup(() => r.resolve6(host)),
    lookup(() => r.resolveCname(host)),
    lookup(() => r.resolveMx(domain)),
    lookup(() => r.resolveNs(domain)),
    lookup(() => r.resolveTxt(domain)),
    lookup(() => r.resolveCaa(domain)),
    lookup(() => r.resolveTxt(`_dmarc.${domain}`))
  ])
  const sort = (x: string[]): string[] => [...new Set(x)].sort()
  return {
    domain,
    records: {
      A: sort(a as string[]),
      AAAA: sort(aaaa as string[]),
      CNAME: sort(cname as string[]),
      MX: sort((mx as Array<{ exchange: string; priority: number }>).map((m) => `${m.priority} ${m.exchange.toLowerCase()}`)),
      NS: sort((ns as string[]).map((n) => n.toLowerCase())),
      TXT: sort((txt as string[][]).map((t) => t.join('').slice(0, 300))),
      CAA: sort((caa as unknown as Array<Record<string, unknown>>).map((c) => Object.entries(c).filter(([k]) => k !== 'critical').map(([k, v]) => `${k} ${String(v)}`).join(' ')))
    },
    dmarc: (dmarcTxt as string[][]).map((t) => t.join('')).find((t) => /^v=DMARC1/i.test(t)) ?? null,
    via
  }
}

const IMPORTANT: DnsRecordType[] = ['A', 'AAAA', 'CNAME', 'NS']

export function analyseDns(
  found: { domain: string; records: Record<DnsRecordType, string[]>; dmarc: string | null; via?: string | null },
  previous: DnsSummary | null
): { dns: DnsSummary; hits: Hit[] } {
  const hits: Hit[] = []
  const { records } = found
  const spf = records.TXT.find((t) => /^v=spf1/i.test(t)) ?? null
  const changes: DnsSummary['changes'] = []
  if (previous && !previous.error) {
    for (const type of Object.keys(records) as DnsRecordType[]) {
      const before = new Set(previous.records[type] ?? [])
      const now = new Set(records[type])
      const added = [...now].filter((x) => !before.has(x))
      const removed = [...before].filter((x) => !now.has(x))
      if (added.length || removed.length) changes.push({ type, added, removed })
    }
  }
  const dns: DnsSummary = { domain: found.domain, records, spf, dmarc: found.dmarc, changes, error: null, via: found.via ?? null }

  if (!records.A.length && !records.AAAA.length && !records.CNAME.length) {
    hits.push({ severity: 'HIGH', rule: 'dns-no-address', title: 'The site name has no address in DNS', evidence: 'no A, AAAA or CNAME record', recommendation: 'Visitors cannot find the site. Check the DNS records at your domain provider (an A/AAAA record or a CNAME to your hosting).' })
  }
  for (const c of changes) {
    const important = IMPORTANT.includes(c.type)
    hits.push({
      severity: important ? 'MEDIUM' : 'LOW',
      rule: `dns-changed-${c.type.toLowerCase()}`,
      title: `DNS ${c.type} records changed`,
      evidence: [c.added.length ? `added ${c.added.join(', ')}` : '', c.removed.length ? `removed ${c.removed.join(', ')}` : ''].filter(Boolean).join('; ').slice(0, 400),
      recommendation: important
        ? 'If you or your hosting made this change (for example moving hosts), nothing to do. If not, someone may have changed your domain settings: sign in to the domain provider, check the records and change the password.'
        : 'Check that this change was intended (email or verification settings).'
    })
  }
  const sendsMail = records.MX.length > 0
  if (!spf) {
    hits.push(sendsMail
      ? { severity: 'LOW', rule: 'spf-missing', title: 'No SPF record (email can be faked)', evidence: `${found.domain} has mail servers but no "v=spf1" record`, recommendation: 'Publish an SPF TXT record listing who may send mail for the domain (your mail provider gives the exact text), ending in "-all" or "~all".' }
      : { severity: 'INFO', rule: 'spf-missing', title: 'No SPF record', evidence: `${found.domain} has no "v=spf1" record`, recommendation: 'If the domain never sends email, publish "v=spf1 -all" so nobody can send mail pretending to be you.' })
  } else if (/\+all\b/i.test(spf)) {
    hits.push({ severity: 'HIGH', rule: 'spf-plus-all', title: 'SPF allows anyone to send email as you', evidence: spf, recommendation: 'Replace "+all" with "-all" (or "~all") so only your listed mail servers may send.' })
  } else if (/\?all\b/i.test(spf)) {
    hits.push({ severity: 'LOW', rule: 'spf-neutral', title: 'SPF does not reject forged email', evidence: spf, recommendation: 'End the SPF record with "~all" or "-all" instead of "?all".' })
  }
  if (!found.dmarc) {
    hits.push({ severity: sendsMail ? 'LOW' : 'INFO', rule: 'dmarc-missing', title: 'No DMARC record', evidence: `no TXT record at _dmarc.${found.domain}`, recommendation: `Publish "_dmarc.${found.domain}" TXT "v=DMARC1; p=quarantine; rua=mailto:you@${found.domain}" (start with p=none to monitor first).` })
  } else if (/p=none/i.test(found.dmarc)) {
    hits.push({ severity: 'INFO', rule: 'dmarc-none', title: 'DMARC only monitors (p=none)', evidence: found.dmarc.slice(0, 200), recommendation: 'When reports look clean, change to p=quarantine or p=reject so forged email is stopped.' })
  }
  if (!records.CAA.length) {
    hits.push({ severity: 'INFO', rule: 'caa-missing', title: 'No CAA record', evidence: `${found.domain} has no CAA record`, recommendation: 'Optional: a CAA record (e.g. 0 issue "letsencrypt.org") limits which authorities may issue certificates for your domain.' })
  }
  return { dns, hits }
}

export async function checkDns(host: string, previous: DnsSummary | null): Promise<{ dns: DnsSummary; hits: Hit[] }> {
  try {
    return analyseDns(await lookupDns(host), previous)
  } catch (e) {
    const code = String((e as { code?: string }).code ?? (e as Error).message ?? e)
    const empty = { A: [], AAAA: [], CNAME: [], MX: [], NS: [], TXT: [], CAA: [] }
    return { dns: { domain: registrableDomain(host), records: empty, spf: null, dmarc: null, changes: [], error: `DNS lookup failed (${code}). Check the internet connection.`, via: null }, hits: [] }
  }
}

// ---------- Domain registration (RDAP) ----------

let bootstrap: { at: number; map: Map<string, string> } | null = null
const rdapCache = new Map<string, { at: number; value: { domain: DomainSummary; json: unknown } }>()

async function getJson(url: string, accept = 'application/json'): Promise<{ status: number; json: any }> {
  const res = await fetch(url, { headers: { accept, 'user-agent': 'DDCC-SiteCheck/0.1' }, signal: AbortSignal.timeout(20000), redirect: 'follow' })
  const json = res.ok ? await res.json().catch(() => null) : null
  return { status: res.status, json }
}

async function rdapBase(tld: string): Promise<string | null> {
  if (!bootstrap || Date.now() - bootstrap.at > 86400000) {
    const r = await getJson(rdapBootstrapUrl)
    const map = new Map<string, string>()
    for (const s of Array.isArray(r.json?.services) ? r.json.services : []) {
      const [tlds, urls] = s as [string[], string[]]
      const url = (urls ?? []).find((u) => u.startsWith('https://')) ?? urls?.[0]
      if (url) for (const t of tlds ?? []) map.set(t.toLowerCase(), url)
    }
    if (!map.size) throw new Error('IANA RDAP list could not be read')
    bootstrap = { at: Date.now(), map }
  }
  return bootstrap.map.get(tld) ?? null
}

export function analyseRdap(domain: string, json: any, now = new Date()): { domain: DomainSummary; hits: Hit[] } {
  const hits: Hit[] = []
  const events: Array<{ eventAction?: string; eventDate?: string }> = Array.isArray(json?.events) ? json.events : []
  const date = (action: string): string | null => {
    const d = events.find((e) => e.eventAction === action)?.eventDate
    return d && !Number.isNaN(Date.parse(d)) ? new Date(d).toISOString() : null
  }
  const expires = date('expiration')
  const registrarEntity = (Array.isArray(json?.entities) ? json.entities : []).find((e: any) => Array.isArray(e?.roles) && e.roles.includes('registrar'))
  const fn = Array.isArray(registrarEntity?.vcardArray?.[1]) ? registrarEntity.vcardArray[1].find((v: any) => v?.[0] === 'fn')?.[3] : null
  const status: string[] = (Array.isArray(json?.status) ? json.status : []).map((s: unknown) => String(s).toLowerCase()).slice(0, 20)
  const daysLeft = expires ? Math.floor((Date.parse(expires) - now.getTime()) / 86400000) : null
  const summary: DomainSummary = {
    domain,
    available: true,
    registrar: typeof fn === 'string' ? fn.slice(0, 120) : null,
    created: date('registration'),
    expires,
    daysLeft,
    status,
    note: expires ? null : 'The registry does not publish an expiry date for this domain. Check it at your registrar.'
  }
  if (status.some((s) => /redemption|pending delete/.test(s))) {
    hits.push({ severity: 'CRITICAL', rule: 'domain-redemption', title: 'The domain is being deleted (redemption / pending delete)', evidence: status.join(', '), recommendation: 'The domain expired and will be released to anyone. Contact your registrar immediately to restore it.' })
  } else if (daysLeft !== null) {
    if (daysLeft < 0) hits.push({ severity: 'CRITICAL', rule: 'domain-expired', title: 'The domain has expired', evidence: `expired ${expires!.slice(0, 10)}`, recommendation: 'Renew it at your registrar now, before it is deleted and someone else can register it.' })
    else if (daysLeft <= 14) hits.push({ severity: 'HIGH', rule: 'domain-expiring', title: `Domain expires in ${daysLeft} day(s)`, evidence: `expires ${expires!.slice(0, 10)}`, recommendation: 'Renew it now and turn on auto-renew with a payment method that is still valid.' })
    else if (daysLeft <= 30) hits.push({ severity: 'MEDIUM', rule: 'domain-expiring', title: `Domain expires in ${daysLeft} days`, evidence: `expires ${expires!.slice(0, 10)}`, recommendation: 'Renew it soon, or check that auto-renew is on.' })
    else if (daysLeft <= 60) hits.push({ severity: 'LOW', rule: 'domain-expiring', title: `Domain expires in ${daysLeft} days`, evidence: `expires ${expires!.slice(0, 10)}`, recommendation: 'Check that auto-renew is on.' })
  }
  if (status.length && !status.some((s) => /transfer prohibited/.test(s))) {
    hits.push({ severity: 'LOW', rule: 'domain-unlocked', title: 'Domain transfer lock is off', evidence: status.join(', ') || 'no lock status', recommendation: 'Turn on the "transfer lock" (registrar lock) at your registrar so the domain cannot be moved away without you.' })
  }
  return { domain: summary, hits }
}

export async function checkDomain(host: string): Promise<{ domain: DomainSummary; hits: Hit[] }> {
  const domain = registrableDomain(host)
  const tld = domain.split('.').pop()!
  const unavailable = (note: string): { domain: DomainSummary; hits: Hit[] } => ({
    domain: { domain, available: false, registrar: null, created: null, expires: null, daysLeft: null, status: [], note },
    hits: []
  })
  const cached = rdapCache.get(domain)
  if (cached && Date.now() - cached.at < 6 * 3600000) return analyseRdap(domain, cached.value.json)
  try {
    const base = await rdapBase(tld)
    if (!base) return unavailable(`The .${tld} registry has no public RDAP service, so DDCC cannot read the expiry date. Check it at your registrar.`)
    const r = await getJson(`${base.replace(/\/?$/, '/')}domain/${encodeURIComponent(domain)}`, 'application/rdap+json, application/json')
    if (r.status === 404) return unavailable(`${domain} was not found at the registry.`)
    if (!r.json) return unavailable(`The registry answered ${r.status}; try again later.`)
    const out = analyseRdap(domain, r.json)
    rdapCache.set(domain, { at: Date.now(), value: { domain: out.domain, json: r.json } })
    return out
  } catch (e) {
    return unavailable(`The domain registry could not be reached (${e instanceof Error ? e.message : String(e)}).`)
  }
}
