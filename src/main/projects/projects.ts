import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import {
  PART_LABELS,
  PART_ROLES,
  PROJECT_NAME_MAX,
  PROJECT_NAME_MIN,
  parseRepoUrl,
  slugify,
  validateBranch,
  validateFolderName,
  type AddPartsInput,
  type AddProjectInput,
  type AddProjectResult,
  type CloneJob,
  type CloneRequest,
  type StartCloneResult,
  type DetectedApp,
  type PartRole,
  type ProjectAnalysis,
  type ProjectDetails,
  type ProjectRow,
  type ScanResult
} from '../../shared/projects'
import type { Actor } from '../auth/auth-service'
import { runGitClone } from '../core/safe-exec'
import { githubAuth, maskToken, type GitAuth } from '../git/github-auth'
import { getPrisma } from '../database/client'
import { createLocalDatabase } from '../database/project-databases'
import { autoFillRunSettings } from './readiness'
import { mariaStatus } from '../database/mariadb-manager'
import { limitDenied } from '../users/entitlements'
import { analyzeFolder, checkFolder } from './analyzer'

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'

/** Folders that can never be a project (or contain one): Windows, programs, and DDCC's own data. */
export function forbiddenFolders(): string[] {
  const env = process.env
  return [env['SystemRoot'], env['ProgramFiles'], env['ProgramFiles(x86)'], env['ProgramData'], app.getPath('userData')].filter((p): p is string => !!p)
}

/** Native folder picker. Returns the chosen folder or null when cancelled. */
export async function pickFolder(sender: WebContents): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const options = { title: 'Choose the project folder', properties: ['openDirectory' as const] }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return res.canceled ? null : (res.filePaths[0] ?? null)
}

export async function pickZip(sender: WebContents): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const options = { title: 'Choose a ZIP archive', properties: ['openFile' as const], filters: [{ name: 'ZIP archives', extensions: ['zip'] }] }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return res.canceled ? null : (res.filePaths[0] ?? null)
}

/** Read-only scan of a folder: nothing is written, nothing is run. */
export async function scanProject(req: { path?: unknown } | undefined): Promise<ScanResult> {
  const folder = await checkFolder(req?.path, forbiddenFolders())
  if (!folder.ok) return folder
  return analyzeFolder(folder.path)
}

export function startCommand(a: DetectedApp, script: string | null): string | null {
  if (!script) return null
  const pm = a.packageManager && ['npm', 'pnpm', 'yarn', 'bun'].includes(a.packageManager) ? a.packageManager : 'npm'
  return `${pm} run ${script}`
}

async function uniqueSlug(name: string): Promise<string> {
  const prisma = getPrisma()
  const base = slugify(name)
  for (let i = 1; i < 100; i++) {
    const slug = i === 1 ? base : `${base}-${i}`
    if (!(await prisma.project.findUnique({ where: { slug } }))) return slug
  }
  return `${base}-${Date.now()}`
}

/** Creates the project's database on DDCC's PostgreSQL, trying name, name_2 … if the name is taken. */
async function arrangeDatabase(actor: Actor, projectId: string, projectName: string, a: ProjectAnalysis): Promise<{ database: string | null; note: string | null }> {
  if (!isAdmin(actor)) return { database: null, note: 'Only administrators can create databases. Ask an administrator to create one for this project.' }
  if (!a.databasePlan.canCreate || !a.databasePlan.suggestedName) return { database: null, note: a.databasePlan.reason }
  const engine = a.databasePlan.engine === 'mysql' ? 'mariadb' : 'postgresql'
  if (engine === 'mariadb' && mariaStatus().state !== 'running') {
    return { database: null, note: mariaStatus().installed ? 'The project uses MySQL: start MariaDB on the Databases tab, then press "Create database" in the project\'s "Ready to run".' : 'The project uses MySQL: install MariaDB with one click in the project\'s "Ready to run" (or on the Databases tab); DDCC then creates its database.' }
  }
  const base = a.databasePlan.suggestedName.slice(0, 37)
  for (let i = 1; i <= 9; i++) {
    const name = i === 1 ? base : `${base}_${i}`
    const res = await createLocalDatabase(actor, { label: projectName.slice(0, 80), name, projectId, engine })
    if (res.ok) return { database: name, note: null }
    if (!/already exists/.test(res.fieldErrors?.name ?? '')) return { database: null, note: `The project was saved, but the database was not created: ${res.fieldErrors?.name ?? res.error}` }
  }
  return { database: null, note: 'The project was saved, but no free database name was found. Create one on the Databases tab.' }
}

/**
 * Saves a scanned folder as a project with its applications, all details filled in from the scan.
 * The folder is scanned again here (the request only names it), nothing in it is changed, and no
 * script is approved: commandsApproved stays false until an administrator approves them.
 */
export async function addProject(actor: Actor, raw: AddProjectInput | undefined): Promise<AddProjectResult> {
  const prisma = getPrisma()
  const name = String(raw?.name ?? '').trim()
  if (name.length < PROJECT_NAME_MIN || name.length > PROJECT_NAME_MAX) return { ok: false, error: `Project name must be ${PROJECT_NAME_MIN}–${PROJECT_NAME_MAX} characters.` }
  const folder = await checkFolder(raw?.path, forbiddenFolders())
  if (!folder.ok) return folder
  // Compared here, not in SQL: Windows paths are case-insensitive and full of backslashes (LIKE escapes).
  const existing = await prisma.project.findMany({ where: { rootPath: { not: null } }, select: { name: true, rootPath: true } })
  const clash = existing.find((p) => p.rootPath!.toLowerCase() === folder.path.toLowerCase())
  if (clash) return { ok: false, error: `This folder is already the project "${clash.name}".` }
  if (!isAdmin(actor)) {
    const used = await prisma.project.count({ where: { ownerId: actor.id } })
    const limit = await limitDenied(actor.id, 'maxProjects', used)
    if (limit) return { ok: false, error: limit }
  }
  const scan = await analyzeFolder(folder.path)
  if (!scan.ok) return scan
  const a = scan.analysis
  const description = String(raw?.description ?? '').trim().slice(0, 500) || a.details.description
  const slug = await uniqueSlug(name)
  const now = new Date()
  const sourceType = clonedByDdcc(actor, folder.path) ? ('GITHUB' as const) : ('LOCAL' as const)
  const stored = {
    details: a.details,
    git: a.git,
    envFiles: a.envFiles,
    envExampleKeys: a.envExampleKeys,
    hasDocker: a.hasDocker,
    fileCount: a.fileCount,
    sizeBytes: a.sizeBytes,
    truncated: a.truncated,
    warnings: a.warnings,
    databasePlan: a.databasePlan,
    dataFiles: a.dataFiles
  }

  const project = await prisma.$transaction(async (tx) => {
    const p = await tx.project.create({
      data: { name, slug, description, ownerId: actor.id, rootPath: folder.path, analysis: stored as never, lastAnalyzedAt: now }
    })
    for (const [i, ap] of a.apps.entries()) {
      await tx.appUnit.create({
        data: {
          projectId: p.id,
          name: ap.name,
          role: ap.role,
          sourceType,
          path: ap.relPath ? join(folder.path, ...ap.relPath.split('/')) : folder.path,
          repoUrl: a.git?.remote ?? null,
          branch: a.git?.branch ?? null,
          framework: ap.frameworkKey,
          language: ap.language,
          packageManager: ap.packageManager,
          startCommand: startCommand(ap, ap.startScript),
          buildCommand: startCommand(ap, ap.buildScript),
          port: ap.port,
          startOrder: ['API', 'BACKEND', 'WORKER'].includes(ap.role) ? 0 : 1 + i,
          commandsApproved: false,
          analysis: ap as never,
          lastAnalyzedAt: now
        }
      })
    }
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'project.added',
        targetType: 'Project',
        targetId: p.id,
        details: { name, path: folder.path, apps: a.apps.map((x) => `${x.name} (${x.framework})`) }
      }
    })
    return p
  })

  const db = raw?.createDatabase ? await arrangeDatabase(actor, project.id, name, a) : { database: null, note: null }
  // Settings filled in automatically: database settings and random secret keys (no project file is written).
  if (isAdmin(actor)) await autoFillRunSettings(actor, { projectId: project.id }).catch(() => undefined)
  return { ok: true, id: project.id, apps: a.apps.length, database: db.database, databaseNote: db.note }
}

// ── A project in separate parts (admin, backend, user) ──────────────────────

const sameOrInside = (a: string, b: string): boolean => {
  const x = a.toLowerCase().replace(/[\\/]+$/, '')
  const y = b.toLowerCase().replace(/[\\/]+$/, '')
  return x === y || x.startsWith(`${y}\\`) || y.startsWith(`${x}\\`)
}

/**
 * Saves a project whose admin panel, backend and user app live in separate folders or repositories
 * (one, two or three of them). Each folder is read again here, nothing in it is changed or run, and no
 * script is approved. The backend starts first, owns the database migrations, and the other parts
 * are recorded as needing it.
 */
export async function addProjectFromParts(actor: Actor, raw: AddPartsInput | undefined): Promise<AddProjectResult> {
  const prisma = getPrisma()
  const name = String(raw?.name ?? '').trim()
  if (name.length < PROJECT_NAME_MIN || name.length > PROJECT_NAME_MAX) return { ok: false, error: `Project name must be ${PROJECT_NAME_MIN}–${PROJECT_NAME_MAX} characters.` }
  const list = Array.isArray(raw?.parts) ? raw!.parts : []
  if (list.length < 1 || list.length > 3) return { ok: false, error: 'Add at least one part (admin panel, backend or user app).' }
  const parts: Array<{ role: PartRole; path: string }> = []
  for (const p of list) {
    const role = String(p?.role ?? '') as PartRole
    if (!PART_ROLES.includes(role)) return { ok: false, error: 'Unknown part.' }
    if (parts.some((x) => x.role === role)) return { ok: false, error: `The ${PART_LABELS[role].toLowerCase()} is listed twice.` }
    const folder = await checkFolder(p?.path, forbiddenFolders())
    if (!folder.ok) return { ok: false, error: `${PART_LABELS[role]}: ${folder.error}` }
    const other = parts.find((x) => sameOrInside(x.path, folder.path))
    if (other) return { ok: false, error: `${PART_LABELS[role]} and ${PART_LABELS[other.role].toLowerCase()} must be separate folders (one may not be inside the other).` }
    parts.push({ role, path: folder.path })
  }
  // A folder can belong to one project only (as its folder or as one of its apps).
  const projects = await prisma.project.findMany({ select: { name: true, rootPath: true, apps: { select: { path: true } } } })
  for (const part of parts) {
    const clash = projects.find((p) => (p.rootPath && sameOrInside(p.rootPath, part.path)) || p.apps.some((a) => a.path.toLowerCase() === part.path.toLowerCase()))
    if (clash) return { ok: false, error: `${PART_LABELS[part.role]}: this folder already belongs to the project "${clash.name}".` }
  }
  if (!isAdmin(actor)) {
    const used = await prisma.project.count({ where: { ownerId: actor.id } })
    const limit = await limitDenied(actor.id, 'maxProjects', used)
    if (limit) return { ok: false, error: limit }
  }

  const read: Array<{ role: PartRole; path: string; a: ProjectAnalysis; app: DetectedApp }> = []
  for (const part of parts) {
    const scan = await analyzeFolder(part.path)
    if (!scan.ok) return { ok: false, error: `${PART_LABELS[part.role]}: ${scan.error}` }
    const app = scan.analysis.apps.find((x) => x.relPath === '') ?? scan.analysis.apps[0]
    if (!app) return { ok: false, error: `${PART_LABELS[part.role]}: no application was found in this folder.` }
    read.push({ ...part, a: scan.analysis, app })
  }
  const order: Record<PartRole, number> = { BACKEND: 0, ADMIN: 1, USER: 2 }
  read.sort((x, y) => order[x.role] - order[y.role])
  const backend = read.find((r) => r.role === 'BACKEND')
  const lead = backend ?? read[0]!
  const dbFrom = read.find((r) => r.role === 'BACKEND' && r.a.databasePlan.engine) ?? read.find((r) => r.a.databasePlan.canCreate) ?? lead
  const description = String(raw?.description ?? '').trim().slice(0, 500) || lead.a.details.description
  const slug = await uniqueSlug(name)
  const now = new Date()
  const stored = {
    layout: 'parts',
    details: lead.a.details,
    git: lead.a.git,
    envFiles: read.flatMap((r) => r.a.envFiles.map((f) => `${PART_LABELS[r.role]}: ${f}`)),
    envExampleKeys: [...new Set(read.flatMap((r) => r.a.envExampleKeys))],
    hasDocker: read.some((r) => r.a.hasDocker),
    fileCount: read.reduce((n, r) => n + r.a.fileCount, 0),
    sizeBytes: read.reduce((n, r) => n + r.a.sizeBytes, 0),
    truncated: read.some((r) => r.a.truncated),
    warnings: read.flatMap((r) => r.a.warnings.map((w) => `${PART_LABELS[r.role]}: ${w}`)),
    databasePlan: dbFrom.a.databasePlan,
    dataFiles: read.flatMap((r) => r.a.dataFiles.map((f) => `${r.role.toLowerCase()}/${f}`)),
    parts: read.map((r) => ({ role: r.role, path: r.path, git: r.a.git, details: r.a.details, appsInFolder: r.a.apps.length }))
  }

  const project = await prisma.$transaction(async (tx) => {
    const p = await tx.project.create({ data: { name, slug, description, ownerId: actor.id, rootPath: null, analysis: stored as never, lastAnalyzedAt: now } })
    const ids: Partial<Record<PartRole, string>> = {}
    const used = new Set<string>()
    for (const r of read) {
      let appName = r.app.name
      if (used.has(appName.toLowerCase())) appName = `${appName} (${PART_LABELS[r.role].toLowerCase()})`
      used.add(appName.toLowerCase())
      const created = await tx.appUnit.create({
        data: {
          projectId: p.id,
          name: appName,
          role: r.role,
          sourceType: clonedByDdcc(actor, r.path) ? 'GITHUB' : 'LOCAL',
          path: r.app.relPath ? join(r.path, ...r.app.relPath.split('/')) : r.path,
          repoUrl: r.a.git?.remote ?? null,
          branch: r.a.git?.branch ?? null,
          framework: r.app.frameworkKey,
          language: r.app.language,
          packageManager: r.app.packageManager,
          startCommand: startCommand(r.app, r.app.startScript),
          buildCommand: startCommand(r.app, r.app.buildScript),
          port: r.app.port,
          startOrder: order[r.role],
          ownsMigrations: r === dbFrom && !!r.a.databasePlan.engine,
          commandsApproved: false,
          analysis: r.app as never,
          lastAnalyzedAt: now
        }
      })
      ids[r.role] = created.id
    }
    if (ids.BACKEND) {
      for (const role of ['ADMIN', 'USER'] as const) {
        if (ids[role]) await tx.appDependency.create({ data: { appId: ids[role]!, dependsOnId: ids.BACKEND } })
      }
    }
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'project.added',
        targetType: 'Project',
        targetId: p.id,
        details: { name, layout: 'parts', parts: read.map((r) => ({ role: r.role, path: r.path, app: `${r.app.name} (${r.app.framework})`, repository: r.a.git?.remote ?? null })) }
      }
    })
    return p
  })

  const db = raw?.createDatabase ? await arrangeDatabase(actor, project.id, name, dbFrom.a) : { database: null, note: null }
  if (isAdmin(actor)) await autoFillRunSettings(actor, { projectId: project.id }).catch(() => undefined)
  return { ok: true, id: project.id, apps: read.length, database: db.database, databaseNote: db.note }
}

// ── Import from GitHub ───────────────────────────────────────────────────────

interface CloneJobInternal extends CloneJob {
  actorId: string
}
const cloneJobs: CloneJobInternal[] = []

function explainCloneError(tail: string, error: string | null, branch: string | null, signedIn = false): string {
  if (/Repository not found|not found\s*$|returned error: 404/im.test(tail)) {
    return signedIn
      ? 'Repository not found, or the chosen GitHub connection cannot see it. Check the address and that the token has access to this repository (Contents: Read-only).'
      : 'Repository not found. Check the address. For a private repository an administrator chooses a GitHub connection ("Sign in with") first.'
  }
  if (/Authentication failed|could not read Username|terminal prompts disabled|Logon failed|403/i.test(tail)) {
    return signedIn
      ? 'GitHub refused the sign-in: the token may be expired or lack Contents access to this repository. Check it in Websites › Hosting accounts.'
      : 'This repository needs a sign-in. An administrator can choose a GitHub connection ("Sign in with") and download it.'
  }
  if (/Could not resolve host|unable to access.*(Failed to connect|Couldn't connect|timed out)/i.test(tail)) return 'Could not reach the server. Check the internet connection and try again.'
  if (/Remote branch .* not found/i.test(tail)) return `The branch "${branch}" does not exist in this repository.`
  if (/already exists and is not an empty directory/i.test(tail)) return 'The folder already exists. Choose another folder name.'
  if (/No space left|not enough space/i.test(tail)) return 'Not enough free disk space.'
  if (/Filename too long/i.test(tail)) return 'Some file paths are too long for Windows. Choose a shorter parent folder (for example D:\\Projects).'
  return `The download did not finish: ${error ?? 'unknown error'}`
}

function progressFromLine(job: CloneJobInternal, line: string): void {
  const m = /^(Receiving objects|Resolving deltas|Updating files|Counting objects|Compressing objects|remote: Compressing objects|remote: Counting objects):\s+(\d+)%/.exec(line)
  if (!m) return
  const stage = m[1]!.replace(/^remote: /, '')
  const pct = Number(m[2])
  // Download is most of the work: map stages onto one bar.
  const [label, from, to] =
    stage === 'Receiving objects' ? ['Downloading', 5, 80] : stage === 'Resolving deltas' ? ['Unpacking', 80, 90] : stage === 'Updating files' ? ['Writing files', 90, 99] : ['Preparing on the server', 0, 5]
  job.stage = label
  job.percent = Math.round(from + ((to - from) * pct) / 100)
}

const publicJob = ({ actorId: _a, ...job }: CloneJobInternal): CloneJob => ({ ...job })

/**
 * Downloads a repository into a NEW folder (never into or over an existing one), then analyses it
 * read-only. Nothing from the repository is run. One download at a time per user.
 */
export async function startClone(actor: Actor, raw: CloneRequest | undefined): Promise<StartCloneResult> {
  const ref = parseRepoUrl(String(raw?.url ?? ''))
  if ('error' in ref) return { ok: false, error: ref.error }
  const branchInput = String(raw?.branch ?? '').trim()
  const branch = branchInput || ref.branch
  if (branch && validateBranch(branch)) return { ok: false, error: validateBranch(branch)! }
  const folderName = String(raw?.folderName ?? '').trim()
  const nameError = validateFolderName(folderName)
  if (nameError) return { ok: false, error: nameError }
  const parent = await checkFolder(raw?.parentFolder, forbiddenFolders())
  if (!parent.ok) return { ok: false, error: parent.error.replace('Choose a folder.', 'Choose where to put the project.') }
  const dest = join(parent.path, folderName)
  if (existsSync(dest)) return { ok: false, error: `"${dest}" already exists. DDCC never downloads into or over an existing folder; choose another name.` }
  if (cloneJobs.some((j) => j.actorId === actor.id && j.state === 'running')) return { ok: false, error: 'A download is still running. Wait for it to finish.' }
  // Private repositories: an administrator signs in with a saved GitHub connection (token only for github.com).
  let auth: GitAuth | null = null
  if (raw?.connectionId) {
    if (!isAdmin(actor)) return { ok: false, error: 'Only administrators can download with a saved GitHub connection.' }
    if (ref.host !== 'github.com') return { ok: false, error: 'A GitHub connection only signs in to github.com addresses.' }
    const a = await githubAuth(raw.connectionId)
    if ('error' in a) return { ok: false, error: a.error }
    auth = a
  }
  if (!isAdmin(actor)) {
    const used = await getPrisma().project.count({ where: { ownerId: actor.id } })
    const limit = await limitDenied(actor.id, 'maxProjects', used)
    if (limit) return { ok: false, error: limit }
  }

  const job: CloneJobInternal = {
    id: randomBytes(8).toString('hex'),
    actorId: actor.id,
    url: ref.url,
    branch: branch || null,
    path: dest,
    state: 'running',
    percent: 0,
    stage: 'Connecting',
    message: `Downloading ${ref.owner}/${ref.repo} into ${dest}.`,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    analysis: null
  }
  cloneJobs.unshift(job)
  cloneJobs.splice(20)
  await getPrisma().auditLog.create({
    data: { actorId: actor.id, action: 'project.cloneStarted', targetType: 'Repository', targetId: ref.url, details: { url: ref.url, branch: job.branch, path: dest, signedIn: !!auth } }
  })

  void runGitClone({ url: ref.url, branch: job.branch, dest, authEnv: auth?.env }, (line) => progressFromLine(job, maskToken(line, auth))).then(async (res) => {
    let final: Partial<CloneJobInternal>
    if (!res.ok) {
      final = { state: 'failed', percent: null, stage: 'Failed', message: maskToken(explainCloneError(res.outputTail, res.error, job.branch, !!auth), auth) }
    } else {
      Object.assign(job, { stage: 'Reading the project', percent: 99 })
      const scan = await analyzeFolder(dest)
      final = scan.ok
        ? { state: 'done', percent: 100, stage: 'Ready', analysis: scan.analysis, message: 'Downloaded. Check the details below and add the project.' }
        : { state: 'failed', percent: null, stage: 'Failed', message: `Downloaded to ${dest}, but it could not be read: ${scan.error}` }
    }
    // Record first, then show as finished, so a finished download always has its audit entry.
    await getPrisma()
      .auditLog.create({ data: { actorId: actor.id, action: 'project.cloned', targetType: 'Repository', targetId: ref.url, details: { ok: final.state === 'done', path: dest } } })
      .catch(() => undefined)
    Object.assign(job, final, { finishedAt: new Date().toISOString() })
  })
  return { ok: true, job: publicJob(job) }
}

export function listCloneJobs(actor: Actor): CloneJob[] {
  return cloneJobs.filter((j) => j.actorId === actor.id).map(publicJob)
}

/** True when this folder was downloaded by DDCC for this user (the project's source is then GitHub). */
export function clonedByDdcc(actor: Actor, path: string): boolean {
  return cloneJobs.some((j) => j.actorId === actor.id && j.state === 'done' && j.path.toLowerCase() === path.toLowerCase())
}

/** Administrators see every project; users see their own. */
export async function listProjects(actor: Actor): Promise<ProjectRow[]> {
  const rows = await getPrisma().project.findMany({
    where: isAdmin(actor) ? {} : { ownerId: actor.id },
    include: {
      owner: { select: { fullName: true } },
      apps: { orderBy: [{ startOrder: 'asc' }, { name: 'asc' }], include: { dependsOn: { include: { dependsOn: { select: { name: true } } } } } },
      _count: { select: { databases: true } }
    },
    orderBy: { createdAt: 'desc' },
    take: 500
  })
  return rows.map((p) => {
    const analysis = (p.analysis ?? null) as { details?: ProjectDetails; dataFiles?: string[]; layout?: string } | null
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      description: p.description,
      rootPath: p.rootPath,
      ownerName: p.owner.fullName,
      createdAt: p.createdAt.toISOString(),
      lastAnalyzedAt: p.lastAnalyzedAt?.toISOString() ?? null,
      folderFound: p.rootPath ? existsSync(p.rootPath) : p.apps.every((x) => existsSync(x.path)),
      apps: p.apps.map((x) => ({
        id: x.id,
        name: x.name,
        role: x.role,
        path: x.path,
        framework: (x.analysis as { framework?: string } | null)?.framework ?? x.framework,
        language: x.language,
        packageManager: x.packageManager,
        startCommand: x.startCommand,
        buildCommand: x.buildCommand,
        commandsApproved: x.commandsApproved,
        repoUrl: x.repoUrl,
        source: x.sourceType === 'GITHUB' ? ('GITHUB' as const) : ('LOCAL' as const),
        needs: x.dependsOn.map((d) => d.dependsOn.name)
      })),
      databases: p._count.databases,
      details: analysis?.details ?? null,
      dataFiles: analysis?.dataFiles ?? [],
      source: p.apps.some((x) => x.sourceType === 'GITHUB') ? 'GITHUB' : 'LOCAL',
      layout: analysis?.layout === 'parts' ? 'parts' : 'single'
    }
  })
}
