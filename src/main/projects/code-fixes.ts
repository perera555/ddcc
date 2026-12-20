import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import type { ApplyFixInput, AppliedFix, CodeCheckView, CodeProblem } from '../../shared/projects'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { checkProject, relativeTo, type FoundProblem } from './code-checks'
import { diffLines } from './text-diff'

/**
 * Code problems and their fixes (Phase 4 step 5).
 *  - Checking only reads files.
 *  - A fix writes ONE file, only after an administrator approved exactly the change shown: the file
 *    must still be as it was (SHA-256) and the new content must be the one previewed (SHA-256).
 *  - The previous content is copied to the data folder first (fix-backups), and the write is atomic
 *    (temporary file, then rename). Undo puts the old content back while the file is unchanged since.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const sha = (s: string | null): string => (s === null ? '' : createHash('sha256').update(s, 'utf8').digest('hex'))

async function loadProject(actor: Actor, id: unknown) {
  if (typeof id !== 'string' || !id) return null
  const p = await getPrisma().project.findUnique({ where: { id }, include: { apps: { orderBy: [{ startOrder: 'asc' }, { name: 'asc' }] } } })
  if (!p || (!isAdmin(actor) && p.ownerId !== actor.id)) return null
  return p
}

type Project = NonNullable<Awaited<ReturnType<typeof loadProject>>>

function run(p: Project): ReturnType<typeof checkProject> {
  return checkProject(
    p.apps.map((a) => ({ id: a.id, name: a.name, path: a.path, port: a.port })),
    p.rootPath
  )
}

const fixId = (p: FoundProblem): string => `${p.check}:${p.appId}:${createHash('sha256').update(p.fix!.path.toLowerCase()).digest('hex').slice(0, 16)}`

function currentText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

async function appliedList(projectId: string): Promise<AppliedFix[]> {
  const rows = await getPrisma().codeFix.findMany({ where: { projectId }, orderBy: { appliedAt: 'desc' }, take: 30 })
  const users = await getPrisma().user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.appliedById))] } }, select: { id: true, fullName: true } })
  return rows.map((r) => ({
    id: r.id,
    appName: r.appName,
    file: r.file,
    summary: r.summary,
    appliedAt: r.appliedAt.toISOString(),
    appliedBy: users.find((u) => u.id === r.appliedById)?.fullName ?? '—',
    undoneAt: r.undoneAt?.toISOString() ?? null,
    canUndo: !r.undoneAt && sha(currentText(r.path)) === r.afterSha && (r.created || (!!r.backupPath && existsSync(r.backupPath)))
  }))
}

export async function codeCheck(actor: Actor, req: { projectId?: unknown } | undefined): Promise<CodeCheckView | null> {
  const p = await loadProject(actor, req?.projectId)
  if (!p) return null
  const { problems, filesRead } = run(p)
  const appPath = (id: string): string => p.apps.find((a) => a.id === id)?.path ?? ''
  const out: CodeProblem[] = problems.map((x) => {
    let fix: CodeProblem['fix'] = null
    if (x.fix) {
      let hunks: NonNullable<CodeProblem['fix']>['hunks'] = []
      try {
        hunks = diffLines(x.fix.before ?? '', x.fix.after)
      } catch {
        hunks = []
      }
      fix = {
        id: fixId(x),
        summary: x.fix.summary,
        file: relativeTo(appPath(x.appId), x.fix.path),
        creates: x.fix.before === null,
        beforeSha: sha(x.fix.before),
        afterSha: sha(x.fix.after),
        hunks
      }
    }
    return {
      check: x.check,
      severity: x.severity,
      appId: x.appId,
      appName: x.appName,
      title: x.title,
      detail: x.detail,
      file: x.path ? relativeTo(appPath(x.appId), x.path) : null,
      line: x.line,
      fix
    }
  })
  return { checkedAt: new Date().toISOString(), filesRead, problems: out, applied: await appliedList(p.id), canFix: isAdmin(actor) }
}

export async function applyFix(actor: Actor, req: ApplyFixInput | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators apply fixes.' }
  if (req?.confirm !== true) return { ok: false, error: 'Tick the box to approve this change.' }
  const p = await loadProject(actor, req?.projectId)
  if (!p) return { ok: false, error: 'Project not found.' }
  // Check again now: the fix must be the one that was shown, on the file as it was shown.
  const found = run(p).problems.find((x) => x.fix && fixId(x) === req.fixId)
  if (!found?.fix) return { ok: false, error: 'This problem is no longer found. Check the code again.' }
  const fix = found.fix
  if (sha(fix.before) !== req.beforeSha || sha(fix.after) !== req.afterSha) return { ok: false, error: 'The file changed since the preview. Check the code again and look at the new change.' }
  if (sha(currentText(fix.path)) !== req.beforeSha) return { ok: false, error: 'The file changed since the preview. Check the code again.' }
  const app = p.apps.find((a) => a.id === found.appId)!
  const allowedRoots = [app.path, p.rootPath].filter((x): x is string => !!x).map((x) => resolve(x).toLowerCase() + sep)
  if (!allowedRoots.some((r) => (resolve(fix.path).toLowerCase() + sep).startsWith(r) || resolve(fix.path).toLowerCase().startsWith(r))) return { ok: false, error: 'DDCC only writes inside the project folders.' }

  const id = randomBytes(10).toString('hex')
  let backupPath: string | null = null
  try {
    if (fix.before !== null) {
      const dir = join(paths.root, 'fix-backups', id)
      mkdirSync(dir, { recursive: true })
      backupPath = join(dir, basename(fix.path))
      copyFileSync(fix.path, backupPath)
    }
    const tmp = `${fix.path}.ddcc-${id}.tmp`
    writeFileSync(tmp, fix.after, 'utf8')
    renameSync(tmp, fix.path)
  } catch (err) {
    return { ok: false, error: `The file could not be written: ${(err as Error).message}. Nothing was changed.` }
  }
  const file = relativeTo(app.path, fix.path)
  await getPrisma().$transaction([
    getPrisma().codeFix.create({
      data: { projectId: p.id, appId: app.id, appName: app.name, check: found.check, path: fix.path, file, summary: fix.summary, created: fix.before === null, beforeSha: req.beforeSha, afterSha: req.afterSha, backupPath, appliedById: actor.id }
    }),
    getPrisma().auditLog.create({
      data: { actorId: actor.id, action: 'project.fixApplied', targetType: 'Project', targetId: p.id, details: { app: app.name, file, check: found.check, summary: fix.summary, backup: backupPath, beforeSha: req.beforeSha, afterSha: req.afterSha } }
    })
  ])
  return { ok: true }
}

export async function undoFix(actor: Actor, req: { id?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators undo fixes.' }
  const prisma = getPrisma()
  const r = await prisma.codeFix.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!r) return { ok: false, error: 'Fix not found.' }
  if (r.undoneAt) return { ok: false, error: 'This fix was already undone.' }
  if (sha(currentText(r.path)) !== r.afterSha) return { ok: false, error: 'The file was changed after the fix, so undoing could lose that work. Change it by hand if needed.' }
  try {
    if (r.created) {
      // The file did not exist before: move it out of the project (kept in the backups, not deleted).
      const dir = join(paths.root, 'fix-backups', `undo-${r.id}`)
      mkdirSync(dir, { recursive: true })
      renameSync(r.path, join(dir, basename(r.path)))
    } else {
      if (!r.backupPath || !existsSync(r.backupPath)) return { ok: false, error: 'The backup of the old version is missing.' }
      const tmp = `${r.path}.ddcc-undo.tmp`
      copyFileSync(r.backupPath, tmp)
      renameSync(tmp, r.path)
    }
  } catch (err) {
    return { ok: false, error: `Could not undo: ${(err as Error).message}` }
  }
  await prisma.$transaction([
    prisma.codeFix.update({ where: { id: r.id }, data: { undoneAt: new Date(), undoneById: actor.id } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'project.fixUndone', targetType: 'Project', targetId: r.projectId, details: { app: r.appName, file: r.file, summary: r.summary } } })
  ])
  return { ok: true }
}
