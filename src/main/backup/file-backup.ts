import { createHash } from 'node:crypto'
import { closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, unlinkSync, writeSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { BackupWriter } from './backup-file'

/**
 * Project file backups (Phase 16 step 3), stored as records in the encrypted .ddccbak format (not a plain zip:
 * project folders usually hold .env files with passwords).
 *
 *   {t:'file', path, size, mtime}  {t:'chunk', d:<base64 of up to 1 MB>}…  {t:'fileEnd', sha256} | {t:'fileEnd', error}
 *
 * Left out: folders that are re-created by installing or building (node_modules, dist, build, .next …) – listed
 * in the result so nothing is left out unnoticed – and links (never followed). Files that cannot be read
 * (locked by another program) are listed as unreadable. The .git folder is kept (history and branches).
 */

export const SKIP_DIRS = new Set([
  'node_modules', 'bower_components', 'jspm_packages', '.pnpm-store', '.yarn-cache',
  '.next', '.nuxt', '.svelte-kit', '.angular', '.expo', '.turbo', '.vercel', '.netlify', '.output', '.cache', '.parcel-cache', '.vite',
  'dist', 'build', 'out', 'coverage', '.nyc_output',
  '__pycache__', '.venv', 'venv', '.pytest_cache', '.mypy_cache', '.tox', '.gradle', 'target'
])
const CHUNK = 1024 * 1024
export const FILE_ROW_PREFIX = '{"t":"chunk","d":"'

export interface FileRoot {
  /** Folder name inside the backup ('' = the project's main folder). */
  label: string
  path: string
}

export interface FilePlan {
  files: Array<{ root: FileRoot; abs: string; rel: string; size: number; mtime: string }>
  bytes: number
  skippedDirs: string[]
  skippedLinks: string[]
}

const toSlash = (p: string): string => p.split(sep).join('/')
const inside = (child: string, parent: string): boolean => (child + sep).toLowerCase().startsWith(parent.toLowerCase().replace(/[\\/]+$/, '') + sep)

/** The folders of a project: its main folder, plus app folders that lie outside it (named after the app). */
export function projectRoots(rootPath: string | null, apps: Array<{ name: string; role: string; path: string }>): FileRoot[] {
  const roots: FileRoot[] = []
  if (rootPath && existsSync(rootPath)) roots.push({ label: '', path: resolve(rootPath) })
  const used = new Set<string>()
  for (const a of apps) {
    if (!a.path || !existsSync(a.path)) continue
    const p = resolve(a.path)
    if (roots.some((r) => r.path.toLowerCase() === p.toLowerCase() || inside(p, r.path))) continue
    let label = (a.role && a.role !== 'CUSTOM' ? a.role.toLowerCase() : a.name).replace(/[^\w.-]+/g, '-').slice(0, 40) || 'app'
    while (used.has(label)) label += '-2'
    used.add(label)
    roots.push({ label, path: p })
  }
  // An app folder that contains an earlier app folder replaces it.
  return roots.filter((r) => !roots.some((o) => o !== r && inside(r.path, o.path)))
}

/** Lists what would be backed up, without reading file contents. */
export function planFiles(roots: FileRoot[]): FilePlan {
  const plan: FilePlan = { files: [], bytes: 0, skippedDirs: [], skippedLinks: [] }
  for (const root of roots) {
    const walk = (dir: string): void => {
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        plan.skippedDirs.push(`${shown(root, dir)} (cannot be opened)`)
        return
      }
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const abs = join(dir, e.name)
        if (e.isSymbolicLink()) plan.skippedLinks.push(shown(root, abs))
        else if (e.isDirectory()) {
          if (SKIP_DIRS.has(e.name.toLowerCase())) plan.skippedDirs.push(shown(root, abs))
          else walk(abs)
        } else if (e.isFile()) {
          try {
            const st = lstatSync(abs)
            plan.files.push({ root, abs, rel: shown(root, abs), size: st.size, mtime: st.mtime.toISOString() })
            plan.bytes += st.size
          } catch {
            plan.skippedLinks.push(`${shown(root, abs)} (cannot be read)`)
          }
        }
      }
    }
    walk(root.path)
  }
  return plan
}

const shown = (root: FileRoot, abs: string): string => {
  const rel = toSlash(relative(root.path, abs))
  return root.label ? (rel ? `${root.label}/${rel}` : root.label) : rel
}

/** Refuses early when the backup folder's drive clearly has no room (the file is usually smaller: compressed). */
export function checkRoom(folder: string, bytes: number): string | null {
  try {
    const s = statfsSync(folder)
    const free = Number(s.bavail) * Number(s.bsize)
    if (free < bytes * 1.05 + 50 * 1024 * 1024) return `Not enough free space in the backup folder: ${gb(free)} free, the project has ${gb(bytes)}.`
  } catch {
    // Unknown: try anyway; a full disk fails the write and the half-written file is removed.
  }
  return null
}
const gb = (n: number): string => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.ceil(n / 1024 ** 2)} MB`)

export async function writeFiles(writer: Pick<BackupWriter, 'record' | 'raw'>, plan: FilePlan): Promise<{ files: number; bytes: number; unreadable: string[] }> {
  let files = 0
  let bytes = 0
  const unreadable: string[] = []
  for (const f of plan.files) {
    await writer.record({ t: 'file', path: f.rel, size: f.size, mtime: f.mtime })
    files++
    const hash = createHash('sha256')
    try {
      const stream = createReadStream(f.abs, { highWaterMark: CHUNK })
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        hash.update(chunk)
        bytes += chunk.length
        await writer.raw(`${FILE_ROW_PREFIX}${chunk.toString('base64')}"}`)
      }
      await writer.record({ t: 'fileEnd', sha256: hash.digest('hex') })
    } catch (err) {
      unreadable.push(`${f.rel} (${(err as NodeJS.ErrnoException).code ?? 'error'})`)
      await writer.record({ t: 'fileEnd', error: (err as NodeJS.ErrnoException).code ?? 'unreadable' })
    }
  }
  return { files, bytes, unreadable }
}

/** Checks each file's content against its SHA-256 while a backup is read. Returns a problem or null. */
export function fileChecker(): { each: (rec: Record<string, unknown>) => string | null; done: () => { files: number; bytes: number } } {
  let hash: ReturnType<typeof createHash> | null = null
  let current = ''
  let files = 0
  let bytes = 0
  return {
    each(rec) {
      if (rec['t'] === 'file') {
        hash = createHash('sha256')
        current = String(rec['path'])
      } else if (rec['t'] === 'chunk' && hash) {
        const b = Buffer.from(String(rec['d']), 'base64')
        bytes += b.length
        hash.update(b)
      } else if (rec['t'] === 'fileEnd' && hash) {
        const want = rec['sha256']
        const got = hash.digest('hex')
        hash = null
        if (typeof want === 'string') {
          files++
          if (want !== got) return `The content of ${current} does not match its checksum.`
        }
      }
      return null
    },
    done: () => ({ files, bytes })
  }
}

/** A path from a backup, made safe: relative, no "..", no drive letters, no reserved characters. */
export function safeRelative(p: string): string | null {
  if (!p || p.includes('\0') || isAbsolute(p) || /^[a-zA-Z]:/.test(p) || p.startsWith('/') || p.startsWith('\\')) return null
  const parts = p.split(/[\\/]+/)
  if (parts.some((x) => x === '..' || x === '.' || x === '' || /[<>:"|?*]/.test(x))) return null
  return parts.join(sep)
}

/**
 * Writes the files of a project-files backup into a NEW or empty folder; never overwrites anything.
 * `readAll` yields the backup's records in order (readRecords); the caller verifies the file first.
 */
export async function restoreFilesInto(target: string, readAll: (each: (rec: Record<string, unknown>) => Promise<void>) => Promise<unknown>): Promise<{ files: number; bytes: number }> {
  if (existsSync(target) && readdirSync(target).length > 0) throw new Error('Choose a new or empty folder: DDCC never restores files over existing ones.')
  mkdirSync(target, { recursive: true })
  const base = realpathSync(target)
  let out: { path: string; tmp: string; fd: number; size: number; hash: ReturnType<typeof createHash> } | null = null
  let files = 0
  let bytes = 0
  try {
    await readAll(async (rec) => {
      if (rec['t'] === 'file') {
        const rel = safeRelative(String(rec['path']))
        const abs = rel ? resolve(base, rel) : ''
        if (!rel || !inside(abs, base)) throw new Error(`Unsafe path in the backup: ${String(rec['path']).slice(0, 100)}`)
        mkdirSync(join(abs, '..'), { recursive: true })
        const tmp = `${abs}.ddcc-partial`
        out = { path: abs, tmp, fd: openSync(tmp, 'wx'), size: 0, hash: createHash('sha256') }
      } else if (rec['t'] === 'chunk' && out) {
        const b = Buffer.from(String(rec['d']), 'base64')
        writeSync(out.fd, b)
        out.size += b.length
        out.hash.update(b)
      } else if (rec['t'] === 'fileEnd' && out) {
        const o: { path: string; tmp: string; fd: number; size: number; hash: ReturnType<typeof createHash> } = out
        out = null
        closeSync(o.fd)
        if (typeof rec['sha256'] !== 'string') {
          unlinkSync(o.tmp) // was unreadable when backed up
          return
        }
        if (o.hash.digest('hex') !== rec['sha256']) throw new Error(`The content of ${relative(base, o.path)} does not match its checksum.`)
        if (existsSync(o.path)) throw new Error(`${relative(base, o.path)} appears twice in the backup.`)
        renameSync(o.tmp, o.path)
        files++
        bytes += o.size
      }
    })
  } finally {
    const o = out as { fd: number; tmp: string } | null
    if (o) {
      closeSync(o.fd)
      rmSync(o.tmp, { force: true })
    }
  }
  return { files, bytes }
}
