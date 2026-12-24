import { safeStorage } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client, utils, type ClientChannel, type SFTPWrapper } from 'ssh2'
import type { ActionResult } from '../../shared/ipc'
import type { DeployServerRow, DeployStartResult, DeploymentState, ServerAddResult, ServerLinkRequest, ServerPrepareResult, ServerProbeResult, ServerTestResult } from '../../shared/deploy'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { repoTopOf, runGit } from '../git/git'
import { deployKindOf } from './planner'
import { collectUpload } from './upload-deploy'

/**
 * Phase 13 step 4: deploying to the administrator's own server over SSH (SFTP).
 *
 * - The server's identity (host key) is read first and shown; it is saved only after the administrator confirmed it.
 *   Every later connection must present exactly that key, otherwise DDCC does not log in.
 * - Key login only (no passwords). DDCC can make a new key for the server (recommended) or use a pasted one; the
 *   private key is stored encrypted by Windows for this computer and user and never leaves the main process.
 * - A deployment never overwrites or deletes anything on the server: the files go into a NEW folder
 *   <folder>/releases/<time>/ (created exclusively), then the link <folder>/current is pointed at it. A real file or
 *   folder named "current" is never replaced. Earlier releases stay.
 * - The only command run on the server is the one the administrator typed for this app, shown at every confirmation.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const TIMEOUT = 20000
const smoke = (): boolean => process.env['DDCC_SMOKE_TEST'] === '1'

// ---------- keys and identities ----------

/** OpenSSH-style SHA256 fingerprint of a public key blob. */
const fingerprintOf = (blob: Buffer): string => `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`
function keyTypeOf(blob: Buffer): string {
  const n = blob.length >= 4 ? blob.readUInt32BE(0) : 0
  return n > 0 && n < 64 && blob.length >= 4 + n ? blob.subarray(4, 4 + n).toString('latin1') : 'unknown'
}

interface StoredKey {
  key: string
  passphrase?: string
}
function keyOf(encrypted: Uint8Array): StoredKey | null {
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(encrypted))) as StoredKey
  } catch {
    return null
  }
}

function cleanHost(h: unknown): string | null {
  const s = String(h ?? '').trim()
  if (!s || s.length > 253 || s.startsWith('-') || !/^[A-Za-z0-9.:\-[\]]+$/.test(s)) return null
  return s.replace(/^\[(.*)\]$/, '$1')
}
function cleanPort(p: unknown): number | null {
  const n = p === undefined || p === null || p === '' ? 22 : Number(p)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
}

/** A plain-English reason for a failed SSH connection. */
function explain(e: unknown, host: string, port: number): string {
  const m = e instanceof Error ? e.message : String(e)
  const code = (e as { code?: string } | null)?.code
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `The address ${host} was not found. Check the server address.`
  if (code === 'ECONNREFUSED') return `${host} refused the connection on port ${port}: no SSH service listens there (or a firewall blocks it).`
  if (code === 'ETIMEDOUT' || /Timed out/i.test(m)) return `${host}:${port} did not answer in time. Check the address, the port and the server's firewall.`
  if (/All configured authentication methods failed/i.test(m)) return 'The server did not accept DDCC\u2019s key. Add DDCC\u2019s public key (shown with the server) to ~/.ssh/authorized_keys of that user on the server.'
  return `SSH: ${m}`
}

// ---------- adding a server ----------

const probes = new Map<string, { actorId: string; host: string; port: number; type: string; fingerprint: string; expires: number }>()

/** Reads the server's identity without logging in. Saves nothing. */
export async function probeServer(actor: Actor, req: { host?: unknown; port?: unknown } | undefined): Promise<ServerProbeResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators add servers.' }
  const host = cleanHost(req?.host)
  const port = cleanPort(req?.port)
  if (!host) return { ok: false, error: 'Enter the server address (a name such as server.example.com or an IP address).' }
  if (!port) return { ok: false, error: 'The port must be a number from 1 to 65535 (SSH normally uses 22).' }
  const key = await new Promise<Buffer | { error: string }>((done) => {
    const c = new Client()
    let seen: Buffer | null = null
    c.on('error', (e) => done(seen ?? { error: explain(e, host, port) }))
    c.on('ready', () => {
      c.end()
      done(seen ?? { error: 'The server did not show its identity.' })
    })
    c.connect({ host, port, username: 'ddcc-identity-check', readyTimeout: TIMEOUT, hostVerifier: (k: Buffer) => ((seen = Buffer.from(k)), false) })
  })
  if (!Buffer.isBuffer(key)) return { ok: false, error: key.error }
  for (const [k, v] of probes) if (v.expires < Date.now()) probes.delete(k)
  const token = randomBytes(16).toString('hex')
  const p = { actorId: actor.id, host, port, type: keyTypeOf(key), fingerprint: fingerprintOf(key), expires: Date.now() + 15 * 60 * 1000 }
  probes.set(token, p)
  return { ok: true, token, host, port, hostKeyType: p.type, hostKeyFingerprint: p.fingerprint }
}

type ServerRecord = { id: string; label: string; host: string; port: number; username: string; hostKeyType: string; hostKeyFingerprint: string; publicKey: string; keyFingerprint: string; lastCheckedAt: Date | null; lastError: string | null; secret: { encryptedValue: Uint8Array }; _count: { links: number } }
const include = { secret: { select: { encryptedValue: true } }, _count: { select: { links: true } } } as const
const rowOf = (s: ServerRecord): DeployServerRow => ({
  id: s.id,
  label: s.label,
  host: s.host,
  port: s.port,
  username: s.username,
  hostKeyType: s.hostKeyType,
  hostKeyFingerprint: s.hostKeyFingerprint,
  publicKey: s.publicKey,
  keyFingerprint: s.keyFingerprint,
  usableHere: keyOf(s.secret.encryptedValue) !== null,
  lastCheckedAt: s.lastCheckedAt?.toISOString() ?? null,
  lastError: s.lastError,
  links: s._count.links
})

export async function listServers(actor: Actor): Promise<DeployServerRow[] | null> {
  if (!isAdmin(actor)) return null
  return ((await getPrisma().deployServer.findMany({ orderBy: { label: 'asc' }, include })) as ServerRecord[]).map(rowOf)
}

/** Saves a server after the administrator confirmed its identity. Logs in nowhere yet. */
export async function addServer(actor: Actor, req: Partial<Record<string, unknown>> | undefined): Promise<ServerAddResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators add servers.' }
  const probe = probes.get(String(req?.probeToken ?? ''))
  if (!probe || probe.expires < Date.now() || probe.actorId !== actor.id) return { ok: false, error: 'Check the server\u2019s identity again first (it is valid for 15 minutes).' }
  if (req?.confirmHostKey !== true) return { ok: false, error: 'Confirm that the identity shown is your server\u2019s.' }
  const label = String(req?.label ?? '').trim()
  if (!label || label.length > 60) return { ok: false, error: 'Give the server a name (up to 60 characters).' }
  const username = String(req?.username ?? '').trim()
  if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/.test(username)) return { ok: false, error: 'Enter the SSH user name on the server (letters, digits, _ . -).' }
  let stored: StoredKey
  if (req?.keyMode === 'generate') {
    stored = { key: utils.generateKeyPairSync('ed25519', { comment: `ddcc-${label}` }).private }
  } else if (req?.keyMode === 'paste') {
    const key = String(req?.privateKey ?? '').trim()
    const passphrase = req?.passphrase ? String(req.passphrase) : undefined
    if (!key || key.length > 16384) return { ok: false, error: 'Paste the private key (the text that starts with -----BEGIN).' }
    const parsed = utils.parseKey(key, passphrase)
    if (parsed instanceof Error) return { ok: false, error: /passphrase/i.test(parsed.message) ? 'This key is protected: enter its passphrase.' : /bad decrypt|integrity/i.test(parsed.message) ? 'The passphrase is not right for this key.' : `The key could not be read: ${parsed.message}.` }
    const one = Array.isArray(parsed) ? parsed[0] : parsed
    if (!one?.isPrivateKey()) return { ok: false, error: 'That is a public key. DDCC needs the private key to log in (it is stored encrypted on this computer).' }
    stored = { key: key + '\n', ...(passphrase ? { passphrase } : {}) }
  } else return { ok: false, error: 'Choose a key: a new one made by DDCC, or your own.' }
  const parsed = utils.parseKey(stored.key, stored.passphrase)
  const one = Array.isArray(parsed) ? parsed[0] : parsed
  if (!one || one instanceof Error) return { ok: false, error: 'The key could not be read.' }
  const blob = one.getPublicSSH()
  const publicKey = `${one.type} ${blob.toString('base64')} ddcc-${label.replace(/\s+/g, '-')}`
  const prisma = getPrisma()
  const created = await prisma.$transaction(async (tx) => {
    const secret = await tx.secret.create({ data: { scope: 'server', name: `ssh:${randomBytes(6).toString('hex')}`, encryptedValue: new Uint8Array(safeStorage.encryptString(JSON.stringify(stored))) } })
    return tx.deployServer.create({ data: { label, host: probe.host, port: probe.port, username, hostKeyType: probe.type, hostKeyFingerprint: probe.fingerprint, publicKey, keyFingerprint: fingerprintOf(blob), secretId: secret.id, createdById: actor.id }, include })
  })
  probes.delete(String(req?.probeToken))
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'server.added', targetType: 'DeployServer', targetId: created.id, details: { label, host: probe.host, port: probe.port, user: username, hostKey: probe.fingerprint, key: req?.keyMode } } })
  return { ok: true, server: rowOf(created as ServerRecord) }
}

/** Forgets a server (and the apps' links to it). Nothing on the server is touched. */
export async function removeServer(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators remove servers.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm removing the server.' }
  const prisma = getPrisma()
  const s = await prisma.deployServer.findUnique({ where: { id: String(req?.id ?? '') }, include: { _count: { select: { links: true } } } })
  if (!s) return { ok: false, error: 'Server not found.' }
  await prisma.$transaction([prisma.deployServer.delete({ where: { id: s.id } }), prisma.secret.delete({ where: { id: s.secretId } })])
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'server.removed', targetType: 'DeployServer', targetId: s.id, details: { label: s.label, host: s.host, links: s._count.links } } })
  return { ok: true }
}

// ---------- connecting ----------

type Connected = { client: Client; sftp: SFTPWrapper }

async function connect(serverId: string): Promise<Connected | { error: string }> {
  const s = await getPrisma().deployServer.findUnique({ where: { id: serverId }, include: { secret: { select: { encryptedValue: true } } } })
  if (!s) return { error: 'Server not found.' }
  const key = keyOf(s.secret.encryptedValue)
  if (!key) return { error: 'The server\u2019s key was saved on another computer and cannot be read here. Remove the server and add it again on this computer.' }
  return new Promise((done) => {
    const client = new Client()
    let other: string | null = null
    let settled = false
    const finish = (v: Connected | { error: string }): void => {
      if (settled) return
      settled = true
      if ('error' in v) client.end()
      done(v)
    }
    client.on('error', (e) =>
      finish({
        error: other
          ? `The server\u2019s identity has CHANGED (expected ${s.hostKeyFingerprint}, it showed ${other}). DDCC did not log in. If the server was reinstalled, remove it and add it again; otherwise someone may be intercepting the connection.`
          : explain(e, s.host, s.port)
      })
    )
    client.on('close', () => finish({ error: 'The server closed the connection.' }))
    client.on('ready', () =>
      client.sftp((err, sftp) => (err ? finish({ error: `The server does not offer SFTP (file transfer): ${err.message}` }) : finish({ client, sftp })))
    )
    client.connect({
      host: s.host,
      port: s.port,
      username: s.username,
      privateKey: key.key,
      passphrase: key.passphrase,
      readyTimeout: TIMEOUT,
      hostVerifier: (k: Buffer) => {
        const f = fingerprintOf(Buffer.from(k))
        if (f === s.hostKeyFingerprint) return true
        other = f
        return false
      }
    })
  })
}

// Small promise wrappers around SFTP.
type Stat = { isDirectory(): boolean; isSymbolicLink(): boolean; isFile(): boolean }
const sf = {
  lstat: (s: SFTPWrapper, p: string): Promise<Stat | null> => new Promise((r) => s.lstat(p, (e, st) => r(e ? null : st))),
  readdir: (s: SFTPWrapper, p: string): Promise<string[]> => new Promise((r, j) => s.readdir(p, (e, l) => (e ? j(e) : r(l.map((x) => x.filename).filter((n) => n !== '.' && n !== '..'))))),
  mkdir: (s: SFTPWrapper, p: string): Promise<void> => new Promise((r, j) => s.mkdir(p, (e) => (e ? j(new Error(`could not create ${p} (${e.message})`)) : r()))),
  realpath: (s: SFTPWrapper, p: string): Promise<string> => new Promise((r, j) => s.realpath(p, (e, a) => (e ? j(e) : r(a)))),
  symlink: (s: SFTPWrapper, target: string, link: string): Promise<void> => new Promise((r, j) => s.symlink(target, link, (e) => (e ? j(new Error(`could not make the link ${link} (${e.message})`)) : r()))),
  unlink: (s: SFTPWrapper, p: string): Promise<void> => new Promise((r, j) => s.unlink(p, (e) => (e ? j(e) : r()))),
  rename: (s: SFTPWrapper, a: string, b: string): Promise<void> => new Promise((r, j) => s.rename(a, b, (e) => (e ? j(e) : r()))),
  posixRename: (s: SFTPWrapper, a: string, b: string): Promise<boolean> =>
    new Promise((r, j) => {
      try {
        s.ext_openssh_rename(a, b, (e) => (e ? j(e) : r(true)))
      } catch {
        r(false) // the server does not offer it
      }
    }),
  /** Creates a NEW file (fails if anything exists there) and writes it. */
  create: (s: SFTPWrapper, p: string, data: Buffer): Promise<void> =>
    new Promise((r, j) =>
      s.open(p, 'wx', (e, h) => {
        if (e) return j(new Error(`could not create ${p} (${e.message})`))
        const close = (err?: Error): void => s.close(h, () => (err ? j(err) : r()))
        if (!data.length) return close()
        s.write(h, data, 0, data.length, 0, (we) => close(we ? new Error(`could not write ${p} (${we.message})`) : undefined))
      })
    )
}

const q = (p: string): string => `'${p.replace(/'/g, `'\\''`)}'`
const joinRemote = (...parts: string[]): string => parts.join('/').replace(/\/+/g, '/')

/** Logs in once and opens SFTP – changes nothing. */
export async function testServer(actor: Actor, req: { id?: unknown } | undefined): Promise<ServerTestResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators use servers.' }
  const id = String(req?.id ?? '')
  const c = await connect(id)
  let result: ServerTestResult
  if ('error' in c) result = { ok: false, error: c.error }
  else {
    result = await sf.realpath(c.sftp, '.').then(
      (home) => ({ ok: true as const, home }),
      (e: Error) => ({ ok: false as const, error: `Logged in, but could not read the home folder: ${e.message}` })
    )
    c.client.end()
  }
  await getPrisma().deployServer.update({ where: { id }, data: { lastCheckedAt: new Date(), lastError: result.ok ? null : result.error } }).catch(() => undefined)
  return result
}

// ---------- linking an app ----------

const SYSTEM_DIRS = /^\/(bin|boot|dev|etc|lib|lib32|lib64|libx32|proc|root|run|sbin|sys|usr|var|home|srv|opt|tmp|mnt|media|snap)?\/?$/

function cleanRemotePath(p: unknown): string | null {
  const s = String(p ?? '').trim().replace(/\/+$/, '')
  if (!s || s.length > 300 || /[\0\r\n\\]/.test(s) || s.startsWith('-') || s.startsWith('~')) return null
  if (s.split('/').some((x) => x === '..' || x === '.')) return null
  if (SYSTEM_DIRS.test(s || '/') || /^\/(etc|bin|sbin|boot|dev|proc|sys|usr|lib\w*)(\/|$)/.test(s)) return null
  if (s.startsWith('/') && s.split('/').filter(Boolean).length < 2) return null
  return s
}

export async function linkServer(actor: Actor, req: ServerLinkRequest | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators link apps to servers.' }
  const prisma = getPrisma()
  const app = await prisma.appUnit.findUnique({ where: { id: String(req?.appId ?? '') }, select: { id: true, name: true, path: true, framework: true, serverLink: true } })
  if (!app) return { ok: false, error: 'App not found.' }
  if (req?.unlink) {
    if (app.serverLink) {
      await prisma.serverDeployLink.delete({ where: { appId: app.id } })
      await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.serverUnlinked', targetType: 'AppUnit', targetId: app.id, details: { app: app.name } } })
    }
    return { ok: true }
  }
  if (deployKindOf(app.path, app.framework).kind === 'not-web') return { ok: false, error: 'This app is not a website.' }
  const server = await prisma.deployServer.findUnique({ where: { id: String(req?.serverId ?? '') } })
  if (!server) return { ok: false, error: 'Choose one of your servers.' }
  const remotePath = cleanRemotePath(req?.remotePath)
  if (!remotePath) return { ok: false, error: 'Enter the folder on the server for this app, e.g. /var/www/shop or apps/shop (inside the user\u2019s home). System folders, "..", "~" and the top level are not allowed.' }
  const cmd = String(req?.afterCommand ?? '').trim()
  if (cmd.length > 500 || /[\r\n\0]/.test(cmd)) return { ok: false, error: 'The command after upload must be one line of at most 500 characters.' }
  const data = { serverId: server.id, remotePath, afterCommand: cmd || null }
  await prisma.serverDeployLink.upsert({ where: { appId: app.id }, create: { appId: app.id, ...data, createdById: actor.id }, update: data })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.serverLinked', targetType: 'AppUnit', targetId: app.id, details: { app: app.name, server: server.label, folder: remotePath, command: cmd || null } } })
  return { ok: true }
}

// ---------- deploying ----------

interface Prepared {
  actorId: string
  appId: string
  serverId: string
  remotePath: string
  release: string
  folder: string
  isRoot: boolean
  commit: string
  afterCommand: string | null
  fingerprint: string
  expires: number
}
const prepared = new Map<string, Prepared>()
const filesFingerprint = (files: Array<{ rel: string; size: number; mtime: number }>): string => createHash('sha256').update(files.map((f) => `${f.rel}|${f.size}|${f.mtime}`).join('\n')).digest('hex')
const releaseName = (d = new Date()): string => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

/** What a deployment to the server will do, after reading (not changing) the folder there. */
export async function prepareServerDeploy(actor: Actor, req: { appId?: unknown } | undefined): Promise<ServerPrepareResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators deploy.' }
  const app = await getPrisma().appUnit.findUnique({ where: { id: String(req?.appId ?? '') }, select: { id: true, path: true, framework: true, serverLink: { include: { server: true } } } })
  if (!app) return { ok: false, error: 'App not found.' }
  const link = app.serverLink
  if (!link) return { ok: false, error: 'Link the app to a folder on one of your servers first.' }
  const kind = deployKindOf(app.path, app.framework)
  if (kind.kind === 'not-web') return { ok: false, error: 'This app is not a website.' }
  const built = kind.kind === 'static' || kind.kind === 'static-build'
  if (built && !kind.outputDir) return { ok: false, error: 'DDCC does not know where this app puts its built files.' }
  const folder = built ? resolve(app.path, kind.outputDir!) : app.path
  const isRoot = !built || kind.outputDir === '.'
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return { ok: false, error: `The built folder ${kind.outputDir} does not exist yet. Build the app first (its build script, e.g. npm run build).` }
  const c = collectUpload(folder, built && isRoot)
  if (c.error) return { ok: false, error: c.error }
  if (!c.files.length) return { ok: false, error: 'There are no files to send.' }
  if (built && !c.files.some((f) => f.rel === 'index.html')) return { ok: false, error: `${kind.outputDir} has no index.html at its top. Is this the right folder (has the app been built)?` }
  const warnings: string[] = []
  const builtAt = Math.max(...c.files.map((f) => f.mtime))
  let commit = ''
  const top = repoTopOf(app.path)
  if (top) {
    const log = (await runGit(top, ['log', '-1', '--format=%H%x1f%ct'])).out.trim().split('\x1f')
    commit = log[0] ?? ''
    if (built && !isRoot && log[1] && builtAt < Number(log[1]) * 1000) warnings.push('The built files are older than the last commit: build again so the server gets the latest changes.')
  }
  if (!built) warnings.push('The app\u2019s own files are sent; dependencies (node_modules) and hidden folders such as .env, .git or .next are not. Install and build on the server – that is what the command after upload is for.')
  if (!built && !link.afterCommand) warnings.push('No command after upload is set: DDCC only copies the files, nothing is installed or restarted on the server.')
  const secrets = c.skipped.filter((s) => /secret|key/.test(s.why))
  if (secrets.length) warnings.push(`${secrets.length} secret or key file(s) are NOT sent (${secrets.slice(0, 3).map((s) => s.path).join(', ')}). Put the settings the app needs on the server yourself.`)
  // Look at the folder on the server (read-only).
  const conn = await connect(link.serverId)
  if ('error' in conn) return { ok: false, error: conn.error }
  let otherEntries = 0
  let releases = 0
  let hasCurrent = false
  try {
    const st = await sf.lstat(conn.sftp, link.remotePath)
    if (st && !st.isDirectory()) return { ok: false, error: `${link.remotePath} on the server is not a folder.` }
    if (!st) warnings.push(`${link.remotePath} does not exist on the server yet; DDCC will create it.`)
    else {
      const names = await sf.readdir(conn.sftp, link.remotePath)
      otherEntries = names.filter((n) => n !== 'releases' && n !== 'current').length
      if (names.includes('releases')) releases = (await sf.readdir(conn.sftp, joinRemote(link.remotePath, 'releases')).catch(() => [])).length
      const cur = await sf.lstat(conn.sftp, joinRemote(link.remotePath, 'current'))
      if (cur && !cur.isSymbolicLink()) return { ok: false, error: `${link.remotePath}/current on the server is a real ${cur.isDirectory() ? 'folder' : 'file'}, not a link. DDCC never replaces it – move it away on the server or choose another folder.` }
      hasCurrent = !!cur
      if (otherEntries) warnings.push(`The folder already has ${otherEntries} other item(s); they stay untouched (DDCC adds releases/ and current next to them).`)
    }
  } catch (e) {
    return { ok: false, error: `Could not look at ${link.remotePath} on the server: ${e instanceof Error ? e.message : String(e)}` }
  } finally {
    conn.client.end()
  }
  for (const [k, v] of prepared) if (v.expires < Date.now()) prepared.delete(k)
  const token = randomBytes(16).toString('hex')
  const release = releaseName()
  prepared.set(token, { actorId: actor.id, appId: app.id, serverId: link.serverId, remotePath: link.remotePath, release, folder, isRoot: built && isRoot, commit, afterCommand: link.afterCommand, fingerprint: filesFingerprint(c.files), expires: Date.now() + 10 * 60 * 1000 })
  const s = link.server
  return {
    ok: true,
    prep: {
      token,
      serverLabel: s.label,
      address: `${s.username}@${s.host}:${s.port}`,
      hostKeyFingerprint: s.hostKeyFingerprint,
      remotePath: link.remotePath,
      release,
      sends: built ? 'built' : 'source',
      folder,
      files: c.files.length,
      bytes: c.files.reduce((n, f) => n + f.size, 0),
      sample: c.files.slice(0, 8).map((f) => f.rel),
      skipped: c.skipped.slice(0, 20),
      skippedTotal: c.skipped.length,
      afterCommand: link.afterCommand,
      otherEntries,
      releases,
      hasCurrent,
      commit: commit.slice(0, 7),
      builtAt: new Date(builtAt).toISOString(),
      warnings
    }
  }
}

const following = new Set<string>()
export const isServerFollowed = (id: string): boolean => following.has(id)

export async function startServerDeploy(actor: Actor, req: { token?: unknown; acceptTerms?: unknown } | undefined): Promise<DeployStartResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators deploy.' }
  const p = prepared.get(String(req?.token ?? ''))
  if (!p || p.expires < Date.now() || p.actorId !== actor.id) return { ok: false, error: 'This confirmation has expired. Press "Deploy to server…" again.' }
  if (req?.acceptTerms !== true) return { ok: false, error: 'Confirm that you have checked what will be sent and run.' }
  prepared.delete(String(req.token))
  const c = collectUpload(p.folder, p.isRoot)
  if (c.error || filesFingerprint(c.files) !== p.fingerprint) return { ok: false, error: 'The files changed since you confirmed. Press "Deploy to server…" again to see what will be sent.' }
  const prisma = getPrisma()
  const app = await prisma.appUnit.findUnique({ where: { id: p.appId }, select: { name: true, serverLink: { include: { server: { select: { label: true } } } } } })
  const link = app?.serverLink
  if (!app || !link || link.serverId !== p.serverId || link.remotePath !== p.remotePath || link.afterCommand !== p.afterCommand) return { ok: false, error: 'The app\u2019s server link changed since you confirmed. Press "Deploy to server…" again.' }
  const resourceName = `${link.server.label}:${p.remotePath}`
  const d = await prisma.deployment.create({ data: { appId: p.appId, target: 'VPS', resourceName, method: 'ssh', branch: p.release, commit: p.commit || '-', production: true, state: 'uploading', createdById: actor.id, providerId: p.release, message: `Copying ${c.files.length} file(s)…` } })
  following.add(d.id)
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.started', targetType: 'AppUnit', targetId: p.appId, details: { app: app.name, target: 'VPS', server: link.server.label, folder: p.remotePath, release: p.release, files: c.files.length, command: p.afterCommand } } })
  void runServerDeploy(actor, d.id, p, resourceName, c.files).catch(async (e) => {
    await prisma.deployment.update({ where: { id: d.id }, data: { state: 'error', message: `Deployment failed: ${e instanceof Error ? e.message : String(e)}`, finishedAt: new Date() } }).catch(() => undefined)
    following.delete(d.id)
  })
  const { row } = await import('./git-deploy')
  return { ok: true, deployment: row(d) }
}

async function runServerDeploy(actor: Actor, id: string, p: Prepared, resourceName: string, files: Array<{ rel: string; abs: string }>): Promise<void> {
  const prisma = getPrisma()
  const set = (state: DeploymentState, message: string): Promise<unknown> => prisma.deployment.update({ where: { id }, data: { state, message } })
  const finish = async (state: DeploymentState, message: string): Promise<void> => {
    await prisma.deployment.update({ where: { id }, data: { state, message, finishedAt: new Date() } })
    following.delete(id)
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'deploy.finished', targetType: 'AppUnit', targetId: p.appId, details: { target: 'VPS', server: resourceName, release: p.release, state, method: 'ssh' } } }).catch(() => undefined)
  }
  const conn = await connect(p.serverId)
  if ('error' in conn) return finish('error', conn.error)
  const { client, sftp } = conn
  const relDir = joinRemote(p.remotePath, 'releases', p.release)
  const notSwitched = `Nothing was switched: the site still uses the previous release. The partly copied folder releases/${p.release} stays on the server (DDCC never deletes files there).`
  try {
    // 1. The new release folder (must not exist yet).
    const made = new Set<string>()
    const ensure = async (dir: string): Promise<void> => {
      if (made.has(dir)) return
      const st = await sf.lstat(sftp, dir)
      if (st && !st.isDirectory()) throw new Error(`${dir} on the server is not a folder`)
      if (!st) {
        const parent = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''
        if (parent) await ensure(parent)
        await sf.mkdir(sftp, dir)
      }
      made.add(dir)
    }
    await ensure(joinRemote(p.remotePath, 'releases'))
    if (await sf.lstat(sftp, relDir)) throw new Error(`releases/${p.release} already exists on the server`)
    await sf.mkdir(sftp, relDir)
    made.add(relDir)
    // 2. The files, each created new.
    let n = 0
    for (const f of files) {
      const target = joinRemote(relDir, f.rel)
      await ensure(target.slice(0, target.lastIndexOf('/')))
      await sf.create(sftp, target, readFileSync(f.abs))
      if (++n % 50 === 0) await set('uploading', `Copied ${n} of ${files.length} file(s)…`)
    }
  } catch (e) {
    client.end()
    return finish('error', `Copying failed: ${e instanceof Error ? e.message : String(e)}. ${notSwitched}`)
  }
  // 3. Point "current" at the new release (only ever replacing a link).
  const current = joinRemote(p.remotePath, 'current')
  try {
    const cur = await sf.lstat(sftp, current)
    if (cur && !cur.isSymbolicLink()) throw new Error(`${current} became a real folder or file; DDCC does not replace it`)
    if (!cur) await sf.symlink(sftp, `releases/${p.release}`, current)
    else {
      const tmp = joinRemote(p.remotePath, `.current-${p.release}`)
      await sf.symlink(sftp, `releases/${p.release}`, tmp)
      if (!(await sf.posixRename(sftp, tmp, current))) {
        // The server has no atomic rename: remove the old LINK (never a folder – checked above), then move the new one.
        await sf.unlink(sftp, current)
        await sf.rename(sftp, tmp, current)
      }
    }
  } catch (e) {
    client.end()
    return finish('error', `Switching failed: ${e instanceof Error ? e.message : String(e)}. The files are complete in releases/${p.release}.`)
  }
  const done = `Files are in ${p.remotePath}/releases/${p.release}; "current" now points to it. Earlier releases are kept.`
  if (!p.afterCommand) {
    client.end()
    return finish('ready', done)
  }
  // 4. The administrator's own command, in the new release folder.
  await set('building', `${done} Running your command on the server…`)
  const absRel = await sf.realpath(sftp, relDir).catch(() => relDir)
  const out = await new Promise<{ code: number | null; text: string; timedOut: boolean }>((resolveRun) => {
    let text = ''
    let timer: NodeJS.Timeout | null = null
    client.exec(`cd ${q(absRel)} && ${p.afterCommand}`, (err, stream: ClientChannel) => {
      if (err) return resolveRun({ code: null, text: err.message, timedOut: false })
      const add = (b: Buffer): void => {
        text = (text + b.toString('utf8')).slice(-4000)
      }
      stream.on('data', add)
      stream.stderr.on('data', add)
      timer = setTimeout(() => {
        stream.close()
        resolveRun({ code: null, text, timedOut: true })
      }, smoke() ? 20000 : 15 * 60 * 1000)
      stream.on('close', (code: number | null) => {
        if (timer) clearTimeout(timer)
        resolveRun({ code: code ?? null, text, timedOut: false })
      })
    })
  })
  client.end()
  const tail = out.text.trim().split(/\r?\n/).slice(-6).join(' | ').slice(-600)
  if (out.timedOut) return finish('timeout', `${done} Your command did not finish within 15 minutes.${tail ? ` Last output: ${tail}` : ''}`)
  if (out.code !== 0) return finish('error', `${done} But your command failed (exit code ${out.code ?? '?'})${tail ? `: ${tail}` : '.'}`)
  return finish('ready', `${done} Your command finished.${tail ? ` Output: ${tail}` : ''}`)
}
