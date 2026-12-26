import type { ActionResult } from '../../shared/ipc'
import { POST_LATE_LIMIT_HOURS, POST_SUPPORT, type PostResult, type PostRow, type PostStatus, type PostTargetRow, type SavePostInput, type TargetStatus } from '../../shared/posts'
import { platformInfo, type SocialPlatform } from '../../shared/social'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { getDbStatus } from '../database/postgres-manager'
import { metricsOf } from './insights'
import { accountToken, socialRequest } from './social'

/**
 * Phase 18 step 3: posts.
 * - Nothing is published unless an administrator approved exactly this content (editing an approved post
 *   sends it back to draft). Publishing itself needs a second, explicit click or the approved schedule.
 * - A scheduled post that is more than POST_LATE_LIMIT_HOURS late (DDCC was closed) is not published by itself.
 * - A post already published to an account is never sent there again (retries only repeat failed accounts).
 * - Platforms that cannot take this kind of post through their API get the text prepared to copy ("copy").
 */

const G = 'https://graph.facebook.com/v21.0'
const MAX_TEXT = 63206
const MAX_TARGETS = 60

type TargetRec = { id: string; accountId: string | null; platform: string; accountName: string; targetRef: string | null; targetName: string | null; status: string; remoteId: string | null; remoteUrl: string | null; error: string | null; publishedAt: Date | null; metrics?: unknown; metricsAt?: Date | null; metricsError?: string | null }
type PostRec = { id: string; campaignId: string | null; text: string; link: string | null; imageUrl: string | null; status: string; scheduledAt: Date | null; approvedById: string | null; approvedAt: Date | null; createdAt: Date; updatedAt: Date; targets: TargetRec[] }
const include = { targets: { orderBy: { platform: 'asc' as const } } }

const lengthFor = (p: SocialPlatform, text: string, link: string | null): number => (p === 'FACEBOOK' || p === 'PINTEREST' ? text.length : text.length + (link ? (p === 'X' ? 24 : link.length + 1) : 0))

function problemsOf(post: { text: string; link: string | null; imageUrl: string | null; targets: Array<{ platform: string; accountId: string | null; targetRef: string | null; accountName: string }> }): string[] {
  const out: string[] = []
  if (!post.targets.length) out.push('Choose at least one account.')
  for (const t of post.targets) {
    const p = t.platform as SocialPlatform
    const s = POST_SUPPORT[p]
    const name = `${platformInfo(p).label} (${t.accountName})`
    if (!t.accountId) out.push(`${name}: the account was removed from DDCC.`)
    if (s.mode === 'copy') continue
    const n = lengthFor(p, post.text, post.link)
    if (n > s.maxChars) out.push(`${name}: ${n} characters, the most is ${s.maxChars}.`)
    if (s.needsImage && !post.imageUrl) out.push(`${name}: needs a picture address (https).`)
    if (s.needsTarget === 'board' && !t.targetRef) out.push(`${name}: choose a board.`)
  }
  return [...new Set(out)]
}

async function names(ids: Array<string | null>): Promise<Map<string, string>> {
  const list = ids.filter((x): x is string => !!x)
  if (!list.length) return new Map()
  const users = await getPrisma().user.findMany({ where: { id: { in: list } }, select: { id: true, username: true } })
  return new Map(users.map((u) => [u.id, u.username]))
}

function row(p: PostRec, who: Map<string, string>): PostRow {
  return {
    id: p.id,
    text: p.text,
    link: p.link,
    imageUrl: p.imageUrl,
    status: p.status as PostStatus,
    campaignId: p.campaignId,
    scheduledAt: p.scheduledAt?.toISOString() ?? null,
    approvedBy: p.approvedById ? (who.get(p.approvedById) ?? null) : null,
    approvedAt: p.approvedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    targets: p.targets.map(
      (t): PostTargetRow => ({
        id: t.id,
        accountId: t.accountId,
        platform: t.platform as SocialPlatform,
        accountName: t.accountName,
        targetRef: t.targetRef,
        targetName: t.targetName,
        status: t.status as TargetStatus,
        remoteId: t.remoteId,
        remoteUrl: t.remoteUrl,
        error: t.error,
        publishedAt: t.publishedAt?.toISOString() ?? null,
        metrics: metricsOf(t.metrics),
        metricsAt: t.metricsAt?.toISOString() ?? null,
        metricsError: t.metricsError ?? null
      })
    ),
    problems: problemsOf(p)
  }
}

async function one(id: string): Promise<PostRow | null> {
  const p = (await getPrisma().socialPost.findUnique({ where: { id }, include })) as PostRec | null
  return p ? row(p, await names([p.approvedById])) : null
}

export async function listPosts(): Promise<PostRow[]> {
  const rows = (await getPrisma().socialPost.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include })) as PostRec[]
  const who = await names(rows.map((r) => r.approvedById))
  return rows.map((r) => row(r, who))
}

function httpsUrl(raw: unknown, what: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const s = String(raw ?? '').trim()
  if (!s) return { ok: true, value: null }
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' || u.username || u.password) return { ok: false, error: `The ${what} must start with https:// (and contain no password).` }
    return { ok: true, value: u.toString().slice(0, 2000) }
  } catch {
    return { ok: false, error: `The ${what} is not a valid web address.` }
  }
}

/** Creates or edits a post. Editing an approved post sends it back to draft: it must be approved again. */
export async function savePost(actor: Actor, raw: SavePostInput | undefined): Promise<PostResult> {
  const text = String(raw?.text ?? '').replace(/\r\n/g, '\n').trim()
  if (!text) return { ok: false, error: 'Write the post text.' }
  if (text.length > MAX_TEXT) return { ok: false, error: 'The text is too long.' }
  const link = httpsUrl(raw?.link, 'link')
  if (!link.ok) return link
  const image = httpsUrl(raw?.imageUrl, 'picture address')
  if (!image.ok) return image
  let scheduledAt: Date | null = null
  if (raw?.scheduledAt) {
    scheduledAt = new Date(String(raw.scheduledAt))
    if (Number.isNaN(scheduledAt.getTime())) return { ok: false, error: 'The time is not valid.' }
  }
  const targetsIn = Array.isArray(raw?.targets) ? raw.targets.slice(0, MAX_TARGETS + 1) : []
  if (targetsIn.length > MAX_TARGETS) return { ok: false, error: `At most ${MAX_TARGETS} accounts per post.` }
  const prisma = getPrisma()
  const accounts = await prisma.socialAccount.findMany({ where: { id: { in: targetsIn.map((t) => String(t?.accountId ?? '')) } } })
  const seen = new Set<string>()
  const targets: Array<{ accountId: string; platform: string; accountName: string; targetRef: string | null; targetName: string | null; status: string }> = []
  for (const t of targetsIn) {
    const a = accounts.find((x) => x.id === String(t?.accountId ?? ''))
    if (!a) return { ok: false, error: 'One of the chosen accounts no longer exists.' }
    if (a.platform === 'GOOGLE') return { ok: false, error: 'The Google account is connected only to read visitor numbers; it cannot post.' }
    const ref = String(t?.targetRef ?? '').trim()
    if (ref && !/^[\w.-]{1,100}$/.test(ref)) return { ok: false, error: 'A page or board choice is not valid.' }
    const key = `${a.id}|${ref}`
    if (seen.has(key)) continue
    seen.add(key)
    targets.push({ accountId: a.id, platform: a.platform, accountName: a.accountName, targetRef: ref || null, targetName: ref ? String(t?.targetName ?? '').slice(0, 120) || null : null, status: 'pending' })
  }
  const campaignId = String(raw?.campaignId ?? '') || null
  if (campaignId && !(await prisma.campaign.findUnique({ where: { id: campaignId } }))) return { ok: false, error: 'Campaign not found.' }
  const data = { text, link: link.value, imageUrl: image.value, scheduledAt, campaignId, status: 'draft', approvedById: null, approvedAt: null }
  let id = String(raw?.id ?? '')
  if (id) {
    const old = await prisma.socialPost.findUnique({ where: { id } })
    if (!old) return { ok: false, error: 'Post not found.' }
    if (!['draft', 'approved', 'missed', 'cancelled'].includes(old.status)) return { ok: false, error: 'This post was already (partly) published, so it cannot be changed. Make a new post instead.' }
    await prisma.$transaction([
      prisma.socialPostTarget.deleteMany({ where: { postId: id } }),
      prisma.socialPost.update({ where: { id }, data: { ...data, targets: { create: targets } } }),
      prisma.auditLog.create({ data: { actorId: actor.id, action: 'post.edited', targetType: 'SocialPost', targetId: id, details: { wasApproved: old.status === 'approved', targets: targets.length } } })
    ])
  } else {
    id = (await prisma.socialPost.create({ data: { ...data, createdById: actor.id, targets: { create: targets } } })).id
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'post.created', targetType: 'SocialPost', targetId: id, details: { targets: targets.length } } })
  }
  return { ok: true, post: (await one(id))! }
}

/** The administrator's approval of exactly this content and these accounts. */
export async function approvePost(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<PostResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm the approval first.' }
  const prisma = getPrisma()
  const p = (await prisma.socialPost.findUnique({ where: { id: String(req?.id ?? '') }, include })) as PostRec | null
  if (!p) return { ok: false, error: 'Post not found.' }
  if (p.status !== 'draft' && p.status !== 'missed') return { ok: false, error: p.status === 'approved' ? 'Already approved.' : 'Only drafts can be approved.' }
  const problems = problemsOf(p)
  if (problems.length) return { ok: false, error: 'Fix these first:', problems }
  if (p.scheduledAt && p.scheduledAt.getTime() < Date.now() - 60000) return { ok: false, error: 'The planned time has passed. Choose a new time or remove it, then approve.' }
  const n = await prisma.socialPost.updateMany({ where: { id: p.id, status: p.status, updatedAt: p.updatedAt }, data: { status: 'approved', approvedById: actor.id, approvedAt: new Date() } })
  if (n.count !== 1) return { ok: false, error: 'The post changed meanwhile; look at it again.' }
  await prisma.socialPostTarget.updateMany({ where: { postId: p.id, platform: { in: Object.entries(POST_SUPPORT).filter(([, s]) => s.mode === 'copy').map(([k]) => k) } }, data: { status: 'copy' } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'post.approved', targetType: 'SocialPost', targetId: p.id, details: { scheduledAt: p.scheduledAt?.toISOString() ?? null, targets: p.targets.map((t) => `${t.platform}:${t.accountName}`) } } })
  return { ok: true, post: (await one(p.id))! }
}

// ---------- publishing ----------

async function publishOne(t: TargetRec, post: PostRec): Promise<{ remoteId: string | null; remoteUrl: string | null }> {
  const tk = await accountToken(t.accountId ?? '')
  if ('error' in tk) throw new Error(tk.error)
  const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` })
  const withLink = post.link ? `${post.text}\n${post.link}` : post.text
  const form = (o: Record<string, string | null | undefined>): URLSearchParams => new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1]))
  const json = (o: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(o), headers: { 'Content-Type': 'application/json' } })
  switch (tk.platform) {
    case 'FACEBOOK': {
      let pageId = 'me'
      let token = tk.token
      if (t.targetRef) {
        const pages = await socialRequest(`${G}/me/accounts?fields=id,name,access_token&limit=100`, { headers: bearer(tk.token) })
        const page = (Array.isArray(pages?.data) ? pages.data : []).find((x: any) => String(x.id) === t.targetRef)
        if (!page?.access_token) throw new Error('This account can no longer post to that Page.')
        pageId = t.targetRef
        token = page.access_token
      }
      const r = await socialRequest(`${G}/${pageId}/feed`, { method: 'POST', body: form({ message: post.text, link: post.link }), headers: bearer(token) })
      return { remoteId: r?.id ? String(r.id) : null, remoteUrl: r?.id ? `https://www.facebook.com/${r.id}` : null }
    }
    case 'X': {
      const r = await socialRequest('https://api.x.com/2/tweets', { ...json({ text: withLink }), headers: { 'Content-Type': 'application/json', ...bearer(tk.token) } })
      const id = r?.data?.id ? String(r.data.id) : null
      return { remoteId: id, remoteUrl: id ? `https://x.com/i/web/status/${id}` : null }
    }
    case 'LINKEDIN': {
      let id: string | null = null
      await socialRequest(
        'https://api.linkedin.com/rest/posts',
        {
          method: 'POST',
          body: JSON.stringify({ author: `urn:li:person:${tk.remoteId}`, commentary: withLink, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false }),
          headers: { 'Content-Type': 'application/json', 'LinkedIn-Version': '202501', 'X-Restli-Protocol-Version': '2.0.0', ...bearer(tk.token) }
        },
        (h) => (id = h.get('x-restli-id'))
      )
      return { remoteId: id, remoteUrl: id ? `https://www.linkedin.com/feed/update/${id}` : null }
    }
    case 'THREADS': {
      const base = `https://graph.threads.net/v1.0/${encodeURIComponent(tk.remoteId)}`
      const c = await socialRequest(`${base}/threads`, { method: 'POST', body: form({ media_type: post.imageUrl ? 'IMAGE' : 'TEXT', text: withLink, image_url: post.imageUrl }), headers: bearer(tk.token) })
      if (!c?.id) throw new Error('Threads did not prepare the post.')
      const r = await socialRequest(`${base}/threads_publish`, { method: 'POST', body: form({ creation_id: String(c.id) }), headers: bearer(tk.token) })
      return { remoteId: r?.id ? String(r.id) : null, remoteUrl: null }
    }
    case 'INSTAGRAM': {
      const base = `https://graph.instagram.com/v21.0/${encodeURIComponent(tk.remoteId)}`
      const c = await socialRequest(`${base}/media`, { method: 'POST', body: form({ image_url: post.imageUrl, caption: withLink }), headers: bearer(tk.token) })
      if (!c?.id) throw new Error('Instagram did not prepare the post.')
      const r = await socialRequest(`${base}/media_publish`, { method: 'POST', body: form({ creation_id: String(c.id) }), headers: bearer(tk.token) })
      return { remoteId: r?.id ? String(r.id) : null, remoteUrl: null }
    }
    case 'PINTEREST': {
      const r = await socialRequest('https://api.pinterest.com/v5/pins', { ...json({ board_id: t.targetRef, description: post.text, ...(post.link ? { link: post.link } : {}), media_source: { source_type: 'image_url', url: post.imageUrl } }), headers: { 'Content-Type': 'application/json', ...bearer(tk.token) } })
      const id = r?.id ? String(r.id) : null
      return { remoteId: id, remoteUrl: id ? `https://www.pinterest.com/pin/${id}/` : null }
    }
    default:
      throw new Error('DDCC cannot publish to this platform; copy the text instead.')
  }
}

/** Publishes the targets that are not done yet. The post must already be claimed ('publishing'). */
async function publishClaimed(postId: string, actorId: string | null): Promise<void> {
  const prisma = getPrisma()
  const post = (await prisma.socialPost.findUnique({ where: { id: postId }, include })) as PostRec
  for (const t of post.targets) {
    if (t.status !== 'pending' && t.status !== 'failed') continue
    if (POST_SUPPORT[t.platform as SocialPlatform].mode === 'copy') {
      await prisma.socialPostTarget.update({ where: { id: t.id }, data: { status: 'copy' } })
      continue
    }
    try {
      const r = await publishOne(t, post)
      await prisma.socialPostTarget.update({ where: { id: t.id }, data: { status: 'published', remoteId: r.remoteId, remoteUrl: r.remoteUrl, error: null, publishedAt: new Date() } })
    } catch (e) {
      await prisma.socialPostTarget.update({ where: { id: t.id }, data: { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 500) } })
    }
  }
  const after = await prisma.socialPostTarget.findMany({ where: { postId } })
  const direct = after.filter((t) => POST_SUPPORT[t.platform as SocialPlatform].mode === 'direct')
  const ok = direct.filter((t) => t.status === 'published').length
  const status: PostStatus = direct.length === 0 || ok === direct.length ? 'done' : ok > 0 ? 'partly' : 'failed'
  await prisma.socialPost.update({ where: { id: postId }, data: { status } })
  await prisma.auditLog.create({ data: { actorId, action: 'post.published', targetType: 'SocialPost', targetId: postId, details: { status, published: ok, failed: direct.length - ok } } })
}

async function claim(id: string, from: PostStatus[]): Promise<boolean> {
  return (await getPrisma().socialPost.updateMany({ where: { id, status: { in: from } }, data: { status: 'publishing' } })).count === 1
}

/** "Publish now" for an approved post (also before its planned time). */
export async function publishPostNow(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<PostResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm publishing first.' }
  const id = String(req?.id ?? '')
  const p = await getPrisma().socialPost.findUnique({ where: { id } })
  if (!p) return { ok: false, error: 'Post not found.' }
  if (p.status !== 'approved' || !p.approvedAt) return { ok: false, error: 'Only approved posts can be published. Approve it first.' }
  if (!(await claim(id, ['approved']))) return { ok: false, error: 'The post is already being published.' }
  await publishClaimed(id, actor.id)
  return { ok: true, post: (await one(id))! }
}

/** Tries again only the accounts that failed; published ones are never posted twice. */
export async function retryPost(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<PostResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const id = String(req?.id ?? '')
  if (!(await claim(id, ['partly', 'failed']))) return { ok: false, error: 'Only posts that failed (partly) can be retried.' }
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'post.retried', targetType: 'SocialPost', targetId: id } })
  await publishClaimed(id, actor.id)
  return { ok: true, post: (await one(id))! }
}

export async function cancelPost(actor: Actor, req: { id?: unknown } | undefined): Promise<PostResult> {
  const id = String(req?.id ?? '')
  const n = await getPrisma().socialPost.updateMany({ where: { id, status: { in: ['draft', 'approved', 'missed'] } }, data: { status: 'cancelled', approvedAt: null, approvedById: null } })
  if (n.count !== 1) return { ok: false, error: 'Only posts that are not published can be cancelled.' }
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'post.cancelled', targetType: 'SocialPost', targetId: id } })
  return { ok: true, post: (await one(id))! }
}

export async function deletePost(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm deleting first.' }
  const prisma = getPrisma()
  const p = await prisma.socialPost.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!p) return { ok: false, error: 'Post not found.' }
  if (p.status !== 'draft' && p.status !== 'cancelled') return { ok: false, error: 'Only drafts and cancelled posts can be deleted; published ones stay as a record.' }
  await prisma.$transaction([prisma.socialPost.delete({ where: { id: p.id } }), prisma.auditLog.create({ data: { actorId: actor.id, action: 'post.deleted', targetType: 'SocialPost', targetId: p.id } })])
  return { ok: true }
}

/** For "copy" platforms: you posted it yourself. */
export async function markPostedByYou(actor: Actor, req: { targetId?: unknown } | undefined): Promise<PostResult> {
  const prisma = getPrisma()
  const t = await prisma.socialPostTarget.findUnique({ where: { id: String(req?.targetId ?? '') } })
  if (!t || t.status !== 'copy') return { ok: false, error: 'Only prepared (copy) items can be marked.' }
  await prisma.socialPostTarget.update({ where: { id: t.id }, data: { status: 'posted-by-you', publishedAt: new Date() } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'post.markedPosted', targetType: 'SocialPost', targetId: t.postId, details: { platform: t.platform } } })
  return { ok: true, post: (await one(t.postId))! }
}

/** Approved posts whose time has come. Too late (DDCC was closed) → 'missed', waiting for you. */
export async function runDuePosts(now = new Date()): Promise<number> {
  const prisma = getPrisma()
  const due = await prisma.socialPost.findMany({ where: { status: 'approved', scheduledAt: { lte: now } }, select: { id: true, scheduledAt: true, approvedById: true } })
  let published = 0
  for (const p of due) {
    if (now.getTime() - p.scheduledAt!.getTime() > POST_LATE_LIMIT_HOURS * 3600000) {
      const n = await prisma.socialPost.updateMany({ where: { id: p.id, status: 'approved' }, data: { status: 'missed', approvedAt: null, approvedById: null } })
      if (n.count) await prisma.auditLog.create({ data: { actorId: null, action: 'post.missed', targetType: 'SocialPost', targetId: p.id } })
      continue
    }
    if (!(await claim(p.id, ['approved']))) continue
    await publishClaimed(p.id, p.approvedById)
    published++
  }
  return published
}

let timer: NodeJS.Timeout | null = null
let running = false
/** Checks every minute while DDCC runs. Nothing is published while DDCC is closed. */
export function startPostScheduler(): void {
  if (timer || process.env['DDCC_SMOKE_TEST'] === '1') return
  timer = setInterval(() => {
    if (running || getDbStatus().state !== 'running') return
    running = true
    void runDuePosts()
      .catch(() => undefined)
      .finally(() => (running = false))
  }, 60000)
}

/** A stuck 'publishing' post after a crash goes to 'failed' so you can retry the accounts that did not get it. */
export async function recoverInterruptedPosts(): Promise<void> {
  const prisma = getPrisma()
  const stuck = await prisma.socialPost.findMany({ where: { status: 'publishing' }, select: { id: true } })
  for (const p of stuck) {
    await prisma.socialPostTarget.updateMany({ where: { postId: p.id, status: 'pending' }, data: { status: 'failed', error: 'DDCC stopped while publishing; check the platform before retrying.' } })
    await prisma.socialPost.update({ where: { id: p.id }, data: { status: 'partly' } })
  }
}

// ---------- choices for the post form ----------

export async function facebookPages(req: { accountId?: unknown } | undefined): Promise<Array<{ id: string; name: string }> | { error: string }> {
  const tk = await accountToken(String(req?.accountId ?? ''))
  if ('error' in tk) return tk
  if (tk.platform !== 'FACEBOOK') return { error: 'Not a Facebook account.' }
  try {
    const r = await socialRequest(`${G}/me/accounts?fields=id,name&limit=100`, { headers: { Authorization: `Bearer ${tk.token}` } })
    return (Array.isArray(r?.data) ? r.data : []).map((x: any) => ({ id: String(x.id), name: String(x.name ?? x.id) }))
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

export async function pinterestBoards(req: { accountId?: unknown } | undefined): Promise<Array<{ id: string; name: string }> | { error: string }> {
  const tk = await accountToken(String(req?.accountId ?? ''))
  if ('error' in tk) return tk
  if (tk.platform !== 'PINTEREST') return { error: 'Not a Pinterest account.' }
  try {
    const r = await socialRequest('https://api.pinterest.com/v5/boards?page_size=100', { headers: { Authorization: `Bearer ${tk.token}` } })
    return (Array.isArray(r?.items) ? r.items : []).map((x: any) => ({ id: String(x.id), name: String(x.name ?? x.id) }))
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}
