import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, rmSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { app, BrowserWindow, dialog, safeStorage, type WebContents } from 'electron'
import pg from 'pg'
import type { ActionResult } from '../../shared/ipc'
import { BACKUP_FREQUENCIES, DEFAULT_BACKUP_SCHEDULE, KEEP_MAX, type BackupFileRow, type BackupInspect, type BackupRunResult, type BackupSchedule, type BackupSettingsInput, type BackupsView, type RestoreInput, type RestoreResult } from '../../shared/backups'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { APP_DATABASE, connectionConfig, recoverInterruptedRestore, restoreMarkerFile } from '../database/postgres-manager'
import { disconnectPrisma } from '../database/client'
import { migrationNames, migrationsDir, runMigrations } from '../database/migrator'
import { thisComputer } from '../computers/identity'
import { fileSha256, keyFor, newKey, openWriter, readHeader, readRecords, type BackupHeader } from './backup-file'
import { dumpDatabase, dumpRows, insertRows, RESTORE_SETTINGS, restoreDatabase } from './pg-dump'
import { checkRoom, fileChecker, planFiles, projectRoots, restoreFilesInto, writeFiles } from './file-backup'
import { secureStorageReady, secureStorageName, secureStorageHelp } from '../core/secure-storage'

/**
 * Backups of DDCC's own data (Phase 16 step 1).
 *  - Every table of DDCC's database (from one consistent snapshot) except sign-in sessions, plus the
 *    bank-slip files. Rows are stored in PostgreSQL's own text form (see pg-dump.ts), with the list of
 *    database updates, so a restore can rebuild the same structure first.
 *  - Encrypted: with the backup password (any computer) or Windows protection (this computer only).
 *  - Each new file is read back completely and checked before it is reported as made.
 *  - Before DDCC applies database updates to an existing database it makes a safety backup; if that
 *    fails, the update is not applied.
 * Saved logins (database passwords, hosting tokens) are inside the backup still protected by Windows:
 * after restoring on another computer they must be entered again.
 */

const SETTINGS_KEY = 'backup.ddcc'
const EXCLUDED_TABLES = new Set(['Session'])
const passwordFile = (): string => join(paths.config, 'backup-password.bin')
export const safetyFolder = (): string => join(paths.root, 'backups', 'before-update')

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const wrap = (key: Buffer): string => safeStorage.encryptString(key.toString('base64')).toString('base64')
const unwrap = (wrapped: string): Buffer | null => {
  try {
    return Buffer.from(safeStorage.decryptString(Buffer.from(wrapped, 'base64')), 'base64')
  } catch {
    return null
  }
}

function savedPassword(): string | null {
  try {
    return safeStorage.decryptString(readFileSync(passwordFile()))
  } catch {
    return null
  }
}

interface Settings {
  folder: string | null
  mode: 'password' | 'windows'
}

async function settings(): Promise<Settings> {
  const row = await getPrisma().setting.findUnique({ where: { key: SETTINGS_KEY } })
  const v = (row?.value ?? {}) as Partial<Settings>
  return { folder: typeof v.folder === 'string' ? v.folder : null, mode: v.mode === 'windows' ? 'windows' : 'password' }
}

/** A file name in `folder` that does not exist yet: base.ddccbak, base-2.ddccbak, … (two backups in one second). */
function uniquePath(folder: string, base: string): string {
  for (let i = 1; ; i++) {
    const p = join(folder, `${base}${i === 1 ? '' : `-${i}`}.ddccbak`)
    if (!existsSync(p) && !existsSync(`${p}.partial`)) return p
  }
}

const stamp = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

/**
 * Writes one backup of DDCC's database into `folder` with plain pg (works before Prisma is ready,
 * which the safety backup before updates needs) and reads it back to check it.
 */
export async function writeDdccBackup(
  config: pg.ClientConfig,
  opts: { folder: string; mode: 'password' | 'windows'; password?: string; reason: BackupHeader['reason'] }
): Promise<{ path: string; size: number; sha256: string; tables: Record<string, number>; files: number; encryption: 'password' | 'windows' }> {
  mkdirSync(opts.folder, { recursive: true })
  const now = new Date()
  const path = uniquePath(opts.folder, `ddcc-${opts.reason === 'before-update' ? 'before-update' : 'backup'}-${stamp(now)}`)
  const { key, encryption } = await newKey(opts.mode, { password: opts.password, wrap })
  const client = new pg.Client({ ...config, application_name: 'DDCC backup' })
  await client.connect()
  let writer: ReturnType<typeof openWriter> | null = null
  try {
    // One snapshot for everything: what is backed up belongs together.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const migrations = (await client.query<{ name: string }>(`SELECT name FROM "_ddcc_migrations" ORDER BY name`)).rows.map((r) => r.name)
    const tables = (
      await client.query<{ name: string }>(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_ddcc_migrations' ORDER BY table_name`)
    ).rows
      .map((r) => r.name)
      .filter((t) => !EXCLUDED_TABLES.has(t))
    writer = openWriter(
      path,
      { format: 'ddcc-backup', version: 1, kind: 'ddcc', createdAt: now.toISOString(), app: app.getVersion(), computer: hostname().slice(0, 100), reason: opts.reason, schemaVersion: migrations.at(-1) ?? null, migrations, encryption },
      key
    )
    const counts: Record<string, number> = {}
    for (const t of tables) {
      const cols = (
        await client.query<{ c: string; type: string }>(
          `SELECT a.attname AS c, format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' ORDER BY a.attnum`,
          [pg.escapeIdentifier(t)]
        )
      ).rows
      await writer.record({ t: 'table', name: t, schema: 'public', table: t, columns: cols.map((c) => c.c), types: cols.map((c) => c.type) })
      counts[t] = await dumpRows(client, writer, pg.escapeIdentifier(t), cols.map((c) => c.c))
    }
    // Sequence positions (change numbers for sync), so a restore never hands out a number twice.
    const sequences = (await client.query<{ name: string; last_value: string | null }>(`SELECT sequencename AS name, last_value::text FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`)).rows
    await writer.record({ t: 'sequences', list: sequences })
    await client.query('COMMIT')
    // Bank slips and other uploaded evidence.
    let files = 0
    const walk = (dir: string): void => {
      if (!existsSync(dir)) return
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name)
        if (e.isDirectory()) walk(full)
        else if (e.isFile()) queue.push(full)
      }
    }
    const queue: string[] = []
    walk(paths.paymentEvidence)
    for (const f of queue) {
      await writer.record({ t: 'file', path: `payment-evidence/${relative(paths.paymentEvidence, f).split(sep).join('/')}`, data: readFileSync(f).toString('base64') })
      files++
    }
    const done = await writer.finish({ tables: counts, files })
    writer = null
    // Read it back completely before calling it a backup.
    const check = await verifyFile(path, { password: opts.password })
    if (!check.ok) throw new Error(`The new backup did not pass its check: ${check.error}`)
    return { path, size: done.size, sha256: done.sha256, tables: counts, files, encryption: opts.mode }
  } catch (err) {
    writer?.abort()
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  } finally {
    await client.end().catch(() => undefined)
  }
}

/** Reads a whole backup: decrypts, decompresses and counts it against its own end record. */
export async function verifyFile(path: string, secret: { password?: string }): Promise<{ ok: true; header: BackupHeader; tables: Record<string, number>; files: number } | { ok: false; error: string; header: BackupHeader | null }> {
  const h = readHeader(path)
  if (!h) return { ok: false, error: 'This is not a DDCC backup file.', header: null }
  const key = await keyFor(h.header, { password: secret.password ?? savedPassword() ?? undefined, unwrap })
  if (!key) {
    return {
      ok: false,
      header: h.header,
      error: h.header.encryption.mode === 'password' ? 'The backup password does not open this backup (it was made with a different password).' : 'This backup is protected for another computer or Windows account and cannot be opened here.'
    }
  }
  const seen: Record<string, number> = {}
  let files = 0
  let table = ''
  const content = fileChecker()
  try {
    const end = await readRecords(path, key, (rec) => {
      const problem = content.each(rec)
      if (problem) throw new Error(problem)
      if (rec['t'] === 'table') {
        table = String(rec['name'])
        seen[table] = 0
      } else if (rec['t'] === 'row') seen[table] = (seen[table] ?? 0) + 1
      else if (rec['t'] === 'file') files++
    })
    const missing = Object.entries(end.tables).find(([t, n]) => seen[t] !== n)
    if (missing) return { ok: false, header: h.header, error: `Table ${missing[0]} has ${seen[missing[0]] ?? 0} rows in the file but ${missing[1]} were written.` }
    if (end.files !== files) return { ok: false, header: h.header, error: `${files} files in the backup but ${end.files} were written.` }
    return { ok: true, header: h.header, tables: end.tables, files }
  } catch (err) {
    return { ok: false, header: h.header, error: (err as Error).message }
  }
}

// ── Safety backup before database updates ───────────────────────────────────

/** Called before migrations run on an EXISTING database. Throws if no safety backup could be made. */
export async function safetyBackupBeforeUpdate(config: pg.ClientConfig, pending: string[]): Promise<string> {
  if (!secureStorageReady()) throw new Error(`${secureStorageName()} is not available, so no safety backup could be encrypted.${secureStorageHelp()}`)
  const r = await writeDdccBackup(config, { folder: safetyFolder(), mode: 'windows', reason: 'before-update' })
  console.log(`[backup] safety backup before ${pending.length} database update(s): ${r.path}`)
  pendingHistory.push({ path: r.path, size: r.size, sha256: r.sha256, tables: r.tables, files: r.files, pending })
  return r.path
}
const pendingHistory: Array<{ path: string; size: number; sha256: string; tables: Record<string, number>; files: number; pending: string[] }> = []

/** After the updates ran (Prisma ready): records the safety backups in the history and audit log. */
export async function recordSafetyBackups(): Promise<void> {
  const prisma = getPrisma()
  while (pendingHistory.length) {
    const b = pendingHistory.shift()!
    await prisma.dataBackup.create({ data: { kind: 'ddcc', reason: 'before-update', path: b.path, size: b.size, sha256: b.sha256, encryption: 'windows', ok: true, verifiedAt: new Date(), verifyOk: true, counts: { tables: b.tables, files: b.files, updates: b.pending } } })
    await prisma.auditLog.create({ data: { action: 'backup.beforeUpdate', targetType: 'Backup', details: { path: b.path, updates: b.pending } } })
  }
}

// ── Administrator actions ────────────────────────────────────────────────────

export async function pickBackupFolder(sender: WebContents): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const options = { title: 'Choose the folder for DDCC backups', properties: ['openDirectory' as const, 'createDirectory' as const] }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return res.canceled ? null : (res.filePaths[0] ?? null)
}

function backupFiles(folder: string | null): string[] {
  if (!folder || !existsSync(folder)) return []
  try {
    return readdirSync(folder)
      .filter((n) => n.endsWith('.ddccbak'))
      .map((n) => join(folder, n))
  } catch {
    return []
  }
}

export async function backupsView(actor: Actor): Promise<BackupsView | null> {
  if (!isAdmin(actor)) return null
  const s = await settings()
  const history = await getPrisma().dataBackup.findMany({ orderBy: { createdAt: 'desc' }, take: 50 })
  const known = new Map(history.map((h) => [h.path.toLowerCase(), h]))
  const files: BackupFileRow[] = []
  for (const path of [...backupFiles(s.folder), ...backupFiles(safetyFolder())]) {
    const h = readHeader(path)
    if (!h) continue
    const rec = known.get(path.toLowerCase())
    let size = 0
    try {
      size = statSync(path).size
    } catch {
      continue
    }
    files.push({
      id: rec?.id ?? null,
      name: path.split(/[\\/]/).pop()!,
      kind: h.header.kind,
      database: h.header.database?.name ?? h.header.project?.name ?? null,
      notCovered: h.header.notCovered ?? ((rec?.counts ?? {}) as { notCovered?: string[] }).notCovered ?? [],
      folder: path.startsWith(safetyFolder()) ? 'safety' : 'backups',
      createdAt: h.header.createdAt,
      reason: h.header.reason,
      computer: h.header.computer,
      schemaVersion: h.header.schemaVersion,
      encryption: h.header.encryption.mode,
      size,
      verifiedAt: rec?.verifiedAt?.toISOString() ?? null,
      verifyOk: rec?.verifyOk ?? null,
      verifyError: rec?.error ?? null,
      rows: rec ? Object.values(((rec.counts ?? {}) as { tables?: Record<string, number> }).tables ?? {}).reduce((a, b) => a + b, 0) : null
    })
  }
  files.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const last = history.find((h) => h.ok && h.kind === 'ddcc' && h.reason !== 'before-update')
  return {
    folder: s.folder,
    folderFound: !!s.folder && existsSync(s.folder),
    mode: s.mode,
    hasPassword: !!savedPassword(),
    safetyFolder: safetyFolder(),
    sameDrive: !!s.folder && resolve(s.folder).slice(0, 2).toLowerCase() === resolve(paths.root).slice(0, 2).toLowerCase(),
    lastBackupAt: last?.createdAt.toISOString() ?? null,
    files: files.slice(0, 100),
    failures: history.filter((h) => !h.ok).slice(0, 5).map((h) => ({ at: h.createdAt.toISOString(), error: h.error ?? 'failed' })),
    schedule: await getSchedule(),
    nextRunAt: nextRun(await getSchedule(), await lastScheduled(), new Date())?.toISOString() ?? null,
    projectDatabases: await projectDatabaseRows(),
    projectFiles: await projectFileRows()
  }
}

export async function saveBackupSettings(actor: Actor, req: BackupSettingsInput | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage backups.' }
  const folder = String(req?.folder ?? '').trim()
  if (!folder || !/^[A-Za-z]:\\|^\\\\/.test(folder)) return { ok: false, error: 'Choose a full folder path, for example E:\\DDCC backups.' }
  const full = resolve(folder)
  if ((full + sep).toLowerCase().startsWith(resolve(paths.root).toLowerCase() + sep)) return { ok: false, error: "Choose a folder outside DDCC's own data folder, so a backup survives if that folder is lost." }
  try {
    mkdirSync(full, { recursive: true })
    const probe = join(full, `.ddcc-write-test-${process.pid}`)
    writeFileSync(probe, 'ok')
    unlinkSync(probe)
  } catch {
    return { ok: false, error: 'DDCC cannot write to that folder.' }
  }
  const mode = req?.mode === 'windows' ? 'windows' : 'password'
  if (mode === 'password') {
    const pw = typeof req?.password === 'string' ? req.password : ''
    if (pw || !savedPassword()) {
      if (pw.length < 12) return { ok: false, error: 'The backup password must be at least 12 characters.' }
      if (pw !== req?.confirmPassword) return { ok: false, error: 'The two passwords are not the same.' }
      if (!secureStorageReady()) return { ok: false, error: `${secureStorageName()} is not available; the password cannot be kept safely.${secureStorageHelp()}` }
      mkdirSync(paths.config, { recursive: true })
      writeFileSync(passwordFile(), safeStorage.encryptString(pw))
    }
  }
  await getPrisma().$transaction([
    getPrisma().setting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: { folder: full, mode } }, update: { value: { folder: full, mode } } }),
    getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'backup.settings', details: { folder: full, mode, passwordChanged: mode === 'password' && !!req?.password } } })
  ])
  return { ok: true }
}

export async function runBackupNow(actor: Actor | null, reason: 'manual' | 'scheduled' = 'manual'): Promise<BackupRunResult> {
  if (actor && !isAdmin(actor)) return { ok: false, error: 'Only administrators make backups.' }
  const s = await settings()
  if (!s.folder) return { ok: false, error: 'Choose a backup folder first.' }
  if (!existsSync(s.folder)) return { ok: false, error: `The backup folder ${s.folder} cannot be found (drive removed?).` }
  const password = s.mode === 'password' ? savedPassword() : null
  if (s.mode === 'password' && !password) return { ok: false, error: 'Set the backup password first.' }
  const prisma = getPrisma()
  const started = Date.now()
  try {
    const r = await writeDdccBackup(connectionConfig(), { folder: s.folder, mode: s.mode, password: password ?? undefined, reason })
    const rec = await prisma.dataBackup.create({
      data: { kind: 'ddcc', reason, path: r.path, size: r.size, sha256: r.sha256, encryption: r.encryption, ok: true, verifiedAt: new Date(), verifyOk: true, createdById: actor?.id ?? null, counts: { tables: r.tables, files: r.files } }
    })
    const rows = Object.values(r.tables).reduce((a, b) => a + b, 0)
    await prisma.auditLog.create({ data: { actorId: actor?.id ?? null, action: 'backup.made', targetType: 'Backup', targetId: rec.id, details: { path: r.path, size: r.size, rows, files: r.files, reason } } })
    return { ok: true, id: rec.id, path: r.path, size: r.size, rows, files: r.files, ms: Date.now() - started }
  } catch (err) {
    const error = (err as Error).message.slice(0, 400)
    await prisma.dataBackup.create({ data: { kind: 'ddcc', reason, path: s.folder, size: 0, sha256: '', encryption: s.mode, ok: false, error, createdById: actor?.id ?? null } })
    await prisma.auditLog.create({ data: { actorId: actor?.id ?? null, action: 'backup.failed', targetType: 'Backup', details: { error, reason } } })
    return { ok: false, error: `The backup was not made: ${error}` }
  }
}

/** Checks one listed backup file again (by name in the backup or safety folder; never a path from the screen). */
export async function verifyBackup(actor: Actor, req: { name?: unknown; folder?: unknown; password?: unknown } | undefined): Promise<ActionResult & { tables?: number; rows?: number }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators check backups.' }
  const s = await settings()
  const dir = req?.folder === 'safety' ? safetyFolder() : s.folder
  const name = String(req?.name ?? '')
  if (!dir || !/^[\w.-]+\.ddccbak$/.test(name)) return { ok: false, error: 'Backup not found.' }
  const path = join(dir, name)
  if (!existsSync(path)) return { ok: false, error: 'Backup not found.' }
  const r = await verifyFile(path, { password: typeof req?.password === 'string' && req.password ? req.password : undefined })
  const prisma = getPrisma()
  const rec = await prisma.dataBackup.findFirst({ where: { path } })
  const sha = r.ok ? await fileSha256(path) : null
  if (rec) await prisma.dataBackup.update({ where: { id: rec.id }, data: { verifiedAt: new Date(), verifyOk: r.ok, error: r.ok ? (rec.sha256 && sha !== rec.sha256 ? 'The file differs from the one DDCC wrote.' : null) : r.error } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'backup.verified', targetType: 'Backup', targetId: rec?.id ?? null, details: { path, ok: r.ok, error: r.ok ? null : r.error } } })
  if (!r.ok) return { ok: false, error: r.error }
  if (rec?.sha256 && sha !== rec.sha256) return { ok: false, error: 'The file reads correctly, but it is not the file DDCC wrote (its checksum changed).' }
  return { ok: true, tables: Object.keys(r.tables).length, rows: Object.values(r.tables).reduce((a, b) => a + b, 0) }
}

// ── Project databases (Phase 16 step 2) ─────────────────────────────────────

/** Only databases on DDCC's own server can be read with DDCC's own login. */
/** DDCC's own PostgreSQL. MariaDB databases (MySQL projects) are not backed up by DDCC yet. */
const isOwnServer = (db: { kind: string; host: string | null; engine?: string }): boolean => db.kind === 'LOCAL' && db.host == null && (db.engine ?? 'postgresql') === 'postgresql'
const MARIA_NOT_YET = 'MariaDB (MySQL) databases are not backed up by DDCC yet. Until then, copy its data with the project\'s own export (for example mysqldump).'

async function writeProjectBackup(
  db: { id: string; database: string; label: string; project: { name: string } | null },
  opts: { folder: string; mode: 'password' | 'windows'; password?: string; reason: BackupHeader['reason'] }
): Promise<{ path: string; size: number; sha256: string; tables: Record<string, number>; notCovered: string[]; objects: Record<string, number>; encryption: 'password' | 'windows' }> {
  mkdirSync(opts.folder, { recursive: true })
  const now = new Date()
  const path = uniquePath(opts.folder, `project-${db.database}-${stamp(now)}`)
  const { key, encryption } = await newKey(opts.mode, { password: opts.password, wrap })
  const client = new pg.Client({ ...connectionConfig(db.database), application_name: 'DDCC backup' })
  await client.connect()
  let writer: ReturnType<typeof openWriter> | null = null
  try {
    const serverVersion = (await client.query<{ v: string }>(`SELECT current_setting('server_version') AS v`)).rows[0].v
    writer = openWriter(
      path,
      {
        format: 'ddcc-backup', version: 1, kind: 'project-db', createdAt: now.toISOString(), app: app.getVersion(), computer: hostname().slice(0, 100), reason: opts.reason,
        schemaVersion: null, migrations: [], encryption,
        database: { id: db.id, name: db.database, label: db.label, project: db.project?.name ?? null, serverVersion }
      },
      key
    )
    const summary = await dumpDatabase(client, writer)
    const done = await writer.finish({ tables: summary.tables, files: 0 })
    writer = null
    const check = await verifyFile(path, { password: opts.password })
    if (!check.ok) throw new Error(`The new backup did not pass its check: ${check.error}`)
    return { path, size: done.size, sha256: done.sha256, tables: summary.tables, notCovered: summary.notCovered, objects: summary.objects, encryption: opts.mode }
  } catch (err) {
    writer?.abort()
    throw err
  } finally {
    await client.end().catch(() => undefined)
  }
}

export async function runProjectBackup(actor: Actor | null, req: { databaseId?: unknown } | undefined, reason: 'manual' | 'scheduled' = 'manual'): Promise<BackupRunResult> {
  if (actor && !isAdmin(actor)) return { ok: false, error: 'Only administrators make backups.' }
  const prisma = getPrisma()
  const db = await prisma.projectDatabase.findUnique({ where: { id: String(req?.databaseId ?? '') }, include: { project: { select: { name: true } } } })
  if (!db) return { ok: false, error: 'Database not found.' }
  if (db.engine === 'mariadb') return { ok: false, error: MARIA_NOT_YET }
  if (!isOwnServer(db)) return { ok: false, error: 'DDCC backs up databases on its own server only. For an external database use that server\'s own backup (for example pg_dump or the hosting provider\'s backups).' }
  const s = await settings()
  if (!s.folder) return { ok: false, error: 'Choose a backup folder first.' }
  if (!existsSync(s.folder)) return { ok: false, error: `The backup folder ${s.folder} cannot be found (drive removed?).` }
  const password = s.mode === 'password' ? savedPassword() : null
  if (s.mode === 'password' && !password) return { ok: false, error: 'Set the backup password first.' }
  const started = Date.now()
  try {
    const r = await writeProjectBackup(db, { folder: s.folder, mode: s.mode, password: password ?? undefined, reason })
    const rows = Object.values(r.tables).reduce((a, b) => a + b, 0)
    const rec = await prisma.dataBackup.create({
      data: { kind: 'project-db', reason, path: r.path, size: r.size, sha256: r.sha256, encryption: r.encryption, ok: true, verifiedAt: new Date(), verifyOk: true, createdById: actor?.id ?? null, counts: { databaseId: db.id, tables: r.tables, notCovered: r.notCovered, objects: r.objects } }
    })
    await prisma.auditLog.create({ data: { actorId: actor?.id ?? null, action: 'backup.projectDb', targetType: 'ProjectDatabase', targetId: db.id, details: { database: db.database, path: r.path, size: r.size, rows, notCovered: r.notCovered, reason } } })
    return { ok: true, id: rec.id, path: r.path, size: r.size, rows, files: 0, ms: Date.now() - started, notCovered: r.notCovered }
  } catch (err) {
    const error = (err as Error).message.slice(0, 400)
    await prisma.dataBackup.create({ data: { kind: 'project-db', reason, path: s.folder, size: 0, sha256: '', encryption: s.mode, ok: false, error, createdById: actor?.id ?? null, counts: { databaseId: db.id } } })
    await prisma.auditLog.create({ data: { actorId: actor?.id ?? null, action: 'backup.failed', targetType: 'ProjectDatabase', targetId: db.id, details: { database: db.database, error, reason } } })
    return { ok: false, error: `The backup of ${db.database} was not made: ${error}` }
  }
}

/**
 * Rebuilds a project-database backup into an EMPTY database on DDCC's own server, in one transaction.
 * Used to prove backups restore completely; the restore screen (with its safety backup) is step 4.
 */
export async function restoreProjectBackupInto(path: string, secret: { password?: string }, targetDatabase: string): Promise<{ tables: number; rows: number }> {
  const h = readHeader(path)
  if (!h || h.header.kind !== 'project-db') throw new Error('This is not a project database backup.')
  const key = await keyFor(h.header, { password: secret.password ?? savedPassword() ?? undefined, unwrap })
  if (!key) throw new Error('The backup password does not open this backup.')
  // Read it completely first: a damaged file is found before anything is written.
  const check = await verifyFile(path, secret)
  if (!check.ok) throw new Error(check.error)
  const client = new pg.Client({ ...connectionConfig(targetDatabase), application_name: 'DDCC restore' })
  await client.connect()
  try {
    return await restoreDatabase(client, (each) => readRecords(path, key, each).then(() => undefined))
  } finally {
    await client.end().catch(() => undefined)
  }
}

export async function projectDatabaseRows(): Promise<BackupsView['projectDatabases']> {
  const prisma = getPrisma()
  const [dbs, history] = await Promise.all([
    prisma.projectDatabase.findMany({ orderBy: { label: 'asc' }, include: { project: { select: { name: true } } } }),
    prisma.dataBackup.findMany({ where: { kind: 'project-db' }, orderBy: { createdAt: 'desc' }, take: 500 })
  ])
  return dbs.map((d) => {
    const mine = history.filter((h) => (h.counts as { databaseId?: string } | null)?.databaseId === d.id)
    const last = mine.find((h) => h.ok)
    return {
      id: d.id,
      label: d.label,
      database: d.database,
      project: d.project?.name ?? null,
      canBackup: isOwnServer(d),
      why: isOwnServer(d) ? null : d.engine === 'mariadb' ? MARIA_NOT_YET : "External database: use that server's own backups",
      lastBackupAt: last?.createdAt.toISOString() ?? null,
      lastFailed: mine[0] && !mine[0].ok ? (mine[0].error ?? 'failed') : null,
      notCovered: ((last?.counts ?? {}) as { notCovered?: string[] }).notCovered ?? []
    }
  })
}

// ── Project files (Phase 16 step 3) ─────────────────────────────────────────

/**
 * Phase 5 step 2, "Backup all": each of the project's databases on DDCC's own server, then the files of all
 * its folders, as separate checked backups. Databases elsewhere are listed as not covered, never skipped silently.
 */
export async function runProjectAllBackup(actor: Actor, req: { projectId?: unknown } | undefined): Promise<{ ok: true; results: { what: string; ok: boolean; path?: string; error?: string }[] } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators make backups.' }
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') }, select: { id: true, name: true } })
  if (!project) return { ok: false, error: 'Project not found.' }
  const s = await settings()
  if (!s.folder) return { ok: false, error: 'Choose a backup folder first.' }
  const results: { what: string; ok: boolean; path?: string; error?: string }[] = []
  for (const db of await prisma.projectDatabase.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } })) {
    const r = await runProjectBackup(actor, { databaseId: db.id })
    results.push({ what: `Database ${db.label}`, ok: r.ok, ...(r.ok ? { path: r.path } : { error: r.error }) })
  }
  const f = await runProjectFilesBackup(actor, { projectId: project.id })
  results.push({ what: 'Project files', ok: f.ok, ...(f.ok ? { path: f.path } : { error: f.error }) })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'backup.projectAll', targetType: 'Project', targetId: project.id, details: { project: project.name, done: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok).map((x) => x.what) } } })
  return { ok: true, results }
}

export async function runProjectFilesBackup(actor: Actor | null, req: { projectId?: unknown } | undefined, reason: 'manual' | 'scheduled' = 'manual'): Promise<BackupRunResult> {
  if (actor && !isAdmin(actor)) return { ok: false, error: 'Only administrators make backups.' }
  const prisma = getPrisma()
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') }, include: { apps: { select: { name: true, role: true, path: true } } } })
  if (!project) return { ok: false, error: 'Project not found.' }
  const roots = projectRoots(project.rootPath, project.apps)
  if (!roots.length) return { ok: false, error: "None of this project's folders can be found (moved or on a removed drive?)." }
  const s = await settings()
  if (!s.folder) return { ok: false, error: 'Choose a backup folder first.' }
  if (!existsSync(s.folder)) return { ok: false, error: `The backup folder ${s.folder} cannot be found (drive removed?).` }
  if (roots.some((r) => (resolve(s.folder!) + sep).toLowerCase().startsWith(r.path.toLowerCase() + sep))) return { ok: false, error: 'The backup folder is inside this project; choose a folder outside it.' }
  const password = s.mode === 'password' ? savedPassword() : null
  if (s.mode === 'password' && !password) return { ok: false, error: 'Set the backup password first.' }
  const started = Date.now()
  const plan = planFiles(roots)
  const room = checkRoom(s.folder, plan.bytes)
  if (room) return { ok: false, error: room }
  const now = new Date()
  const path = uniquePath(s.folder, `files-${project.slug}-${stamp(now)}`)
  let writer: ReturnType<typeof openWriter> | null = null
  try {
    const { key, encryption } = await newKey(s.mode, { password: password ?? undefined, wrap })
    writer = openWriter(
      path,
      { format: 'ddcc-backup', version: 1, kind: 'project-files', createdAt: now.toISOString(), app: app.getVersion(), computer: hostname().slice(0, 100), reason, schemaVersion: null, migrations: [], encryption, project: { id: project.id, name: project.name, roots } },
      key
    )
    const w = await writeFiles(writer, plan)
    const done = await writer.finish({ tables: {}, files: w.files })
    writer = null
    const check = await verifyFile(path, { password: password ?? undefined })
    if (!check.ok) throw new Error(`The new backup did not pass its check: ${check.error}`)
    const counts = { projectId: project.id, files: w.files, bytes: w.bytes, skippedDirs: plan.skippedDirs.slice(0, 100), skippedDirCount: plan.skippedDirs.length, links: plan.skippedLinks.slice(0, 50), unreadable: w.unreadable.slice(0, 50) }
    const rec = await prisma.dataBackup.create({ data: { kind: 'project-files', reason, path, size: done.size, sha256: done.sha256, encryption: s.mode, ok: true, verifiedAt: new Date(), verifyOk: true, createdById: actor?.id ?? null, counts } })
    await prisma.auditLog.create({ data: { actorId: actor?.id ?? null, action: 'backup.projectFiles', targetType: 'Project', targetId: project.id, details: { path, size: done.size, files: w.files, bytes: w.bytes, unreadable: w.unreadable.length, reason } } })
    return { ok: true, id: rec.id, path, size: done.size, rows: 0, files: w.files, ms: Date.now() - started, bytes: w.bytes, skippedDirs: plan.skippedDirs.slice(0, 20), skippedDirCount: plan.skippedDirs.length, links: plan.skippedLinks.slice(0, 20), unreadable: w.unreadable.slice(0, 20) }
  } catch (err) {
    writer?.abort()
    const error = (err as Error).message.slice(0, 400)
    await prisma.dataBackup.create({ data: { kind: 'project-files', reason, path: s.folder, size: 0, sha256: '', encryption: s.mode, ok: false, error, createdById: actor?.id ?? null, counts: { projectId: project.id } } })
    await prisma.auditLog.create({ data: { actorId: actor?.id ?? null, action: 'backup.failed', targetType: 'Project', targetId: project.id, details: { error, reason } } })
    return { ok: false, error: `The backup of ${project.name} was not made: ${error}` }
  }
}

/** Writes a project-files backup into a NEW or empty folder (checked completely first). Restore screen: step 4. */
export async function restoreProjectFilesInto(path: string, secret: { password?: string }, target: string): Promise<{ files: number; bytes: number }> {
  const h = readHeader(path)
  if (!h || h.header.kind !== 'project-files') throw new Error('This is not a project files backup.')
  const key = await keyFor(h.header, { password: secret.password ?? savedPassword() ?? undefined, unwrap })
  if (!key) throw new Error('The backup password does not open this backup.')
  const check = await verifyFile(path, secret)
  if (!check.ok) throw new Error(check.error)
  return restoreFilesInto(target, (each) => readRecords(path, key, each))
}

export async function projectFileRows(): Promise<BackupsView['projectFiles']> {
  const prisma = getPrisma()
  const [projects, history] = await Promise.all([
    prisma.project.findMany({ orderBy: { name: 'asc' }, include: { apps: { select: { name: true, role: true, path: true } } } }),
    prisma.dataBackup.findMany({ where: { kind: 'project-files' }, orderBy: { createdAt: 'desc' }, take: 500 })
  ])
  return projects.map((p) => {
    const mine = history.filter((h) => (h.counts as { projectId?: string } | null)?.projectId === p.id)
    const last = mine.find((h) => h.ok)
    const c = (last?.counts ?? {}) as { files?: number; bytes?: number; unreadable?: string[] }
    const roots = projectRoots(p.rootPath, p.apps)
    return {
      id: p.id,
      name: p.name,
      folders: roots.map((r) => r.path),
      found: roots.length > 0,
      lastBackupAt: last?.createdAt.toISOString() ?? null,
      lastFiles: c.files ?? null,
      lastBytes: c.bytes ?? null,
      lastUnreadable: c.unreadable?.length ?? 0,
      lastFailed: mine[0] && !mine[0].ok ? (mine[0].error ?? 'failed') : null
    }
  })
}

// ── Restore (Phase 16 step 4a: project databases and project files) ─────────

let restoring = false

/** The backup file chosen on screen: only by name inside the backup or safety folder, never a typed path. */
async function chosenFile(req: { name?: unknown; folder?: unknown } | undefined): Promise<string | null> {
  const s = await settings()
  const dir = req?.folder === 'safety' ? safetyFolder() : s.folder
  const name = String(req?.name ?? '')
  if (!dir || !/^[\w.-]+\.ddccbak$/.test(name)) return null
  const path = join(dir, name)
  return existsSync(path) ? path : null
}

export async function inspectBackup(actor: Actor, req: { name?: unknown; folder?: unknown; password?: unknown } | undefined): Promise<BackupInspect> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators restore backups.' }
  const path = await chosenFile(req)
  if (!path) return { ok: false, error: 'Backup not found.' }
  const password = typeof req?.password === 'string' && req.password ? req.password : undefined
  const r = await verifyFile(path, { password })
  if (!r.ok) return { ok: false, error: r.error, needsPassword: r.header?.encryption.mode === 'password' && /password/.test(r.error) }
  const h = r.header
  let database: Extract<BackupInspect, { ok: true }>['database'] = null
  if (h.kind === 'project-db' && h.database) {
    const here = await getPrisma().projectDatabase.findUnique({ where: { id: h.database.id } })
    database = { id: h.database.id, name: h.database.name, label: h.database.label, project: h.database.project, existsHere: !!here && here.database === h.database.name && isOwnServer(here) }
  }
  const rec = await getPrisma().dataBackup.findFirst({ where: { path } })
  let ddcc: Extract<BackupInspect, { ok: true }>['ddcc'] = null
  if (h.kind === 'ddcc') {
    const key = await keyFor(h, { password: password ?? savedPassword() ?? undefined, unwrap })
    if (key) ddcc = await ddccFacts(path, key, h)
  }
  return {
    ok: true,
    ddcc,
    name: path.split(/[\\/]/).pop()!,
    folder: req?.folder === 'safety' ? 'safety' : 'backups',
    kind: h.kind,
    createdAt: h.createdAt,
    computer: h.computer,
    sameComputer: h.computer.toLowerCase() === hostname().slice(0, 100).toLowerCase(),
    reason: h.reason,
    encryption: h.encryption.mode,
    database,
    project: h.project ?? null,
    tables: Object.keys(r.tables).length,
    rows: Object.values(r.tables).reduce((a, b) => a + b, 0),
    files: r.files,
    notCovered: h.notCovered ?? ((rec?.counts ?? {}) as { notCovered?: string[] }).notCovered ?? []
  }
}

async function adminQuery(database: string, sql: string, params: unknown[] = []): Promise<pg.QueryResult> {
  const c = new pg.Client({ ...connectionConfig(database), connectionTimeoutMillis: 10000 })
  await c.connect()
  try {
    return await c.query(sql, params)
  } finally {
    await c.end().catch(() => undefined)
  }
}

const ident = (s: string): string => pg.escapeIdentifier(s)

export async function restoreBackup(actor: Actor, req: RestoreInput | undefined): Promise<RestoreResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators restore backups.' }
  if (restoring) return { ok: false, error: 'Another restore is running; wait for it to finish.' }
  const path = await chosenFile(req)
  if (!path) return { ok: false, error: 'Backup not found.' }
  const h = readHeader(path)
  if (!h) return { ok: false, error: 'This is not a DDCC backup file.' }
  const t = req?.target
  const password = typeof req?.password === 'string' && req.password ? req.password : undefined
  const prisma = getPrisma()
  restoring = true
  const audit = (action: string, details: Record<string, unknown>, targetType = 'Backup', targetId: string | null = null): Promise<unknown> =>
    prisma.auditLog.create({ data: { actorId: actor.id, action, targetType, targetId, details: { file: path, ...details } as object } })
  try {
    if (h.header.kind === 'ddcc') return await restoreDdccData(actor, path, password, t?.kind === 'ddcc' ? t.confirm : undefined)

    if (h.header.kind === 'project-files') {
      if (t?.kind !== 'folder') return { ok: false, error: 'Choose a new or empty folder for the files.' }
      const target = String(t.path ?? '').trim()
      if (!/^[A-Za-z]:\\|^\\\\/.test(target)) return { ok: false, error: 'Choose a full folder path, for example D:\\Restored\\shop.' }
      const full = resolve(target)
      if (existsSync(full) && readdirSync(full).length > 0) return { ok: false, error: 'That folder is not empty. DDCC restores files only into a new or empty folder, never over existing files.' }
      try {
        const r = await restoreProjectFilesInto(path, { password }, full)
        await audit('backup.restored', { kind: 'project-files', target: full, files: r.files, bytes: r.bytes })
        return { ok: true, message: `${r.files} files restored into ${full}. The project's own folders were not touched.`, safetyBackup: null, keptAs: null, files: r.files }
      } catch (err) {
        await audit('backup.restoreFailed', { kind: 'project-files', target: full, error: (err as Error).message })
        return { ok: false, error: `The files were not restored: ${(err as Error).message}` }
      }
    }

    // ── Project database ──
    const key = await keyFor(h.header, { password: password ?? savedPassword() ?? undefined, unwrap })
    if (!key) return { ok: false, error: h.header.encryption.mode === 'password' ? 'The backup password does not open this backup.' : 'This backup is protected for another computer or Windows account.' }
    const check = await verifyFile(path, { password })
    if (!check.ok) return { ok: false, error: `The backup did not pass its check, nothing was changed: ${check.error}` }
    const read = (each: (rec: Record<string, unknown>, line: string) => Promise<void>): Promise<void> => readRecords(path, key, each).then(() => undefined)

    if (t?.kind === 'newDatabase') {
      const { createLocalDatabase } = await import('../database/project-databases')
      const created = await createLocalDatabase(actor, { name: String(t.name ?? '').trim(), label: String(t.label ?? '').trim(), projectId: t.projectId ? String(t.projectId) : null })
      if (!created.ok) return { ok: false, error: created.fieldErrors?.name ?? created.fieldErrors?.label ?? created.error }
      const db = await prisma.projectDatabase.findUniqueOrThrow({ where: { id: created.id } })
      const c = new pg.Client({ ...connectionConfig(db.database), application_name: 'DDCC restore' })
      await c.connect()
      try {
        const r = await restoreDatabase(c, read, { role: db.username })
        await audit('backup.restored', { kind: 'project-db', target: db.database, newDatabase: true, tables: r.tables, rows: r.rows }, 'ProjectDatabase', db.id)
        return { ok: true, message: `Restored into the new database ${db.database}: ${r.tables} tables, ${r.rows} rows.`, safetyBackup: null, keptAs: null, tables: r.tables, rows: r.rows }
      } catch (err) {
        await audit('backup.restoreFailed', { kind: 'project-db', target: db.database, error: (err as Error).message }, 'ProjectDatabase', db.id)
        return { ok: false, error: `Nothing was restored (the new database ${db.database} stays empty): ${(err as Error).message}` }
      } finally {
        await c.end().catch(() => undefined)
      }
    }

    if (t?.kind !== 'replace') return { ok: false, error: 'Choose where to restore the database.' }
    const db = await prisma.projectDatabase.findUnique({ where: { id: String(t.databaseId ?? '') }, include: { project: { select: { name: true } } } })
    if (!db) return { ok: false, error: 'Database not found.' }
    if (!isOwnServer(db)) return { ok: false, error: "DDCC restores only into databases on its own server." }
    if (String(t.confirmName ?? '') !== db.database) return { ok: false, error: `Type the database name (${db.database}) to confirm that its current contents are replaced.` }

    // 1. Safety backup of what is there now (this computer, Windows-protected).
    let safety: string
    try {
      if (!secureStorageReady()) throw new Error(`${secureStorageName()} is not available.${secureStorageHelp()}`)
      safety = (await writeProjectBackup(db, { folder: safetyFolder(), mode: 'windows', reason: 'before-restore' })).path
    } catch (err) {
      await audit('backup.restoreFailed', { kind: 'project-db', target: db.database, error: `safety backup failed: ${(err as Error).message}` }, 'ProjectDatabase', db.id)
      return { ok: false, error: `Nothing was changed: the safety backup of ${db.database} failed (${(err as Error).message}).` }
    }
    // 2. Rebuild into a new database next to it.
    const temp = `${db.database}_rs${randomBytes(3).toString('hex')}`
    let r: { tables: number; rows: number }
    try {
      await adminQuery('postgres', `CREATE DATABASE ${ident(temp)} OWNER ${ident(db.username)} ENCODING 'UTF8' TEMPLATE template0`)
      await adminQuery('postgres', `REVOKE CONNECT, TEMPORARY ON DATABASE ${ident(temp)} FROM PUBLIC`)
      const c = new pg.Client({ ...connectionConfig(temp), application_name: 'DDCC restore' })
      await c.connect()
      try {
        r = await restoreDatabase(c, read, { role: db.username })
      } finally {
        await c.end().catch(() => undefined)
      }
    } catch (err) {
      // Only the database this restore created a moment ago is removed; the project's database was not touched.
      await adminQuery('postgres', `DROP DATABASE IF EXISTS ${ident(temp)} WITH (FORCE)`).catch(() => undefined)
      await audit('backup.restoreFailed', { kind: 'project-db', target: db.database, error: (err as Error).message, safetyBackup: safety }, 'ProjectDatabase', db.id)
      return { ok: false, error: `Nothing was changed in ${db.database}: ${(err as Error).message}` }
    }
    // 3. Swap: the current database is kept under a new name (never deleted), the restored one takes its name.
    const keptAs = `${db.database}_before_${stamp(new Date()).replace('-', '')}`
    try {
      // Apps using the database are disconnected and cannot reconnect during the switch.
      await adminQuery('postgres', `ALTER DATABASE ${ident(db.database)} WITH ALLOW_CONNECTIONS false`)
      await adminQuery('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ANY($1) AND pid <> pg_backend_pid()`, [[db.database, temp]])
      await adminQuery('postgres', `ALTER DATABASE ${ident(db.database)} RENAME TO ${ident(keptAs)}`)
      await adminQuery('postgres', `ALTER DATABASE ${ident(keptAs)} WITH ALLOW_CONNECTIONS true`)
      await adminQuery('postgres', `REVOKE CONNECT, TEMPORARY ON DATABASE ${ident(keptAs)} FROM ${ident(db.username)}`)
    } catch (err) {
      // Put the project's database back exactly as it was before touching anything else.
      const exists = async (n: string): Promise<boolean> => ((await adminQuery('postgres', 'SELECT 1 FROM pg_database WHERE datname = $1', [n]).catch(() => null))?.rowCount ?? 0) > 0
      if (!(await exists(db.database)) && (await exists(keptAs))) await adminQuery('postgres', `ALTER DATABASE ${ident(keptAs)} RENAME TO ${ident(db.database)}`).catch(() => undefined)
      await adminQuery('postgres', `GRANT CONNECT, TEMPORARY ON DATABASE ${ident(db.database)} TO ${ident(db.username)}`).catch(() => undefined)
      await adminQuery('postgres', `ALTER DATABASE ${ident(db.database)} WITH ALLOW_CONNECTIONS true`).catch(() => undefined)
      await adminQuery('postgres', `DROP DATABASE IF EXISTS ${ident(temp)} WITH (FORCE)`).catch(() => undefined)
      await audit('backup.restoreFailed', { kind: 'project-db', target: db.database, error: (err as Error).message, safetyBackup: safety }, 'ProjectDatabase', db.id)
      return { ok: false, error: `Nothing was changed in ${db.database}: it could not be switched (${(err as Error).message}). Is an app holding it open?` }
    }
    try {
      await adminQuery('postgres', `ALTER DATABASE ${ident(temp)} RENAME TO ${ident(db.database)}`)
    } catch (err) {
      await adminQuery('postgres', `ALTER DATABASE ${ident(keptAs)} RENAME TO ${ident(db.database)}`).catch(() => undefined)
      await adminQuery('postgres', `GRANT CONNECT, TEMPORARY ON DATABASE ${ident(db.database)} TO ${ident(db.username)}`).catch(() => undefined)
      await adminQuery('postgres', `DROP DATABASE IF EXISTS ${ident(temp)} WITH (FORCE)`).catch(() => undefined)
      await audit('backup.restoreFailed', { kind: 'project-db', target: db.database, error: (err as Error).message, safetyBackup: safety }, 'ProjectDatabase', db.id)
      return { ok: false, error: `Nothing was changed in ${db.database}: the switch failed (${(err as Error).message}).` }
    }
    await adminQuery('postgres', `GRANT CONNECT, TEMPORARY ON DATABASE ${ident(db.database)} TO ${ident(db.username)}`)
    await audit('backup.restored', { kind: 'project-db', target: db.database, tables: r.tables, rows: r.rows, safetyBackup: safety, previousKeptAs: keptAs }, 'ProjectDatabase', db.id)
    return {
      ok: true,
      message: `${db.database} restored: ${r.tables} tables, ${r.rows} rows. Its previous contents are kept as the database ${keptAs} and in a safety backup.`,
      safetyBackup: safety,
      keptAs,
      tables: r.tables,
      rows: r.rows
    }
  } finally {
    restoring = false
  }
}

// ── Restore DDCC's own data (Phase 16 step 4b) ──────────────────────────────

export const DDCC_RESTORE_CONFIRM = 'RESTORE DDCC'

/** Facts about a DDCC data backup that decide whether it can be restored here. */
async function ddccFacts(path: string, key: Buffer, header: BackupHeader): Promise<NonNullable<Extract<BackupInspect, { ok: true }>['ddcc']>> {
  const shipped = migrationNames()
  const unknown = header.migrations.filter((m) => !shipped.includes(m))
  let table = ''
  let admins = 0
  let hasTypes = true
  await readRecords(path, key, (rec) => {
    if (rec['t'] === 'table') {
      table = String(rec['name'])
      if (!Array.isArray(rec['types'])) hasTypes = false
    } else if (rec['t'] === 'row' && table === 'User') {
      const d = rec['d'] as Record<string, unknown>
      if ((d['role'] === 'OWNER' || d['role'] === 'ADMIN') && d['status'] === 'ACTIVE') admins++
    }
  })
  return { admins, fromNewerVersion: unknown.length > 0, updatesToApply: shipped.filter((m) => !header.migrations.includes(m)).length, readable: hasTypes }
}

export async function restoreDdccData(actor: Actor, path: string, password: string | undefined, confirm: unknown): Promise<RestoreResult> {
  const h = readHeader(path)
  if (!h || h.header.kind !== 'ddcc') return { ok: false, error: 'This is not a backup of DDCC data.' }
  if (confirm !== DDCC_RESTORE_CONFIRM) return { ok: false, error: `Type ${DDCC_RESTORE_CONFIRM} to confirm that all of DDCC's current data is replaced.` }
  const key = await keyFor(h.header, { password: password ?? savedPassword() ?? undefined, unwrap })
  if (!key) return { ok: false, error: h.header.encryption.mode === 'password' ? 'The backup password does not open this backup.' : 'This backup is protected for another computer or Windows account.' }
  const check = await verifyFile(path, { password })
  if (!check.ok) return { ok: false, error: `The backup did not pass its check, nothing was changed: ${check.error}` }
  const facts = await ddccFacts(path, key, h.header)
  if (facts.fromNewerVersion) return { ok: false, error: 'This backup was made by a newer version of DDCC. Update DDCC first, then restore.' }
  if (!facts.readable) return { ok: false, error: 'This backup was made by an early test version of DDCC and cannot be restored.' }
  if (facts.admins === 0) return { ok: false, error: 'This backup has no active administrator, so nobody could sign in after restoring it.' }

  const prisma = getPrisma()
  const actorName = actor.username
  const fail = async (error: string, extra: Record<string, unknown> = {}): Promise<RestoreResult> => {
    await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'backup.restoreFailed', targetType: 'Backup', details: { file: path, kind: 'ddcc', error, ...extra } } }).catch(() => undefined)
    return { ok: false, error }
  }

  // 1. Safety backup of DDCC's current data.
  let safety: Awaited<ReturnType<typeof writeDdccBackup>>
  try {
    if (!secureStorageReady()) throw new Error(`${secureStorageName()} is not available.${secureStorageHelp()}`)
    safety = await writeDdccBackup(connectionConfig(), { folder: safetyFolder(), mode: 'windows', reason: 'before-restore' })
  } catch (err) {
    return fail(`Nothing was changed: the safety backup of DDCC's current data failed (${(err as Error).message}).`)
  }

  // 2. Rebuild into a new database: the backup's database updates, its rows, then this version's newer updates.
  const temp = `ddcc_rs${randomBytes(3).toString('hex')}`
  const migDir = join(paths.root, `restore-migrations-${randomBytes(3).toString('hex')}`)
  const liveSeq = new Map(((await adminQuery(APP_DATABASE, `SELECT sequencename AS name, last_value::text AS v FROM pg_sequences WHERE schemaname = 'public'`)).rows as Array<{ name: string; v: string | null }>).map((r) => [r.name, r.v]))
  let peers = 0
  try {
    await adminQuery('postgres', `CREATE DATABASE ${ident(temp)} ENCODING 'UTF8' TEMPLATE template0`)
    await adminQuery('postgres', `REVOKE CONNECT, TEMPORARY ON DATABASE ${ident(temp)} FROM PUBLIC`)
    mkdirSync(migDir, { recursive: true })
    for (const m of h.header.migrations) cpSync(join(migrationsDir(), m), join(migDir, m), { recursive: true })
    await runMigrations(connectionConfig(temp), migDir)
    const c = new pg.Client({ ...connectionConfig(temp), application_name: 'DDCC restore' })
    await c.connect()
    try {
      await c.query('BEGIN')
      // Rows go in as they were: no triggers (sync numbers stay), no foreign-key order needed.
      await c.query('SET LOCAL session_replication_role = replica')
      await c.query(RESTORE_SETTINGS)
      const existing = ((await c.query(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_ddcc_migrations'`)).rows as Array<{ t: string }>).map((r) => r.t)
      if (existing.length) await c.query(`TRUNCATE ${existing.map(ident).join(', ')}`)
      let table: { name: string; columns: string[]; types: string[] } | null = null
      let batch: string[] = []
      let seqs: Array<{ name: string; last_value: string | null }> | null = null
      const flush = async (): Promise<void> => {
        if (table && batch.length) await insertRows(c, ident(table.name), table.columns, table.types, batch)
        batch = []
      }
      await readRecords(path, key, async (rec, line) => {
        if (rec['t'] === 'table') {
          await flush()
          const name = String(rec['name'])
          if (!existing.includes(name)) throw new Error(`The backup has a table (${name}) that this version of DDCC does not know.`)
          table = { name, columns: rec['columns'] as string[], types: rec['types'] as string[] }
        } else if (rec['t'] === 'row') {
          batch.push(line.slice('{"t":"row","d":'.length, -1))
          if (batch.length >= 1000) await flush()
        } else if (rec['t'] === 'sequences') {
          await flush()
          table = null
          seqs = rec['list'] as Array<{ name: string; last_value: string | null }>
        }
      })
      await flush()
      // Sequences never go back: the higher of the backup's and today's position.
      const names = ((await c.query(`SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'public'`)).rows as Array<{ name: string }>).map((r) => r.name)
      for (const n of names) {
        const fromBackup = (seqs as Array<{ name: string; last_value: string | null }> | null)?.find((s) => s.name === n)?.last_value ?? null
        const candidates = [fromBackup, liveSeq.get(n) ?? null].filter((v): v is string => v != null).map((v) => BigInt(v))
        if (n === 'ddcc_sync_seq') {
          const m = (await c.query(`SELECT GREATEST((SELECT max("syncVersion") FROM "User"), (SELECT max("syncVersion") FROM "Plan"), (SELECT max("syncVersion") FROM "Payment"), (SELECT max("syncVersion") FROM "UserDevice"), (SELECT max("syncVersion") FROM "Website"), (SELECT max(seq) FROM "SyncTombstone"))::text AS m`)).rows[0] as { m: string | null }
          if (m.m) candidates.push(BigInt(m.m))
        }
        if (candidates.length) {
          const top = candidates.reduce((a, b) => (b > a ? b : a))
          if (top > 0n) await c.query(`SELECT setval($1, $2)`, [n, top.toString()])
        }
      }
      // Other computers may hold newer data than this backup: pause sync until the administrator decides.
      peers = Number(((await c.query(`SELECT count(*)::int AS n FROM "Computer" WHERE status = 'APPROVED' AND id <> $1`, [thisComputer().id])).rows[0] as { n: number }).n)
      if (peers > 0) await c.query(`INSERT INTO "Setting" (key, value, "updatedAt") VALUES ('sync.paused', 'true'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb, "updatedAt" = now()`)
      await c.query('COMMIT')
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined)
      throw err
    } finally {
      await c.end().catch(() => undefined)
    }
    await runMigrations(connectionConfig(temp))
  } catch (err) {
    await adminQuery('postgres', `DROP DATABASE IF EXISTS ${ident(temp)} WITH (FORCE)`).catch(() => undefined)
    rmSync(migDir, { recursive: true, force: true })
    return fail(`Nothing was changed: ${(err as Error).message}`, { safetyBackup: safety.path })
  }
  rmSync(migDir, { recursive: true, force: true })

  // 3. Switch. A marker lets the next start undo a half-finished switch.
  const keptAs = `ddcc_before_${stamp(new Date()).replace('-', '')}`
  writeFileSync(restoreMarkerFile(), JSON.stringify({ keptAs, temp, at: new Date().toISOString() }))
  const sync = await import('../computers/sync')
  sync.stopSync()
  await disconnectPrisma()
  try {
    await adminQuery('postgres', `ALTER DATABASE ${ident(APP_DATABASE)} WITH ALLOW_CONNECTIONS false`)
    await adminQuery('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ANY($1) AND pid <> pg_backend_pid()`, [[APP_DATABASE, temp]])
    await adminQuery('postgres', `ALTER DATABASE ${ident(APP_DATABASE)} RENAME TO ${ident(keptAs)}`)
    await adminQuery('postgres', `ALTER DATABASE ${ident(temp)} RENAME TO ${ident(APP_DATABASE)}`)
  } catch (err) {
    await recoverInterruptedRestore().catch(() => undefined)
    await adminQuery('postgres', `ALTER DATABASE ${ident(APP_DATABASE)} WITH ALLOW_CONNECTIONS true`).catch(() => undefined)
    await adminQuery('postgres', `DROP DATABASE IF EXISTS ${ident(temp)} WITH (FORCE)`).catch(() => undefined)
    rmSync(restoreMarkerFile(), { force: true })
    await sync.refreshSync().catch(() => undefined)
    return fail(`Nothing was changed: DDCC's database could not be switched (${(err as Error).message}).`, { safetyBackup: safety.path })
  }
  rmSync(restoreMarkerFile(), { force: true })
  await adminQuery('postgres', `ALTER DATABASE ${ident(keptAs)} WITH ALLOW_CONNECTIONS true`).catch(() => undefined)

  // 4. Bank slips: only files that are missing are written; existing files are never replaced.
  let slips = 0
  try {
    await readRecords(path, key, (rec) => {
      if (rec['t'] !== 'file') return
      const rel = String(rec['path']).replace(/^payment-evidence\//, '')
      const safe = rel.split('/').every((p) => p && p !== '..' && p !== '.' && !/[<>:"|?*\\]/.test(p))
      if (!safe) return
      const dest = join(paths.paymentEvidence, ...rel.split('/'))
      if (existsSync(dest)) return
      mkdirSync(join(dest, '..'), { recursive: true })
      writeFileSync(dest, Buffer.from(String(rec['data']), 'base64'), { flag: 'wx' })
      slips++
    })
  } catch (err) {
    console.error('[backup] bank slips not restored', err)
  }

  // 5. The restored data gets its own history of what just happened.
  const now = getPrisma()
  const stillThere = await now.user.findUnique({ where: { id: actor.id } })
  await now.dataBackup.create({ data: { kind: 'ddcc', reason: 'before-restore', path: safety.path, size: safety.size, sha256: safety.sha256, encryption: 'windows', ok: true, verifiedAt: new Date(), verifyOk: true, counts: { tables: safety.tables, files: safety.files } } })
  await now.auditLog.create({
    data: { actorId: stillThere ? actor.id : null, action: 'backup.restoredDdcc', targetType: 'Backup', details: { file: path, by: actorName, backupMadeAt: h.header.createdAt, safetyBackup: safety.path, previousKeptAs: keptAs, updatesApplied: facts.updatesToApply, bankSlipsRestored: slips, syncPaused: peers > 0 } }
  })
  try {
    await (await import('../computers/computers')).registerThisComputer()
    await sync.refreshSync()
  } catch (err) {
    console.error('[backup] after restore', err)
  }
  void prisma
  return {
    ok: true,
    message:
      `DDCC's data was restored from the backup made ${new Date(h.header.createdAt).toLocaleString()}. Everyone has been signed out: sign in with an account from that backup. ` +
      `The previous data is kept as the database ${keptAs} and in a safety backup.` +
      (slips ? ` ${slips} missing bank-slip files were put back.` : '') +
      (peers > 0 ? ' Sync with the other computers is paused: they may hold newer data. Check the Computers tab before resuming.' : ''),
    safetyBackup: safety.path,
    keptAs
  }
}

// ── Schedules, keep-N, failure alerts, Security-centre status (Phase 16 step 5) ──

const SCHEDULE_KEY = 'backup.schedule'

export async function getSchedule(): Promise<BackupSchedule> {
  const v = ((await getPrisma().setting.findUnique({ where: { key: SCHEDULE_KEY } }))?.value ?? {}) as Partial<BackupSchedule>
  const d = DEFAULT_BACKUP_SCHEDULE
  return {
    frequency: (BACKUP_FREQUENCIES as readonly string[]).includes(String(v.frequency)) ? (v.frequency as BackupSchedule['frequency']) : d.frequency,
    hour: Number.isInteger(v.hour) && Number(v.hour) >= 0 && Number(v.hour) <= 23 ? Number(v.hour) : d.hour,
    projectDbs: typeof v.projectDbs === 'boolean' ? v.projectDbs : d.projectDbs,
    projectFiles: typeof v.projectFiles === 'boolean' ? v.projectFiles : d.projectFiles,
    keep: Number.isInteger(v.keep) && Number(v.keep) >= 0 && Number(v.keep) <= KEEP_MAX ? Number(v.keep) : d.keep
  }
}

export async function saveSchedule(actor: Actor, req: Partial<BackupSchedule> | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage backups.' }
  const frequency = String(req?.frequency ?? '')
  if (!(BACKUP_FREQUENCIES as readonly string[]).includes(frequency)) return { ok: false, error: 'Choose off, daily or weekly.' }
  const hour = Number(req?.hour)
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return { ok: false, error: 'Choose an hour between 0 and 23.' }
  const keep = Number(req?.keep ?? 0)
  if (!Number.isInteger(keep) || keep < 0 || keep > KEEP_MAX) return { ok: false, error: `Keep must be 0 (keep all) or a number up to ${KEEP_MAX}.` }
  if (frequency !== 'off') {
    const s = await settings()
    if (!s.folder || (s.mode === 'password' && !savedPassword())) return { ok: false, error: 'Set up the backup folder and encryption first.' }
  }
  const value: BackupSchedule = { frequency: frequency as BackupSchedule['frequency'], hour, projectDbs: req?.projectDbs === true, projectFiles: req?.projectFiles === true, keep }
  const prisma = getPrisma()
  await prisma.$transaction([
    prisma.setting.upsert({ where: { key: SCHEDULE_KEY }, create: { key: SCHEDULE_KEY, value: value as never }, update: { value: value as never } }),
    prisma.auditLog.create({ data: { actorId: actor.id, action: 'backup.schedule', targetType: 'Setting', targetId: SCHEDULE_KEY, details: value as never } })
  ])
  return { ok: true }
}

/** The moment the current period's backup became due (daily: today at the hour, or yesterday before it). */
function slotStart(s: BackupSchedule, now: Date): Date {
  const slot = new Date(now)
  slot.setHours(s.hour, 0, 0, 0)
  if (slot > now) slot.setDate(slot.getDate() - 1)
  return slot
}

/** Is a scheduled backup due? `last` = the last scheduled attempt for DDCC data (made or failed). */
export function isDue(s: BackupSchedule, last: Date | null, now: Date): boolean {
  if (s.frequency === 'off') return false
  const slot = slotStart(s, now)
  if (s.frequency === 'daily') return !last || last < slot
  // Weekly: a week after the last one, from the chosen hour on.
  return !last || (now.getTime() - last.getTime() >= 7 * 86400000 - 3600000 && now >= slot)
}

export function nextRun(s: BackupSchedule, last: Date | null, now: Date): Date | null {
  if (s.frequency === 'off') return null
  if (isDue(s, last, now)) return now
  const next = slotStart(s, now)
  next.setDate(next.getDate() + 1)
  if (s.frequency === 'weekly' && last) {
    const week = new Date(last.getTime() + 7 * 86400000 - 3600000)
    if (week > next) {
      const w = new Date(week)
      w.setHours(s.hour, 0, 0, 0)
      return w < week ? new Date(w.getTime() + 86400000) : w
    }
  }
  return next
}

async function lastScheduled(): Promise<Date | null> {
  return (await getPrisma().dataBackup.findFirst({ where: { kind: 'ddcc', reason: 'scheduled' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }))?.createdAt ?? null
}

let scheduleBusy = false
let scheduleTimer: ReturnType<typeof setInterval> | null = null

/** Makes the scheduled backups that are due. One run at a time. `now` can be given by the tests. */
export async function runDueBackups(now = new Date()): Promise<{ made: number; failed: number; pruned: number; ran: boolean }> {
  const result = { made: 0, failed: 0, pruned: 0, ran: false }
  if (scheduleBusy) return result
  scheduleBusy = true
  try {
    const s = await getSchedule()
    if (!isDue(s, await lastScheduled(), now)) return result
    result.ran = true
    const prisma = getPrisma()
    const day = now.toISOString().slice(0, 10)
    const { raiseAlert } = await import('../security/alerts')
    const failed = async (kind: string, label: string, item: string, error: string, counts: Record<string, unknown>): Promise<void> => {
      result.failed++
      // A failure that stopped before writing anything still belongs in the history (and keeps the schedule from retrying every minute).
      const recent = await prisma.dataBackup.findFirst({ where: { kind, reason: 'scheduled', createdAt: { gte: new Date(Date.now() - 10000) } }, orderBy: { createdAt: 'desc' } })
      if (!recent || recent.ok) await prisma.dataBackup.create({ data: { kind, reason: 'scheduled', path: '', size: 0, sha256: '', encryption: (await settings()).mode, ok: false, error: error.slice(0, 400), counts: counts as never } })
      await raiseAlert({ level: 'ERROR', title: `Backup failed: ${label}`, message: error, source: 'backups', dedupeKey: `backup-failed:${item}:${day}`, rule: 'backupFailed' })
    }
    const d = await runBackupNow(null, 'scheduled')
    if (d.ok) result.made++
    else await failed('ddcc', 'DDCC data', 'ddcc', d.error, {})
    if (s.projectDbs) {
      for (const db of await prisma.projectDatabase.findMany({ where: { kind: 'LOCAL', host: null, engine: 'postgresql' }, orderBy: { label: 'asc' } })) {
        const r = await runProjectBackup(null, { databaseId: db.id }, 'scheduled')
        if (r.ok) result.made++
        else await failed('project-db', `database ${db.database}`, `db:${db.id}`, r.error, { databaseId: db.id })
      }
    }
    if (s.projectFiles) {
      for (const p of await prisma.project.findMany({ orderBy: { name: 'asc' }, include: { apps: { select: { name: true, role: true, path: true } } } })) {
        if (!projectRoots(p.rootPath, p.apps).length) continue
        const r = await runProjectFilesBackup(null, { projectId: p.id }, 'scheduled')
        if (r.ok) result.made++
        else await failed('project-files', `files of ${p.name}`, `files:${p.id}`, r.error, { projectId: p.id })
      }
    }
    if (s.keep > 0) result.pruned = await pruneScheduled(s.keep)
    await prisma.auditLog.create({ data: { action: 'backup.scheduledRun', targetType: 'Backup', details: { made: result.made, failed: result.failed, pruned: result.pruned } } })
    return result
  } finally {
    scheduleBusy = false
  }
}

/**
 * Keep-N (only when the administrator set it): removes the oldest SCHEDULED backup files of each item beyond
 * the newest N. Never touches manual backups, safety backups, or files outside the backup folder.
 */
async function pruneScheduled(keep: number): Promise<number> {
  const s = await settings()
  if (!s.folder) return 0
  const prisma = getPrisma()
  const rows = await prisma.dataBackup.findMany({ where: { reason: 'scheduled', ok: true }, orderBy: { createdAt: 'desc' } })
  const itemOf = (r: (typeof rows)[number]): string => {
    const c = (r.counts ?? {}) as { databaseId?: string; projectId?: string }
    return r.kind === 'project-db' ? `db:${c.databaseId}` : r.kind === 'project-files' ? `files:${c.projectId}` : 'ddcc'
  }
  const folder = resolve(s.folder).toLowerCase() + sep
  const seen = new Map<string, number>()
  const removed: string[] = []
  for (const r of rows) {
    if (!r.path || !existsSync(r.path) || !resolve(r.path).toLowerCase().startsWith(folder)) continue
    const item = itemOf(r)
    const n = (seen.get(item) ?? 0) + 1
    seen.set(item, n)
    if (n <= keep) continue
    try {
      unlinkSync(r.path)
      removed.push(r.path.split(/[\\/]/).pop()!)
      await prisma.dataBackup.update({ where: { id: r.id }, data: { error: `Removed by the keep-${keep} rule` } })
    } catch {
      // In use or read-only: try again next time.
    }
  }
  if (removed.length) await prisma.auditLog.create({ data: { action: 'backup.pruned', targetType: 'Backup', details: { keep, files: removed } } })
  return removed.length
}

export function startBackupScheduler(): void {
  if (scheduleTimer || process.env['DDCC_SMOKE_TEST'] === '1') return
  scheduleTimer = setInterval(() => void runDueBackups().catch((e) => console.error('[backup] scheduled run failed', e)), 5 * 60000)
  scheduleTimer.unref()
  setTimeout(() => void runDueBackups().catch(() => undefined), 90000).unref()
}

export function stopBackupScheduler(): void {
  if (scheduleTimer) clearInterval(scheduleTimer)
  scheduleTimer = null
}

/** The Security centre's "Backups" check, from real backups only. */
export async function backupCheck(): Promise<{ status: 'ok' | 'warning' | 'problem' | 'info'; detail: string }> {
  const s = await settings()
  if (!s.folder) return { status: 'warning', detail: "Backups are not set up: DDCC's data is not backed up. Choose a folder in the Backups tab." }
  const prisma = getPrisma()
  const latest = await prisma.dataBackup.findFirst({ where: { kind: 'ddcc', reason: { in: ['manual', 'scheduled'] } }, orderBy: { createdAt: 'desc' } })
  const lastOk = await prisma.dataBackup.findFirst({ where: { kind: 'ddcc', ok: true, reason: { in: ['manual', 'scheduled'] } }, orderBy: { createdAt: 'desc' } })
  const sched = await getSchedule()
  const enc = s.mode === 'password' ? 'encrypted with the backup password (AES-256-GCM; restorable on any computer)' : 'encrypted with Windows protection (only this computer and Windows account can open them)'
  const plan = sched.frequency === 'off' ? 'No schedule (backups by hand).' : `Scheduled ${sched.frequency} from ${String(sched.hour).padStart(2, '0')}:00${sched.keep ? `, keeping the newest ${sched.keep}` : ''}.`
  if (latest && !latest.ok) return { status: 'problem', detail: `The last backup of DDCC data failed (${latest.createdAt.toLocaleString()}): ${latest.error ?? 'unknown error'}` }
  if (!existsSync(s.folder)) return { status: 'problem', detail: `The backup folder ${s.folder} cannot be found (drive removed?).` }
  if (!lastOk) return { status: 'warning', detail: `No backup of DDCC data has been made yet. Backups are ${enc}. ${plan}` }
  const days = Math.floor((Date.now() - lastOk.createdAt.getTime()) / 86400000)
  if (days >= 8) return { status: 'warning', detail: `The last backup of DDCC data is ${days} days old. Backups are ${enc}. ${plan}` }
  if (s.mode === 'windows') return { status: 'warning', detail: `Backups are ${enc}: they cannot be restored if this computer is lost. A backup password is safer. Last backup ${lastOk.createdAt.toLocaleString()}. ${plan}` }
  return { status: 'ok', detail: `Backups are ${enc}. Last backup of DDCC data ${lastOk.createdAt.toLocaleString()}, checked after writing. ${plan}` }
}
