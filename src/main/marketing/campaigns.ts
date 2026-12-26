import type { ActionResult } from '../../shared/ipc'
import { BOOST_STATUSES, CAMPAIGN_STATUSES, type BoostResult, type BoostRow, type BoostStatus, type CampaignResult, type CampaignRow, type CampaignStatus, type MyPromotion, type PromotionGrantRow, type PromotionRequestRow, type PromotionSettings, type RequestStatus, type SaveBoostInput, type SaveCampaignInput } from '../../shared/campaigns'
import { SOCIAL_PLATFORMS } from '../../shared/social'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Phase 18 step 4.
 * - Campaigns group posts and boosts; the planned budget is information only.
 * - Free promotion: the administrator sets how many customers may have it and gives each a monthly allowance.
 *   Customers ask from their own page; the limits are checked here. An approved request becomes a draft post that
 *   still needs the normal post approval. No payment is ever created for it.
 * - Paid boosts: planned and approved here with the cost shown; DDCC never launches adverts or spends money.
 *   You run the boost in the platform's ads manager and record what was actually spent.
 */

const AMOUNT_RE = /^\d{1,9}(\.\d{1,2})?$/
const CURRENCY_RE = /^[A-Z]{3}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_KEY = 'promotion.maxFreeCustomers'
const money = (v: unknown): string | null => (v === null || v === undefined ? null : Number(v).toFixed(2))
const thisMonth = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

function cleanUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  const s = String(raw ?? '').trim()
  if (!s) return { ok: true, value: null }
  try {
    const u = new URL(s)
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return { ok: false, error: 'Enter a website address starting with https:// or http://.' }
    return { ok: true, value: u.toString().slice(0, 2000) }
  } catch {
    return { ok: false, error: 'The website address is not valid.' }
  }
}

// ---------- campaigns ----------

type CampRec = Awaited<ReturnType<typeof loadCampaigns>>[number]
async function loadCampaigns(where: { id?: string } = {}) {
  return getPrisma().campaign.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: { posts: { include: { targets: { select: { platform: true } } }, orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }] }, boosts: { select: { spent: true, currency: true } } }
  })
}

function campRow(c: CampRec): CampaignRow {
  const spent = c.boosts.filter((b) => b.spent !== null)
  return {
    id: c.id,
    name: c.name,
    goal: c.goal,
    websiteUrl: c.websiteUrl,
    startsOn: c.startsOn,
    endsOn: c.endsOn,
    budgetPlanned: money(c.budgetPlanned),
    currency: c.currency,
    status: c.status as CampaignStatus,
    posts: c.posts.map((p) => ({ id: p.id, text: p.text.slice(0, 140), status: p.status, scheduledAt: p.scheduledAt?.toISOString() ?? null, platforms: [...new Set(p.targets.map((t) => t.platform))] })),
    boosts: c.boosts.length,
    spentRecorded: spent.length ? spent.reduce((a, b) => a + Number(b.spent), 0).toFixed(2) : null,
    createdAt: c.createdAt.toISOString()
  }
}

export async function listCampaigns(): Promise<CampaignRow[]> {
  return (await loadCampaigns()).map(campRow)
}

export async function saveCampaign(actor: Actor, raw: SaveCampaignInput | undefined): Promise<CampaignResult> {
  const name = String(raw?.name ?? '').trim()
  if (name.length < 2 || name.length > 100) return { ok: false, error: 'Give the campaign a name (2–100 characters).' }
  const url = cleanUrl(raw?.websiteUrl)
  if (!url.ok) return url
  const startsOn = String(raw?.startsOn ?? '').trim() || null
  const endsOn = String(raw?.endsOn ?? '').trim() || null
  if ((startsOn && !DATE_RE.test(startsOn)) || (endsOn && !DATE_RE.test(endsOn))) return { ok: false, error: 'Dates look like 2027-01-31.' }
  if (startsOn && endsOn && endsOn < startsOn) return { ok: false, error: 'The end date is before the start date.' }
  const budget = String(raw?.budgetPlanned ?? '').trim()
  const currency = String(raw?.currency ?? '').trim().toUpperCase()
  if (budget && !AMOUNT_RE.test(budget)) return { ok: false, error: 'Planned budget like 50 or 49.99.' }
  if (budget && !CURRENCY_RE.test(currency)) return { ok: false, error: 'Currency as three letters, e.g. LKR, USD, EUR.' }
  const data = { name, goal: String(raw?.goal ?? '').trim().slice(0, 1000) || null, websiteUrl: url.value, startsOn, endsOn, budgetPlanned: budget || null, currency: budget ? currency : null }
  const prisma = getPrisma()
  let id = String(raw?.id ?? '')
  if (id) {
    if (!(await prisma.campaign.findUnique({ where: { id } }))) return { ok: false, error: 'Campaign not found.' }
    await prisma.campaign.update({ where: { id }, data })
  } else id = (await prisma.campaign.create({ data: { ...data, createdById: actor.id } })).id
  await prisma.auditLog.create({ data: { actorId: actor.id, action: raw?.id ? 'campaign.edited' : 'campaign.created', targetType: 'Campaign', targetId: id, details: { name } } })
  return { ok: true, campaign: campRow((await loadCampaigns({ id }))[0]!) }
}

export async function setCampaignStatus(actor: Actor, req: { id?: unknown; status?: unknown } | undefined): Promise<CampaignResult> {
  const status = String(req?.status ?? '') as CampaignStatus
  if (!CAMPAIGN_STATUSES.includes(status)) return { ok: false, error: 'Unknown status.' }
  const id = String(req?.id ?? '')
  const prisma = getPrisma()
  if (!(await prisma.campaign.findUnique({ where: { id } }))) return { ok: false, error: 'Campaign not found.' }
  await prisma.campaign.update({ where: { id }, data: { status } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'campaign.status', targetType: 'Campaign', targetId: id, details: { status } } })
  return { ok: true, campaign: campRow((await loadCampaigns({ id }))[0]!) }
}

/** Only an empty campaign can be deleted (posts and boosts stay as records). */
export async function deleteCampaign(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const prisma = getPrisma()
  const c = await prisma.campaign.findUnique({ where: { id: String(req?.id ?? '') }, include: { _count: { select: { posts: true, boosts: true } } } })
  if (!c) return { ok: false, error: 'Campaign not found.' }
  if (c._count.posts || c._count.boosts) return { ok: false, error: 'This campaign has posts or boosts. Set it to finished or cancelled instead.' }
  await prisma.$transaction([prisma.campaign.delete({ where: { id: c.id } }), prisma.auditLog.create({ data: { actorId: actor.id, action: 'campaign.deleted', targetType: 'Campaign', targetId: c.id, details: { name: c.name } } })])
  return { ok: true }
}

// ---------- free promotion ----------

async function maxFree(): Promise<number> {
  const s = await getPrisma().setting.findUnique({ where: { key: MAX_KEY } })
  const n = Number(s?.value ?? 0)
  return Number.isInteger(n) && n >= 0 ? n : 0
}

export async function promotionSettings(): Promise<PromotionSettings> {
  return { maxFreeCustomers: await maxFree(), activeGrants: await getPrisma().promotionGrant.count({ where: { active: true } }) }
}

export async function savePromotionSettings(actor: Actor, req: { maxFreeCustomers?: unknown } | undefined): Promise<ActionResult> {
  const n = Number(req?.maxFreeCustomers)
  if (!Number.isInteger(n) || n < 0 || n > 1000) return { ok: false, error: 'Enter a whole number from 0 to 1000 (0 turns free promotion off for new customers).' }
  const prisma = getPrisma()
  await prisma.setting.upsert({ where: { key: MAX_KEY }, create: { key: MAX_KEY, value: n }, update: { value: n } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'promotion.settings', details: { maxFreeCustomers: n } } })
  return { ok: true }
}

async function usedThisMonth(userId: string): Promise<number> {
  return getPrisma().promotionRequest.count({ where: { userId, month: thisMonth(), status: { not: 'rejected' } } })
}

export async function listGrants(): Promise<PromotionGrantRow[]> {
  const rows = await getPrisma().promotionGrant.findMany({ include: { user: { select: { username: true, fullName: true } } }, orderBy: { createdAt: 'asc' } })
  return Promise.all(rows.map(async (g) => ({ userId: g.userId, username: g.user.username, fullName: g.user.fullName, perMonth: g.perMonth, usedThisMonth: await usedThisMonth(g.userId), active: g.active, note: g.note })))
}

/** Gives (or changes) a customer's free promotion. A new customer only fits under the maximum. */
export async function grantPromotion(actor: Actor, req: { userId?: unknown; perMonth?: unknown; note?: unknown } | undefined): Promise<ActionResult> {
  const perMonth = Number(req?.perMonth)
  if (!Number.isInteger(perMonth) || perMonth < 1 || perMonth > 50) return { ok: false, error: 'Free promotions per month: a whole number from 1 to 50.' }
  const prisma = getPrisma()
  const user = await prisma.user.findUnique({ where: { id: String(req?.userId ?? '') } })
  if (!user) return { ok: false, error: 'User not found.' }
  if (user.role !== 'USER') return { ok: false, error: 'Free promotion is for customers (normal user accounts).' }
  if (user.status !== 'ACTIVE') return { ok: false, error: 'Approve or reactivate the account first.' }
  const note = String(req?.note ?? '').trim().slice(0, 200) || null
  const max = await maxFree()
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.promotionGrant.findUnique({ where: { userId: user.id } })
    if (!existing?.active) {
      const active = await tx.promotionGrant.count({ where: { active: true } })
      if (active >= max) return max === 0 ? 'Free promotion is off: set the maximum number of customers first.' : `The maximum of ${max} customers with free promotion is reached. Raise it or end another customer's free promotion first.`
    }
    await tx.promotionGrant.upsert({ where: { userId: user.id }, create: { userId: user.id, perMonth, note, grantedById: actor.id }, update: { perMonth, note, active: true } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'promotion.granted', targetType: 'User', targetId: user.id, details: { perMonth } } })
    return null
  })
  return result ? { ok: false, error: result } : { ok: true }
}

export async function endPromotion(actor: Actor, req: { userId?: unknown } | undefined): Promise<ActionResult> {
  const prisma = getPrisma()
  const n = await prisma.promotionGrant.updateMany({ where: { userId: String(req?.userId ?? ''), active: true }, data: { active: false } })
  if (!n.count) return { ok: false, error: 'That customer has no active free promotion.' }
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'promotion.ended', targetType: 'User', targetId: String(req?.userId) } })
  return { ok: true }
}

type ReqRec = { id: string; userId: string; url: string; text: string; month: string; status: string; reason: string | null; postId: string | null; createdAt: Date; decidedAt: Date | null; user: { username: string }; post: { status: string } | null }
const reqInclude = { user: { select: { username: true } }, post: { select: { status: true } } } as const
const reqRow = (r: ReqRec): PromotionRequestRow => ({
  id: r.id,
  userId: r.userId,
  username: r.user.username,
  url: r.url,
  text: r.text,
  month: r.month,
  status: r.status as RequestStatus,
  reason: r.reason,
  postId: r.postId,
  postStatus: r.post?.status ?? null,
  createdAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null
})

export async function listPromotionRequests(): Promise<PromotionRequestRow[]> {
  const rows = await getPrisma().promotionRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: reqInclude })
  return rows.map((r) => reqRow(r as ReqRec))
}

/** A customer's own view (any signed-in user; only their own data). */
export async function myPromotion(actor: Actor): Promise<MyPromotion> {
  const prisma = getPrisma()
  const g = await prisma.promotionGrant.findUnique({ where: { userId: actor.id } })
  const used = g?.active ? await usedThisMonth(actor.id) : 0
  const rows = await prisma.promotionRequest.findMany({ where: { userId: actor.id }, orderBy: { createdAt: 'desc' }, take: 50, include: reqInclude })
  return { grant: g?.active ? { perMonth: g.perMonth, usedThisMonth: used, left: Math.max(0, g.perMonth - used) } : null, requests: rows.map((r) => reqRow(r as ReqRec)) }
}

/** A customer asks for free promotion of their website. Checked against their grant and this month's allowance. */
export async function requestPromotion(actor: Actor, req: { url?: unknown; text?: unknown } | undefined): Promise<ActionResult> {
  const url = cleanUrl(req?.url)
  if (!url.ok) return url
  if (!url.value) return { ok: false, error: 'Enter the website address to promote.' }
  const text = String(req?.text ?? '').replace(/\r\n/g, '\n').trim()
  if (text.length < 10 || text.length > 2000) return { ok: false, error: 'Describe what to promote (10–2000 characters).' }
  const prisma = getPrisma()
  const month = thisMonth()
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'promo:' + actor.id}))`
    const g = await tx.promotionGrant.findUnique({ where: { userId: actor.id } })
    if (!g?.active) return 'Free promotion is not available for your account. The administrator decides who gets it.'
    const used = await tx.promotionRequest.count({ where: { userId: actor.id, month, status: { not: 'rejected' } } })
    if (used >= g.perMonth) return `You have used all ${g.perMonth} free promotion(s) for this month.`
    const r = await tx.promotionRequest.create({ data: { userId: actor.id, url: url.value!, text, month } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'promotion.requested', targetType: 'PromotionRequest', targetId: r.id } })
    await tx.notification.create({ data: { category: 'marketing', title: 'Free promotion request', message: `${actor.username} asked for free promotion of ${url.value}.` } })
    return null
  })
  return result ? { ok: false, error: result } : { ok: true }
}

/** Approve (→ draft post, still needing post approval) or reject a request. */
export async function decidePromotion(actor: Actor, req: { id?: unknown; approve?: unknown; reason?: unknown; confirm?: unknown } | undefined): Promise<ActionResult & { postId?: string }> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const prisma = getPrisma()
  const r = await prisma.promotionRequest.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!r) return { ok: false, error: 'Request not found.' }
  if (r.status !== 'pending') return { ok: false, error: 'This request was already decided.' }
  const reason = String(req?.reason ?? '').trim().slice(0, 500) || null
  if (req.approve !== true) {
    await prisma.$transaction([
      prisma.promotionRequest.update({ where: { id: r.id }, data: { status: 'rejected', reason, decidedById: actor.id, decidedAt: new Date() } }),
      prisma.auditLog.create({ data: { actorId: actor.id, action: 'promotion.rejected', targetType: 'PromotionRequest', targetId: r.id, details: { reason } } })
    ])
    return { ok: true }
  }
  const postId = await prisma.$transaction(async (tx) => {
    const post = await tx.socialPost.create({ data: { text: r.text, link: r.url.startsWith('https://') ? r.url : null, createdById: actor.id } })
    await tx.promotionRequest.update({ where: { id: r.id }, data: { status: 'approved', reason, decidedById: actor.id, decidedAt: new Date(), postId: post.id } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'promotion.approved', targetType: 'PromotionRequest', targetId: r.id, details: { postId: post.id } } })
    return post.id
  })
  return { ok: true, postId }
}

// ---------- paid boosts ----------

type BoostRec = Awaited<ReturnType<typeof loadBoosts>>[number]
async function loadBoosts(where: { id?: string } = {}) {
  return getPrisma().adBoost.findMany({ where, orderBy: { createdAt: 'desc' }, include: { campaign: { select: { name: true } } } })
}
async function boostRows(rows: BoostRec[]): Promise<BoostRow[]> {
  const ids = rows.map((b) => b.approvedById).filter((x): x is string => !!x)
  const users = ids.length ? await getPrisma().user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } }) : []
  return rows.map((b) => ({
    id: b.id,
    campaignId: b.campaignId,
    campaignName: b.campaign?.name ?? null,
    platform: b.platform,
    what: b.what,
    budget: money(b.budget)!,
    currency: b.currency,
    days: b.days,
    audience: b.audience,
    status: b.status as BoostStatus,
    approvedBy: users.find((u) => u.id === b.approvedById)?.username ?? null,
    approvedAt: b.approvedAt?.toISOString() ?? null,
    spent: money(b.spent),
    results: b.results,
    createdAt: b.createdAt.toISOString()
  }))
}
const oneBoost = async (id: string): Promise<BoostRow> => (await boostRows(await loadBoosts({ id })))[0]!

export async function listBoosts(): Promise<BoostRow[]> {
  return boostRows(await loadBoosts())
}

/** Plans a boost (or changes a planned one). Changing an approved boost is not possible: plan a new one. */
export async function saveBoost(actor: Actor, raw: SaveBoostInput | undefined): Promise<BoostResult> {
  if (!SOCIAL_PLATFORMS.some((p) => p.key === raw?.platform && p.key !== 'GOOGLE')) return { ok: false, error: 'Choose the platform.' }
  const what = String(raw?.what ?? '').trim()
  if (what.length < 3 || what.length > 300) return { ok: false, error: 'Say what to boost (for example the post or page).' }
  const budget = String(raw?.budget ?? '').trim()
  if (!AMOUNT_RE.test(budget) || Number(budget) <= 0) return { ok: false, error: 'Budget like 20 or 19.99 (more than 0).' }
  const currency = String(raw?.currency ?? '').trim().toUpperCase()
  if (!CURRENCY_RE.test(currency)) return { ok: false, error: 'Currency as three letters, e.g. LKR, USD.' }
  const days = Number(raw?.days)
  if (!Number.isInteger(days) || days < 1 || days > 365) return { ok: false, error: 'Days: 1 to 365.' }
  const prisma = getPrisma()
  const campaignId = String(raw?.campaignId ?? '') || null
  if (campaignId && !(await prisma.campaign.findUnique({ where: { id: campaignId } }))) return { ok: false, error: 'Campaign not found.' }
  const data = { campaignId, platform: raw!.platform, what, budget, currency, days, audience: String(raw?.audience ?? '').trim().slice(0, 500) || null }
  let id = String(raw?.id ?? '')
  if (id) {
    const n = await prisma.adBoost.updateMany({ where: { id, status: 'planned' }, data })
    if (!n.count) return { ok: false, error: 'Only planned boosts can be changed; plan a new one instead.' }
  } else id = (await prisma.adBoost.create({ data: { ...data, createdById: actor.id } })).id
  await prisma.auditLog.create({ data: { actorId: actor.id, action: raw?.id ? 'boost.edited' : 'boost.planned', targetType: 'AdBoost', targetId: id, details: { platform: data.platform, budget, currency, days } } })
  return { ok: true, boost: await oneBoost(id) }
}

/** Your approval of the cost. DDCC still spends nothing: you start the boost yourself in the ads manager. */
export async function approveBoost(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<BoostResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm the cost first.' }
  const id = String(req?.id ?? '')
  const prisma = getPrisma()
  const n = await prisma.adBoost.updateMany({ where: { id, status: 'planned' }, data: { status: 'approved', approvedById: actor.id, approvedAt: new Date() } })
  if (!n.count) return { ok: false, error: 'Only planned boosts can be approved.' }
  const b = await prisma.adBoost.findUnique({ where: { id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'boost.approved', targetType: 'AdBoost', targetId: id, details: { budget: money(b?.budget), currency: b?.currency, days: b?.days } } })
  return { ok: true, boost: await oneBoost(id) }
}

const STEP: Partial<Record<BoostStatus, BoostStatus[]>> = { launched: ['approved'], finished: ['launched'], cancelled: ['planned', 'approved'] }

/** launched: you started it in the ads manager; finished: with the amount actually spent; cancelled. */
export async function setBoostStatus(actor: Actor, req: { id?: unknown; status?: unknown; spent?: unknown; results?: unknown } | undefined): Promise<BoostResult> {
  const status = String(req?.status ?? '') as BoostStatus
  if (!BOOST_STATUSES.includes(status) || !STEP[status]) return { ok: false, error: 'Unknown step.' }
  const id = String(req?.id ?? '')
  const data: { status: BoostStatus; spent?: string; results?: string | null } = { status }
  if (status === 'finished') {
    const spent = String(req?.spent ?? '').trim()
    if (!AMOUNT_RE.test(spent)) return { ok: false, error: 'Enter the amount actually spent, as shown in the ads manager (e.g. 18.40).' }
    data.spent = spent
    data.results = String(req?.results ?? '').trim().slice(0, 1000) || null
  }
  const prisma = getPrisma()
  const n = await prisma.adBoost.updateMany({ where: { id, status: { in: STEP[status]! } }, data })
  if (!n.count) return { ok: false, error: status === 'launched' ? 'Approve the boost first.' : status === 'finished' ? 'Mark it as started first.' : 'This boost can no longer be cancelled here.' }
  await prisma.auditLog.create({ data: { actorId: actor.id, action: `boost.${status}`, targetType: 'AdBoost', targetId: id, details: data.spent ? { spent: data.spent } : undefined } })
  return { ok: true, boost: await oneBoost(id) }
}

/** Phase 18 step 6d: launch checklist, worked out from real records only. */
export async function campaignChecklist(req: { id?: unknown } | undefined): Promise<import('../../shared/campaigns').LaunchChecklistResult> {
  const prisma = getPrisma()
  const c = await prisma.campaign.findUnique({ where: { id: String(req?.id ?? '') }, include: { posts: { include: { targets: true } }, boosts: true } })
  if (!c) return { ok: false, error: 'Campaign not found.' }
  type Step = import('../../shared/campaigns').LaunchStep
  const steps: Step[] = []
  const add = (key: string, label: string, done: boolean, detail: string, where: string): void => void steps.push({ key, label, done, detail, where })

  let host: string | null = null
  try {
    host = c.websiteUrl ? new URL(c.websiteUrl).host.toLowerCase().replace(/^www\./, '') : null
  } catch {
    host = null
  }
  add('goal', 'Goal and website written down', !!c.goal && !!c.websiteUrl, c.goal && c.websiteUrl ? `${c.websiteUrl}` : 'Add a goal and the website address to the campaign.', 'Marketing › Campaigns › Edit')
  const site = host ? (await prisma.website.findMany({ where: { archivedAt: null } })).find((w) => w.domain.toLowerCase().replace(/^www\./, '') === host) : undefined
  add('website', 'Website added and ownership confirmed', !!site, site ? `${site.name} (${site.url})` : host ? `${host} is not in Websites yet.` : 'No website address in the campaign.', 'Web manager › Websites')
  const check = site ? await prisma.marketingCheck.findFirst({ where: { websiteId: site.id }, orderBy: { createdAt: 'desc' } }) : null
  add('check', 'Website marketing check without problems', !!check && !check.error && check.problems === 0, check ? (check.error ? check.error : `${check.problems} problem(s), ${check.warnings} to improve (${check.createdAt.toISOString().slice(0, 10)})`) : 'Not checked yet.', 'Marketing › Website marketing check')
  const sources = await prisma.trafficSource.count()
  add('visitors', 'Visitor numbers connected', sources > 0, sources ? `${sources} visitor source(s).` : 'No visitor source: you will not see whether the launch brings visitors.', 'Marketing › Website visitors')
  const accounts = await prisma.socialAccount.count({ where: { platform: { not: 'GOOGLE' } } })
  add('accounts', 'Social media accounts connected', accounts > 0, accounts ? `${accounts} account(s).` : 'No social media account connected.', 'Marketing › Social media accounts')
  const pictures = await prisma.auditLog.count({ where: { action: 'graphic.saved', createdAt: { gte: c.createdAt } } })
  add('pictures', 'Pictures made', pictures > 0 || c.posts.some((p) => !!p.imageUrl), pictures ? `${pictures} picture(s) saved since the campaign was created.` : c.posts.some((p) => !!p.imageUrl) ? 'A post has a picture.' : 'No picture saved yet.', 'Marketing › Pictures for social media')
  add('posts', 'Posts written for this campaign', c.posts.length > 0, c.posts.length ? `${c.posts.length} post(s).` : 'No post linked to this campaign.', 'Marketing › Posts (choose the campaign)')
  const approved = c.posts.filter((p) => p.approvedAt || ['done', 'partly'].includes(p.status)).length
  add('approved', 'Posts approved by an administrator', approved > 0, c.posts.length ? `${approved} of ${c.posts.length} approved.` : 'Nothing to approve yet.', 'Marketing › Posts › Approve')
  const published = c.posts.flatMap((p) => p.targets).filter((t) => t.status === 'published' || t.status === 'posted-by-you').length
  add('published', 'Published', published > 0, published ? `${published} account(s) received a post.` : 'Nothing published yet.', 'Marketing › Posts')
  const withResults = c.posts.flatMap((p) => p.targets).filter((t) => t.metricsAt).length
  add('results', 'Results read', withResults > 0, withResults ? `Results read for ${withResults} published post(s).` : 'Click Refresh in Reports after publishing.', 'Marketing › Reports')
  return { ok: true, steps, done: steps.filter((s) => s.done).length }
}
