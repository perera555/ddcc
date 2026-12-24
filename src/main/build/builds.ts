import { shell } from 'electron'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import type { BuildArtifact, BuildRow } from '../../shared/build'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { deployKindOf } from '../deploy/planner'
import { startBuildTask } from '../runner/app-runner'

/**
 * Phase 10 step 2: runs an app's approved build script and keeps what it produced.
 * Outputs are COPIED into DDCC's data folder, one folder per project / app / build
 * (builds/<project>/<app>/<time>) – the project's own files are not moved or deleted.
 * Only files written by this build (newer than its start) are taken.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const buildsRoot = (): string => join(paths.root, 'builds')
const active = new Set<string>()
const MAX_FILE = 4 * 1024 * 1024 * 1024

const KIND: Record<string, string> = { '.exe': 'Windows EXE', '.msi': 'Windows MSI', '.msix': 'Windows MSIX', '.appx': 'Windows APPX', '.apk': 'Android APK', '.aab': 'Android AAB', '.ipa': 'iOS IPA', '.dmg': 'macOS DMG', '.pkg': 'macOS PKG', '.appimage': 'Linux AppImage', '.deb': 'Linux DEB', '.zip': 'ZIP' }
const safe = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'app'
const stamp = (d = new Date()): string => d.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').slice(0, 19)

/** Package files (installers, APKs …) written after `since` in the usual output folders of the packagers. */
function findPackages(dir: string, since: number): string[] {
  let pkg: Record<string, any> = {}
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch {
    /* no package.json */
  }
  const roots = [pkg?.build?.directories?.output, 'dist', 'release', 'out/make', 'android/app/build/outputs', 'build/app/outputs', 'src-tauri/target/release/bundle'].filter((x): x is string => typeof x === 'string')
  const found = new Set<string>()
  const walk = (d: string, depth: number): void => {
    if (depth > 6 || !existsSync(d)) return
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isSymbolicLink() || e.name === 'node_modules' || /-unpacked$/.test(e.name)) continue
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (e.isFile() && KIND[extname(e.name).toLowerCase()] && !e.name.endsWith('.blockmap')) {
        const st = statSync(p)
        if (st.mtimeMs >= since && st.size <= MAX_FILE) found.add(p)
      }
    }
  }
  for (const r of roots) {
    const p = resolve(dir, r)
    if (p.startsWith(resolve(dir))) walk(p, 0)
  }
  return [...found]
}

function folderBytes(d: string): number {
  let n = 0
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name)
    if (e.isDirectory()) n += folderBytes(p)
    else if (e.isFile()) n += statSync(p).size
  }
  return n
}
function newestIn(d: string): number {
  let t = 0
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name)
    if (e.isDirectory()) t = Math.max(t, newestIn(p))
    else if (e.isFile()) t = Math.max(t, statSync(p).mtimeMs)
  }
  return t
}

export async function startBuild(actor: Actor, req: { appId?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators build apps.' }
  const prisma = getPrisma()
  const app = await prisma.appUnit.findUnique({ where: { id: String(req?.appId ?? '') }, select: { id: true, name: true, path: true, framework: true, buildCommand: true, project: { select: { slug: true, name: true } } } })
  if (!app) return { ok: false, error: 'App not found.' }
  if (active.has(app.id)) return { ok: false, error: `${app.name} is already being built.` }
  let buildId = ''
  const started = await startBuildTask(app.id, actor.id, (r) => {
    void finish(() => buildId, app, r).catch(async (e) => {
      await prisma.build.update({ where: { id: buildId }, data: { state: 'failed', message: `Collecting the outputs failed: ${e instanceof Error ? e.message : String(e)}`, finishedAt: new Date() } }).catch(() => undefined)
      active.delete(app.id)
    })
  })
  if (!started.ok) return started
  active.add(app.id)
  buildId = (await prisma.build.create({ data: { appId: app.id, command: started.command ?? app.buildCommand ?? '', state: 'running', createdById: actor.id } })).id
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'build.started', targetType: 'AppUnit', targetId: app.id, details: { app: app.name, project: app.project.name, command: started.command } } })
  return { ok: true }
}

const buildingAll = new Set<string>()

/**
 * Phase 5 step 2: build every app of the project that has an approved build script, one after another
 * (each with its own separate outputs, as a single build). A failed build does not stop the others.
 */
export async function buildAll(actor: Actor, req: { projectId?: unknown } | undefined): Promise<{ ok: true; queued: string[]; skipped: { name: string; why: string }[] } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators build apps.' }
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') }, select: { id: true, name: true, apps: { select: { id: true, name: true, buildCommand: true, commandsApproved: true }, orderBy: [{ startOrder: 'asc' }, { name: 'asc' }] } } })
  if (!project) return { ok: false, error: 'Project not found.' }
  if (buildingAll.has(project.id)) return { ok: false, error: `${project.name} is already being built.` }
  const skipped: { name: string; why: string }[] = []
  const queue = project.apps.filter((a) => {
    const why = !a.buildCommand ? 'has no build script' : !a.commandsApproved ? 'its build script is not approved' : active.has(a.id) ? 'is already being built' : null
    if (why) skipped.push({ name: a.name, why })
    return !why
  })
  if (!queue.length) return { ok: false, error: `Nothing to build: ${skipped.map((x) => `${x.name} ${x.why}`).join('; ') || 'the project has no apps'}.` }
  buildingAll.add(project.id)
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'build.allStarted', targetType: 'Project', targetId: project.id, details: { project: project.name, apps: queue.map((a) => a.name), skipped } } })
  void (async () => {
    try {
      for (const a of queue) {
        const r = await startBuild(actor, { appId: a.id })
        if (!r.ok) {
          await prisma.auditLog.create({ data: { actorId: actor.id, action: 'app.buildFailed', targetType: 'AppUnit', targetId: a.id, details: { app: a.name, error: r.error, buildAll: true } } })
          continue
        }
        while (active.has(a.id)) await new Promise((x) => setTimeout(x, 500))
      }
    } finally {
      buildingAll.delete(project.id)
    }
  })()
  return { ok: true, queued: queue.map((a) => a.name), skipped }
}

async function finish(idOf: () => string, app: { id: string; name: string; path: string; framework: string | null; project: { slug: string; name: string } }, r: { exitCode: number | null; stopped: boolean; startedAt: Date; lines: string[] }): Promise<void> {
  const prisma = getPrisma()
  // The row is written right after the task started; wait for it if the build was very quick.
  for (let i = 0; i < 100 && !idOf(); i++) await new Promise((x) => setTimeout(x, 50))
  const id = idOf()
  const log = r.lines.join('\n').slice(-6000)
  if (r.stopped || r.exitCode !== 0) {
    await prisma.build.update({ where: { id }, data: { state: r.stopped ? 'stopped' : 'failed', exitCode: r.exitCode, log, finishedAt: new Date(), message: r.stopped ? 'Stopped before it finished; nothing was collected.' : 'The build script failed; nothing was collected. See the log.' } })
    active.delete(app.id)
    return
  }
  const since = r.startedAt.getTime() - 2000
  const dest = join(buildsRoot(), safe(app.project.slug), safe(app.name), stamp(r.startedAt))
  const artifacts: BuildArtifact[] = []
  let bytes = 0
  const kind = deployKindOf(app.path, app.framework)
  if (kind.outputDir && kind.outputDir !== '.' && kind.kind !== 'not-web') {
    const out = resolve(app.path, kind.outputDir)
    if (out.startsWith(resolve(app.path) + sep) && existsSync(out) && statSync(out).isDirectory() && newestIn(out) >= since) {
      mkdirSync(dest, { recursive: true })
      cpSync(out, join(dest, 'web'), { recursive: true, dereference: false, filter: (src) => !/[\\/]node_modules([\\/]|$)/.test(src) })
      const n = folderBytes(join(dest, 'web'))
      artifacts.push({ name: 'web', kind: 'Web build (folder)', bytes: n, from: relative(app.path, out) })
      bytes += n
    }
  }
  for (const f of findPackages(app.path, since)) {
    mkdirSync(dest, { recursive: true })
    let name = basename(f)
    if (artifacts.some((a) => a.name === name)) name = `${basename(f, extname(f))}-${artifacts.length}${extname(f)}`
    cpSync(f, join(dest, name))
    const n = statSync(f).size
    artifacts.push({ name, kind: KIND[extname(f).toLowerCase()] ?? 'File', bytes: n, from: relative(app.path, f) })
    bytes += n
  }
  await prisma.build.update({
    where: { id },
    data: {
      state: 'succeeded',
      exitCode: 0,
      log,
      finishedAt: new Date(),
      outputPath: artifacts.length ? dest : null,
      artifacts: artifacts as never,
      bytes: BigInt(bytes),
      message: artifacts.length ? `Kept ${artifacts.length} output(s) in DDCC's builds folder; the project's own files were not changed by DDCC.` : 'The script finished, but DDCC found no new build output (web folder or package file) to keep.'
    }
  })
  active.delete(app.id)
}

const rowOf = (b: { id: string; appId: string; command: string; state: string; exitCode: number | null; log: string | null; outputPath: string | null; artifacts: unknown; bytes: bigint; message: string | null; startedAt: Date; finishedAt: Date | null }): BuildRow => ({
  id: b.id,
  appId: b.appId,
  command: b.command,
  state: b.state as BuildRow['state'],
  exitCode: b.exitCode,
  log: b.log,
  outputPath: b.outputPath,
  artifacts: (b.artifacts as BuildArtifact[] | null) ?? [],
  bytes: Number(b.bytes),
  message: b.message,
  startedAt: b.startedAt.toISOString(),
  finishedAt: b.finishedAt?.toISOString() ?? null
})

/** Build history of a project's apps (newest first, 10 per app). */
export async function buildHistory(actor: Actor, req: { projectId?: unknown } | undefined): Promise<BuildRow[] | null> {
  if (!isAdmin(actor)) return null
  const prisma = getPrisma()
  const rows = await prisma.build.findMany({ where: { app: { projectId: String(req?.projectId ?? '') } }, orderBy: { startedAt: 'desc' }, take: 200 })
  for (const b of rows)
    if (b.state === 'running' && !active.has(b.appId)) {
      // DDCC was closed during the build.
      await prisma.build.updateMany({ where: { id: b.id, state: 'running' }, data: { state: 'unknown', message: 'DDCC was closed during this build; its result is not known.', finishedAt: new Date() } })
      Object.assign(b, await prisma.build.findUnique({ where: { id: b.id } }))
    }
  const per = new Map<string, number>()
  return rows.filter((b) => (per.set(b.appId, (per.get(b.appId) ?? 0) + 1).get(b.appId) ?? 0) <= 10).map(rowOf)
}

/** Opens a build's output folder in Explorer (only folders inside DDCC's builds folder). */
export async function openBuild(actor: Actor, req: { id?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators open builds.' }
  const b = await getPrisma().build.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!b?.outputPath) return { ok: false, error: 'This build kept no outputs.' }
  const p = resolve(b.outputPath)
  if (!p.startsWith(resolve(buildsRoot()) + sep) || !existsSync(p)) return { ok: false, error: 'The output folder no longer exists.' }
  if (process.env['DDCC_SMOKE_TEST'] === '1') return { ok: true }
  const err = await shell.openPath(p)
  return err ? { ok: false, error: err } : { ok: true }
}

/** Removes a build's kept outputs (DDCC's copy only) after confirmation; the history line stays. */
async function removeOutputs(actorId: string, b: { id: string; appId: string; outputPath: string | null; bytes: bigint }): Promise<number> {
  if (!b.outputPath) return 0
  const p = resolve(b.outputPath)
  if (!p.startsWith(resolve(buildsRoot()) + sep)) throw new Error('not inside DDCC\u2019s builds folder')
  rmSync(p, { recursive: true, force: true })
  await getPrisma().build.update({ where: { id: b.id }, data: { outputPath: null, message: `Outputs removed ${new Date().toLocaleString()} (${(Number(b.bytes) / 1024 / 1024).toFixed(1)} MB freed).` } })
  await getPrisma().auditLog.create({ data: { actorId, action: 'build.removed', targetType: 'AppUnit', targetId: b.appId, details: { build: b.id, bytes: Number(b.bytes) } } })
  return Number(b.bytes)
}

export async function removeBuild(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators remove builds.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm removing the outputs.' }
  const b = await getPrisma().build.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!b?.outputPath) return { ok: false, error: 'This build has no kept outputs.' }
  if (b.state === 'running') return { ok: false, error: 'The build is still running.' }
  await removeOutputs(actor.id, b)
  return { ok: true }
}

/** Older kept outputs of a project's apps beyond the newest `keep` per app: a preview, or removed when confirmed. */
export async function removeOlderBuilds(actor: Actor, req: { projectId?: unknown; keep?: unknown; confirm?: unknown } | undefined): Promise<{ ok: true; builds: number; bytes: number; removed: boolean } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators remove builds.' }
  const keep = Math.max(1, Math.min(50, Number(req?.keep) || 3))
  const rows = await getPrisma().build.findMany({ where: { app: { projectId: String(req?.projectId ?? '') }, outputPath: { not: null }, state: { not: 'running' } }, orderBy: { startedAt: 'desc' } })
  const per = new Map<string, number>()
  const old = rows.filter((b) => (per.set(b.appId, (per.get(b.appId) ?? 0) + 1).get(b.appId) ?? 0) > keep)
  const bytes = old.reduce((n, b) => n + Number(b.bytes), 0)
  if (req?.confirm !== true) return { ok: true, builds: old.length, bytes, removed: false }
  for (const b of old) await removeOutputs(actor.id, b)
  return { ok: true, builds: old.length, bytes, removed: true }
}
