import { existsSync, mkdirSync, openSync, readSync, closeSync, fstatSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { APP_ROLES, type AppRoleKey } from '../../shared/projects'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { analyzeFolder, checkFolder } from './analyzer'
import { clonedByDdcc, forbiddenFolders, startCommand } from './projects'

/**
 * Phase 5 step 1: a master project made of several sources – more folders, GitHub downloads or ZIP archives can be
 * added to an existing project at any time, each app keeping its own folder and its own Git history (nothing is
 * merged or moved). ZIP archives are unpacked by DDCC's own strict reader: no paths outside the target folder, no
 * links, no encrypted entries, size limits against "zip bombs", and the target folder must be new.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const MAX_ENTRIES = 50000
const MAX_TOTAL = 2 * 1024 * 1024 * 1024
const MAX_ENTRY = 512 * 1024 * 1024

interface ZipEntry {
  name: string
  method: number
  flags: number
  compressed: number
  size: number
  offset: number
  external: number
  madeBy: number
}

/** Reads the archive's table of contents (end record + central directory). */
function zipEntries(fd: number, fileSize: number): ZipEntry[] {
  const tail = Math.min(fileSize, 65557)
  const buf = Buffer.alloc(tail)
  readSync(fd, buf, 0, tail, fileSize - tail)
  let eocd = -1
  for (let i = tail - 22; i >= 0; i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  if (eocd < 0) throw new Error('This is not a ZIP archive (or it is damaged).')
  const count = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('Very large ZIP archives (ZIP64) are not supported. Unpack it with Windows and add the folder instead.')
  if (count > MAX_ENTRIES) throw new Error(`The archive has more than ${MAX_ENTRIES} entries.`)
  if (cdOffset + cdSize > fileSize) throw new Error('The archive is damaged.')
  const cd = Buffer.alloc(cdSize)
  readSync(fd, cd, 0, cdSize, cdOffset)
  const out: ZipEntry[] = []
  let p = 0
  for (let i = 0; i < count; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('The archive is damaged.')
    const nameLen = cd.readUInt16LE(p + 28)
    const extraLen = cd.readUInt16LE(p + 30)
    const commentLen = cd.readUInt16LE(p + 32)
    const flags = cd.readUInt16LE(p + 8)
    out.push({
      madeBy: cd.readUInt16LE(p + 4),
      flags,
      method: cd.readUInt16LE(p + 10),
      compressed: cd.readUInt32LE(p + 20),
      size: cd.readUInt32LE(p + 24),
      external: cd.readUInt32LE(p + 38),
      offset: cd.readUInt32LE(p + 42),
      name: cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen)
    })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** A safe relative path inside the target, or an error text. */
function safeName(name: string): string | null {
  const n = name.replace(/\\/g, '/')
  if (!n || n.startsWith('/') || /^[a-z]:/i.test(n) || n.includes('\0')) return null
  const parts = n.split('/').filter((x) => x !== '')
  if (parts.some((x) => x === '..' || x === '.' || /[<>:"|?*]/.test(x) || /[. ]$/.test(x))) return null
  return parts.join('/')
}

/** Unpacks a ZIP archive into a NEW folder (inside the chosen parent). Nothing existing is overwritten. */
export async function extractZip(actor: Actor, req: { zipPath?: unknown; destParent?: unknown; folderName?: unknown } | undefined): Promise<{ ok: true; path: string; files: number; bytes: number } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators import ZIP archives.' }
  const zipPath = String(req?.zipPath ?? '')
  if (!/\.zip$/i.test(zipPath) || !existsSync(zipPath) || !statSync(zipPath).isFile()) return { ok: false, error: 'Choose a .zip file.' }
  const parent = await checkFolder(req?.destParent, forbiddenFolders())
  if (!parent.ok) return { ok: false, error: `Where to unpack: ${parent.error}` }
  const folderName = String(req?.folderName ?? '').trim()
  if (!/^[\w][\w .-]{0,79}$/.test(folderName) || /[. ]$/.test(folderName)) return { ok: false, error: 'Give the new folder a simple name (letters, digits, space, . _ -).' }
  const target = join(parent.path, folderName)
  if (existsSync(target)) return { ok: false, error: `${target} already exists. DDCC unpacks only into a new folder.` }
  const fd = openSync(zipPath, 'r')
  try {
    const entries = zipEntries(fd, fstatSync(fd).size)
    // Check everything before writing anything.
    let total = 0
    const plan: Array<{ e: ZipEntry; rel: string; dir: boolean }> = []
    for (const e of entries) {
      const rel = safeName(e.name)
      if (rel === null) return { ok: false, error: `Unsafe path in the archive: "${e.name}". Nothing was unpacked.` }
      if (e.flags & 0x1) return { ok: false, error: 'The archive is password-protected. Nothing was unpacked.' }
      const unixMode = e.madeBy >> 8 === 3 ? e.external >>> 16 : 0
      if ((unixMode & 0o170000) === 0o120000) return { ok: false, error: `The archive contains a link ("${e.name}"); DDCC does not unpack links. Nothing was unpacked.` }
      const dir = e.name.endsWith('/') || e.name.endsWith('\\')
      if (!dir && e.method !== 0 && e.method !== 8) return { ok: false, error: `"${e.name}" uses a compression DDCC cannot read. Unpack it with Windows and add the folder instead.` }
      if (e.size > MAX_ENTRY) return { ok: false, error: `"${e.name}" is larger than 512 MB.` }
      if (!dir && e.compressed > 0 && e.size / e.compressed > 1000) return { ok: false, error: `"${e.name}" expands suspiciously much (possible "zip bomb"). Nothing was unpacked.` }
      total += e.size
      if (total > MAX_TOTAL) return { ok: false, error: 'The archive unpacks to more than 2 GB.' }
      if (rel) plan.push({ e, rel, dir })
    }
    if (!plan.some((x) => !x.dir)) return { ok: false, error: 'The archive has no files.' }
    const seen = new Set<string>()
    for (const { rel } of plan) {
      if (seen.has(rel.toLowerCase())) return { ok: false, error: `"${rel}" is in the archive twice. Nothing was unpacked.` }
      seen.add(rel.toLowerCase())
    }
    mkdirSync(target)
    const root = resolve(target)
    let files = 0
    for (const { e, rel, dir } of plan) {
      const out = resolve(root, ...rel.split('/'))
      if (!out.startsWith(root + sep)) throw new Error(`unsafe path ${rel}`)
      if (dir) {
        mkdirSync(out, { recursive: true })
        continue
      }
      const head = Buffer.alloc(30)
      readSync(fd, head, 0, 30, e.offset)
      if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`"${e.name}" is damaged`)
      const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
      const raw = Buffer.alloc(e.compressed)
      readSync(fd, raw, 0, e.compressed, start)
      const data = e.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: e.size + 1 })
      if (data.length !== e.size) throw new Error(`"${e.name}" does not have the size the archive states`)
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, data, { flag: 'wx' })
      files++
    }
    await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'project.zipUnpacked', targetType: 'Folder', targetId: target, details: { zip: zipPath, files, bytes: total } } })
    // A single top folder (as in GitHub's "Download ZIP") is the project itself.
    const top = readdirSync(target, { withFileTypes: true })
    const inner = top.length === 1 && top[0]!.isDirectory() ? join(target, top[0]!.name) : target
    return { ok: true, path: inner, files, bytes: total }
  } catch (e) {
    return { ok: false, error: `Unpacking stopped: ${e instanceof Error ? e.message : String(e)}. The partly unpacked folder ${target} was left for you to look at (DDCC deletes nothing).` }
  } finally {
    closeSync(fd)
  }
}

const sameOrInside = (a: string, b: string): boolean => {
  const x = a.toLowerCase().replace(/[\\/]+$/, '')
  const y = b.toLowerCase().replace(/[\\/]+$/, '')
  return x === y || x.startsWith(`${y}\\`) || y.startsWith(`${x}\\`)
}

/** Adds the apps found in another folder (local, a GitHub download or an unpacked ZIP) to an existing project. */
export async function addAppsToProject(actor: Actor, req: { projectId?: unknown; path?: unknown; role?: unknown } | undefined): Promise<{ ok: true; apps: string[] } | { ok: false; error: string }> {
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') }, select: { id: true, name: true, ownerId: true, rootPath: true, apps: { select: { name: true, path: true } } } })
  if (!project) return { ok: false, error: 'Project not found.' }
  if (!isAdmin(actor) && project.ownerId !== actor.id) return { ok: false, error: 'Only the project owner or an administrator adds apps.' }
  const role = req?.role ? (String(req.role) as AppRoleKey) : null
  if (role && !APP_ROLES.includes(role)) return { ok: false, error: 'Unknown role.' }
  const folder = await checkFolder(req?.path, forbiddenFolders())
  if (!folder.ok) return folder
  if (project.rootPath && sameOrInside(project.rootPath, folder.path)) return { ok: false, error: `This folder is part of the project's own folder already. Use "Read the project again" to pick up apps inside it.` }
  const all = await prisma.project.findMany({ select: { name: true, rootPath: true, apps: { select: { path: true } } } })
  const clash = all.find((p) => (p.rootPath && sameOrInside(p.rootPath, folder.path)) || p.apps.some((a) => sameOrInside(a.path, folder.path)))
  if (clash) return { ok: false, error: `This folder already belongs to the project "${clash.name}".` }
  const scan = await analyzeFolder(folder.path)
  if (!scan.ok) return scan
  const a = scan.analysis
  if (!a.apps.length) return { ok: false, error: 'No application was found in this folder.' }
  const used = new Set(project.apps.map((x) => x.name.toLowerCase()))
  const now = new Date()
  const created: string[] = []
  await prisma.$transaction(async (tx) => {
    for (const ap of a.apps) {
      let name = ap.name
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${ap.name} (${n})`
      used.add(name.toLowerCase())
      const r = a.apps.length === 1 && role ? role : ap.role
      await tx.appUnit.create({
        data: {
          projectId: project.id,
          name,
          role: r,
          sourceType: clonedByDdcc(actor, folder.path) ? 'GITHUB' : 'LOCAL',
          path: ap.relPath ? join(folder.path, ...ap.relPath.split('/')) : folder.path,
          repoUrl: a.git?.remote ?? null,
          branch: a.git?.branch ?? null,
          framework: ap.frameworkKey,
          language: ap.language,
          packageManager: ap.packageManager,
          startCommand: startCommand(ap, ap.startScript),
          buildCommand: startCommand(ap, ap.buildScript),
          port: ap.port,
          startOrder: ['API', 'BACKEND', 'WORKER'].includes(r) ? 0 : 1 + project.apps.length + created.length,
          commandsApproved: false,
          analysis: ap as never,
          lastAnalyzedAt: now
        }
      })
      created.push(name)
    }
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'project.appsAdded', targetType: 'Project', targetId: project.id, details: { path: folder.path, apps: created, repository: a.git?.remote ?? null } } })
  })
  return { ok: true, apps: created }
}
