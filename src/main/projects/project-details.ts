import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  APP_ROLES,
  PROJECT_NAME_MAX,
  PROJECT_NAME_MIN,
  type AppRoleKey,
  type DetectedApp,
  type ProjectAnalysis,
  type ProjectAppDetail,
  type ProjectDetail,
  type RescanResult,
  type ScriptInfo,
  type UpdateAppInput,
  type UpdateProjectInput
} from '../../shared/projects'
import type { ActionResult } from '../../shared/ipc'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { analyzeFolder } from './analyzer'
import { listProjects } from './projects'

/**
 * Project details page (Phase 4 step 3): edit a project and its apps, read the folders again, and
 * approve exactly which scripts DDCC may run later. Nothing here runs a script or changes a file.
 *
 * Commands are never free text: start and build can only be set to scripts the app's own package file
 * declares, run through its package manager (an allowlist). An approval records the commands and the
 * script texts; when either changes (edit or re-read), the approval is withdrawn automatically.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const MANAGERS = ['npm', 'pnpm', 'yarn', 'bun']

/** The project if this person may see it: administrators every project, users their own. */
async function loadProject(actor: Actor, id: unknown) {
  if (typeof id !== 'string' || !id) return null
  const p = await getPrisma().project.findUnique({
    where: { id },
    include: { apps: { orderBy: [{ startOrder: 'asc' }, { name: 'asc' }], include: { dependsOn: true } } }
  })
  if (!p || (!isAdmin(actor) && p.ownerId !== actor.id)) return null
  return p
}

const detected = (a: { analysis: unknown }): Partial<DetectedApp> => (a.analysis ?? {}) as Partial<DetectedApp>
const scriptsOf = (a: { analysis: unknown }): ScriptInfo[] => (Array.isArray(detected(a).scripts) ? detected(a).scripts! : [])
const installOf = (a: { analysis: unknown }): ScriptInfo[] => (Array.isArray(detected(a).installScripts) ? detected(a).installScripts! : [])

function managerOf(a: { packageManager: string | null }): string {
  return a.packageManager && MANAGERS.includes(a.packageManager) ? a.packageManager : 'npm'
}
/** "npm run dev" → "dev" (only commands DDCC itself wrote have this form). */
function scriptName(cmd: string | null): string | null {
  const m = cmd ? /^(?:npm|pnpm|yarn|bun) run (\S+)$/.exec(cmd) : null
  return m ? m[1]! : null
}
const commandFor = (a: { packageManager: string | null }, script: string | null): string | null => (script ? `${managerOf(a)} run ${script}` : null)

/** What an approval covers: the commands and what the scripts behind them actually do. */
function approvalSnapshot(a: { startCommand: string | null; buildCommand: string | null; analysis: unknown }): Record<string, unknown> {
  const text = (cmd: string | null): string | null => scriptsOf(a).find((s) => s.name === scriptName(cmd))?.command ?? null
  return {
    start: a.startCommand,
    startText: text(a.startCommand),
    build: a.buildCommand,
    buildText: text(a.buildCommand),
    install: installOf(a).map((s) => `${s.name}: ${s.command}`)
  }
}
/** Compares two stored values; key order does not matter (PostgreSQL JSONB reorders keys). */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical)
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
  return v ?? null
}
const sameSnapshot = (x: unknown, y: unknown): boolean => JSON.stringify(canonical(x)) === JSON.stringify(canonical(y))

export async function projectDetail(actor: Actor, req: { id?: unknown } | undefined): Promise<ProjectDetail | null> {
  const p = await loadProject(actor, req?.id)
  if (!p) return null
  const row = (await listProjects(actor)).find((r) => r.id === p.id)
  if (!row) return null
  const approvers = await getPrisma().user.findMany({ where: { id: { in: p.apps.map((a) => a.commandsApprovedById).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } })
  const stored = (p.analysis ?? {}) as Partial<ProjectAnalysis>
  const apps: ProjectAppDetail[] = p.apps.map((a) => {
    const base = row.apps.find((x) => x.id === a.id)!
    const d = detected(a)
    return {
      ...base,
      port: a.port,
      startOrder: a.startOrder,
      ownsMigrations: a.ownsMigrations,
      branch: a.branch,
      scripts: scriptsOf(a),
      installScripts: installOf(a),
      startScript: scriptName(a.startCommand),
      buildScript: scriptName(a.buildCommand),
      databases: Array.isArray(d.databases) ? d.databases : [],
      notes: Array.isArray(d.notes) ? d.notes : [],
      folderFound: existsSync(a.path),
      lastAnalyzedAt: a.lastAnalyzedAt?.toISOString() ?? null,
      needsIds: a.dependsOn.map((x) => x.dependsOnId),
      approvedAt: a.commandsApproved ? (a.commandsApprovedAt?.toISOString() ?? null) : null,
      approvedBy: a.commandsApproved ? (approvers.find((u) => u.id === a.commandsApprovedById)?.fullName ?? null) : null
    }
  })
  return {
    project: row,
    apps,
    warnings: Array.isArray(stored.warnings) ? stored.warnings : [],
    envFiles: Array.isArray(stored.envFiles) ? stored.envFiles : [],
    envExampleKeys: Array.isArray(stored.envExampleKeys) ? stored.envExampleKeys : [],
    hasDocker: !!stored.hasDocker,
    fileCount: Number(stored.fileCount ?? 0),
    sizeBytes: Number(stored.sizeBytes ?? 0),
    canApprove: isAdmin(actor)
  }
}

export async function updateProject(actor: Actor, req: UpdateProjectInput | undefined): Promise<ActionResult> {
  const p = await loadProject(actor, req?.id)
  if (!p) return { ok: false, error: 'Project not found.' }
  const name = String(req?.name ?? '').trim()
  if (name.length < PROJECT_NAME_MIN || name.length > PROJECT_NAME_MAX) return { ok: false, error: `Project name must be ${PROJECT_NAME_MIN}–${PROJECT_NAME_MAX} characters.` }
  const description = String(req?.description ?? '').trim().slice(0, 500) || null
  if (name === p.name && description === p.description) return { ok: true }
  await getPrisma().$transaction([
    getPrisma().project.update({ where: { id: p.id }, data: { name, description } }),
    getPrisma().auditLog.create({
      data: { actorId: actor.id, action: 'project.updated', targetType: 'Project', targetId: p.id, details: { before: { name: p.name, description: p.description }, after: { name, description } } }
    })
  ])
  return { ok: true }
}

/** True when following "needs" from `start` comes back to `start`. */
function makesCycle(start: string, edges: Map<string, string[]>): boolean {
  const seen = new Set<string>()
  const stack = [...(edges.get(start) ?? [])]
  while (stack.length) {
    const x = stack.pop()!
    if (x === start) return true
    if (seen.has(x)) continue
    seen.add(x)
    stack.push(...(edges.get(x) ?? []))
  }
  return false
}

export async function updateApp(actor: Actor, req: UpdateAppInput | undefined): Promise<ActionResult> {
  const prisma = getPrisma()
  const appRow = await prisma.appUnit.findUnique({ where: { id: String(req?.id ?? '') }, select: { projectId: true } })
  const p = appRow ? await loadProject(actor, appRow.projectId) : null
  const a = p?.apps.find((x) => x.id === req?.id)
  if (!p || !a) return { ok: false, error: 'App not found.' }

  const name = String(req?.name ?? '').trim()
  if (name.length < 1 || name.length > 80) return { ok: false, error: 'App name must be 1–80 characters.' }
  if (p.apps.some((x) => x.id !== a.id && x.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'Another app of this project already has that name.' }
  const role = String(req?.role ?? '') as AppRoleKey
  if (!APP_ROLES.includes(role)) return { ok: false, error: 'Choose what kind of app this is.' }
  const port = req?.port === null || req?.port === undefined || (req.port as unknown) === '' ? null : Number(req.port)
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) return { ok: false, error: 'Port must be a whole number from 1 to 65535, or empty.' }
  const portClash = port !== null ? p.apps.find((x) => x.id !== a.id && x.port === port) : undefined
  if (portClash) return { ok: false, error: `Port ${port} is already used by ${portClash.name}.` }
  const startOrder = Number(req?.startOrder ?? 0)
  if (!Number.isInteger(startOrder) || startOrder < 0 || startOrder > 99) return { ok: false, error: 'Start order must be a whole number from 0 to 99.' }
  // Commands: only the app's own scripts, through its package manager. Nothing typed in is ever run.
  const names = scriptsOf(a).map((s) => s.name)
  const pick = (v: unknown, what: string): string | null | { error: string } => {
    if (v === null || v === undefined || v === '') return null
    return typeof v === 'string' && names.includes(v) ? v : { error: `The ${what} script must be one of this app's own scripts.` }
  }
  const start = pick(req?.startScript, 'start')
  if (start && typeof start === 'object') return { ok: false, error: start.error }
  const build = pick(req?.buildScript, 'build')
  if (build && typeof build === 'object') return { ok: false, error: build.error }
  const needs = [...new Set(Array.isArray(req?.needs) ? req!.needs.map(String) : [])]
  if (needs.some((n) => n === a.id || !p.apps.some((x) => x.id === n))) return { ok: false, error: 'An app can only need other apps of the same project.' }
  const edges = new Map(p.apps.map((x) => [x.id, x.id === a.id ? needs : x.dependsOn.map((d) => d.dependsOnId)]))
  if (makesCycle(a.id, edges)) return { ok: false, error: 'These apps would wait for each other forever. Remove one of the "needs" links.' }
  const ownsMigrations = req?.ownsMigrations === true

  const startCommand = commandFor(a, start as string | null)
  const buildCommand = commandFor(a, build as string | null)
  const next = { name, role, port, startOrder, startCommand, buildCommand, ownsMigrations }
  const before = { name: a.name, role: a.role, port: a.port, startOrder: a.startOrder, startCommand: a.startCommand, buildCommand: a.buildCommand, ownsMigrations: a.ownsMigrations, needs: a.dependsOn.map((d) => d.dependsOnId).sort() }
  const after = { ...next, needs: [...needs].sort() }
  if (sameSnapshot(before, after)) return { ok: true }
  const commandsChanged = a.startCommand !== startCommand || a.buildCommand !== buildCommand
  const withdraw = commandsChanged && a.commandsApproved

  await prisma.$transaction(async (tx) => {
    if (ownsMigrations) await tx.appUnit.updateMany({ where: { projectId: p.id, NOT: { id: a.id } }, data: { ownsMigrations: false } })
    await tx.appUnit.update({
      where: { id: a.id },
      data: { ...next, ...(withdraw ? { commandsApproved: false, commandsApprovedAt: null, commandsApprovedById: null, approvedCommands: undefined } : {}) }
    })
    await tx.appDependency.deleteMany({ where: { appId: a.id } })
    if (needs.length) await tx.appDependency.createMany({ data: needs.map((n) => ({ appId: a.id, dependsOnId: n })) })
    await tx.auditLog.create({
      data: { actorId: actor.id, action: 'project.appUpdated', targetType: 'AppUnit', targetId: a.id, details: { project: p.name, before, after, approvalWithdrawn: withdraw } }
    })
  })
  return { ok: true }
}

/** Administrators approve (or withdraw) running this app's chosen scripts, exactly as they are now. */
export async function approveCommands(actor: Actor, req: { id?: unknown; approve?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators approve scripts.' }
  const prisma = getPrisma()
  const a = await prisma.appUnit.findUnique({ where: { id: String(req?.id ?? '') }, include: { project: { select: { name: true } } } })
  if (!a) return { ok: false, error: 'App not found.' }
  if (req?.approve !== true) {
    if (!a.commandsApproved) return { ok: true }
    await prisma.$transaction([
      prisma.appUnit.update({ where: { id: a.id }, data: { commandsApproved: false, commandsApprovedAt: null, commandsApprovedById: null } }),
      prisma.auditLog.create({ data: { actorId: actor.id, action: 'project.commandsRevoked', targetType: 'AppUnit', targetId: a.id, details: { project: a.project.name, app: a.name } } })
    ])
    return { ok: true }
  }
  if (!a.startCommand && !a.buildCommand) return { ok: false, error: 'Choose a start or build script first.' }
  if (!existsSync(a.path)) return { ok: false, error: 'The app folder cannot be found. Read the project again once the folder is back.' }
  const snapshot = approvalSnapshot(a)
  await prisma.$transaction([
    prisma.appUnit.update({ where: { id: a.id }, data: { commandsApproved: true, commandsApprovedAt: new Date(), commandsApprovedById: actor.id, approvedCommands: snapshot as never } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'project.commandsApproved', targetType: 'AppUnit', targetId: a.id, details: { project: a.project.name, app: a.name, ...snapshot } } })
  ])
  return { ok: true }
}

/**
 * Reads the project's folders again (read-only) and updates what was detected. Apps found for the first
 * time are added (scripts not approved); apps no longer found are kept and reported, never deleted.
 * If a chosen script disappeared or its text changed, the approval is withdrawn and reported.
 */
export async function rescanProject(actor: Actor, req: { id?: unknown } | undefined): Promise<RescanResult> {
  const prisma = getPrisma()
  const p = await loadProject(actor, req?.id)
  if (!p) return { ok: false, error: 'Project not found.' }
  const stored = (p.analysis ?? {}) as Record<string, unknown>
  const isParts = stored['layout'] === 'parts'
  const changes: string[] = []
  const now = new Date()
  // Each app with what was found for it now (null: folder or app no longer found).
  const found = new Map<string, DetectedApp | null>()
  const newApps: Array<{ app: DetectedApp; root: string }> = []
  let fresh: ProjectAnalysis | null = null

  if (!isParts && p.rootPath) {
    if (!existsSync(p.rootPath)) return { ok: false, error: `The project folder ${p.rootPath} cannot be found (moved, renamed or drive removed).` }
    const scan = await analyzeFolder(p.rootPath)
    if (!scan.ok) return scan
    fresh = scan.analysis
    for (const a of p.apps) {
      const rel = relative(p.rootPath, a.path).split(/[\\/]+/).filter(Boolean).join('/')
      found.set(a.id, fresh.apps.find((x) => x.relPath.toLowerCase() === rel.toLowerCase()) ?? null)
    }
    for (const d of fresh.apps) {
      const path = d.relPath ? join(p.rootPath, ...d.relPath.split('/')) : p.rootPath
      if (!p.apps.some((a) => a.path.toLowerCase() === path.toLowerCase())) newApps.push({ app: d, root: p.rootPath })
    }
  } else {
    for (const a of p.apps) {
      if (!existsSync(a.path)) {
        found.set(a.id, null)
        continue
      }
      const scan = await analyzeFolder(a.path)
      found.set(a.id, scan.ok ? (scan.analysis.apps.find((x) => x.relPath === '') ?? scan.analysis.apps[0] ?? null) : null)
      if (scan.ok && a.role === 'BACKEND') fresh = scan.analysis
    }
  }

  await prisma.$transaction(async (tx) => {
    const names = new Set(p.apps.map((a) => a.name.toLowerCase()))
    for (const a of p.apps) {
      const d = found.get(a.id)
      if (!d) {
        changes.push(`${a.name}: not found in the folder any more (kept; remove or fix it by hand).`)
        continue
      }
      const data: Record<string, unknown> = { framework: d.frameworkKey, language: d.language, packageManager: d.packageManager, analysis: d as never, lastAnalyzedAt: now }
      if (a.framework !== d.frameworkKey) changes.push(`${a.name}: framework is now ${d.framework}.`)
      const scriptNames = d.scripts.map((s) => s.name)
      let startCommand = a.startCommand
      let buildCommand = a.buildCommand
      for (const [kind, cmd] of [['start', a.startCommand], ['build', a.buildCommand]] as const) {
        const s = scriptName(cmd)
        if (cmd && s && !scriptNames.includes(s)) {
          changes.push(`${a.name}: the ${kind} script "${s}" is gone, so no ${kind} command is set.`)
          if (kind === 'start') startCommand = null
          else buildCommand = null
        } else if (s) {
          const updated = commandFor(d, s)
          if (kind === 'start') startCommand = updated
          else buildCommand = updated
        }
      }
      data['startCommand'] = startCommand
      data['buildCommand'] = buildCommand
      if (a.commandsApproved && !sameSnapshot(a.approvedCommands, approvalSnapshot({ startCommand, buildCommand, analysis: d }))) {
        Object.assign(data, { commandsApproved: false, commandsApprovedAt: null, commandsApprovedById: null })
        changes.push(`${a.name}: its scripts changed since they were approved, so the approval was withdrawn. Check them and approve again.`)
      }
      await tx.appUnit.update({ where: { id: a.id }, data })
    }
    for (const { app: d, root } of newApps) {
      let name = d.name
      if (names.has(name.toLowerCase())) name = `${name} (${d.relPath || 'main'})`.slice(0, 80)
      names.add(name.toLowerCase())
      await tx.appUnit.create({
        data: {
          projectId: p.id,
          name,
          role: d.role,
          sourceType: p.apps[0]?.sourceType ?? 'LOCAL',
          path: d.relPath ? join(root, ...d.relPath.split('/')) : root,
          repoUrl: fresh?.git?.remote ?? null,
          branch: fresh?.git?.branch ?? null,
          framework: d.frameworkKey,
          language: d.language,
          packageManager: d.packageManager,
          startCommand: commandFor(d, d.startScript),
          buildCommand: commandFor(d, d.buildScript),
          port: d.port,
          startOrder: ['API', 'BACKEND', 'WORKER'].includes(d.role) ? 0 : 1 + p.apps.length,
          commandsApproved: false,
          analysis: d as never,
          lastAnalyzedAt: now
        }
      })
      changes.push(`New app found: ${name} (${d.framework}). Its scripts are not approved.`)
    }
    if (fresh && !isParts) {
      await tx.project.update({
        where: { id: p.id },
        data: {
          lastAnalyzedAt: now,
          analysis: {
            ...stored,
            details: fresh.details,
            git: fresh.git,
            envFiles: fresh.envFiles,
            envExampleKeys: fresh.envExampleKeys,
            hasDocker: fresh.hasDocker,
            fileCount: fresh.fileCount,
            sizeBytes: fresh.sizeBytes,
            truncated: fresh.truncated,
            warnings: fresh.warnings,
            databasePlan: fresh.databasePlan,
            dataFiles: fresh.dataFiles
          } as never
        }
      })
    } else await tx.project.update({ where: { id: p.id }, data: { lastAnalyzedAt: now } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'project.rescanned', targetType: 'Project', targetId: p.id, details: { name: p.name, changes } } })
  })
  return { ok: true, changes }
}
