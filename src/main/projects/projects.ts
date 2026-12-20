import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import {
  PROJECT_NAME_MAX,
  PROJECT_NAME_MIN,
  slugify,
  type AddProjectInput,
  type AddProjectResult,
  type DetectedApp,
  type ProjectAnalysis,
  type ProjectDetails,
  type ProjectRow,
  type ScanResult
} from '../../shared/projects'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { createLocalDatabase } from '../database/project-databases'
import { limitDenied } from '../users/entitlements'
import { analyzeFolder, checkFolder } from './analyzer'

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'

/** Folders that can never be a project (or contain one): Windows, programs, and DDCC's own data. */
function forbiddenFolders(): string[] {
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

/** Read-only scan of a folder: nothing is written, nothing is run. */
export async function scanProject(req: { path?: unknown } | undefined): Promise<ScanResult> {
  const folder = await checkFolder(req?.path, forbiddenFolders())
  if (!folder.ok) return folder
  return analyzeFolder(folder.path)
}

function startCommand(a: DetectedApp, script: string | null): string | null {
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
  const base = a.databasePlan.suggestedName.slice(0, 37)
  for (let i = 1; i <= 9; i++) {
    const name = i === 1 ? base : `${base}_${i}`
    const res = await createLocalDatabase(actor, { label: projectName.slice(0, 80), name, projectId })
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
          sourceType: 'LOCAL',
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
  return { ok: true, id: project.id, apps: a.apps.length, database: db.database, databaseNote: db.note }
}

/** Administrators see every project; users see their own. */
export async function listProjects(actor: Actor): Promise<ProjectRow[]> {
  const rows = await getPrisma().project.findMany({
    where: isAdmin(actor) ? {} : { ownerId: actor.id },
    include: { owner: { select: { fullName: true } }, apps: { orderBy: [{ startOrder: 'asc' }, { name: 'asc' }] }, _count: { select: { databases: true } } },
    orderBy: { createdAt: 'desc' },
    take: 500
  })
  return rows.map((p) => {
    const analysis = (p.analysis ?? null) as { details?: ProjectDetails; dataFiles?: string[] } | null
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      description: p.description,
      rootPath: p.rootPath,
      ownerName: p.owner.fullName,
      createdAt: p.createdAt.toISOString(),
      lastAnalyzedAt: p.lastAnalyzedAt?.toISOString() ?? null,
      folderFound: p.rootPath ? existsSync(p.rootPath) : true,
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
        commandsApproved: x.commandsApproved
      })),
      databases: p._count.databases,
      details: analysis?.details ?? null,
      dataFiles: analysis?.dataFiles ?? []
    }
  })
}
