import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import { blake3 } from 'hash-wasm'
import type { DeployStartResult, DeploymentState, UploadPrepareResult } from '../../shared/deploy'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { repoTopOf, runGit } from '../git/git'
import { connectionToken } from '../hosting/hosting'
import { HostingApiError, providerBase, recentDeployments } from '../hosting/hosting-api'
import { deployKindOf } from './planner'

/**
 * Phase 13 step 3: upload an app's built folder straight to a linked Netlify site or Cloudflare Pages project.
 * Unlike everything else in hosting-api.ts, these calls WRITE to the provider (they create a deployment), so they
 * only run after the administrator confirmed the exact folder, file count, costs and terms (one-time token).
 * Secrets, hidden files and dependency folders are never uploaded.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
type UploadTarget = 'NETLIFY' | 'CLOUDFLARE_PAGES'
const LABEL: Record<UploadTarget, string> = { NETLIFY: 'Netlify', CLOUDFLARE_PAGES: 'Cloudflare Pages' }

const MAX_FILES = 20000
const MAX_FILE = 25 * 1024 * 1024
const MAX_TOTAL = 500 * 1024 * 1024
const SECRET_FILE = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx)|id_(rsa|dsa|ecdsa|ed25519)|credentials(\..+)?\.json|service[-_]?account.*\.json|\.npmrc|\.netrc|\.git-credentials|\.htpasswd)$/i
const ROOT_PROJECT_FILES = /^(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|composer\.(json|lock)|tsconfig.*\.json|vite\.config\..*|next\.config\..*)$/i

interface FileEntry {
  rel: string // with forward slashes, no leading slash
  abs: string
  size: number
  mtime: number
}

/** The files that would be uploaded from a folder, and what is left out (with the reason). */
export function collectUpload(folder: string, isProjectRoot: boolean): { files: FileEntry[]; skipped: Array<{ path: string; why: string }>; error: string | null } {
  const files: FileEntry[] = []
  const skipped: Array<{ path: string; why: string }> = []
  let total = 0
  const walk = (dir: string): string | null => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name)
      const rel = relative(folder, abs).split(sep).join('/')
      if (e.isSymbolicLink()) {
        skipped.push({ path: rel, why: 'link (not followed)' })
        continue
      }
      if (e.name === 'node_modules') {
        skipped.push({ path: rel, why: 'dependencies folder' })
        continue
      }
      if (e.name.startsWith('.') && e.name !== '.well-known') {
        skipped.push({ path: rel, why: SECRET_FILE.test(rel) ? 'secret settings file' : 'hidden file or folder' })
        continue
      }
      if (e.isDirectory()) {
        const err = walk(abs)
        if (err) return err
        continue
      }
      if (!e.isFile()) continue
      if (SECRET_FILE.test(rel)) {
        skipped.push({ path: rel, why: 'secret or key file' })
        continue
      }
      if (isProjectRoot && !rel.includes('/') && ROOT_PROJECT_FILES.test(e.name)) {
        skipped.push({ path: rel, why: 'project file, not part of the website' })
        continue
      }
      const st = statSync(abs)
      if (st.size > MAX_FILE) return `${rel} is larger than 25 MB, more than the hosts accept for one file.`
      total += st.size
      files.push({ rel, abs, size: st.size, mtime: st.mtimeMs })
      if (files.length > MAX_FILES) return `More than ${MAX_FILES} files: too many for one upload.`
      if (total > MAX_TOTAL) return 'More than 500 MB in total: too much for one upload from DDCC.'
    }
    return null
  }
  const error = walk(folder)
  return { files, skipped, error }
}

interface Prepared {
  actorId: string
  appId: string
  target: UploadTarget
  folder: string
  isRoot: boolean
  production: boolean
  branch: string
  commit: string
  fingerprint: string
  expires: number
}
const prepared = new Map<string, Prepared>()
const fingerprintOf = (files: FileEntry[]): string => createHash('sha256').update(files.map((f) => `${f.rel}|${f.size}|${f.mtime}`).join('\n')).digest('hex')

/** What an upload will send, for confirmation. Changes nothing. */
export async function prepareUpload(actor: Actor, req: { appId?: unknown; production?: unknown } | undefined): Promise<UploadPrepareResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators deploy.' }
  const app = await getPrisma().appUnit.findUnique({ where: { id: String(req?.appId ?? '') }, select: { id: true, name: true, path: true, framework: true, deployLink: true } })
  if (!app) return { ok: false, error: 'App not found.' }
  const link = app.deployLink
  if (!link || (link.target !== 'NETLIFY' && link.target !== 'CLOUDFLARE_PAGES')) return { ok: false, error: 'Direct upload works with a linked Netlify site or Cloudflare Pages project.' }
  const target = link.target as UploadTarget
  const kind = deployKindOf(app.path, app.framework)
  if (kind.kind !== 'static' && kind.kind !== 'static-build') return { ok: false, error: 'Direct upload is for websites that are plain files. This app needs a server or functions: deploy it through Git instead.' }
  if (!kind.outputDir) return { ok: false, error: 'DDCC does not know where this app puts its built files.' }
  const folder = resolve(app.path, kind.outputDir)
  const isRoot = kind.outputDir === '.'
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return { ok: false, error: `The built folder ${kind.outputDir} does not exist yet. Build the app first (its build script, e.g. npm run build); the Build centre will do that from DDCC.` }
  const c = collectUpload(folder, isRoot)
  if (c.error) return { ok: false, error: c.error }
  if (!c.files.length) return { ok: false, error: `${kind.outputDir} has no files to upload.` }
  if (!c.files.some((f) => f.rel === 'index.html')) return { ok: false, error: `${kind.outputDir} has no index.html at its top, so the site would have no start page. Is this the right folder (has the app been built)?` }
  const warnings: string[] = []
  const builtAt = Math.max(...c.files.map((f) => f.mtime))
  const top = repoTopOf(app.path)
  let lastCommitAt: number | null = null
  let commit = ''
  let branch = ''
  if (top) {
    const log = (await runGit(top, ['log', '-1', '--format=%H%x1f%ct'])).out.trim().split('\x1f')
    commit = log[0] ?? ''
    lastCommitAt = log[1] ? Number(log[1]) * 1000 : null
    branch = (await runGit(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out.trim()
    if (!isRoot && lastCommitAt && builtAt < lastCommitAt) warnings.push('The built files are older than the last commit: build again so the upload has the latest changes.')
  }
  if (!isRoot && existsSync(join(app.path, 'functions'))) warnings.push('The app has a functions folder: direct upload sends static files only, functions are not deployed.')
  const secretsLeftOut = c.skipped.filter((s) => /secret|key/.test(s.why))
  if (secretsLeftOut.length) warnings.push(`${secretsLeftOut.length} secret or key file(s) are in the folder and will NOT be uploaded (${secretsLeftOut.slice(0, 3).map((s) => s.path).join(', ')}). Check that the built site does not need them – and that they should be there at all.`)
  const production = req?.production !== false
  const recordBranch = target === 'CLOUDFLARE_PAGES' ? (production ? (link.productionBranch ?? 'main') : 'ddcc-preview') : production ? 'production' : 'draft'
  if (target === 'CLOUDFLARE_PAGES' && production && !link.productionBranch) warnings.push('Cloudflare did not report the production branch; DDCC records the upload as "main".')
  for (const [k, v] of prepared) if (v.expires < Date.now()) prepared.delete(k)
  const token = randomBytes(16).toString('hex')
  prepared.set(token, { actorId: actor.id, appId: app.id, target, folder, isRoot, production, branch: recordBranch, commit: commit || '', fingerprint: fingerprintOf(c.files), expires: Date.now() + 10 * 60 * 1000 })
  return {
    ok: true,
    prep: {
      token,
      target,
      resourceName: link.resourceName,
      folder,
      files: c.files.length,
      bytes: c.files.reduce((n, f) => n + f.size, 0),
      sample: c.files.slice(0, 8).map((f) => f.rel),
      skipped: c.skipped.slice(0, 20),
      skippedTotal: c.skipped.length,
      production,
      branch: branch || recordBranch,
      builtAt: new Date(builtAt).toISOString(),
      lastCommitAt: lastCommitAt ? new Date(lastCommitAt).toISOString() : null,
      warnings
    }
  }
}

const following = new Set<string>()
export const isUploadFollowed = (id: string): boolean => following.has(id)

/** Uploads the confirmed folder (only if its files are unchanged since the confirmation) and follows the deployment. */
export async function startUpload(actor: Actor, req: { token?: unknown; acceptTerms?: unknown } | undefined): Promise<DeployStartResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators deploy.' }
  const p = prepared.get(String(req?.token ?? ''))
  if (!p || p.expires < Date.now() || p.actorId !== actor.id) return { ok: false, error: 'This confirmation has expired. Press Upload again to see what will be sent.' }
  if (req?.acceptTerms !== true) return { ok: false, error: 'Confirm that you have read the costs, limits and terms shown.' }
  prepared.delete(String(req.token))
  const c = collectUpload(p.folder, p.isRoot)
  if (c.error || fingerprintOf(c.files) !== p.fingerprint) return { ok: false, error: 'The files in the folder changed since you confirmed. Press Upload again to see what will be sent.' }
  const prisma = getPrisma()
  const app = await prisma.appUnit.findUnique({ where: { id: p.appId }, select: { name: true, deployLink: true } })
  const link = app?.deployLink
  if (!app || !link || link.target !== p.target) return { ok: false, error: 'The app is no longer linked to that project.' }
  const d = await prisma.deployment.create({ data: { appId: p.appId, target: p.target, resourceName: link.resourceName, method: 'upload', branch: p.branch, commit: p.commit || '-', production: p.production, state: 'uploading', createdById: actor.id, message: `Uploading ${c.files.length} file(s)…` } })
  following.add(d.id)
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.uploaded', targetType: 'AppUnit', targetId: p.appId, details: { app: app.name, target: p.target, project: link.resourceName, files: c.files.length, production: p.production } } })
  void runUpload(actor, d.id, p, link, c.files).catch(async (e) => {
    await prisma.deployment.update({ where: { id: d.id }, data: { state: 'error', message: `Upload failed: ${e instanceof Error ? e.message : String(e)}`, finishedAt: new Date() } }).catch(() => undefined)
    following.delete(d.id)
  })
  const { row } = await import('./git-deploy')
  return { ok: true, deployment: row(d) }
}

async function send(url: string, init: { method: string; headers: Record<string, string>; body?: string | Buffer | FormData }, what: string): Promise<any> {
  let res: Response
  try {
    res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(120000) })
  } catch (e) {
    throw new HostingApiError(`${what}: could not reach the provider (${e instanceof Error ? e.message : String(e)}).`, null)
  }
  if (res.status === 401 || res.status === 403) throw new HostingApiError(`${what}: the token was refused or may not deploy (it needs write access to this site/project).`, res.status)
  if (!res.ok) throw new HostingApiError(`${what}: the provider answered ${res.status}.`, res.status)
  const text = await res.text()
  return text ? JSON.parse(text) : {}
}

async function runUpload(actor: Actor, id: string, p: Prepared, link: { target: string; connectionId: string; resourceId: string; resourceName: string }, files: FileEntry[]): Promise<void> {
  const prisma = getPrisma()
  const set = (state: DeploymentState, message: string | null, extra: { url?: string | null; providerId?: string | null; final?: boolean } = {}): Promise<unknown> =>
    prisma.deployment.update({ where: { id }, data: { state, message, ...(extra.url !== undefined ? { url: extra.url } : {}), ...(extra.providerId !== undefined ? { providerId: extra.providerId } : {}), ...(extra.final ? { finishedAt: new Date() } : {}) } })
  const finish = async (state: DeploymentState, message: string, url?: string | null): Promise<void> => {
    await set(state, message, { url, final: true })
    following.delete(id)
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.finished', targetType: 'AppUnit', targetId: p.appId, details: { target: p.target, project: link.resourceName, state, method: 'upload' } } }).catch(() => undefined)
  }
  const provider = p.target === 'NETLIFY' ? 'NETLIFY' : 'CLOUDFLARE'
  const t = await connectionToken(link.connectionId, provider)
  if ('error' in t) return finish('error', t.error)
  const base = providerBase(provider)
  let providerId = ''
  let url: string | null = null
  try {
    if (p.target === 'NETLIFY') {
      // File digests first; Netlify asks only for the files it does not have yet.
      const sha: Record<string, string> = {}
      const byHash = new Map<string, FileEntry>()
      for (const f of files) {
        const h = createHash('sha1').update(readFileSync(f.abs)).digest('hex')
        sha[`/${f.rel}`] = h
        byHash.set(h, f)
      }
      const dep = await send(`${base}/api/v1/sites/${encodeURIComponent(link.resourceId)}/deploys`, { method: 'POST', headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ files: sha, draft: !p.production }) }, 'Netlify (create deploy)')
      providerId = String(dep.id ?? '')
      const required: string[] = Array.isArray(dep.required) ? dep.required : []
      await set('uploading', `Uploading ${required.length} new or changed file(s) of ${files.length}…`, { providerId })
      for (const h of required) {
        const f = byHash.get(h)
        if (!f) continue
        await send(`${base}/api/v1/deploys/${encodeURIComponent(providerId)}/files/${f.rel.split('/').map(encodeURIComponent).join('/')}`, { method: 'PUT', headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/octet-stream' }, body: readFileSync(f.abs) }, `Netlify (upload ${f.rel})`)
      }
    } else {
      // Cloudflare Pages direct upload: upload token, missing hashes, assets, then the deployment with its manifest.
      const [acc, project] = [link.resourceId.slice(0, link.resourceId.indexOf(':')), link.resourceId.slice(link.resourceId.indexOf(':') + 1)]
      const auth = { Authorization: `Bearer ${t.token}` }
      const tok = await send(`${base}/client/v4/accounts/${encodeURIComponent(acc)}/pages/projects/${encodeURIComponent(project)}/upload-token`, { method: 'GET', headers: auth }, 'Cloudflare (upload token)')
      const jwt = String(tok.result?.jwt ?? '')
      if (!jwt) throw new HostingApiError('Cloudflare did not give an upload token.', null)
      const special = new Set(['_headers', '_redirects', '_routes.json', '_worker.js'])
      const manifest: Record<string, string> = {}
      const byHash = new Map<string, FileEntry>()
      for (const f of files) {
        if (special.has(f.rel)) continue
        const content = readFileSync(f.abs)
        const h = (await blake3(content.toString('base64') + extname(f.rel).slice(1))).slice(0, 32)
        manifest[`/${f.rel}`] = h
        byHash.set(h, f)
      }
      const jwtAuth = { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }
      const miss = await send(`${base}/client/v4/pages/assets/check-missing`, { method: 'POST', headers: jwtAuth, body: JSON.stringify({ hashes: [...byHash.keys()] }) }, 'Cloudflare (check files)')
      const missing: string[] = Array.isArray(miss.result) ? miss.result : []
      await set('uploading', `Uploading ${missing.length} new or changed file(s) of ${files.length}…`)
      let bucket: Array<{ key: string; value: string; metadata: { contentType: string }; base64: true }> = []
      let size = 0
      const flush = async (): Promise<void> => {
        if (!bucket.length) return
        await send(`${base}/client/v4/pages/assets/upload`, { method: 'POST', headers: jwtAuth, body: JSON.stringify(bucket) }, 'Cloudflare (upload files)')
        bucket = []
        size = 0
      }
      for (const h of missing) {
        const f = byHash.get(h)
        if (!f) continue
        const value = readFileSync(f.abs).toString('base64')
        if (size + value.length > 40 * 1024 * 1024 || bucket.length >= 1000) await flush()
        bucket.push({ key: h, value, metadata: { contentType: contentType(f.rel) }, base64: true })
        size += value.length
      }
      await flush()
      await send(`${base}/client/v4/pages/assets/upsert-hashes`, { method: 'POST', headers: jwtAuth, body: JSON.stringify({ hashes: [...byHash.keys()] }) }, 'Cloudflare (register files)')
      const form = new FormData()
      form.append('manifest', JSON.stringify(manifest))
      form.append('branch', p.branch)
      for (const name of ['_headers', '_redirects', '_routes.json']) {
        const f = files.find((x) => x.rel === name)
        if (f) form.append(name, new Blob([readFileSync(f.abs)]), name)
      }
      const dep = await send(`${base}/client/v4/accounts/${encodeURIComponent(acc)}/pages/projects/${encodeURIComponent(project)}/deployments`, { method: 'POST', headers: auth, body: form }, 'Cloudflare (create deployment)')
      providerId = String(dep.result?.id ?? '')
      url = dep.result?.url ?? null
    }
  } catch (e) {
    return finish('error', e instanceof Error ? e.message : String(e))
  }
  await set('building', `Uploaded. ${LABEL[p.target]} is publishing it…`, { providerId, url })
  // Follow it through the same read-only listing as Git deployments.
  const until = Date.now() + 10 * 60 * 1000
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, process.env['DDCC_SMOKE_TEST'] === '1' ? 300 : 4000))
    const list = await recentDeployments(p.target, t.token, link.resourceId).catch(() => null)
    const mine = list?.find((x) => x.id === providerId)
    if (!mine) continue
    if (mine.state === 'ready') return finish('ready', p.production ? 'Live: the uploaded site is published.' : 'Ready as a preview (not the production site).', mine.url ?? url)
    if (mine.state === 'error') return finish('error', `${LABEL[p.target]} reported that publishing failed${mine.message ? `: ${mine.message}` : ''}.`, mine.url ?? url)
    if (mine.state === 'canceled') return finish('canceled', `${LABEL[p.target]} canceled it.`)
  }
  return finish('timeout', `Uploaded, but ${LABEL[p.target]} did not report it as published within 10 minutes. Check it at the provider.`, url)
}

const TYPES: Record<string, string> = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'application/javascript', mjs: 'application/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', txt: 'text/plain', xml: 'application/xml', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', map: 'application/json', wasm: 'application/wasm', webmanifest: 'application/manifest+json', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm' }
const contentType = (rel: string): string => TYPES[extname(rel).slice(1).toLowerCase()] ?? 'application/octet-stream'
