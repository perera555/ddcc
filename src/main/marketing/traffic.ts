import { BrowserWindow, dialog, safeStorage, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import type { ActionResult } from '../../shared/ipc'
import { TRAFFIC_DAYS, TRAFFIC_KINDS, type AddTrafficSourceInput, type TrafficDay, type TrafficKind, type TrafficReport, type TrafficResult, type TrafficSourceResult, type TrafficSourceRow } from '../../shared/marketing'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { accountToken, socialRequest } from './social'
import { secureStorageReady, secureStorageName, secureStorageHelp } from '../core/secure-storage'

/**
 * Phase 18 step 1: real visitor numbers for your websites, read from
 *  - a web server access log on this computer (read only), or
 *  - your own Plausible or Matomo, with a key you create there (stored encrypted with Windows DPAPI, never shown,
 *    never logged, sent only to the address you entered, over HTTPS unless it is this computer).
 * Every source is checked before it is saved. Nothing is invented: when a number is not available it is shown as missing.
 */

const isKind = (k: unknown): k is TrafficKind => TRAFFIC_KINDS.some((x) => x.key === k)
const kindLabel = (k: TrafficKind): string => TRAFFIC_KINDS.find((x) => x.key === k)!.label
const LOG_READ_MAX = 256 * 1024 * 1024
const DAY = 86400000

type Rec = { id: string; kind: string; label: string; baseUrl: string | null; siteRef: string | null; logPath: string | null; googleAccountId: string | null; tokenHint: string | null; lastCheckedAt: Date | null; lastError: string | null; createdAt: Date; secret: { encryptedValue: Uint8Array } | null }
const include = { secret: { select: { encryptedValue: true } } } as const

function decrypt(v: Uint8Array): string | null {
  try {
    return safeStorage.decryptString(Buffer.from(v))
  } catch {
    return null
  }
}

function row(r: Rec): TrafficSourceRow {
  return {
    id: r.id,
    kind: r.kind as TrafficKind,
    label: r.label,
    baseUrl: r.baseUrl,
    siteRef: r.siteRef,
    logPath: r.logPath,
    googleAccountId: r.googleAccountId,
    tokenHint: r.tokenHint,
    usableHere: r.secret ? decrypt(r.secret.encryptedValue) !== null : true,
    lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
    lastError: r.lastError,
    createdAt: r.createdAt.toISOString()
  }
}

/** https:// anywhere, or http:// only to this computer. No user name or password inside the address. */
function cleanBaseUrl(raw: unknown): string | null {
  let u: URL
  try {
    u = new URL(String(raw ?? '').trim())
  } catch {
    return null
  }
  if (u.username || u.password || u.search || u.hash) return null
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
}

function cleanToken(t: unknown): string | null {
  const s = String(t ?? '').trim()
  if (s.length < 10 || s.length > 400 || !/^[\x21-\x7e]+$/.test(s)) return null
  return s
}

async function getJson(url: string, init: RequestInit = {}): Promise<any> {
  let res: Response
  try {
    res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json', 'User-Agent': 'DDCC-Traffic/0.1 (read-only)', ...(init.headers ?? {}) } })
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'no answer within 20 seconds' : e.message) : String(e)
    throw new Error(`Could not reach ${new URL(url).host} (${msg}).`)
  }
  if (res.status === 401 || res.status === 403) throw new Error('The key was refused: it is wrong, expired or not allowed to read this site.')
  if (res.status === 404) throw new Error('Not found: check the address and the site.')
  if (res.status === 429) throw new Error('Too many requests; try again in a few minutes.')
  if (!res.ok) throw new Error(`The server answered ${res.status}.`)
  try {
    return await res.json()
  } catch {
    throw new Error('The answer was not analytics data (is the address right?).')
  }
}

// ---------- Plausible (Stats API v1) ----------

async function plausible(base: string, site: string, token: string, path: string, params: Record<string, string>): Promise<any> {
  const q = new URLSearchParams({ site_id: site, ...params })
  return getJson(`${base}/api/v1/stats/${path}?${q}`, { headers: { Authorization: `Bearer ${token}` } })
}

// ---------- Matomo (Reporting API, token sent in the POST body, never in the address) ----------

async function matomo(base: string, token: string, params: Record<string, string>): Promise<any> {
  const body = new URLSearchParams({ module: 'API', format: 'JSON', token_auth: token, ...params })
  const data = await getJson(`${base}/index.php`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
  if (data && typeof data === 'object' && !Array.isArray(data) && data.result === 'error') throw new Error(`Matomo: ${String(data.message ?? 'error').slice(0, 200)}`)
  return data
}

// ---------- Google Analytics 4 (Data API) and Search Console (read-only, with a connected Google account) ----------

const isGoogle = (k: TrafficKind): boolean => k === 'GA4' || k === 'SEARCH_CONSOLE'
const GA = 'https://analyticsdata.googleapis.com/v1beta/properties'
const SC = 'https://www.googleapis.com/webmasters/v3/sites'
const post = (token: string, body: unknown): RequestInit => ({ method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const ga4 = (prop: string, token: string, body: unknown): Promise<any> => socialRequest(`${GA}/${encodeURIComponent(prop)}:runReport`, post(token, body))
const sc = (site: string, token: string, body: unknown): Promise<any> => socialRequest(`${SC}/${encodeURIComponent(site)}/searchAnalytics/query`, post(token, body))
const gaDate = (d: string): string => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d)

// ---------- Access log ----------

// Combined / common log format: ip - user [10/Oct/2026:13:55:36 +0000] "GET /path HTTP/1.1" 200 123 "referer" "agent"
const LOG_RE = /^(\S+) \S+ \S+ \[(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})\] "(\S+) (\S+)[^"]*" (\d{3}) \S+(?: "([^"]*)" "([^"]*)")?/
const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 }
const ASSET_RE = /\.(css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|mp4|webm|mp3|json|xml|txt|zip|pdf)$/i
const BOT_RE = /bot|crawl|spider|slurp|curl|wget|python-requests|httpclient|monitor|uptime|headless|lighthouse/i

interface LogHit {
  day: string
  ip: string
  page: string
  referrer: string | null
  agent: string
}

function parseLine(line: string): LogHit | 'other' | null {
  const m = LOG_RE.exec(line)
  if (!m) return null
  const [, ip, dd, mon, yyyy, hh, mi, ss, tz, method, target, status, ref, agent] = m
  if (MONTHS[mon!] === undefined) return null
  const sign = tz!.startsWith('-') ? -1 : 1
  const offset = sign * (Number(tz!.slice(1, 3)) * 60 + Number(tz!.slice(3, 5)))
  const t = Date.UTC(Number(yyyy), MONTHS[mon!]!, Number(dd), Number(hh), Number(mi), Number(ss)) - offset * 60000
  const code = Number(status)
  const path = (target ?? '').split('?')[0] ?? ''
  if (method !== 'GET' || code < 200 || code >= 400 || ASSET_RE.test(path) || BOT_RE.test(agent ?? '')) return 'other'
  let referrer: string | null = null
  if (ref && ref !== '-') {
    try {
      referrer = new URL(ref).hostname
    } catch {
      referrer = null
    }
  }
  return { day: new Date(t).toISOString().slice(0, 10), ip: ip!, page: path.slice(0, 200), referrer, agent: (agent ?? '').slice(0, 200) }
}

function checkLogPath(raw: unknown): { ok: true; path: string } | { ok: false; error: string } {
  const p = String(raw ?? '').trim()
  if (!p || !isAbsolute(p)) return { ok: false, error: 'Choose the log file.' }
  if (!existsSync(p) || !statSync(p).isFile()) return { ok: false, error: 'That log file was not found.' }
  return { ok: true, path: p }
}

async function readLog(path: string, from: string, to: string, onHit: (h: LogHit) => void): Promise<{ lines: number; recognised: number; skippedStart: boolean }> {
  const size = statSync(path).size
  const start = size > LOG_READ_MAX ? size - LOG_READ_MAX : 0
  const rl = createInterface({ input: createReadStream(path, { start, encoding: 'utf8' }), crlfDelay: Infinity })
  let lines = 0
  let recognised = 0
  let first = start > 0
  for await (const line of rl) {
    if (first) {
      first = false // a partial line
      continue
    }
    lines++
    const h = parseLine(line)
    if (h === null) continue
    recognised++
    if (h !== 'other' && h.day >= from && h.day <= to) onHit(h)
  }
  return { lines, recognised, skippedStart: start > 0 }
}

async function sniffLog(path: string): Promise<string | null> {
  const rl = createInterface({ input: createReadStream(path, { start: 0, end: 256 * 1024, encoding: 'utf8' }), crlfDelay: Infinity })
  let lines = 0
  let ok = 0
  for await (const line of rl) {
    if (!line.trim()) continue
    lines++
    if (parseLine(line) !== null) ok++
    if (lines >= 200) break
  }
  rl.close()
  if (lines === 0) return null // an empty log is fine: the site may be new
  return ok === 0 ? 'This file does not look like an Apache or nginx access log (common or combined format).' : null
}

// ---------- verify ----------

async function verify(kind: TrafficKind, s: { baseUrl: string | null; siteRef: string | null; logPath: string | null }, token: string | null): Promise<void> {
  if (kind === 'ACCESS_LOG') {
    const c = checkLogPath(s.logPath)
    if (!c.ok) throw new Error(c.error)
    const bad = await sniffLog(c.path)
    if (bad) throw new Error(bad)
    return
  }
  if (kind === 'PLAUSIBLE') {
    const r = await plausible(s.baseUrl!, s.siteRef!, token!, 'aggregate', { period: 'day', metrics: 'visitors' })
    if (typeof r?.results?.visitors?.value !== 'number') throw new Error('Plausible did not return visitor numbers for that site.')
    return
  }
  if (kind === 'GA4') {
    const r = await ga4(s.siteRef!, token!, { dateRanges: [{ startDate: '7daysAgo', endDate: 'today' }], metrics: [{ name: 'activeUsers' }] })
    if (!Array.isArray(r?.metricHeaders)) throw new Error('Google Analytics did not return numbers for that property (check the property ID and that the account can read it).')
    return
  }
  if (kind === 'SEARCH_CONSOLE') {
    const r = await socialRequest(`${SC}/${encodeURIComponent(s.siteRef!)}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!r?.permissionLevel || r.permissionLevel === 'siteUnverifiedUser') throw new Error('This Google account is not a verified user of that Search Console property.')
    return
  }
  const site = await matomo(s.baseUrl!, token!, { method: 'SitesManager.getSiteFromId', idSite: s.siteRef! })
  const name = Array.isArray(site) ? site[0]?.name : site?.name
  if (!name) throw new Error('Matomo did not return that site (check the site ID).')
}

// ---------- public API ----------

export async function listTrafficSources(): Promise<TrafficSourceRow[]> {
  const rows = await getPrisma().trafficSource.findMany({ orderBy: { createdAt: 'asc' }, include })
  return rows.map((r) => row(r as Rec))
}

export async function pickTrafficLog(sender: WebContents): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const opts = { title: 'Choose your web server access log', properties: ['openFile' as const], filters: [{ name: 'Log files', extensions: ['log', 'txt', '*'] }] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? null : (r.filePaths[0] ?? null)
}

/** Adds a source only after it answered with real data. */
export async function addTrafficSource(actor: Actor, raw: AddTrafficSourceInput | undefined): Promise<TrafficSourceResult> {
  if (!isKind(raw?.kind)) return { ok: false, error: 'Choose an access log, Plausible, Matomo, Google Analytics or Search Console.' }
  const kind = raw.kind
  let baseUrl: string | null = null
  let siteRef: string | null = null
  let logPath: string | null = null
  let token: string | null = null
  let googleAccountId: string | null = null
  let googleToken: string | null = null
  if (isGoogle(kind)) {
    const acc = await getPrisma().socialAccount.findUnique({ where: { id: String(raw.googleAccountId ?? '') } })
    if (!acc || acc.platform !== 'GOOGLE') return { ok: false, error: 'Choose a Google account (connect one first in Social media accounts › Google).' }
    googleAccountId = acc.id
    siteRef = String(raw.siteRef ?? '').trim()
    if (kind === 'GA4' && !/^\d{4,15}$/.test(siteRef)) return { ok: false, error: 'Enter the GA4 property ID (numbers only, from GA4 Admin › Property details).' }
    if (kind === 'SEARCH_CONSOLE' && !/^(https?:\/\/[^\s/]+\/\S*|sc-domain:[a-z0-9.-]{3,253})$/i.test(siteRef)) return { ok: false, error: 'Enter the property exactly as in Search Console, for example https://example.com/ or sc-domain:example.com.' }
    const tk = await accountToken(acc.id)
    if ('error' in tk) return { ok: false, error: tk.error }
    googleToken = tk.token
  } else if (kind === 'ACCESS_LOG') {
    const c = checkLogPath(raw.logPath)
    if (!c.ok) return c
    logPath = c.path
  } else {
    baseUrl = cleanBaseUrl(raw.baseUrl ?? (kind === 'PLAUSIBLE' ? 'https://plausible.io' : ''))
    if (!baseUrl) return { ok: false, error: 'Enter the full address starting with https:// (http:// only for this computer), without a user name or password.' }
    siteRef = String(raw.siteRef ?? '').trim()
    if (kind === 'PLAUSIBLE' && !/^[a-z0-9.-]{3,253}$/i.test(siteRef)) return { ok: false, error: 'Enter the site domain as it appears in Plausible, for example example.com.' }
    if (kind === 'MATOMO' && !/^\d{1,9}$/.test(siteRef)) return { ok: false, error: 'Enter the Matomo site ID (a number).' }
    token = cleanToken(raw.token)
    if (!token) return { ok: false, error: 'Paste the whole key (no spaces).' }
    if (!secureStorageReady()) return { ok: false, error: `${secureStorageName()} is not available, so DDCC will not store the key.${secureStorageHelp()}` }
  }
  try {
    await verify(kind, { baseUrl, siteRef, logPath }, googleToken ?? token)
  } catch (e) {
    return { ok: false, error: `${kindLabel(kind)}: ${e instanceof Error ? e.message : String(e)} Nothing was saved.` }
  }
  const label = String(raw.label ?? '').trim().slice(0, 60) || (kind === 'ACCESS_LOG' ? `Log – ${logPath!.split(/[\\/]/).pop()}` : `${kindLabel(kind)} – ${siteRef}`).slice(0, 60)
  const created = await getPrisma().$transaction(async (tx) => {
    const secret = token
      ? await tx.secret.create({ data: { scope: 'marketing', name: `${kind.toLowerCase()}:${randomBytes(6).toString('hex')}`, encryptedValue: new Uint8Array(safeStorage.encryptString(token)) } })
      : null
    const s = await tx.trafficSource.create({
      data: { kind, label, baseUrl, siteRef, logPath, googleAccountId, tokenHint: token ? `…${token.slice(-4)}` : null, secretId: secret?.id ?? null, lastCheckedAt: new Date(), createdById: actor.id },
      include
    })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'marketing.sourceAdded', targetType: 'TrafficSource', targetId: s.id, details: { kind, label } } })
    return s
  })
  return { ok: true, source: row(created as Rec) }
}

async function load(id: unknown): Promise<{ r: Rec; token: string | null } | { error: string }> {
  const r = (await getPrisma().trafficSource.findUnique({ where: { id: String(id ?? '') }, include })) as Rec | null
  if (!r) return { error: 'Source not found.' }
  if (isGoogle(r.kind as TrafficKind)) {
    const tk = await accountToken(r.googleAccountId ?? '')
    return 'error' in tk ? { error: `Google account: ${tk.error}` } : { r, token: tk.token }
  }
  if (!r.secret) return { r, token: null }
  const token = decrypt(r.secret.encryptedValue)
  if (!token) return { error: 'The key was saved on another computer and cannot be read here. Remove this source and add it again on this computer.' }
  return { r, token }
}

export async function testTrafficSource(actor: Actor, req: { id?: unknown } | undefined): Promise<TrafficSourceResult> {
  const l = await load(req?.id)
  if ('error' in l) return { ok: false, error: l.error }
  let error: string | null = null
  try {
    await verify(l.r.kind as TrafficKind, l.r, l.token)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  const prisma = getPrisma()
  const r = await prisma.trafficSource.update({ where: { id: l.r.id }, data: { lastCheckedAt: new Date(), lastError: error }, include })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'marketing.sourceTested', targetType: 'TrafficSource', targetId: r.id, details: { ok: !error, error } } })
  return error ? { ok: false, error } : { ok: true, source: row(r as Rec) }
}

/** Removes the source and its stored key from DDCC. The log file and the analytics account are not touched. */
export async function removeTrafficSource(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm removing the source.' }
  const prisma = getPrisma()
  const r = await prisma.trafficSource.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!r) return { ok: false, error: 'Source not found.' }
  await prisma.$transaction(async (tx) => {
    await tx.trafficSource.delete({ where: { id: r.id } })
    if (r.secretId) await tx.secret.delete({ where: { id: r.secretId } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'marketing.sourceRemoved', targetType: 'TrafficSource', targetId: r.id, details: { kind: r.kind, label: r.label } } })
  })
  return { ok: true }
}

function dayList(from: string, days: number): string[] {
  const start = Date.parse(`${from}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) => new Date(start + i * DAY).toISOString().slice(0, 10))
}

const top = (m: Map<string, number>, n = 10): Array<{ name: string; count: number }> =>
  [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([name, count]) => ({ name, count }))

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null)

/** Real visitor numbers for the last 7, 30 or 90 days (today included). */
export async function trafficReport(req: { id?: unknown; days?: unknown } | undefined): Promise<TrafficResult> {
  const days = Number(req?.days)
  if (!(TRAFFIC_DAYS as readonly number[]).includes(days)) return { ok: false, error: 'Choose 7, 30 or 90 days.' }
  const l = await load(req?.id)
  if ('error' in l) return { ok: false, error: l.error }
  const { r, token } = l
  const kind = r.kind as TrafficKind
  const to = new Date().toISOString().slice(0, 10)
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * DAY).toISOString().slice(0, 10)
  const dates = dayList(from, days)
  const notes: string[] = []
  const base: Omit<TrafficReport, 'visitorsMeaning' | 'totals' | 'series' | 'topPages' | 'referrers' | 'notes'> = { sourceId: r.id, label: r.label, kind, days, from, to, fetchedAt: new Date().toISOString() }
  try {
    if (kind === 'ACCESS_LOG') {
      const c = checkLogPath(r.logPath)
      if (!c.ok) return { ok: false, error: c.error }
      const views = new Map<string, number>()
      const visitors = new Map<string, Set<string>>()
      const all = new Set<string>()
      const pages = new Map<string, number>()
      const refs = new Map<string, number>()
      const info = await readLog(c.path, from, to, (h) => {
        views.set(h.day, (views.get(h.day) ?? 0) + 1)
        const who = `${h.ip}|${h.agent}`
        if (!visitors.has(h.day)) visitors.set(h.day, new Set())
        visitors.get(h.day)!.add(who)
        all.add(who)
        pages.set(h.page, (pages.get(h.page) ?? 0) + 1)
        if (h.referrer) refs.set(h.referrer, (refs.get(h.referrer) ?? 0) + 1)
      })
      notes.push('Counted from the log: page requests answered successfully; images, styles, scripts and known robots are left out.')
      if (info.skippedStart) notes.push('The log is larger than 256 MB, so only its newest 256 MB were read.')
      if (info.lines > 0 && info.recognised === 0) notes.push('No line of the log was recognised.')
      const series: TrafficDay[] = dates.map((d) => ({ date: d, visitors: visitors.get(d)?.size ?? 0, pageviews: views.get(d) ?? 0 }))
      return {
        ok: true,
        report: {
          ...base,
          visitorsMeaning: 'Approximate: one visitor = one IP address with one browser. Shared networks count as one; changing networks counts again.',
          totals: { visitors: all.size, pageviews: series.reduce((a, d) => a + (d.pageviews ?? 0), 0) },
          series,
          topPages: top(pages),
          referrers: top(refs),
          notes
        }
      }
    }
    if (kind === 'PLAUSIBLE') {
      const period = { period: 'custom', date: `${from},${to}` }
      const [agg, ts, pg, src] = await Promise.all([
        plausible(r.baseUrl!, r.siteRef!, token!, 'aggregate', { ...period, metrics: 'visitors,pageviews' }),
        plausible(r.baseUrl!, r.siteRef!, token!, 'timeseries', { ...period, metrics: 'visitors,pageviews' }),
        plausible(r.baseUrl!, r.siteRef!, token!, 'breakdown', { ...period, property: 'event:page', limit: '10' }),
        plausible(r.baseUrl!, r.siteRef!, token!, 'breakdown', { ...period, property: 'visit:source', limit: '10' })
      ])
      const byDay = new Map<string, { visitors: number | null; pageviews: number | null }>()
      for (const x of Array.isArray(ts?.results) ? ts.results : []) byDay.set(String(x.date).slice(0, 10), { visitors: num(x.visitors), pageviews: num(x.pageviews) })
      return {
        ok: true,
        report: {
          ...base,
          visitorsMeaning: 'Unique visitors as Plausible counts them.',
          totals: { visitors: num(agg?.results?.visitors?.value), pageviews: num(agg?.results?.pageviews?.value) },
          series: dates.map((d) => ({ date: d, visitors: byDay.get(d)?.visitors ?? null, pageviews: byDay.get(d)?.pageviews ?? null })),
          topPages: (Array.isArray(pg?.results) ? pg.results : []).map((x: any) => ({ name: String(x.page ?? ''), count: num(x.visitors) ?? 0 })),
          referrers: (Array.isArray(src?.results) ? src.results : []).map((x: any) => ({ name: String(x.source ?? ''), count: num(x.visitors) ?? 0 })),
          notes
        }
      }
    }
    if (kind === 'GA4') {
      const range = { dateRanges: [{ startDate: from, endDate: to }] }
      const [tot, ts, pg, src] = await Promise.all([
        ga4(r.siteRef!, token!, { ...range, metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }] }),
        ga4(r.siteRef!, token!, { ...range, dimensions: [{ name: 'date' }], metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }] }),
        ga4(r.siteRef!, token!, { ...range, dimensions: [{ name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }], orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 10 }),
        ga4(r.siteRef!, token!, { ...range, dimensions: [{ name: 'sessionSource' }], metrics: [{ name: 'sessions' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 10 })
      ])
      const mv = (row: any, i: number): number | null => num(row?.metricValues?.[i]?.value)
      const byDay = new Map<string, any>()
      for (const x of Array.isArray(ts?.rows) ? ts.rows : []) byDay.set(gaDate(String(x.dimensionValues?.[0]?.value ?? '')), x)
      const t0 = Array.isArray(tot?.rows) ? tot.rows[0] : null
      return {
        ok: true,
        report: {
          ...base,
          visitorsMeaning: 'Active users as Google Analytics counts them.',
          totals: { visitors: t0 ? mv(t0, 0) : 0, pageviews: t0 ? mv(t0, 1) : 0 },
          series: dates.map((d) => ({ date: d, visitors: byDay.has(d) ? mv(byDay.get(d), 0) : 0, pageviews: byDay.has(d) ? mv(byDay.get(d), 1) : 0 })),
          topPages: (Array.isArray(pg?.rows) ? pg.rows : []).map((x: any) => ({ name: String(x.dimensionValues?.[0]?.value ?? ''), count: mv(x, 0) ?? 0 })),
          referrers: (Array.isArray(src?.rows) ? src.rows : []).map((x: any) => ({ name: String(x.dimensionValues?.[0]?.value ?? ''), count: mv(x, 0) ?? 0 })),
          notes
        }
      }
    }
    if (kind === 'SEARCH_CONSOLE') {
      const q = { startDate: from, endDate: to }
      const [ts, pg, qs] = await Promise.all([
        sc(r.siteRef!, token!, { ...q, dimensions: ['date'], rowLimit: 100 }),
        sc(r.siteRef!, token!, { ...q, dimensions: ['page'], rowLimit: 10 }),
        sc(r.siteRef!, token!, { ...q, dimensions: ['query'], rowLimit: 5 })
      ])
      const byDay = new Map<string, any>()
      for (const x of Array.isArray(ts?.rows) ? ts.rows : []) byDay.set(String(x.keys?.[0] ?? ''), x)
      const series: TrafficDay[] = dates.map((d) => ({ date: d, visitors: num(byDay.get(d)?.clicks) ?? 0, pageviews: null }))
      const clicks = series.reduce((a, d) => a + (d.visitors ?? 0), 0)
      const impressions = [...byDay.values()].reduce((a, x) => a + (num(x.impressions) ?? 0), 0)
      notes.push(`Shown in Google Search ${impressions} time(s). Page views are not part of Search Console. The last 2 to 3 days are usually not complete yet.`)
      const queries = (Array.isArray(qs?.rows) ? qs.rows : []).map((x: any) => `"${String(x.keys?.[0] ?? '')}" (${num(x.clicks) ?? 0})`)
      if (queries.length) notes.push(`Top searches: ${queries.join(', ')}.`)
      return {
        ok: true,
        report: {
          ...base,
          visitorsMeaning: 'Clicks from Google Search results (Search Console), not all visitors.',
          totals: { visitors: clicks, pageviews: null },
          series,
          topPages: (Array.isArray(pg?.rows) ? pg.rows : []).map((x: any) => ({ name: String(x.keys?.[0] ?? ''), count: num(x.clicks) ?? 0 })),
          referrers: clicks ? [{ name: 'Google Search', count: clicks }] : [],
          notes
        }
      }
    }
    // MATOMO
    const idSite = r.siteRef!
    const range = { period: 'range', date: `${from},${to}` }
    const [visits, actions, pg, refs] = await Promise.all([
      matomo(r.baseUrl!, token!, { method: 'VisitsSummary.get', idSite, period: 'day', date: `${from},${to}` }),
      matomo(r.baseUrl!, token!, { method: 'Actions.get', idSite, period: 'day', date: `${from},${to}` }),
      matomo(r.baseUrl!, token!, { method: 'Actions.getPageUrls', idSite, ...range, flat: '1', filter_limit: '10' }),
      matomo(r.baseUrl!, token!, { method: 'Referrers.getAll', idSite, ...range, filter_limit: '10' })
    ])
    const series: TrafficDay[] = dates.map((d) => {
      const v = visits?.[d]
      const a = actions?.[d]
      return { date: d, visitors: v && !Array.isArray(v) ? num(v.nb_visits) : v ? 0 : null, pageviews: a && !Array.isArray(a) ? num(a.nb_pageviews) : a ? 0 : null }
    })
    const sum = (k: 'visitors' | 'pageviews'): number | null => (series.some((d) => d[k] !== null) ? series.reduce((t, d) => t + (d[k] ?? 0), 0) : null)
    return {
      ok: true,
      report: {
        ...base,
        visitorsMeaning: 'Visits as Matomo counts them (one person can make several visits).',
        totals: { visitors: sum('visitors'), pageviews: sum('pageviews') },
        series,
        topPages: (Array.isArray(pg) ? pg : []).map((x: any) => ({ name: String(x.label ?? ''), count: num(x.nb_hits) ?? num(x.nb_visits) ?? 0 })),
        referrers: (Array.isArray(refs) ? refs : []).map((x: any) => ({ name: String(x.label ?? ''), count: num(x.nb_visits) ?? 0 })),
        notes
      }
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    await getPrisma().trafficSource.update({ where: { id: r.id }, data: { lastCheckedAt: new Date(), lastError: error } })
    return { ok: false, error: `${kindLabel(kind)}: ${error}` }
  }
}
