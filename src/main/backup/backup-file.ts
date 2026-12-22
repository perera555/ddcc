import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as scryptCb } from 'node:crypto'
import { appendFileSync, closeSync, createReadStream, createWriteStream, openSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createGunzip, createGzip } from 'node:zlib'

/**
 * DDCC backup file (Phase 16): one self-describing, encrypted file.
 *
 *   DDCCBAK1\n
 *   <header JSON>\n             – readable without the key: what is inside, when, how it is encrypted
 *   <AES-256-GCM ciphertext>     – gzip of NDJSON records; the header is authenticated (AAD), so it
 *   <16-byte GCM tag>              cannot be changed without the file failing verification
 *
 * Keys: "password" mode derives the key with scrypt from a password the administrator keeps (restorable
 * on any computer); "windows" mode uses a random key protected by Windows (DPAPI) for this Windows account
 * on this computer only – used for the automatic safety backup before database updates.
 */

export const MAGIC = 'DDCCBAK1'
const KEY_CHECK = 'ddcc-backup-key-check'
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export type BackupEncryption = { mode: 'password'; salt: string; N: number; r: number; p: number } | { mode: 'windows'; wrappedKey: string }

export interface BackupHeader {
  format: 'ddcc-backup'
  version: 1
  /** ddcc = DDCC's own data; project-db = one project database; project-files = a project's folders. */
  kind: 'ddcc' | 'project-db' | 'project-files'
  createdAt: string
  app: string
  computer: string
  reason: 'manual' | 'before-update' | 'scheduled' | 'before-restore'
  /** Last database update (migration) applied when the backup was made. */
  schemaVersion: string | null
  migrations: string[]
  encryption: BackupEncryption
  /** project-db only: which database, and what DDCC's reader does not rebuild (never silently dropped). */
  database?: { id: string; name: string; label: string; project: string | null; serverVersion: string }
  notCovered?: string[]
  /** project-files only: which project and which folders (label inside the backup → original folder). */
  project?: { id: string; name: string; roots: Array<{ label: string; path: string }> }
  iv: string
  /** HMAC of a fixed text with the key: tells a wrong password apart from a damaged file. */
  keyCheck: string
}

export interface BackupEnd {
  tables: Record<string, number>
  files: number
}

function scrypt(password: string, salt: Buffer, opts: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password, salt, 32, { ...opts, maxmem: SCRYPT.maxmem }, (err, key) => (err ? reject(err) : resolve(key))))
}

export async function newKey(
  mode: 'password' | 'windows',
  secret: { password?: string; wrap?: (key: Buffer) => string }
): Promise<{ key: Buffer; encryption: BackupEncryption }> {
  if (mode === 'password') {
    if (!secret.password) throw new Error('A backup password is needed.')
    const salt = randomBytes(16)
    return { key: await scrypt(secret.password, salt, SCRYPT), encryption: { mode, salt: salt.toString('base64'), N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p } }
  }
  const key = randomBytes(32)
  return { key, encryption: { mode, wrappedKey: secret.wrap!(key) } }
}

/** The key for an existing backup; null when the password is wrong (or the Windows key is not readable here). */
export async function keyFor(h: BackupHeader, secret: { password?: string; unwrap?: (wrapped: string) => Buffer | null }): Promise<Buffer | null> {
  let key: Buffer | null = null
  if (h.encryption.mode === 'password') {
    if (!secret.password) return null
    key = await scrypt(secret.password, Buffer.from(h.encryption.salt, 'base64'), h.encryption)
  } else key = secret.unwrap?.(h.encryption.wrappedKey) ?? null
  if (!key) return null
  return createHmac('sha256', key).update(KEY_CHECK).digest('base64') === h.keyCheck ? key : null
}

export interface BackupWriter {
  /** Adds one record (one line of JSON, or raw JSON text the caller already made). */
  record(obj: unknown): Promise<void>
  raw(jsonLine: string): Promise<void>
  /** Finishes the file (end record, tag) and moves it into place. Returns its size and SHA-256. */
  finish(end: BackupEnd): Promise<{ size: number; sha256: string }>
  abort(): void
}

export function openWriter(path: string, header: Omit<BackupHeader, 'iv' | 'keyCheck'>, key: Buffer): BackupWriter {
  const iv = randomBytes(12)
  const full: BackupHeader = { ...header, iv: iv.toString('base64'), keyCheck: createHmac('sha256', key).update(KEY_CHECK).digest('base64') }
  const headerBuf = Buffer.from(`${MAGIC}\n${JSON.stringify(full)}\n`, 'utf8')
  const tmp = `${path}.partial`
  writeFileSync(tmp, headerBuf, { flag: 'wx' })
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(headerBuf)
  const gzip = createGzip({ level: 6 })
  const out = createWriteStream(tmp, { flags: 'a' })
  gzip.pipe(cipher).pipe(out)
  let failed: Error | null = null
  const onError = (e: Error): void => {
    failed ??= e
  }
  gzip.on('error', onError)
  cipher.on('error', onError)
  out.on('error', onError)
  const write = (line: string): Promise<void> => {
    if (failed) return Promise.reject(failed)
    return gzip.write(line + '\n') ? Promise.resolve() : new Promise((r) => gzip.once('drain', () => r()))
  }
  return {
    record: (obj) => write(JSON.stringify(obj)),
    raw: (line) => write(line),
    async finish(end) {
      await write(JSON.stringify({ t: 'end', ...end }))
      await new Promise<void>((resolve, reject) => {
        out.once('finish', () => resolve())
        out.once('error', reject)
        gzip.end()
      })
      if (failed) throw failed
      appendFileSync(tmp, cipher.getAuthTag())
      renameSync(tmp, path)
      return { size: statSync(path).size, sha256: await fileSha256(path) }
    },
    abort() {
      gzip.destroy()
      cipher.destroy()
      out.destroy()
      try {
        unlinkSync(tmp)
      } catch {
        // Nothing written yet.
      }
    }
  }
}

export function fileSha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject)
  })
}

/** Reads the readable part of a backup file. Null when it is not a DDCC backup. */
export function readHeader(path: string): { header: BackupHeader; headerBytes: Buffer; bodyStart: number } | null {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return null
  }
  try {
    const buf = Buffer.alloc(64 * 1024)
    const n = readSync(fd, buf, 0, buf.length, 0)
    const text = buf.subarray(0, n)
    const first = text.indexOf(0x0a)
    if (first < 0 || text.subarray(0, first).toString() !== MAGIC) return null
    const second = text.indexOf(0x0a, first + 1)
    if (second < 0) return null
    const header = JSON.parse(text.subarray(first + 1, second).toString('utf8')) as BackupHeader
    if (header.format !== 'ddcc-backup' || header.version !== 1) return null
    return { header, headerBytes: text.subarray(0, second + 1), bodyStart: second + 1 }
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

/**
 * Reads every record of a backup (decrypting and checking it), calling `each` per record.
 * Throws with a plain message when the key is wrong or the file is damaged or incomplete.
 */
export async function readRecords(path: string, key: Buffer, each: (rec: Record<string, unknown>, line: string) => void | Promise<void>): Promise<BackupEnd> {
  const h = readHeader(path)
  if (!h) throw new Error('This is not a DDCC backup file.')
  const size = statSync(path).size
  if (size < h.bodyStart + 16) throw new Error('The backup file is incomplete.')
  const tag = Buffer.alloc(16)
  const fd = openSync(path, 'r')
  readSync(fd, tag, 0, 16, size - 16)
  closeSync(fd)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(h.header.iv, 'base64'))
  decipher.setAAD(h.headerBytes)
  decipher.setAuthTag(tag)
  const gunzip = createGunzip()
  const input = size - 16 > h.bodyStart ? createReadStream(path, { start: h.bodyStart, end: size - 17 }) : null
  let end: BackupEnd | null = null
  let rest = ''
  await new Promise<void>((resolve, reject) => {
    const fail = (e: Error): void => reject(new Error(/auth|unable to authenticate/i.test(e.message) ? 'The backup file was changed or damaged (it does not match its checksum).' : `The backup could not be read: ${e.message}`))
    let chain = Promise.resolve()
    gunzip.on('data', (chunk: Buffer) => {
      rest += chunk.toString('utf8')
      const lines = rest.split('\n')
      rest = lines.pop() ?? ''
      gunzip.pause()
      chain = chain
        .then(async () => {
          for (const line of lines) {
            if (!line) continue
            const rec = JSON.parse(line) as Record<string, unknown>
            if (rec['t'] === 'end') end = { tables: rec['tables'] as Record<string, number>, files: Number(rec['files']) }
            else await each(rec, line)
          }
        })
        .then(() => void gunzip.resume(), (e) => {
          gunzip.destroy()
          reject(e)
        })
    })
    gunzip.on('end', () => void chain.then(() => resolve(), reject))
    gunzip.on('error', fail)
    decipher.on('error', fail)
    input?.on('error', fail)
    if (input) input.pipe(decipher).pipe(gunzip)
    else {
      decipher.end()
      decipher.pipe(gunzip)
    }
  })
  if (!end) throw new Error('The backup file is incomplete (no end record).')
  return end
}
