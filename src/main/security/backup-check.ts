import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Writable } from 'node:stream'
import { createGunzip } from 'node:zlib'
import type { SeverityKey } from '../../shared/security'

/**
 * Backup verification for a folder the administrator chose. Read-only: DDCC opens backup files only to
 * check they are complete, never changes, moves or deletes them. Checks: there is a recent backup, it is
 * not empty or much smaller than the one before, it can be read to the end (gzip checksum, zip directory,
 * SQL dump end marker, PostgreSQL / SQLite / tar / 7-Zip headers), older backups did not change
 * afterwards, and where they are kept.
 */

export interface SeenFile {
  size: number
  mtime: number
  sha256?: string
}
export type Seen = Record<string, SeenFile>

export interface BackupHit {
  severity: SeverityKey
  rule: string
  title: string
  file: string
  line: number
  evidence: string
  fingerprint: string
  recommendation: string
}

export interface BackupCheck {
  hits: BackupHit[]
  facts: string[]
  seen: Seen
  files: number
}

const BACKUP = /\.(sql|sql\.gz|dump|backup|bak|zip|gz|tgz|tar|tar\.gz|7z|db|sqlite|sqlite3|gpg|age|enc|rar|bz2|xz|zst)$/i
const ENCRYPTED = /\.(gpg|age|enc)$/i
const fp = (...p: string[]): string => createHash('sha256').update(p.join('|')).digest('hex')
const hours = (ms: number): string => (ms < 48 * 3600000 ? `${Math.round(ms / 3600000)} hours` : `${Math.round(ms / 86400000)} days`)
const MB = (n: number): string => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const kind = (name: string): string => /\.(sql\.gz|tar\.gz)$/i.exec(name)?.[1]?.toLowerCase() ?? name.split('.').pop()!.toLowerCase()

async function headTail(path: string, size: number): Promise<{ head: Buffer; tail: Buffer }> {
  const fh = await open(path, 'r')
  try {
    const head = Buffer.alloc(Math.min(512, size))
    await fh.read(head, 0, head.length, 0)
    const tl = Math.min(65557, size)
    const tail = Buffer.alloc(tl)
    await fh.read(tail, 0, tl, size - tl)
    return { head, tail }
  } finally {
    await fh.close()
  }
}

async function sha256(path: string): Promise<string> {
  const h = createHash('sha256')
  await pipeline(createReadStream(path), new Writable({ write: (c, _e, cb) => (h.update(c), cb()) }))
  return h.digest('hex')
}

/** Reads a .gz to the end (zlib checks its CRC), keeping only the last bytes of the content. */
async function gunzipTail(path: string): Promise<{ ok: boolean; tail: string; error: string | null }> {
  let tail = Buffer.alloc(0)
  try {
    await pipeline(
      createReadStream(path),
      createGunzip(),
      new Writable({
        write: (c: Buffer, _e, cb) => {
          tail = Buffer.concat([tail, c]).subarray(-4096)
          cb()
        }
      })
    )
    return { ok: true, tail: tail.toString('utf8'), error: null }
  } catch (e) {
    return { ok: false, tail: '', error: e instanceof Error ? e.message : String(e) }
  }
}

function sqlComplete(text: string): string | null {
  if (/-- PostgreSQL database dump complete/.test(text)) return null
  if (/-- Dump completed/.test(text)) return null // mysqldump
  if (/COMMIT;\s*$/.test(text.trim()) || /\);\s*$/.test(text.trim())) return null
  return 'The dump does not end with the usual "dump complete" line: it may have been cut off.'
}

/** Can the file be read completely? Returns null when fine, else the reason. */
export async function readable(path: string, size: number): Promise<string | null> {
  const lower = path.toLowerCase()
  const { head, tail } = await headTail(path, size)
  if (lower.endsWith('.gz') || lower.endsWith('.tgz')) {
    if (!(head[0] === 0x1f && head[1] === 0x8b)) return 'Not a gzip file (wrong header).'
    const r = await gunzipTail(path)
    if (!r.ok) return `The gzip file is damaged or cut off (${r.error}).`
    if (lower.endsWith('.sql.gz')) return sqlComplete(r.tail)
    return null
  }
  if (lower.endsWith('.zip')) {
    const i = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    if (i < 0) return 'The zip file has no central directory: it is cut off or damaged.'
    const entries = tail.readUInt16LE(i + 10)
    const cdSize = tail.readUInt32LE(i + 12)
    const cdOffset = tail.readUInt32LE(i + 16)
    if (cdOffset !== 0xffffffff && cdOffset + cdSize > size) return 'The zip directory points past the end of the file: it is damaged.'
    if (entries === 0) return 'The zip file is empty.'
    return null
  }
  if (lower.endsWith('.sql')) {
    const start = head.toString('utf8')
    if (head.includes(0)) return 'Not a text SQL file.'
    if (!/(CREATE|INSERT|COPY|SET |--|\/\*)/i.test(start)) return 'Does not look like an SQL dump.'
    return sqlComplete(tail.toString('utf8'))
  }
  if (lower.endsWith('.dump') || lower.endsWith('.backup')) return head.subarray(0, 5).toString('latin1') === 'PGDMP' ? null : 'Not a PostgreSQL custom-format dump (no PGDMP header).'
  if (/\.(db|sqlite3?)$/.test(lower)) return head.subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000' ? null : 'Not an SQLite database file.'
  if (lower.endsWith('.tar')) return head.length >= 262 && head.subarray(257, 262).toString('latin1') === 'ustar' ? null : 'Not a tar archive.'
  if (lower.endsWith('.7z')) return head.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) ? null : 'Not a 7-Zip archive.'
  return null // other formats (encrypted, rar, bak…): presence, size and age only
}

export async function checkBackups(folder: string, maxAgeHours: number, seenBefore: Seen | null, projectRoot: string | null, now = Date.now()): Promise<BackupCheck> {
  const hits: BackupHit[] = []
  const facts: string[] = []
  const hit = (severity: SeverityKey, rule: string, title: string, file: string, evidence: string, recommendation: string, key = ''): void => {
    hits.push({ severity, rule, title, file, line: 0, evidence, recommendation, fingerprint: fp('backup', rule, file, key) })
  }
  let list: Array<{ name: string; path: string; size: number; mtime: number }> = []
  try {
    const top = await readdir(folder, { withFileTypes: true })
    const dirs = top.filter((e) => e.isDirectory()).slice(0, 50)
    const entries: Array<{ name: string; path: string }> = top.filter((e) => e.isFile()).map((e) => ({ name: e.name, path: join(folder, e.name) }))
    for (const d of dirs) {
      try {
        for (const e of await readdir(join(folder, d.name), { withFileTypes: true })) if (e.isFile()) entries.push({ name: `${d.name}/${e.name}`, path: join(folder, d.name, e.name) })
      } catch {
        // unreadable sub-folder
      }
    }
    for (const e of entries.filter((x) => BACKUP.test(x.name)).slice(0, 2000)) {
      const st = await stat(e.path).catch(() => null)
      if (st) list.push({ ...e, size: st.size, mtime: Math.round(st.mtimeMs) })
    }
  } catch {
    hit('HIGH', 'backup-folder-missing', 'The backup folder cannot be opened', folder, 'missing, moved or the drive is not connected', 'Connect the backup drive or choose the right folder. Without it DDCC cannot see whether backups are made.')
    return { hits, facts: [`Folder: ${folder}`], seen: seenBefore ?? {}, files: 0 }
  }
  list = list.sort((a, b) => b.mtime - a.mtime)
  facts.push(`Folder: ${folder}`, `${list.length} backup file(s)`)
  if (!list.length) {
    hit('HIGH', 'backup-none', 'No backup files found', folder, 'no .sql, .dump, .zip, .gz, .7z, .tar or similar files', 'Check that the backup job runs and writes into this folder.')
    return { hits, facts, seen: seenBefore ?? {}, files: 0 }
  }

  const newest = list[0]!
  const age = now - newest.mtime
  facts.push(`Newest: ${newest.name}, ${MB(newest.size)}, ${hours(age)} old`)
  if (age > maxAgeHours * 3600000) {
    hit(age > 3 * maxAgeHours * 3600000 ? 'CRITICAL' : 'HIGH', 'backup-old', `The newest backup is ${hours(age)} old`, newest.name, `expected at least every ${maxAgeHours} hours`, 'The backup job has probably stopped. Check its schedule and its log, then make a backup now.', newest.name)
  }
  if (newest.size === 0) hit('CRITICAL', 'backup-empty', 'The newest backup is empty (0 bytes)', newest.name, '0 bytes', 'The backup job failed while writing. Check its log and make a new backup.', newest.name)
  else {
    const prev = list.slice(1).find((x) => x.size > 0 && kind(x.name) === kind(newest.name))
    if (prev && newest.size < prev.size * 0.5) hit('MEDIUM', 'backup-shrunk', 'The newest backup is less than half the size of the one before', newest.name, `${MB(newest.size)} now, ${MB(prev.size)} before (${prev.name})`, 'Data may be missing from it (a table or folder not included, or a cut-off copy). Open it and compare.', newest.name)
    const problem = await readable(newest.path, newest.size).catch((e: unknown) => `Could not read it: ${e instanceof Error ? e.message : String(e)}`)
    if (problem) hit('HIGH', 'backup-unreadable', 'The newest backup cannot be read completely', newest.name, problem, 'A backup that cannot be restored is no backup. Make a new one and do a test restore.', newest.name)
    else facts.push('Newest backup could be read to the end.')
  }

  // Old backups should never change afterwards.
  const seen: Seen = {}
  for (const [i, f] of list.slice(0, 300).entries()) {
    const before = seenBefore?.[f.name]
    const entry: SeenFile = { size: f.size, mtime: f.mtime }
    if (i < 5 && f.size <= 2 * 1024 * 1024 * 1024) entry.sha256 = before && before.size === f.size && before.mtime === f.mtime && before.sha256 ? before.sha256 : await sha256(f.path).catch(() => undefined)
    if (before && (before.size !== f.size || (before.sha256 && entry.sha256 && before.sha256 !== entry.sha256) || before.mtime !== f.mtime)) {
      hit('HIGH', 'backup-changed', 'An existing backup changed after it was made', f.name, before.size !== f.size ? `size ${MB(before.size)} → ${MB(f.size)}` : before.sha256 && entry.sha256 && before.sha256 !== entry.sha256 ? 'same size, different content (checksum changed)' : 'file date changed', 'Backups should never change once written. This can mean ransomware or someone overwriting them. Check the file and keep a copy somewhere offline.', `${f.name}|${f.size}|${f.mtime}`)
    }
    seen[f.name] = entry
  }
  if (seenBefore) {
    const gone = Object.keys(seenBefore).filter((n) => !list.some((f) => f.name === n))
    if (gone.length > 0 && gone.length >= Object.keys(seenBefore).length / 2 && gone.length >= 3) {
      hit('HIGH', 'backup-mass-removed', `${gone.length} older backups disappeared since the last check`, folder, gone.slice(0, 5).join(', '), 'If your backup tool does not remove old copies on purpose, find out who deleted them.', String(gone.length))
    }
  }

  // Where and how they are kept.
  if (projectRoot && parse(resolve(projectRoot)).root.toLowerCase() === parse(resolve(folder)).root.toLowerCase()) {
    hit('LOW', 'backup-same-drive', 'Backups are on the same drive as the project', folder, `drive ${parse(resolve(folder)).root}`, 'If that drive fails or is encrypted by ransomware, the backups go with it. Keep a copy on another drive or offsite (3-2-1 rule).')
  }
  if (!list.slice(0, 5).some((f) => ENCRYPTED.test(f.name))) {
    hit('INFO', 'backup-not-encrypted', 'Backups are not encrypted', folder, 'readable files (.sql, .zip…)', 'They contain your data in readable form. Keep them on an encrypted drive (BitLocker) or encrypt them (7-Zip AES, gpg) – especially copies that leave this computer.')
  }
  return { hits, facts, seen, files: list.length }
}
