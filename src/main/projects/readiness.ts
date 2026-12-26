import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import type { ActionResult } from '../../shared/ipc'
import type { AutoFillResult, ProjectReadiness, ReadinessCheck, SaveRunSettingsRequest, SettingRow, SettingSource } from '../../shared/readiness'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { getDbStatus } from '../database/postgres-manager'
import { mariaStatus } from '../database/mariadb-manager'
import { checkRuntimeKeys } from '../system/runtimes'
import { secureStorageReady, secureStorageName, secureStorageHelp } from '../core/secure-storage'

/**
 * Setup assistant step 3. Read-only checks of what a project needs on this computer, plus the settings DDCC hands
 * its apps when it starts them (environment variables – the project's files are never written):
 *  - database settings from the project's DDCC database (DATABASE_URL, PG…, DB_…),
 *  - random values for secret keys (JWT_SECRET, APP_KEY …), generated once and kept,
 *  - values the administrator typed in.
 * Stored values are encrypted (Windows DPAPI) and never sent back to the screen.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const settingKey = (projectId: string): string => `project-run-settings:${projectId}`
const secretScope = (projectId: string): string => `project-env:${projectId}`

/** Names DDCC sets itself; a stored value cannot replace them. */
const DDCC_KEYS = new Set(['PORT', 'HOST', 'HOSTNAME'])
/** Names that would change how Windows or the tools behave rather than the app: never accepted. */
const FORBIDDEN = /^(PATH|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|SYSTEMDRIVE|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES.*|NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|ELECTRON_.*|DDCC_.*|NPM_CONFIG_.*|GIT_.*|PYTHONPATH|PYTHONHOME|PYTHONSTARTUP|LD_.*|DYLD_.*|PSMODULEPATH)$/i
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const GENERATE = /(^|_)(SECRET|SECRET_KEY|APP_KEY|JWT_SECRET|SESSION_SECRET|NEXTAUTH_SECRET|AUTH_SECRET|COOKIE_SECRET|ENCRYPTION_KEY|SIGNING_KEY|SALT|HASH_KEY)$/i

/** Database names the apps receive (PostgreSQL). */
export const DATABASE_KEYS = ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'DB_CONNECTION', 'DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_NAME', 'DB_USERNAME', 'DB_USER', 'DB_PASSWORD', 'POSTGRES_HOST', 'POSTGRES_PORT', 'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD']
/** Database names the apps receive (MariaDB / MySQL). */
export const MYSQL_KEYS = ['DATABASE_URL', 'DB_CONNECTION', 'DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_NAME', 'DB_USERNAME', 'DB_USER', 'DB_PASSWORD', 'MYSQL_HOST', 'MYSQL_PORT', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD']

interface Stored {
  useDatabase?: boolean
  generated?: string[]
}

async function loadStored(projectId: string): Promise<Stored | null> {
  const row = await getPrisma().setting.findUnique({ where: { key: settingKey(projectId) } })
  return (row?.value as Stored | undefined) ?? null
}

async function project(projectId: unknown) {
  return getPrisma().project.findUnique({
    where: { id: String(projectId ?? '') },
    include: { apps: { orderBy: { startOrder: 'asc' } }, databases: { orderBy: { createdAt: 'asc' }, select: { id: true, label: true, database: true, kind: true, engine: true } } }
  })
}

type ProjectRow = NonNullable<Awaited<ReturnType<typeof project>>>

function analysisOf(p: ProjectRow): { envExampleKeys: string[]; envFiles: string[]; engine: string | null; suggestedName: string | null; reason: string } {
  const a = (p.analysis ?? {}) as { envExampleKeys?: string[]; envFiles?: string[]; databasePlan?: { engine?: string | null; suggestedName?: string | null; reason?: string } }
  return {
    envExampleKeys: Array.isArray(a.envExampleKeys) ? a.envExampleKeys.filter((k) => NAME.test(k)) : [],
    envFiles: Array.isArray(a.envFiles) ? a.envFiles : [],
    engine: a.databasePlan?.engine ?? null,
    suggestedName: a.databasePlan?.suggestedName ?? null,
    reason: a.databasePlan?.reason ?? ''
  }
}

/** The project's database the apps use: MariaDB for MySQL projects, otherwise PostgreSQL (or whatever is linked). */
function dbOf(p: ProjectRow, engine: string | null): ProjectRow['databases'][number] | null {
  const want = engine === 'mysql' ? 'mariadb' : engine === 'postgresql' ? 'postgresql' : null
  return (want ? p.databases.find((d) => d.engine === want) : p.databases[0]) ?? null
}

/** Default: the apps get the database settings when the project has a DDCC database and no .env of its own. */
function useDatabaseOf(stored: Stored | null, p: ProjectRow, envFiles: string[], engine: string | null): boolean {
  const has = !!dbOf(p, engine)
  if (typeof stored?.useDatabase === 'boolean') return stored.useDatabase && has
  return has && envFiles.length === 0
}

/** Runtime keys an app needs, from what the scan found. */
function runtimesFor(language: string | null, framework: string | null, pm: string | null): string[] {
  const l = (language ?? '').toLowerCase()
  if (/typescript|javascript/.test(l) || ['node', 'nextjs', 'vite-react', 'express'].includes(framework ?? '')) return ['node', pm === 'pnpm' ? 'pnpm' : pm === 'yarn' ? 'yarn' : 'npm']
  if (l === 'python') return ['python']
  if (l === 'php') return ['php']
  if (/java|kotlin/.test(l)) return ['java']
  if (l === 'c#') return ['dotnet']
  return []
}

async function secretNames(projectId: string): Promise<string[]> {
  const rows = await getPrisma().secret.findMany({ where: { scope: secretScope(projectId) }, select: { name: true } })
  return rows.map((r) => r.name)
}

/** What a project needs on this computer and where its settings come from. Changes nothing. */
export async function projectReadiness(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ProjectReadiness | null> {
  if (!isAdmin(actor)) return null
  const p = await project(req?.projectId)
  if (!p) return null
  const a = analysisOf(p)
  const stored = await loadStored(p.id)
  const useDatabase = useDatabaseOf(stored, p, a.envFiles, a.engine)
  const checks: ReadinessCheck[] = []

  // Programs.
  const need = [...new Set(p.apps.flatMap((ap) => runtimesFor(ap.language, ap.framework, ap.packageManager)))]
  const found = await checkRuntimeKeys(need)
  for (const r of found) {
    checks.push({
      key: `runtime-${r.key}`,
      label: r.label,
      status: r.status === 'ok' ? 'ok' : 'todo',
      detail: r.status === 'ok' ? `${r.label} ${r.version} is installed.` : r.status === 'missing' ? `${r.label} is needed by this project and not installed.` : `${r.label} needs attention: ${r.note ?? r.status}.`,
      action: r.status === 'ok' ? null : { kind: 'installRuntime', runtimeKey: r.key }
    })
  }

  // Database.
  const db = dbOf(p, a.engine)
  if (a.engine === 'mysql') {
    const m = mariaStatus()
    if (db) {
      checks.push(
        m.state === 'running'
          ? { key: 'database', label: 'Database', status: 'ok', detail: `${db.database} (MariaDB, MySQL-compatible, on this computer inside DDCC).`, action: null }
          : { key: 'database', label: 'Database', status: 'todo', detail: `${db.database}: DDCC's MariaDB is not running.`, action: { kind: 'startMaria' } }
      )
    } else if (!m.installed) {
      checks.push({ key: 'database', label: 'Database', status: 'todo', detail: 'The project uses MySQL. DDCC can install MariaDB (free, MySQL-compatible, about 95 MB) and then create the project\'s own database and login.', action: { kind: 'installMaria' } })
    } else if (m.state !== 'running') {
      checks.push({ key: 'database', label: 'Database', status: 'todo', detail: 'The project uses MySQL. DDCC\'s MariaDB is installed but not running.', action: { kind: 'startMaria' } })
    } else {
      checks.push({ key: 'database', label: 'Database', status: 'todo', detail: 'The project uses MySQL but has no database yet. DDCC can create one on its MariaDB with its own login.', action: a.suggestedName ? { kind: 'createDatabase', name: a.suggestedName, engine: 'mariadb' } : null })
    }
  } else if (a.engine === 'postgresql' || (db && !a.engine)) {
    const status = getDbStatus()
    if (!db) {
      checks.push({ key: 'database', label: 'Database', status: 'todo', detail: 'The project uses PostgreSQL but has no database yet. DDCC can create one with its own login.', action: a.suggestedName ? { kind: 'createDatabase', name: a.suggestedName, engine: 'postgresql' } : null })
    } else if (db.kind === 'LOCAL' && status.state !== 'running') {
      checks.push({ key: 'database', label: 'Database', status: 'todo', detail: `${db.database}: DDCC's database server is not running (${status.state}).`, action: null })
    } else {
      checks.push({ key: 'database', label: 'Database', status: 'ok', detail: `${db.database} (${db.kind === 'LOCAL' ? 'on this computer, inside DDCC' : 'external server'}).`, action: null })
    }
  } else if (a.engine === 'sqlite') {
    checks.push({ key: 'database', label: 'Database', status: 'ok', detail: 'SQLite: a file inside the project, no server needed.', action: null })
  } else if (a.engine) {
    checks.push({ key: 'database', label: 'Database', status: 'info', detail: a.reason, action: null })
  }

  // Apps: packages and approved scripts (Node.js apps DDCC can start).
  for (const ap of p.apps) {
    if (!existsSync(ap.path)) {
      checks.push({ key: `app-${ap.id}`, label: ap.name, status: 'todo', detail: `Folder not found: ${ap.path}`, action: null })
      continue
    }
    if (!existsSync(join(ap.path, 'package.json'))) continue
    let deps = 0
    try {
      const pkg = JSON.parse(readFileSync(join(ap.path, 'package.json'), 'utf8')) as { dependencies?: object; devDependencies?: object }
      deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }).length
    } catch {
      // unreadable package.json: the app panel explains
    }
    const missingPackages = deps > 0 && !existsSync(join(ap.path, 'node_modules'))
    const notApproved = !ap.commandsApproved
    const noStart = !ap.startCommand
    checks.push({
      key: `app-${ap.id}`,
      label: ap.name,
      status: missingPackages || notApproved || noStart ? 'todo' : 'ok',
      detail: [
        noStart ? 'no start script chosen' : null,
        notApproved ? 'scripts not approved yet' : null,
        missingPackages ? 'packages not installed yet' : null
      ]
        .filter(Boolean)
        .join(', ')
        .replace(/^./, (c) => c.toUpperCase()) || 'Start script approved, packages installed.',
      action: missingPackages || notApproved || noStart ? { kind: 'appPanel', appId: ap.id } : null
    })
  }

  // Settings.
  const entered = await secretNames(p.id)
  const dbKeys = db?.engine === 'mariadb' || (!db && a.engine === 'mysql') ? MYSQL_KEYS : DATABASE_KEYS
  const generated = new Set(stored?.generated ?? [])
  const keys = [...new Set([...a.envExampleKeys, ...entered])]
  const settings: SettingRow[] = keys.map((key) => {
    const up = key.toUpperCase()
    let source: SettingSource
    if (DDCC_KEYS.has(up)) source = 'ddcc'
    else if (entered.includes(key)) source = generated.has(key) ? 'generated' : 'entered'
    else if (useDatabase && dbKeys.includes(up)) source = 'database'
    else if (a.envFiles.length) source = 'projectFile'
    else source = 'missing'
    return { key, source, canGenerate: GENERATE.test(key) }
  })
  const missing = settings.filter((s) => s.source === 'missing')
  if (settings.length) {
    checks.push({
      key: 'settings',
      label: 'Settings',
      status: missing.length ? 'todo' : 'ok',
      detail: missing.length
        ? `${missing.length} setting(s) still need a value: ${missing.map((m) => m.key).join(', ')}.`
        : `All ${settings.length} setting(s) the project lists have a value${a.envFiles.length ? ' (some may come from its own .env file)' : ''}.`,
      action: { kind: 'settings' }
    })
  }
  return {
    ready: !checks.some((c) => c.status === 'todo'),
    checks,
    settings,
    useDatabase,
    database: db ? { id: db.id, label: db.label, name: db.database, kind: db.kind, engine: db.engine } : null,
    envFiles: a.envFiles,
    databaseKeys: dbKeys
  }
}

function encrypt(value: string): Buffer {
  if (!secureStorageReady()) throw new Error(`${secureStorageName()} is not available; refusing to store a secret.${secureStorageHelp()}`)
  return safeStorage.encryptString(value)
}

function randomValue(key: string): string {
  // Laravel expects "base64:" and 32 random bytes.
  return /^APP_KEY$/i.test(key) ? `base64:${randomBytes(32).toString('base64')}` : randomBytes(32).toString('base64url')
}

/** Saves the project's run settings: database on/off, typed values (encrypted), generated secret keys. */
export async function saveProjectRunSettings(actor: Actor, req: Partial<SaveRunSettingsRequest> | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators change project settings.' }
  const p = await project(req?.projectId)
  if (!p) return { ok: false, error: 'Project not found.' }
  const values = req?.values && typeof req.values === 'object' ? Object.entries(req.values) : []
  const generate = Array.isArray(req?.generate) ? [...new Set(req.generate.map(String))] : []
  for (const [k, v] of values) {
    if (!NAME.test(k)) return { ok: false, error: `"${k.slice(0, 40)}" is not a valid setting name (letters, digits and _ only).` }
    if (FORBIDDEN.test(k)) return { ok: false, error: `${k} cannot be set for a project: it changes how Windows or the tools work, not the app.` }
    if (DDCC_KEYS.has(k.toUpperCase())) return { ok: false, error: `${k} is set by DDCC itself (the app stays on this computer, on its own port).` }
    if (v !== null && (typeof v !== 'string' || v.length > 4000 || v.includes('\0'))) return { ok: false, error: `The value for ${k} is too long or not valid.` }
  }
  for (const k of generate) if (!NAME.test(k) || !GENERATE.test(k) || FORBIDDEN.test(k)) return { ok: false, error: `DDCC only makes random values for secret keys (such as JWT_SECRET), not for ${k.slice(0, 40)}.` }

  const prisma = getPrisma()
  const scope = secretScope(p.id)
  const stored = (await loadStored(p.id)) ?? {}
  const gen = new Set(stored.generated ?? [])
  const put = async (name: string, value: string): Promise<void> => {
    const encryptedValue = new Uint8Array(encrypt(value))
    await prisma.secret.upsert({ where: { scope_name: { scope, name } }, create: { scope, name, encryptedValue }, update: { encryptedValue } })
  }
  for (const [k, v] of values) {
    if (v === null || v === '') {
      await prisma.secret.deleteMany({ where: { scope, name: k } })
      gen.delete(k)
    } else {
      await put(k, v)
      gen.delete(k)
    }
  }
  for (const k of generate) {
    await put(k, randomValue(k))
    gen.add(k)
  }
  const next: Stored = { ...stored, generated: [...gen] }
  if (typeof req?.useDatabase === 'boolean') next.useDatabase = req.useDatabase
  await prisma.setting.upsert({ where: { key: settingKey(p.id) }, create: { key: settingKey(p.id), value: next as never }, update: { value: next as never } })
  await prisma.auditLog.create({
    data: {
      actorId: actor.id,
      action: 'project.runSettings',
      targetType: 'Project',
      targetId: p.id,
      // Names only – never values.
      details: { set: values.filter(([, v]) => v).map(([k]) => k), removed: values.filter(([, v]) => !v).map(([k]) => k), generated: generate, useDatabase: next.useDatabase ?? null }
    }
  })
  return { ok: true }
}

/**
 * "Fill in automatically": random values for every secret key still missing, and the database settings switched on
 * when the project has a DDCC database (unless the administrator switched them off before). Safe to repeat.
 */
export async function autoFillRunSettings(actor: Actor, req: { projectId?: unknown } | undefined): Promise<{ ok: true; result: AutoFillResult } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators change project settings.' }
  const p = await project(req?.projectId)
  if (!p) return { ok: false, error: 'Project not found.' }
  const stored = await loadStored(p.id)
  const useDatabase = !!dbOf(p, analysisOf(p).engine) && stored?.useDatabase !== false
  const before = await projectReadiness(actor, { projectId: p.id })
  const toGenerate = (before?.settings ?? []).filter((s) => s.canGenerate && (s.source === 'missing' || s.source === 'projectFile')).map((s) => s.key)
  // Only ever switched ON here (when the project has a database); switching off stays the administrator's choice.
  const r = await saveProjectRunSettings(actor, { projectId: p.id, ...(useDatabase ? { useDatabase: true } : {}), generate: toGenerate })
  if (!r.ok) return r
  const after = await projectReadiness(actor, { projectId: p.id })
  return { ok: true, result: { generated: toGenerate, useDatabase, stillMissing: (after?.settings ?? []).filter((s) => s.source === 'missing').map((s) => s.key) } }
}

function enc(s: string): string {
  return encodeURIComponent(s)
}

/**
 * The settings an app of this project receives when DDCC starts it, and the secret values to hide in its output.
 * Database settings first, then stored values (which win).
 */
export async function projectRunEnv(projectId: string): Promise<{ env: Record<string, string>; secrets: string[] }> {
  const prisma = getPrisma()
  const p = await project(projectId)
  if (!p) return { env: {}, secrets: [] }
  const a = analysisOf(p)
  const stored = await loadStored(p.id)
  const env: Record<string, string> = {}
  const secrets: string[] = []
  const chosen = dbOf(p, a.engine)
  if (chosen && chosen.engine === 'mariadb' && useDatabaseOf(stored, p, a.envFiles, a.engine)) {
    const row = await prisma.projectDatabase.findUnique({ where: { id: chosen.id }, include: { secret: true } })
    const m = mariaStatus()
    if (row && m.state === 'running' && m.port) {
      const password = safeStorage.decryptString(Buffer.from(row.secret.encryptedValue))
      secrets.push(password)
      const host = '127.0.0.1'
      Object.assign(env, {
        DATABASE_URL: `mysql://${enc(row.username)}:${enc(password)}@${host}:${m.port}/${enc(row.database)}`,
        DB_CONNECTION: 'mysql',
        DB_HOST: host,
        DB_PORT: String(m.port),
        DB_DATABASE: row.database,
        DB_NAME: row.database,
        DB_USERNAME: row.username,
        DB_USER: row.username,
        DB_PASSWORD: password,
        MYSQL_HOST: host,
        MYSQL_PORT: String(m.port),
        MYSQL_DATABASE: row.database,
        MYSQL_USER: row.username,
        MYSQL_PASSWORD: password
      })
    }
  } else if (chosen && useDatabaseOf(stored, p, a.envFiles, a.engine)) {
    const row = await prisma.projectDatabase.findUnique({ where: { id: chosen.id }, include: { secret: true } })
    const status = getDbStatus()
    const host = row?.kind === 'LOCAL' ? '127.0.0.1' : (row?.host ?? '')
    const port = row?.kind === 'LOCAL' ? status.port : (row?.port ?? 5432)
    if (row && host && port && (row.kind !== 'LOCAL' || status.state === 'running')) {
      const password = safeStorage.decryptString(Buffer.from(row.secret.encryptedValue))
      secrets.push(password)
      const ssl = row.kind === 'EXTERNAL' && row.sslMode ? `&sslmode=${enc(row.sslMode)}` : ''
      Object.assign(env, {
        DATABASE_URL: `postgresql://${enc(row.username)}:${enc(password)}@${host}:${port}/${enc(row.database)}?schema=public${ssl}`,
        PGHOST: host,
        PGPORT: String(port),
        PGDATABASE: row.database,
        PGUSER: row.username,
        PGPASSWORD: password,
        DB_CONNECTION: 'pgsql',
        DB_HOST: host,
        DB_PORT: String(port),
        DB_DATABASE: row.database,
        DB_NAME: row.database,
        DB_USERNAME: row.username,
        DB_USER: row.username,
        DB_PASSWORD: password,
        POSTGRES_HOST: host,
        POSTGRES_PORT: String(port),
        POSTGRES_DB: row.database,
        POSTGRES_USER: row.username,
        POSTGRES_PASSWORD: password
      })
    }
  }
  const rows = await prisma.secret.findMany({ where: { scope: secretScope(p.id) } })
  for (const r of rows) {
    if (!NAME.test(r.name) || FORBIDDEN.test(r.name) || DDCC_KEYS.has(r.name.toUpperCase())) continue
    const v = safeStorage.decryptString(Buffer.from(r.encryptedValue))
    env[r.name] = v
    if (v.length >= 4) secrets.push(v)
  }
  return { env, secrets }
}
