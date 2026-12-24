import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import type { AppRelation, ProjectRelations, RelationApp, RelationEvidence } from '../../shared/relations'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Phase 5 step 3: how the apps of one project connect – only what the files show.
 * Read-only. Never opens .env files (only .env.example / .env.sample), never runs anything,
 * and lists no connection without a file and line (or DDCC's own setting) to show for it.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.output', 'vendor', 'venv', '.venv', '__pycache__', 'coverage', '.turbo', '.cache', 'target', 'android', 'ios'])
const EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.json', '.py', '.php', '.yml', '.yaml', '.toml', '.html', '.go', '.rb', '.java', '.kt', '.cs', '.dart'])
const ENV_SAMPLES = new Set(['.env.example', '.env.sample', '.env.template', '.env.dist'])
const MAX_FILES = 3000
const MAX_SIZE = 256 * 1024
const MIGRATION_DIRS = ['prisma/migrations', 'migrations', 'database/migrations', 'db/migrate', 'alembic/versions', 'drizzle', 'supabase/migrations']

function walk(root: string): { files: string[]; truncated: boolean } {
  const files: string[] = []
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) stack.push(p)
      } else if (e.isFile() && (EXTS.has(extname(e.name).toLowerCase()) || ENV_SAMPLES.has(e.name.toLowerCase())) && !/\.min\.js$|lock\.json$/i.test(e.name)) {
        files.push(p)
        if (files.length >= MAX_FILES) return { files, truncated: true }
      }
    }
  }
  return { files, truncated: false }
}

/** Shortens a line for display and masks anything that looks like a password or key. */
function show(line: string): string {
  return line
    .trim()
    .replace(/(\/\/[^:/\s]+:)[^@\s]+@/g, '$1•••@')
    .replace(/((?:password|passwd|secret|token|api[_-]?key)\w*["']?\s*[:=]\s*["']?)[^"'\s,;]+/gi, '$1•••')
    .slice(0, 160)
}

const LOCAL_URL = /(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})|(?:localhost|127\.0\.0\.1):(\d{2,5})/g

export async function projectRelations(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ProjectRelations | null> {
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({
    where: { id: String(req?.projectId ?? '') },
    select: { ownerId: true, apps: { include: { dependsOn: true }, orderBy: [{ startOrder: 'asc' }, { name: 'asc' }] } }
  })
  if (!project || (!isAdmin(actor) && project.ownerId !== actor.id)) return null
  const apps: RelationApp[] = []
  const links = new Map<string, AppRelation>()
  const notes: string[] = []
  let scanned = 0
  let truncated = false
  const add = (fromId: string, toId: string, kind: AppRelation['kind'], ev: RelationEvidence | null): void => {
    if (fromId === toId) return
    const key = `${fromId}>${toId}>${kind}`
    const l = links.get(key) ?? { fromId, toId, kind, evidence: [] }
    if (ev && l.evidence.length < 5 && !l.evidence.some((x) => x.file === ev.file && x.line === ev.line)) l.evidence.push(ev)
    links.set(key, l)
  }
  for (const a of project.apps) for (const d of a.dependsOn) if (project.apps.some((x) => x.id === d.dependsOnId)) add(a.id, d.dependsOnId, 'configured', null)

  // Ports: only one app may claim a port, otherwise a call to it cannot be attributed.
  const byPort = new Map<number, string[]>()
  for (const a of project.apps) if (a.port) byPort.set(a.port, [...(byPort.get(a.port) ?? []), a.id])
  for (const [port, ids] of byPort) if (ids.length > 1) notes.push(`Port ${port} is set for ${ids.map((i) => project.apps.find((x) => x.id === i)!.name).join(' and ')}; calls to it are not linked to either, and only one can run at a time.`)
  // Package names, for "uses it as a code package".
  const pkgName = new Map<string, string>()
  for (const a of project.apps) {
    try {
      const n = JSON.parse(readFileSync(join(a.path, 'package.json'), 'utf8')).name
      if (typeof n === 'string' && n) pkgName.set(n, a.id)
    } catch {
      /* not a Node app or unreadable */
    }
  }

  for (const a of project.apps) {
    const analysis = (a.analysis ?? {}) as { databases?: unknown }
    const missing = !existsSync(a.path)
    const migrations = missing ? [] : MIGRATION_DIRS.filter((m) => {
      try {
        return statSync(join(a.path, m)).isDirectory()
      } catch {
        return false
      }
    })
    apps.push({ id: a.id, name: a.name, role: a.role, port: a.port, framework: a.framework, databases: Array.isArray(analysis.databases) ? analysis.databases.map(String) : [], migrations, ownsMigrations: a.ownsMigrations, missing })
    if (missing) continue
    const w = walk(a.path)
    truncated ||= w.truncated
    for (const file of w.files) {
      let text: string
      try {
        if (statSync(file).size > MAX_SIZE) continue
        text = readFileSync(file, 'utf8')
      } catch {
        continue
      }
      scanned++
      const rel = relative(a.path, file).split(sep).join('/')
      if (rel === 'package.json') {
        try {
          const pj = JSON.parse(text)
          for (const deps of [pj.dependencies, pj.devDependencies, pj.peerDependencies])
            for (const name of Object.keys(deps ?? {})) {
              const other = pkgName.get(name)
              if (other && other !== a.id) {
                const idx = text.split('\n').findIndex((l) => l.includes(`"${name}"`))
                add(a.id, other, 'package', { file: rel, line: idx + 1, text: show(text.split('\n')[idx] ?? name) })
              }
            }
        } catch {
          /* broken package.json: nothing to say */
        }
      }
      if (!/localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]/.test(text)) continue
      const lines = text.split('\n')
      for (let i = 0; i < lines.length; i++) {
        for (const m of lines[i].matchAll(LOCAL_URL)) {
          const ids = byPort.get(Number(m[1] ?? m[2]))
          if (ids?.length === 1) add(a.id, ids[0], 'calls', { file: rel, line: i + 1, text: show(lines[i]) })
        }
      }
    }
  }

  const withMig = apps.filter((x) => x.migrations.length)
  const owners = apps.filter((x) => x.ownsMigrations)
  if (owners.length > 1) notes.push(`${owners.map((x) => x.name).join(' and ')} are all marked as owning the database migrations. If they share one database, only one should, or their migrations compete.`)
  if (withMig.length > 1 && owners.length !== 1) notes.push(`${withMig.map((x) => x.name).join(' and ')} each have migration folders. If they use the same database, mark the one app that owns the migrations (app settings) so they do not compete. DDCC does not run migrations by itself.`)
  if (!links.size && apps.length > 1) notes.push('No connection between the apps was found in their files. That does not prove there is none (for example addresses set only in a .env file, which DDCC does not open).')
  return { apps, links: [...links.values()], notes, scanned, truncated }
}
