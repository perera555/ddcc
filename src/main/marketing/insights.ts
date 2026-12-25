import { BrowserWindow, dialog, type WebContents } from 'electron'
import { writeFileSync } from 'node:fs'
import { METRIC_KEYS, socialName, type CampaignLine, type MarketingReport, type MarketingReportResult, type MetricKey, type MetricTotals, type PlatformLine, type PostMetrics } from '../../shared/marketing-reports'
import { TRAFFIC_DAYS } from '../../shared/marketing'
import { POST_SUPPORT } from '../../shared/posts'
import type { SocialPlatform } from '../../shared/social'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { accountToken, socialRequest } from './social'
import { trafficReport } from './traffic'

/**
 * Phase 18 step 5: marketing reports.
 * Results of published posts come only from the platforms' official read APIs, when you click Refresh.
 * Everything else is what DDCC itself recorded (posts, boosts you entered, free promotion requests) or your
 * visitor source. A number nobody reported stays empty – it is never estimated.
 */

const G = 'https://graph.facebook.com/v21.0'
const DAY = 86400000
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const empty = (): PostMetrics => ({ views: null, likes: null, comments: null, shares: null, clicks: null })

/** Reads one published post's results from its platform. */
async function fetchMetrics(t: { platform: string; accountId: string | null; targetRef: string | null; remoteId: string | null }): Promise<PostMetrics> {
  if (!t.remoteId) throw new Error('The platform gave no post ID, so results cannot be read.')
  const tk = await accountToken(t.accountId ?? '')
  if ('error' in tk) throw new Error(tk.error)
  const auth = (token: string): RequestInit => ({ headers: { Authorization: `Bearer ${token}` } })
  const id = encodeURIComponent(t.remoteId)
  const m = empty()
  const insights = (j: any): Record<string, number | null> => {
    const out: Record<string, number | null> = {}
    for (const x of Array.isArray(j?.data) ? j.data : []) out[String(x.name)] = num(x.values?.[0]?.value) ?? num(x.total_value?.value)
    return out
  }
  switch (tk.platform as SocialPlatform) {
    case 'FACEBOOK': {
      let token = tk.token
      if (t.targetRef) {
        const pages = await socialRequest(`${G}/me/accounts?fields=id,access_token&limit=100`, auth(tk.token))
        const page = (Array.isArray(pages?.data) ? pages.data : []).find((x: any) => String(x.id) === t.targetRef)
        if (!page?.access_token) throw new Error('This account can no longer read that Page.')
        token = page.access_token
      }
      const j = await socialRequest(`${G}/${id}?fields=reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares`, auth(token))
      m.likes = num(j?.reactions?.summary?.total_count)
      m.comments = num(j?.comments?.summary?.total_count)
      m.shares = num(j?.shares?.count) ?? (j && !j.shares ? 0 : null)
      return m
    }
    case 'X': {
      const j = await socialRequest(`https://api.x.com/2/tweets/${id}?tweet.fields=public_metrics`, auth(tk.token))
      const p = j?.data?.public_metrics
      m.views = num(p?.impression_count)
      m.likes = num(p?.like_count)
      m.comments = num(p?.reply_count)
      m.shares = p ? (num(p.retweet_count) ?? 0) + (num(p.quote_count) ?? 0) : null
      return m
    }
    case 'LINKEDIN': {
      const j = await socialRequest(`https://api.linkedin.com/rest/socialActions/${id}`, { headers: { Authorization: `Bearer ${tk.token}`, 'LinkedIn-Version': '202501', 'X-Restli-Protocol-Version': '2.0.0' } })
      m.likes = num(j?.likesSummary?.totalLikes)
      m.comments = num(j?.commentsSummary?.aggregatedTotalComments)
      return m
    }
    case 'THREADS': {
      const i = insights(await socialRequest(`https://graph.threads.net/v1.0/${id}/insights?metric=views,likes,replies,reposts`, auth(tk.token)))
      return { views: i['views'] ?? null, likes: i['likes'] ?? null, comments: i['replies'] ?? null, shares: i['reposts'] ?? null, clicks: null }
    }
    case 'INSTAGRAM': {
      const i = insights(await socialRequest(`https://graph.instagram.com/v21.0/${id}/insights?metric=reach,likes,comments,shares`, auth(tk.token)))
      return { views: i['reach'] ?? null, likes: i['likes'] ?? null, comments: i['comments'] ?? null, shares: i['shares'] ?? null, clicks: null }
    }
    case 'PINTEREST': {
      const today = new Date().toISOString().slice(0, 10)
      const start = new Date(Date.now() - 89 * DAY).toISOString().slice(0, 10)
      const j = await socialRequest(`https://api.pinterest.com/v5/pins/${id}/analytics?start_date=${start}&end_date=${today}&metric_types=IMPRESSION,SAVE,PIN_CLICK`, auth(tk.token))
      const s = j?.all?.summary_metrics
      return { views: num(s?.IMPRESSION), likes: null, comments: null, shares: num(s?.SAVE), clicks: num(s?.PIN_CLICK) }
    }
    default:
      throw new Error('DDCC cannot read results from this platform.')
  }
}

function period(daysRaw: unknown): { days: number; from: Date; to: Date } | null {
  const days = Number(daysRaw)
  if (!(TRAFFIC_DAYS as readonly number[]).includes(days)) return null
  const to = new Date()
  const from = new Date(new Date(to.toISOString().slice(0, 10) + 'T00:00:00Z').getTime() - (days - 1) * DAY)
  return { days, from, to }
}

/** Reads the results of every post published in the period (one platform request each). */
export async function refreshResults(actor: Actor, req: { days?: unknown } | undefined): Promise<{ ok: true; updated: number; failed: number; errors: string[] } | { ok: false; error: string }> {
  const p = period(req?.days)
  if (!p) return { ok: false, error: 'Choose 7, 30 or 90 days.' }
  const prisma = getPrisma()
  const targets = await prisma.socialPostTarget.findMany({ where: { status: 'published', publishedAt: { gte: p.from } } })
  let updated = 0
  const errors: string[] = []
  for (const t of targets) {
    if (POST_SUPPORT[t.platform as SocialPlatform]?.mode !== 'direct') continue
    try {
      const m = await fetchMetrics(t)
      await prisma.socialPostTarget.update({ where: { id: t.id }, data: { metrics: m as object, metricsAt: new Date(), metricsError: null } })
      updated++
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300)
      await prisma.socialPostTarget.update({ where: { id: t.id }, data: { metricsError: msg } })
      errors.push(`${t.platform} (${t.accountName}): ${msg}`)
    }
  }
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'report.refreshed', details: { days: p.days, updated, failed: errors.length } } })
  return { ok: true, updated, failed: errors.length, errors: [...new Set(errors)].slice(0, 10) }
}

const zero = (): MetricTotals => ({ views: null, likes: null, comments: null, shares: null, clicks: null })
function add(t: MetricTotals, m: unknown): void {
  if (!m || typeof m !== 'object') return
  for (const k of METRIC_KEYS) {
    const v = num((m as Record<MetricKey, unknown>)[k])
    if (v !== null) t[k] = (t[k] ?? 0) + v
  }
}
const sums = (rows: Array<{ currency: string; amount: unknown }>): Array<{ currency: string; amount: string }> => {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0) + Number(r.amount))
  return [...m].map(([currency, a]) => ({ currency, amount: a.toFixed(2) }))
}

export async function marketingReport(req: { days?: unknown; sourceId?: unknown } | undefined): Promise<MarketingReportResult> {
  const p = period(req?.days)
  if (!p) return { ok: false, error: 'Choose 7, 30 or 90 days.' }
  const prisma = getPrisma()
  const targets = await prisma.socialPostTarget.findMany({
    where: { OR: [{ publishedAt: { gte: p.from } }, { status: 'failed', post: { updatedAt: { gte: p.from } } }] },
    include: { post: { select: { campaignId: true } } }
  })
  const totals = { ...zero(), published: 0, failed: 0, byHand: 0 }
  const byPlatform = new Map<string, PlatformLine>()
  let oldest: Date | null = null
  let neverFetched = false
  for (const t of targets) {
    const line = byPlatform.get(t.platform) ?? { platform: t.platform, published: 0, failed: 0, withResults: 0, ...zero() }
    if (t.status === 'published') {
      line.published++
      totals.published++
      if (t.metricsAt) {
        line.withResults++
        add(line, t.metrics)
        add(totals, t.metrics)
        if (!oldest || t.metricsAt < oldest) oldest = t.metricsAt
      } else neverFetched = true
    } else if (t.status === 'failed') {
      line.failed++
      totals.failed++
    } else if (t.status === 'posted-by-you') totals.byHand++
    byPlatform.set(t.platform, line)
  }

  const camps = await prisma.campaign.findMany({ orderBy: { createdAt: 'desc' }, include: { posts: { include: { targets: true } }, boosts: { where: { spent: { not: null } }, select: { spent: true, currency: true } } } })
  const campaigns: CampaignLine[] = camps.map((c) => {
    const line: CampaignLine = { id: c.id, name: c.name, status: c.status, posts: c.posts.length, published: 0, budgetPlanned: c.budgetPlanned === null ? null : Number(c.budgetPlanned).toFixed(2), currency: c.currency, spent: sums(c.boosts.map((b) => ({ currency: b.currency, amount: b.spent }))), ...zero() }
    for (const post of c.posts)
      for (const t of post.targets)
        if (t.status === 'published') {
          line.published++
          if (t.metricsAt) add(line, t.metrics)
        }
    return line
  })

  const finished = await prisma.adBoost.findMany({ where: { status: 'finished', updatedAt: { gte: p.from } }, select: { spent: true, currency: true } })
  const open = await prisma.adBoost.findMany({ where: { status: { in: ['approved', 'launched'] } }, select: { budget: true, currency: true } })
  const reqs = await prisma.promotionRequest.groupBy({ by: ['status'], where: { createdAt: { gte: p.from } }, _count: true })
  const reqCount = (s: string): number => reqs.find((r) => r.status === s)?._count ?? 0

  let visitors: MarketingReport['visitors'] = null
  const sourceId = String(req?.sourceId ?? '')
  if (sourceId) {
    const tr = await trafficReport({ id: sourceId, days: p.days })
    if (!tr.ok) visitors = { source: '', total: null, pageviews: null, fromSocial: [], meaning: '', error: tr.error }
    else {
      const social = new Map<string, number>()
      for (const r of tr.report.referrers) {
        const n = socialName(r.name)
        if (n) social.set(n, (social.get(n) ?? 0) + r.count)
      }
      visitors = { source: tr.report.label, total: tr.report.totals.visitors, pageviews: tr.report.totals.pageviews, fromSocial: [...social].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count), meaning: tr.report.visitorsMeaning }
    }
  }

  return {
    ok: true,
    report: {
      days: p.days,
      from: p.from.toISOString().slice(0, 10),
      to: p.to.toISOString().slice(0, 10),
      madeAt: new Date().toISOString(),
      totals,
      platforms: [...byPlatform.values()].sort((a, b) => b.published - a.published || a.platform.localeCompare(b.platform)),
      campaigns,
      oldestResults: neverFetched ? null : (oldest?.toISOString() ?? null),
      boosts: { spent: sums(finished.map((b) => ({ currency: b.currency, amount: b.spent }))), approvedNotFinished: sums(open.map((b) => ({ currency: b.currency, amount: b.budget }))), finished: finished.length },
      promotion: { activeGrants: await prisma.promotionGrant.count({ where: { active: true } }), requests: { pending: reqCount('pending'), approved: reqCount('approved'), rejected: reqCount('rejected') } },
      visitors
    }
  }
}

const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}` // never let a spreadsheet run it as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Saves the post results of the period as CSV where you choose. */
export async function exportResultsCsv(actor: Actor, sender: WebContents, req: { days?: unknown } | undefined): Promise<{ ok: true; path: string; rows: number } | { ok: false; error: string; cancelled?: boolean }> {
  const p = period(req?.days)
  if (!p) return { ok: false, error: 'Choose 7, 30 or 90 days.' }
  const prisma = getPrisma()
  const rows = await prisma.socialPostTarget.findMany({ where: { publishedAt: { gte: p.from } }, orderBy: { publishedAt: 'asc' }, include: { post: { select: { text: true, link: true, campaign: { select: { name: true } } } } } })
  const head = ['published_at', 'platform', 'account', 'campaign', 'status', 'text', 'link', 'post_address', ...METRIC_KEYS, 'results_read_at']
  const lines = [head.join(',')]
  for (const r of rows) {
    const m = (r.metrics ?? {}) as Partial<Record<MetricKey, unknown>>
    lines.push([r.publishedAt?.toISOString(), r.platform, r.targetName ?? r.accountName, r.post.campaign?.name, r.status, r.post.text, r.post.link, r.remoteUrl, ...METRIC_KEYS.map((k) => num(m[k])), r.metricsAt?.toISOString()].map(csvCell).join(','))
  }
  let path = process.env['DDCC_SMOKE_TEST'] === '1' ? process.env['DDCC_TEST_SAVE_PATH'] : undefined
  if (!path) {
    const win = BrowserWindow.fromWebContents(sender)
    const opts = { title: 'Save post results', defaultPath: `ddcc-post-results-${p.to.toISOString().slice(0, 10)}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return { ok: false, error: 'Cancelled.', cancelled: true }
    path = r.filePath
  }
  writeFileSync(path, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8')
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'report.exported', details: { days: p.days, rows: rows.length } } })
  return { ok: true, path, rows: rows.length }
}

/** Per-post results for the Posts list. */
export function metricsOf(v: unknown): PostMetrics | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  return { views: num(o['views']), likes: num(o['likes']), comments: num(o['comments']), shares: num(o['shares']), clicks: num(o['clicks']) }
}
