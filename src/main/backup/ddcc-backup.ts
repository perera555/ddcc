import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { app, BrowserWindow, dialog, safeStorage, type WebContents } from 'electron'
import pg from 'pg'
import type { ActionResult } from '../../shared/ipc'
import type { BackupFileRow, BackupRunResult, BackupSettingsInput, BackupsView } from '../../shared/backups'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { connectionConfig } from '../database/postgres-manager'
import { fileSha256, keyFor, newKey, openWriter, readHeader, readRecords, type BackupHeader } from './backup-file'

/**
 * Backups of DDCC's own data (Phase 16 step 1).
 *  - Every table of DDCC's database (from one consistent snapshot) except sign-in sessions, plus the
 *    bank-slip files. Rows are stored exactly as PostgreSQL gives them (row_to_json), with the list of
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
  const path = join(opts.folder, `ddcc-${opts.reason === 'before-update' ? 'before-update' : 'backup'}-${stamp(now)}.ddccbak`)
  if (existsSync(path)) throw new Error('A backup with this time already exists; try again in a moment.')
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
      const cols = (await client.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [t])).rows.map((r) => r.c)
      await writer.record({ t: 'table', name: t, columns: cols })
      const ident = pg.escapeIdentifier(t)
      await client.query(`DECLARE ddcc_rows NO SCROLL CURSOR FOR SELECT row_to_json(x)::text AS j FROM ${ident} x`)
      let n = 0
      for (;;) {
        const batch = await client.query<{ j: string }>('FETCH 1000 FROM ddcc_rows')
        for (const r of batch.rows) await writer.raw(`{"t":"row","d":${r.j}}`)
        n += batch.rows.length
        if (batch.rows.length < 1000) break
      }
      await client.query('CLOSE ddcc_rows')
      counts[t] = n
    }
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
  try {
    const end = await readRecords(path, key, (rec) => {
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
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows protection is not available, so no safety backup could be encrypted.')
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
  const last = history.find((h) => h.ok && h.reason !== 'before-update')
  return {
    folder: s.folder,
    folderFound: !!s.folder && existsSync(s.folder),
    mode: s.mode,
    hasPassword: !!savedPassword(),
    safetyFolder: safetyFolder(),
    sameDrive: !!s.folder && resolve(s.folder).slice(0, 2).toLowerCase() === resolve(paths.root).slice(0, 2).toLowerCase(),
    lastBackupAt: last?.createdAt.toISOString() ?? null,
    files: files.slice(0, 100),
    failures: history.filter((h) => !h.ok).slice(0, 5).map((h) => ({ at: h.createdAt.toISOString(), error: h.error ?? 'failed' }))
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
      if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows secure storage is not available; the password cannot be kept safely.' }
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
