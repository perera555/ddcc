import { safeStorage, shell } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { ActionResult } from '../../shared/ipc'
import { platformInfo, SOCIAL_MAX_PER_PLATFORM, SOCIAL_PLATFORMS, SOCIAL_REDIRECT_PORT, SOCIAL_REDIRECT_URI, type SignInStatus, type SocialAccountResult, type SocialAccountRow, type SocialAppRow, type SocialPlatform } from '../../shared/social'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { secureStorageReady, secureStorageName, secureStorageHelp } from '../core/secure-storage'

/**
 * Phase 18 step 2: social media accounts.
 * - Connected only through the platform's official sign-in page (opened in your normal browser) or an access token
 *   you created with the platform's official developer tools. DDCC never asks for or stores social media passwords.
 * - Every account is checked with a read-only "who is this" request before it is saved.
 * - Tokens and client secrets are encrypted with Windows DPAPI (safeStorage), never sent to the interface or logged.
 * - At most SOCIAL_MAX_PER_PLATFORM accounts per platform (checked here, in the backend).
 * Nothing here posts anything: publishing comes later, and only after approval.
 */

const isPlatform = (p: unknown): p is SocialPlatform => SOCIAL_PLATFORMS.some((x) => x.key === p)
const label = (p: SocialPlatform): string => platformInfo(p).label

// ---------- endpoints (official APIs) ----------

interface Who {
  id: string
  name: string
}
interface OAuth {
  authorize: string
  token: string
  scopes: string
  pkce: boolean
  /** How the client secret is sent to the token address. */
  auth: 'body' | 'basic' | 'basic-if-secret'
  tokenMethod?: 'GET'
  extra?: Record<string, string>
}
interface Endpoints {
  whoami: (extra: string | null) => string
  parse: (j: any) => Who | null
  oauth?: OAuth
}

const G = 'https://graph.facebook.com/v21.0'
const ENDPOINTS: Record<SocialPlatform, Endpoints> = {
  FACEBOOK: {
    whoami: () => `${G}/me?fields=id,name`,
    parse: (j) => (j?.id ? { id: String(j.id), name: String(j.name ?? j.id) } : null),
    oauth: { authorize: 'https://www.facebook.com/v21.0/dialog/oauth', token: `${G}/oauth/access_token`, scopes: 'pages_show_list,pages_manage_posts,pages_read_engagement', pkce: true, auth: 'body', tokenMethod: 'GET' }
  },
  INSTAGRAM: {
    whoami: () => 'https://graph.instagram.com/v21.0/me?fields=user_id,username',
    parse: (j) => (j?.user_id || j?.id ? { id: String(j.user_id ?? j.id), name: String(j.username ?? j.user_id ?? j.id) } : null)
  },
  THREADS: {
    whoami: () => 'https://graph.threads.net/v1.0/me?fields=id,username',
    parse: (j) => (j?.id ? { id: String(j.id), name: String(j.username ?? j.id) } : null)
  },
  WHATSAPP: {
    whoami: (extra) => `${G}/${encodeURIComponent(extra ?? '')}?fields=id,display_phone_number,verified_name`,
    parse: (j) => (j?.id ? { id: String(j.id), name: [j.verified_name, j.display_phone_number].filter(Boolean).join(' ') || String(j.id) } : null)
  },
  LINKEDIN: {
    whoami: () => 'https://api.linkedin.com/v2/userinfo',
    parse: (j) => (j?.sub ? { id: String(j.sub), name: String(j.name ?? j.sub) } : null),
    oauth: { authorize: 'https://www.linkedin.com/oauth/v2/authorization', token: 'https://www.linkedin.com/oauth/v2/accessToken', scopes: 'openid profile w_member_social', pkce: false, auth: 'body' }
  },
  YOUTUBE: {
    whoami: () => 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
    parse: (j) => {
      const c = Array.isArray(j?.items) ? j.items[0] : null
      return c?.id ? { id: String(c.id), name: String(c.snippet?.title ?? c.id) } : null
    },
    oauth: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scopes: 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload', pkce: true, auth: 'body', extra: { access_type: 'offline', prompt: 'consent' } }
  },
  X: {
    whoami: () => 'https://api.x.com/2/users/me',
    parse: (j) => (j?.data?.id ? { id: String(j.data.id), name: `@${j.data.username ?? j.data.id}` } : null),
    oauth: { authorize: 'https://x.com/i/oauth2/authorize', token: 'https://api.x.com/2/oauth2/token', scopes: 'tweet.read tweet.write users.read offline.access', pkce: true, auth: 'basic-if-secret' }
  },
  TIKTOK: {
    whoami: () => 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
    parse: (j) => (j?.data?.user?.open_id ? { id: String(j.data.user.open_id), name: String(j.data.user.display_name ?? j.data.user.open_id) } : null)
  },
  GOOGLE: {
    whoami: () => 'https://openidconnect.googleapis.com/v1/userinfo',
    parse: (j) => (j?.sub ? { id: String(j.sub), name: String(j.email ?? j.name ?? j.sub) } : null),
    oauth: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scopes: 'openid email https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly', pkce: true, auth: 'body', extra: { access_type: 'offline', prompt: 'consent' } }
  },
  PINTEREST: {
    whoami: () => 'https://api.pinterest.com/v5/user_account',
    parse: (j) => (j?.username || j?.id ? { id: String(j.id ?? j.username), name: String(j.username ?? j.id) } : null),
    oauth: { authorize: 'https://www.pinterest.com/oauth/', token: 'https://api.pinterest.com/v5/oauth/token', scopes: 'user_accounts:read,boards:read,pins:read,pins:write', pkce: false, auth: 'basic' }
  }
}

let testBase: string | null = null
/** Smoke tests only: send every platform request to a local stand-in server (same paths). */
export function setSocialTestBase(base: string | null): void {
  if (process.env['DDCC_SMOKE_TEST'] === '1') testBase = base
}
const at = (real: string): string => {
  if (!testBase) return real
  const u = new URL(real)
  return `${testBase}/${u.hostname}${u.pathname}${u.search}`
}

async function request(url: string, init: RequestInit = {}, onHeaders?: (h: Headers) => void): Promise<any> {
  let res: Response
  try {
    res = await fetch(at(url), { ...init, redirect: 'error', signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json', 'User-Agent': 'DDCC-Social/0.1', ...(init.headers ?? {}) } })
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'no answer within 20 seconds' : e.message) : String(e)
    throw new Error(`Could not reach ${new URL(url).host} (${msg}).`)
  }
  onHeaders?.(res.headers)
  let body: any = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (res.status === 401 || res.status === 403) throw new Error('The platform refused the token: it is wrong, expired, revoked or missing a permission.')
  if (res.status === 429) throw new Error('The platform says too many requests; try again later.')
  if (!res.ok) {
    const m = body?.error?.message ?? body?.error_description ?? body?.message ?? (typeof body?.error === 'string' ? body.error : null)
    throw new Error(`The platform answered ${res.status}${m ? `: ${String(m).slice(0, 200)}` : ''}.`)
  }
  if (body?.error && typeof body.error === 'object' && body.error.code && body.error.code !== 'ok') throw new Error(`The platform said: ${String(body.error.message ?? body.error.code).slice(0, 200)}`)
  return body
}

async function whoami(p: SocialPlatform, token: string, extra: string | null): Promise<Who> {
  const e = ENDPOINTS[p]
  const j = await request(e.whoami(extra), { headers: { Authorization: `Bearer ${token}` } })
  const who = e.parse(j)
  if (!who) throw new Error(p === 'YOUTUBE' ? 'This Google account has no YouTube channel.' : 'The platform did not say which account the token belongs to.')
  return { id: who.id.slice(0, 120), name: who.name.slice(0, 120) }
}

// ---------- secrets ----------

interface TokenSet {
  a: string
  r?: string
}
const enc = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array(safeStorage.encryptString(s))
function dec(v: Uint8Array): string | null {
  try {
    return safeStorage.decryptString(Buffer.from(v))
  } catch {
    return null
  }
}
function tokensOf(v: Uint8Array): TokenSet | null {
  const s = dec(v)
  if (!s) return null
  try {
    const t = JSON.parse(s) as TokenSet
    return typeof t.a === 'string' ? t : null
  } catch {
    return null
  }
}
function cleanToken(t: unknown): string | null {
  const s = String(t ?? '').trim()
  if (s.length < 16 || s.length > 4000 || !/^[\x21-\x7e]+$/.test(s)) return null
  return s
}

// ---------- developer apps ----------

export async function listSocialApps(): Promise<SocialAppRow[]> {
  const rows = await getPrisma().socialApp.findMany({ orderBy: { platform: 'asc' } })
  return rows.map((r) => ({ platform: r.platform as SocialPlatform, clientId: r.clientId, hasSecret: !!r.secretId, updatedAt: r.updatedAt.toISOString() }))
}

/** Saves your developer app's client ID (and client secret, encrypted) for browser sign-in. */
export async function saveSocialApp(actor: Actor, req: { platform?: unknown; clientId?: unknown; clientSecret?: unknown } | undefined): Promise<ActionResult> {
  if (!isPlatform(req?.platform) || !ENDPOINTS[req.platform].oauth) return { ok: false, error: 'Sign-in from DDCC is not available for that platform; paste a token instead.' }
  const platform = req.platform
  const clientId = String(req.clientId ?? '').trim()
  if (!/^[\x21-\x7e]{4,200}$/.test(clientId)) return { ok: false, error: 'Enter the client ID (app ID) from your developer app.' }
  const secretRaw = String(req.clientSecret ?? '').trim()
  if (secretRaw && !/^[\x21-\x7e]{8,400}$/.test(secretRaw)) return { ok: false, error: 'The client secret looks wrong (no spaces).' }
  if (secretRaw && !secureStorageReady()) return { ok: false, error: `${secureStorageName()} is not available, so DDCC will not store the secret.${secureStorageHelp()}` }
  const prisma = getPrisma()
  await prisma.$transaction(async (tx) => {
    const old = await tx.socialApp.findUnique({ where: { platform } })
    let secretId = old?.secretId ?? null
    if (secretRaw) {
      if (secretId) await tx.secret.update({ where: { id: secretId }, data: { encryptedValue: enc(secretRaw) } })
      else secretId = (await tx.secret.create({ data: { scope: 'social-app', name: platform.toLowerCase(), encryptedValue: enc(secretRaw) } })).id
    }
    await tx.socialApp.upsert({ where: { platform }, create: { platform, clientId, secretId }, update: { clientId, secretId } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'social.appSaved', targetType: 'SocialApp', targetId: platform, details: { platform, secretChanged: !!secretRaw } } })
  })
  return { ok: true }
}

export async function removeSocialApp(actor: Actor, req: { platform?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  if (!isPlatform(req?.platform)) return { ok: false, error: 'Unknown platform.' }
  const prisma = getPrisma()
  const app = await prisma.socialApp.findUnique({ where: { platform: req.platform } })
  if (!app) return { ok: false, error: 'No app saved for that platform.' }
  await prisma.$transaction(async (tx) => {
    await tx.socialApp.delete({ where: { id: app.id } })
    if (app.secretId) await tx.secret.delete({ where: { id: app.secretId } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'social.appRemoved', targetType: 'SocialApp', targetId: app.platform, details: { platform: app.platform } } })
  })
  return { ok: true }
}

async function appCredentials(p: SocialPlatform): Promise<{ clientId: string; secret: string | null } | { error: string }> {
  const app = await getPrisma().socialApp.findUnique({ where: { platform: p }, include: { secret: true } })
  if (!app) return { error: `Save your ${label(p)} developer app (client ID) first.` }
  const secret = app.secret ? dec(app.secret.encryptedValue) : null
  if (app.secret && !secret) return { error: 'The client secret was saved on another computer; enter it again here.' }
  return { clientId: app.clientId, secret }
}

// ---------- accounts ----------

type Rec = { id: string; platform: string; label: string; accountId: string; accountName: string; method: string; extraRef: string | null; tokenHint: string; expiresAt: Date | null; lastCheckedAt: Date | null; lastError: string | null; createdAt: Date; secret: { encryptedValue: Uint8Array } }
const include = { secret: { select: { encryptedValue: true } } } as const

function row(r: Rec): SocialAccountRow {
  const t = tokensOf(r.secret.encryptedValue)
  return {
    id: r.id,
    platform: r.platform as SocialPlatform,
    label: r.label,
    accountId: r.accountId,
    accountName: r.accountName,
    method: r.method === 'signin' ? 'signin' : 'token',
    extraRef: r.extraRef,
    tokenHint: r.tokenHint,
    expiresAt: r.expiresAt?.toISOString() ?? null,
    canRefresh: !!t?.r,
    usableHere: t !== null,
    lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
    lastError: r.lastError,
    createdAt: r.createdAt.toISOString()
  }
}

export async function listSocialAccounts(): Promise<SocialAccountRow[]> {
  const rows = await getPrisma().socialAccount.findMany({ orderBy: [{ platform: 'asc' }, { label: 'asc' }], include })
  return rows.map((r) => row(r as Rec))
}

/** Saves a checked account. The same account again replaces its token; a new one must fit under the limit. */
async function saveAccount(actor: Actor, p: SocialPlatform, who: Who, tokens: TokenSet, method: 'signin' | 'token', extraRef: string | null, wantLabel: string, expiresIn: number | null): Promise<SocialAccountResult> {
  const prisma = getPrisma()
  const expiresAt = expiresIn && expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.socialAccount.findUnique({ where: { platform_accountId: { platform: p, accountId: who.id } } })
    if (existing) {
      await tx.secret.update({ where: { id: existing.secretId }, data: { encryptedValue: enc(JSON.stringify(tokens)) } })
      const u = await tx.socialAccount.update({ where: { id: existing.id }, data: { accountName: who.name, method, extraRef, tokenHint: `…${tokens.a.slice(-4)}`, expiresAt, lastCheckedAt: new Date(), lastError: null }, include })
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'social.reconnected', targetType: 'SocialAccount', targetId: u.id, details: { platform: p, account: who.name } } })
      return u
    }
    if ((await tx.socialAccount.count({ where: { platform: p } })) >= SOCIAL_MAX_PER_PLATFORM) return null
    const secret = await tx.secret.create({ data: { scope: 'social', name: `${p.toLowerCase()}:${randomBytes(6).toString('hex')}`, encryptedValue: enc(JSON.stringify(tokens)) } })
    const c = await tx.socialAccount.create({
      data: { platform: p, label: (wantLabel || `${label(p)} – ${who.name}`).slice(0, 60), accountId: who.id, accountName: who.name, method, extraRef, tokenHint: `…${tokens.a.slice(-4)}`, secretId: secret.id, expiresAt, lastCheckedAt: new Date(), createdById: actor.id },
      include
    })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'social.connected', targetType: 'SocialAccount', targetId: c.id, details: { platform: p, account: who.name, method } } })
    return c
  })
  if (!result) return { ok: false, error: `You already have ${SOCIAL_MAX_PER_PLATFORM} ${label(p)} accounts, the most DDCC allows. Remove one first.` }
  return { ok: true, account: row(result as Rec) }
}

/** Adds an account from an access token created with the platform's official tools. */
export async function addSocialToken(actor: Actor, req: { platform?: unknown; token?: unknown; label?: unknown; extraRef?: unknown } | undefined): Promise<SocialAccountResult> {
  if (!isPlatform(req?.platform)) return { ok: false, error: 'Choose a platform.' }
  const p = req.platform
  const token = cleanToken(req.token)
  if (!token) return { ok: false, error: 'Paste the whole access token (no spaces).' }
  let extraRef: string | null = null
  if (platformInfo(p).extraRef) {
    extraRef = String(req.extraRef ?? '').trim()
    if (!/^\d{5,30}$/.test(extraRef)) return { ok: false, error: `Enter the ${platformInfo(p).extraRef} (numbers only).` }
  }
  if (!secureStorageReady()) return { ok: false, error: `${secureStorageName()} is not available, so DDCC will not store the token.${secureStorageHelp()}` }
  let who: Who
  try {
    who = await whoami(p, token, extraRef)
  } catch (e) {
    return { ok: false, error: `${label(p)}: ${e instanceof Error ? e.message : String(e)} Nothing was saved.` }
  }
  return saveAccount(actor, p, who, { a: token }, 'token', extraRef, String(req.label ?? '').trim(), null)
}

// ---------- browser sign-in (OAuth 2.0 authorisation code, PKCE where the platform supports it) ----------

interface Job {
  status: SignInStatus
  server: Server | null
  timer: NodeJS.Timeout | null
}
const jobs = new Map<string, Job>()
let activeJob: string | null = null

function finishJob(id: string, status: Partial<SignInStatus>): void {
  const j = jobs.get(id)
  if (!j) return
  j.status = { ...j.status, ...status }
  if (j.timer) clearTimeout(j.timer)
  j.server?.close()
  j.server = null
  if (activeJob === id) activeJob = null
}

const page = (title: string, text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:sans-serif;background:#0f172a;color:#e2e8f0;padding:3em"><h2>${title}</h2><p>${text}</p></body>`

async function exchange(p: SocialPlatform, o: OAuth, creds: { clientId: string; secret: string | null }, code: string, verifier: string): Promise<{ tokens: TokenSet; expiresIn: number | null }> {
  const params: Record<string, string> = { grant_type: 'authorization_code', code, redirect_uri: SOCIAL_REDIRECT_URI }
  if (o.pkce) params['code_verifier'] = verifier
  const headers: Record<string, string> = {}
  const basic = o.auth === 'basic' || (o.auth === 'basic-if-secret' && creds.secret)
  if (basic) headers['Authorization'] = `Basic ${Buffer.from(`${creds.clientId}:${creds.secret ?? ''}`).toString('base64')}`
  else {
    params['client_id'] = creds.clientId
    if (creds.secret) params['client_secret'] = creds.secret
  }
  const body = new URLSearchParams(params)
  const j =
    o.tokenMethod === 'GET'
      ? await request(`${o.token}?${body}`, { headers })
      : await request(o.token, { method: 'POST', body, headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' } })
  if (typeof j?.access_token !== 'string' || !j.access_token) throw new Error(`${label(p)} did not return an access token.`)
  return { tokens: { a: j.access_token, ...(typeof j.refresh_token === 'string' ? { r: j.refresh_token } : {}) }, expiresIn: typeof j.expires_in === 'number' ? j.expires_in : null }
}

/** Opens the platform's own sign-in page in your browser; DDCC waits on this computer for the answer (5 minutes). */
export async function startSocialSignIn(actor: Actor, req: { platform?: unknown; label?: unknown } | undefined): Promise<{ ok: true; jobId: string } | { ok: false; error: string }> {
  if (!isPlatform(req?.platform)) return { ok: false, error: 'Choose a platform.' }
  const p = req.platform
  const o = ENDPOINTS[p].oauth
  if (!o) return { ok: false, error: `${label(p)} sign-in needs an https web address, which DDCC on your computer does not have. Paste a token from ${label(p)}'s developer tools instead.` }
  const creds = await appCredentials(p)
  if ('error' in creds) return { ok: false, error: creds.error }
  if (!secureStorageReady()) return { ok: false, error: `${secureStorageName()} is not available, so DDCC will not store tokens.${secureStorageHelp()}` }
  if (activeJob) finishJob(activeJob, { state: 'failed', error: 'A newer sign-in was started.' })
  const jobId = randomBytes(12).toString('hex')
  const state = randomBytes(16).toString('hex')
  const verifier = randomBytes(32).toString('base64url')
  const wantLabel = String(req.label ?? '').trim()
  const job: Job = { status: { state: 'waiting', platform: p }, server: null, timer: null }
  jobs.set(jobId, job)
  activeJob = jobId

  const server = createServer((rq, rs) => {
    const u = new URL(rq.url ?? '/', SOCIAL_REDIRECT_URI)
    if (u.pathname !== '/callback') {
      rs.writeHead(404).end()
      return
    }
    const answer = (ok: boolean, text: string): void => {
      rs.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' })
      rs.end(page(ok ? 'Signed in' : 'Sign-in not completed', text))
    }
    if (u.searchParams.get('state') !== state) return answer(false, 'This answer does not belong to the sign-in DDCC started. Nothing was saved.')
    const code = u.searchParams.get('code')
    if (!code) {
      const why = u.searchParams.get('error_description') ?? u.searchParams.get('error') ?? 'no code returned'
      answer(false, 'You can close this window.')
      return finishJob(jobId, { state: 'failed', error: `${label(p)} did not sign you in (${why.slice(0, 150)}).` })
    }
    answer(true, 'You can close this window and go back to DDCC.')
    server.close()
    void (async () => {
      try {
        const { tokens, expiresIn } = await exchange(p, o, creds, code, verifier)
        const who = await whoami(p, tokens.a, null)
        const r = await saveAccount(actor, p, who, tokens, 'signin', null, wantLabel, expiresIn)
        finishJob(jobId, r.ok ? { state: 'done', account: r.account } : { state: 'failed', error: r.error })
      } catch (e) {
        finishJob(jobId, { state: 'failed', error: `${label(p)}: ${e instanceof Error ? e.message : String(e)} Nothing was saved.` })
      }
    })()
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(SOCIAL_REDIRECT_PORT, '127.0.0.1', () => resolve())
    })
  } catch {
    finishJob(jobId, { state: 'failed', error: 'busy' })
    return { ok: false, error: `Port ${SOCIAL_REDIRECT_PORT} on this computer is in use by another program, so DDCC cannot receive the sign-in answer. Close that program and try again.` }
  }
  job.server = server
  job.timer = setTimeout(() => finishJob(jobId, { state: 'failed', error: 'No answer from the sign-in page within 5 minutes.' }), 5 * 60000)

  const q = new URLSearchParams({ response_type: 'code', client_id: creds.clientId, redirect_uri: SOCIAL_REDIRECT_URI, scope: o.scopes, state, ...(o.extra ?? {}) })
  if (o.pkce) {
    q.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'))
    q.set('code_challenge_method', 'S256')
  }
  const url = `${at(o.authorize)}?${q}`
  if (process.env['DDCC_SMOKE_TEST'] === '1' && testBase) {
    // Tests: the stand-in sign-in page answers at once by redirecting back to DDCC.
    void fetch(url, { redirect: 'follow' }).catch(() => undefined)
  } else {
    await shell.openExternal(url)
  }
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'social.signInStarted', targetType: 'SocialApp', targetId: p, details: { platform: p } } })
  return { ok: true, jobId }
}

export function socialSignInStatus(req: { jobId?: unknown } | undefined): SignInStatus | null {
  return jobs.get(String(req?.jobId ?? ''))?.status ?? null
}

// ---------- for publishing (main process only) ----------

/** Same request rules as everything else here (fixed official hosts, 20 s limit, no redirects). */
export const socialRequest = request

/** A usable access token for an account, renewed first when it has expired and the platform allows it. */
export async function accountToken(id: string): Promise<{ token: string; platform: SocialPlatform; remoteId: string; extraRef: string | null } | { error: string }> {
  const prisma = getPrisma()
  const r = await prisma.socialAccount.findUnique({ where: { id }, include })
  if (!r) return { error: 'The account was removed from DDCC.' }
  const p = r.platform as SocialPlatform
  let t = tokensOf(r.secret.encryptedValue)
  if (!t) return { error: 'The token was saved on another computer; connect the account again here.' }
  if (r.expiresAt && r.expiresAt.getTime() < Date.now() + 60000) {
    if (!t.r) return { error: `The ${label(p)} sign-in expired; sign in again.` }
    try {
      const n = await refresh(p, t.r)
      t = n.tokens
      await prisma.$transaction([
        prisma.secret.update({ where: { id: r.secretId }, data: { encryptedValue: enc(JSON.stringify(t)) } }),
        prisma.socialAccount.update({ where: { id: r.id }, data: { tokenHint: `…${t.a.slice(-4)}`, expiresAt: n.expiresIn ? new Date(Date.now() + n.expiresIn * 1000) : null } })
      ])
    } catch (e) {
      return { error: `Could not renew the ${label(p)} sign-in: ${e instanceof Error ? e.message : String(e)}` }
    }
  }
  return { token: t.a, platform: p, remoteId: r.accountId, extraRef: r.extraRef }
}

// ---------- check, refresh, remove ----------

async function refresh(p: SocialPlatform, refreshToken: string): Promise<{ tokens: TokenSet; expiresIn: number | null }> {
  const o = ENDPOINTS[p].oauth
  if (!o || o.tokenMethod === 'GET') throw new Error('This platform does not renew tokens this way; sign in again.')
  const creds = await appCredentials(p)
  if ('error' in creds) throw new Error(creds.error)
  const params: Record<string, string> = { grant_type: 'refresh_token', refresh_token: refreshToken }
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (o.auth === 'basic' || (o.auth === 'basic-if-secret' && creds.secret)) headers['Authorization'] = `Basic ${Buffer.from(`${creds.clientId}:${creds.secret ?? ''}`).toString('base64')}`
  else {
    params['client_id'] = creds.clientId
    if (creds.secret) params['client_secret'] = creds.secret
  }
  const j = await request(o.token, { method: 'POST', body: new URLSearchParams(params), headers })
  if (typeof j?.access_token !== 'string') throw new Error('No new access token was returned; sign in again.')
  return { tokens: { a: j.access_token, r: typeof j.refresh_token === 'string' ? j.refresh_token : refreshToken }, expiresIn: typeof j.expires_in === 'number' ? j.expires_in : null }
}

/** Checks the account with the platform; renews an expired sign-in token when the platform gave a refresh token. */
export async function testSocialAccount(actor: Actor, req: { id?: unknown } | undefined): Promise<SocialAccountResult> {
  const prisma = getPrisma()
  const r = (await prisma.socialAccount.findUnique({ where: { id: String(req?.id ?? '') }, include })) as (Rec & { secretId: string }) | null
  if (!r) return { ok: false, error: 'Account not found.' }
  const p = r.platform as SocialPlatform
  let t = tokensOf(r.secret.encryptedValue)
  if (!t) return { ok: false, error: 'The token was saved on another computer and cannot be read here. Connect the account again on this computer.' }
  let error: string | null = null
  let expiresAt = r.expiresAt
  let renewed = false
  try {
    if (t.r && r.expiresAt && r.expiresAt.getTime() < Date.now() + 60000) {
      const n = await refresh(p, t.r)
      t = n.tokens
      expiresAt = n.expiresIn ? new Date(Date.now() + n.expiresIn * 1000) : null
      renewed = true
    }
    const who = await whoami(p, t.a, r.extraRef)
    if (who.id !== r.accountId) throw new Error('The token now belongs to a different account.')
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  const u = await prisma.$transaction(async (tx) => {
    if (renewed) await tx.secret.update({ where: { id: r.secretId }, data: { encryptedValue: enc(JSON.stringify(t)) } })
    const x = await tx.socialAccount.update({ where: { id: r.id }, data: { lastCheckedAt: new Date(), lastError: error, expiresAt, ...(renewed ? { tokenHint: `…${t!.a.slice(-4)}` } : {}) }, include })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'social.tested', targetType: 'SocialAccount', targetId: r.id, details: { ok: !error, renewed, error } } })
    return x
  })
  return error ? { ok: false, error: `${label(p)}: ${error}` } : { ok: true, account: row(u as Rec) }
}

/** Removes the account and its token from DDCC. Nothing changes on the platform (you can also remove DDCC's access there). */
export async function removeSocialAccount(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (req?.confirm !== true) return { ok: false, error: 'Confirm removing the account.' }
  const prisma = getPrisma()
  const r = await prisma.socialAccount.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!r) return { ok: false, error: 'Account not found.' }
  await prisma.$transaction(async (tx) => {
    await tx.socialAccount.delete({ where: { id: r.id } })
    await tx.secret.delete({ where: { id: r.secretId } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'social.removed', targetType: 'SocialAccount', targetId: r.id, details: { platform: r.platform, account: r.accountName } } })
  })
  return { ok: true }
}
