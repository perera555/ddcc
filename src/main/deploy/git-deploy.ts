import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { ActionResult } from '../../shared/ipc'
import type { HostingResource } from '../../shared/hosting'
import { DEPLOY_FINAL, type AppDeployView, type DeployLinkRequest, type DeploymentRow, type DeploymentState, type DeployPrepareResult, type DeployStartResult, type GitDeployTarget } from '../../shared/deploy'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { remoteAction, repoTopOf, runGit } from '../git/git'
import { connectionToken } from '../hosting/hosting'
import { isUploadFollowed } from './upload-deploy'
import { isServerFollowed } from './server-deploy'
import { HostingApiError, listDeployResources, productionBranchOf, providerOf, recentDeployments, type RemoteDeployment } from '../hosting/hosting-api'

/**
 * Phase 13 step 2: deploying through Git. The app is linked to a project at Vercel / Netlify / Cloudflare Pages /
 * GitHub Pages that builds from the app's repository. "Deploy" pushes the current branch (never forced, see
 * remoteAction) after the administrator confirmed what will happen, then follows the provider's deployment of that
 * commit through its API (read-only) and keeps the result as history. DDCC changes nothing in the hosting account.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const TARGETS: GitDeployTarget[] = ['VERCEL', 'NETLIFY', 'CLOUDFLARE_PAGES', 'GITHUB_PAGES']
const isTarget = (t: unknown): t is GitDeployTarget => TARGETS.includes(t as GitDeployTarget)
const LABEL: Record<GitDeployTarget, string> = { VERCEL: 'Vercel', NETLIFY: 'Netlify', CLOUDFLARE_PAGES: 'Cloudflare Pages', GITHUB_PAGES: 'GitHub Pages' }

const FOLLOW_MS = 20 * 60 * 1000
const pollMs = (): number => (process.env['DDCC_SMOKE_TEST'] === '1' ? 300 : 5000)
/** Deployments followed by this DDCC run; others still "in progress" were left when DDCC closed. */
const following = new Set<string>()

export function row(d: { id: string; target: string; resourceName: string; method: string; branch: string; commit: string; production: boolean; state: string; url: string | null; message: string | null; createdAt: Date; finishedAt: Date | null }): DeploymentRow {
  return { id: d.id, target: d.target as GitDeployTarget | 'VPS', resourceName: d.resourceName, method: d.method, branch: d.branch, commit: d.commit, production: d.production, state: d.state as DeploymentState, url: d.url, message: d.message, createdAt: d.createdAt.toISOString(), finishedAt: d.finishedAt?.toISOString() ?? null }
}

const apiError = (e: unknown): string => (e instanceof HostingApiError || e instanceof Error ? e.message : String(e))

/** Projects a hosting connection can deploy to. */
export async function deployResources(actor: Actor, req: { connectionId?: unknown; target?: unknown } | undefined): Promise<{ ok: true; resources: HostingResource[] } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators link hosting projects.' }
  if (!isTarget(req?.target)) return { ok: false, error: 'Choose Vercel, Netlify, Cloudflare Pages or GitHub Pages.' }
  const t = await connectionToken(req.connectionId, providerOf(req.target))
  if ('error' in t) return { ok: false, error: t.error }
  try {
    return { ok: true, resources: await listDeployResources(req.target, t.token) }
  } catch (e) {
    return { ok: false, error: `${LABEL[req.target]}: ${apiError(e)}` }
  }
}

/** Links an app to a project the token can see (or removes the link). Nothing changes at the provider. */
export async function linkDeploy(actor: Actor, req: Partial<DeployLinkRequest> | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators link hosting projects.' }
  const prisma = getPrisma()
  const app = await prisma.appUnit.findUnique({ where: { id: String(req?.appId ?? '') }, select: { id: true, name: true, projectId: true } })
  if (!app) return { ok: false, error: 'App not found.' }
  if (req?.unlink === true) {
    await prisma.deployLink.deleteMany({ where: { appId: app.id } })
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.unlinked', targetType: 'AppUnit', targetId: app.id, details: { app: app.name } } })
    return { ok: true }
  }
  if (!isTarget(req?.target)) return { ok: false, error: 'Choose Vercel, Netlify, Cloudflare Pages or GitHub Pages.' }
  const target = req.target
  const t = await connectionToken(req.connectionId, providerOf(target))
  if ('error' in t) return { ok: false, error: t.error }
  let resources: HostingResource[]
  try {
    resources = await listDeployResources(target, t.token)
  } catch (e) {
    return { ok: false, error: `${LABEL[target]}: ${apiError(e)}` }
  }
  const r = resources.find((x) => x.id === req.resourceId)
  if (!r) return { ok: false, error: `That project is not visible with this ${LABEL[target]} token.` }
  const productionBranch = await productionBranchOf(target, t.token, r.id)
  const data = { target, connectionId: String(req.connectionId), resourceId: r.id, resourceName: r.name.slice(0, 200), productionBranch, createdById: actor.id }
  await prisma.deployLink.upsert({ where: { appId: app.id }, create: { appId: app.id, ...data }, update: data })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.linked', targetType: 'AppUnit', targetId: app.id, details: { app: app.name, target, project: r.name, productionBranch } } })
  return { ok: true }
}

/** Links and history of a project's apps. */
export async function deployView(actor: Actor, req: { projectId?: unknown } | undefined): Promise<AppDeployView[] | null> {
  if (!isAdmin(actor)) return null
  const prisma = getPrisma()
  const apps = await prisma.appUnit.findMany({
    where: { projectId: String(req?.projectId ?? '') },
    select: { id: true, deployLink: { include: { connection: { select: { label: true } } } }, serverLink: { include: { server: { select: { label: true, host: true, port: true, username: true, hostKeyFingerprint: true } } } }, deployments: { orderBy: { createdAt: 'desc' }, take: 20 } }
  })
  // In progress but not followed by this DDCC run: DDCC was closed meanwhile.
  for (const a of apps)
    for (const d of a.deployments)
      if (!DEPLOY_FINAL.includes(d.state as DeploymentState) && !following.has(d.id) && !isUploadFollowed(d.id) && !isServerFollowed(d.id)) {
        // Only if it is still exactly as read: it may have finished in the meantime (then the saved result stays).
        await prisma.deployment.updateMany({ where: { id: d.id, state: d.state, finishedAt: null }, data: { state: 'unknown', message: 'DDCC was closed while following this deployment. See its result at the provider.', finishedAt: new Date() } })
        const fresh = await prisma.deployment.findUnique({ where: { id: d.id } })
        if (fresh) Object.assign(d, fresh)
      }
  return apps.map((a) => ({
    appId: a.id,
    link: a.deployLink ? { target: a.deployLink.target as GitDeployTarget, connectionId: a.deployLink.connectionId, connectionLabel: a.deployLink.connection.label, resourceId: a.deployLink.resourceId, resourceName: a.deployLink.resourceName, productionBranch: a.deployLink.productionBranch } : null,
    server: a.serverLink ? { serverId: a.serverLink.serverId, serverLabel: a.serverLink.server.label, host: a.serverLink.server.host, port: a.serverLink.server.port, username: a.serverLink.server.username, hostKeyFingerprint: a.serverLink.server.hostKeyFingerprint, remotePath: a.serverLink.remotePath, afterCommand: a.serverLink.afterCommand } : null,
    history: a.deployments.map(row)
  }))
}

interface Prepared {
  actorId: string
  appId: string
  projectId: string
  repo: string
  branch: string
  commit: string
  production: boolean
  expires: number
}
const prepared = new Map<string, Prepared>()

/** What "Deploy" will do, for the administrator to confirm. Changes nothing. */
export async function prepareDeploy(actor: Actor, req: { appId?: unknown } | undefined): Promise<DeployPrepareResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators deploy.' }
  const app = await getPrisma().appUnit.findUnique({ where: { id: String(req?.appId ?? '') }, select: { id: true, name: true, path: true, projectId: true, deployLink: true } })
  if (!app) return { ok: false, error: 'App not found.' }
  const link = app.deployLink
  if (!link) return { ok: false, error: 'Link the app to a hosting project first.' }
  if (!existsSync(app.path)) return { ok: false, error: 'The app folder is missing on this computer.' }
  const repo = repoTopOf(app.path)
  if (!repo) return { ok: false, error: 'The app is not in a Git repository. The hosting project builds from Git, so commit it to a repository first.' }
  const branch = (await runGit(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out.trim()
  if (!branch) return { ok: false, error: 'No branch is checked out. Switch to a branch in Version control first.' }
  const commit = (await runGit(repo, ['rev-parse', '--verify', '--quiet', 'HEAD'])).out.trim()
  if (!commit) return { ok: false, error: 'The repository has no commits yet.' }
  const remotes = (await runGit(repo, ['remote'])).out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  const upRemote = (await runGit(repo, ['config', '--get', `branch.${branch}.remote`])).out.trim()
  const remote = upRemote && remotes.includes(upRemote) ? upRemote : remotes.includes('origin') ? 'origin' : (remotes[0] ?? '')
  if (!remote) return { ok: false, error: 'The repository has no remote (such as GitHub) for the hosting project to build from.' }
  const hasUp = (await runGit(repo, ['rev-parse', '--verify', '--quiet', '@{u}'])).ok
  const toPush = hasUp ? Number((await runGit(repo, ['rev-list', '--count', '@{u}..HEAD'])).out.trim()) || 0 : null
  const warnings: string[] = []
  const production = !!link.productionBranch && link.productionBranch === branch
  if (!link.productionBranch) warnings.push(`${LABEL[link.target as GitDeployTarget]} did not say which branch is production; the result may be a preview.`)
  else if (!production) warnings.push(`You are on ${branch}, but ${link.resourceName} publishes ${link.productionBranch} as production: this becomes a preview deployment (if the project builds other branches), not the live site.`)
  const dirty = (await runGit(repo, ['status', '--porcelain', '--untracked-files=no'])).out.trim()
  if (dirty) warnings.push('There are uncommitted changes: they are not part of the deployment (only commits are pushed).')
  if (toPush === 0) warnings.push(`Nothing new to push: DDCC follows the provider's deployment of the current commit ${commit.slice(0, 7)} (it may already exist).`)
  for (const [k, v] of prepared) if (v.expires < Date.now()) prepared.delete(k)
  const token = randomBytes(16).toString('hex')
  prepared.set(token, { actorId: actor.id, appId: app.id, projectId: app.projectId, repo, branch, commit, production, expires: Date.now() + 10 * 60 * 1000 })
  return { ok: true, prep: { token, target: link.target as GitDeployTarget, resourceName: link.resourceName, repo, branch, commit: commit.slice(0, 7), productionBranch: link.productionBranch, production, toPush, remote, warnings } }
}

/** Pushes (never forced) and follows the provider's deployment of the commit. Needs the token from prepareDeploy. */
export async function startDeploy(actor: Actor, req: { token?: unknown; githubConnectionId?: unknown; acceptTerms?: unknown } | undefined): Promise<DeployStartResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators deploy.' }
  const p = prepared.get(String(req?.token ?? ''))
  if (!p || p.expires < Date.now() || p.actorId !== actor.id) return { ok: false, error: 'This confirmation has expired. Press Deploy again to see what will happen.' }
  if (req?.acceptTerms !== true) return { ok: false, error: 'Confirm that you have read the costs, limits and terms shown.' }
  prepared.delete(String(req.token))
  const prisma = getPrisma()
  const app = await prisma.appUnit.findUnique({ where: { id: p.appId }, select: { name: true, deployLink: true } })
  const link = app?.deployLink
  if (!app || !link) return { ok: false, error: 'The app is no longer linked.' }
  // The commit must still be the one shown.
  const now = (await runGit(p.repo, ['rev-parse', '--verify', '--quiet', 'HEAD'])).out.trim()
  if (now !== p.commit) return { ok: false, error: 'The repository changed since you pressed Deploy (another commit is checked out). Press Deploy again.' }
  const target = link.target as GitDeployTarget
  const d = await prisma.deployment.create({ data: { appId: p.appId, target, resourceName: link.resourceName, branch: p.branch, commit: p.commit, production: p.production, state: 'pushing', createdById: actor.id } })
  following.add(d.id)
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.started', targetType: 'AppUnit', targetId: p.appId, details: { app: app.name, target, project: link.resourceName, branch: p.branch, commit: p.commit.slice(0, 12), production: p.production } } })
  void runDeployment(actor, d.id, p, link, req?.githubConnectionId ? String(req.githubConnectionId) : '').catch(async (e) => {
    following.delete(d.id)
    await prisma.deployment.update({ where: { id: d.id }, data: { state: 'error', message: `DDCC could not follow it: ${apiError(e)}`, finishedAt: new Date() } }).catch(() => undefined)
  })
  return { ok: true, deployment: row(d) }
}

async function runDeployment(actor: Actor, id: string, p: Prepared, link: { target: string; connectionId: string; resourceId: string; resourceName: string }, githubConnectionId: string): Promise<void> {
  const prisma = getPrisma()
  const set = (data: { state: DeploymentState; message?: string | null; url?: string | null; providerId?: string | null; final?: boolean }): Promise<unknown> =>
    prisma.deployment.update({ where: { id }, data: { state: data.state, ...(data.message !== undefined ? { message: data.message } : {}), ...(data.url !== undefined ? { url: data.url } : {}), ...(data.providerId !== undefined ? { providerId: data.providerId } : {}), ...(data.final ? { finishedAt: new Date() } : {}) } })
  const finish = async (state: DeploymentState, message: string | null, url?: string | null): Promise<void> => {
    // Saved first, then no longer followed: the history never sees it "in progress" and unfollowed.
    await set({ state, message, url, final: true })
    following.delete(id)
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.finished', targetType: 'AppUnit', targetId: p.appId, details: { target: link.target, project: link.resourceName, state, commit: p.commit.slice(0, 12) } } }).catch(() => undefined)
  }
  const pushed = await remoteAction(actor, { projectId: p.projectId, repo: p.repo, action: 'push', connectionId: githubConnectionId || undefined })
  if (!pushed.ok) return finish('error', `Not pushed, so nothing was deployed: ${pushed.error}`)
  await set({ state: 'waiting', message: `${pushed.message} Waiting for ${LABEL[link.target as GitDeployTarget]} to start building ${p.commit.slice(0, 7)}…` })
  const target = link.target as GitDeployTarget
  const until = Date.now() + FOLLOW_MS
  let lastError = ''
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, pollMs()))
    const t = await connectionToken(link.connectionId, providerOf(target))
    if ('error' in t) return finish('unknown', `Pushed, but DDCC cannot read the deployment: ${t.error}`)
    let list: RemoteDeployment[]
    try {
      list = await recentDeployments(target, t.token, link.resourceId)
      lastError = ''
    } catch (e) {
      lastError = apiError(e)
      continue
    }
    const mine = list.find((x) => x.commit && (x.commit.startsWith(p.commit) || p.commit.startsWith(x.commit)))
    if (!mine) continue
    if (mine.state === 'ready') return finish('ready', mine.production ? 'Live: the production deployment is ready.' : 'Ready (a preview deployment, not the production site).', mine.url)
    if (mine.state === 'error') return finish('error', `${LABEL[target]} reported that the build or deployment failed${mine.message ? `: ${mine.message}` : ''}. See the build log at the provider.`, mine.url)
    if (mine.state === 'canceled') return finish('canceled', `${LABEL[target]} canceled this deployment.`, mine.url)
    await set({ state: 'building', message: `${LABEL[target]} is ${mine.state === 'queued' ? 'about to build' : 'building'} ${p.commit.slice(0, 7)}.`, url: mine.url, providerId: mine.id })
  }
  return finish('timeout', `No finished deployment of ${p.commit.slice(0, 7)} appeared within 20 minutes${lastError ? ` (last error: ${lastError})` : ''}. Check at the provider that the project is connected to this repository and builds the ${p.branch} branch.`)
}
