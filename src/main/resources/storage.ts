import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { lstat, readdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import type { ActionResult } from '../../shared/ipc'
import { formatBytes } from '../../shared/overview'
import { STORAGE_KIND_LABELS, type CleanupItem, type StorageKind, type StorageReport, type StorageScanState } from '../../shared/resources'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Project storage report (Phase 11 step 3). Read-only: walks the project's folders (never following links or
 * junctions), sorts what it finds into project files, installed packages, build output, caches, temporary files
 * and Git history, lists the largest files and duplicate files, and lists what could be made again (step 4).
 * Folder names like dist / build / out / coverage only count as made-again output when .gitignore lists them.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const MAX_FILES = 400_000
const MAX_MS = 180_000
const DUP_MIN = 64 * 1024
const DUP_HASH_BUDGET = 2 * 1024 ** 3

/** Always made again by tools. */
const ALWAYS_BUILD = new Set(['.next', '.nuxt', '.output', '.svelte-kit', '.vercel', '.expo', '.docusaurus'])
const ALWAYS_CACHE = new Set(['.cache', '.turbo', '.parcel-cache', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.vite', '.sass-cache', '.eslintcache', '.angular'])
/** Only when .gitignore lists them (some projects keep real files in a folder called "build"). */
const IGNORED_BUILD = new Set(['dist', 'build', 'out', 'target', 'release'])
const IGNORED_CACHE = new Set(['coverage', '.nyc_output', 'tmp', 'temp'])
const TEMP_FILE = /^(npm-debug\.log.*|yarn-error\.log.*|yarn-debug\.log.*|pnpm-debug\.log.*|lerna-debug\.log.*|Thumbs\.db|\.DS_Store|~\$.+|.+\.(tmp|temp))$/i

/** Folder names a .gitignore file in `dir` lists (simple forms only: "dist", "/dist", "dist/", "/dist/"). */
function ignoredNames(dir: string): Set<string> {
  const out = new Set<string>()
  try {
    for (const raw of readFileSync(join(dir, '.gitignore'), 'utf8').split(/\r?\n/)) {
      const t = raw.trim()
      if (!t || t.startsWith('#') || t.startsWith('!')) continue
      const m = /^\/?([^/*?[\]!]+)\/?$/.exec(t)
      if (m) out.add(m[1]!)
    }
  } catch {
    // no .gitignore here
  }
  return out
}

const REASONS: Record<StorageKind, string> = {
  dependencies: 'Installed packages: "Install packages" (Phase 6) puts them back from the internet. The app does not run until then.',
  build: 'Build output: made again by the build script.',
  cache: 'Cache: tools fill it again when needed (the next start or build may be slower).',
  temp: 'Temporary or crash-log file: not needed by the project.',
  source: '',
  git: ''
}

interface FileHit {
  path: string
  bytes: number
  kind: StorageKind
}

const states = new Map<string, StorageScanState>()

async function projectRoots(projectId: string): Promise<{ name: string; roots: string[] } | null> {
  const p = await getPrisma().project.findUnique({ where: { id: projectId }, select: { name: true, rootPath: true, apps: { select: { path: true } } } })
  if (!p) return null
  const all = [p.rootPath, ...p.apps.map((a) => a.path)].filter((x): x is string => !!x && isAbsolute(x) && existsSync(x)).map((x) => resolve(x))
  // Keep only top folders (an app inside the project folder is scanned with it).
  const roots = [...new Set(all)].filter((r, _i, list) => !list.some((o) => o !== r && (r + sep).toLowerCase().startsWith((o + sep).toLowerCase())))
  return { name: p.name, roots }
}

export async function startStorageScan(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators scan project storage.' }
  const projectId = String(req?.projectId ?? '')
  if (states.get(projectId)?.state === 'scanning') return { ok: false, error: 'This project is already being scanned.' }
  const pr = await projectRoots(projectId)
  if (!pr) return { ok: false, error: 'Project not found.' }
  if (!pr.roots.length) return { ok: false, error: `The folders of ${pr.name} cannot be found on this computer.` }
  const st: StorageScanState = { projectId, state: 'scanning', files: 0, error: null, report: states.get(projectId)?.report ?? null }
  states.set(projectId, st)
  void scan(projectId, pr.name, pr.roots, st)
    .then(async (report) => {
      st.report = report
      st.state = 'done'
      await getPrisma().auditLog.create({
        data: { actorId: actor.id, action: 'storage.scanned', targetType: 'Project', targetId: projectId, details: { totalBytes: report.totalBytes, files: report.files, cleanupBytes: report.cleanupBytes, duplicateWaste: report.duplicateWaste } }
      })
    })
    .catch((err: unknown) => {
      st.state = 'failed'
      st.error = err instanceof Error ? err.message : String(err)
    })
  return { ok: true }
}

export async function storageState(actor: Actor, req: { projectId?: unknown } | undefined): Promise<StorageScanState | null> {
  if (!isAdmin(actor)) return null
  const projectId = String(req?.projectId ?? '')
  return states.get(projectId) ?? { projectId, state: 'idle', files: 0, error: null, report: null }
}

/** The last report of a project (step 4 checks cleanup requests against it). */
export function lastReport(projectId: string): StorageReport | null {
  return states.get(projectId)?.report ?? null
}

async function scan(projectId: string, projectName: string, roots: string[], st: StorageScanState): Promise<StorageReport> {
  const started = Date.now()
  const byKind = Object.fromEntries((Object.keys(STORAGE_KIND_LABELS) as StorageKind[]).map((k) => [k, { bytes: 0, files: 0 }])) as StorageReport['byKind']
  const largest: FileHit[] = []
  const bySize = new Map<number, string[]>()
  const cleanup: CleanupItem[] = []
  let files = 0
  let unreadable = 0
  let skippedLinks = 0
  let truncated = false
  const rootOf = (p: string): string => roots.find((r) => (p + sep).toLowerCase().startsWith((r + sep).toLowerCase())) ?? roots[0]!
  const rel = (p: string): string => {
    const r = rootOf(p)
    const x = relative(r, p)
    return roots.length > 1 ? join(basename(r), x) : x
  }

  // Each folder is walked with the kind it inherits; a cleanup item collects the totals of its folder.
  interface Dir {
    path: string
    kind: StorageKind
    item: CleanupItem | null
  }
  const stack: Dir[] = roots.map((r) => ({ path: r, kind: 'source', item: null }))
  const addFile = (path: string, bytes: number, kind: StorageKind, item: CleanupItem | null): void => {
    files++
    byKind[kind].bytes += bytes
    byKind[kind].files++
    if (item) {
      item.bytes += bytes
      item.files++
    }
    if (bytes >= 5 * 1024 ** 2) {
      largest.push({ path, bytes, kind })
      if (largest.length > 60) {
        largest.sort((a, b) => b.bytes - a.bytes)
        largest.length = 25
      }
    }
    if (kind === 'source' && bytes >= DUP_MIN && !/^\.env/i.test(basename(path))) {
      const list = bySize.get(bytes) ?? []
      list.push(path)
      bySize.set(bytes, list)
    }
  }

  while (stack.length) {
    if (files >= MAX_FILES || Date.now() - started > MAX_MS) {
      truncated = true
      break
    }
    const d = stack.pop()!
    let entries
    try {
      entries = await readdir(d.path, { withFileTypes: true })
    } catch {
      unreadable++
      continue
    }
    const ignored = d.kind === 'source' ? ignoredNames(d.path) : new Set<string>()
    for (const e of entries) {
      const full = join(d.path, e.name)
      if (e.isSymbolicLink()) {
        skippedLinks++
        continue
      }
      if (e.isDirectory()) {
        let kind = d.kind
        let item = d.item
        if (d.kind === 'source') {
          let k: StorageKind | null = null
          if (e.name === 'node_modules') k = 'dependencies'
          else if (e.name === '.git') k = 'git'
          else if (ALWAYS_BUILD.has(e.name) || (IGNORED_BUILD.has(e.name) && ignored.has(e.name))) k = 'build'
          else if (ALWAYS_CACHE.has(e.name) || (IGNORED_CACHE.has(e.name) && ignored.has(e.name))) k = 'cache'
          if (k) {
            kind = k
            item = k === 'git' ? null : { path: full, relative: rel(full), kind: k, bytes: 0, files: 0, reason: REASONS[k], needsReinstall: k === 'dependencies' }
            if (item) cleanup.push(item)
          }
        } else if (d.kind === 'dependencies' && e.name === '.cache' && basename(d.path) === 'node_modules') {
          // node_modules/.cache: a cache of its own, offered separately from the packages.
          kind = 'cache'
          const own: CleanupItem = { path: full, relative: rel(full), kind: 'cache', bytes: 0, files: 0, reason: REASONS.cache, needsReinstall: false }
          cleanup.push(own)
          stack.push({ path: full, kind, item: own })
          continue
        }
        stack.push({ path: full, kind, item })
        continue
      }
      if (!e.isFile()) continue
      st.files = files
      let size = 0
      try {
        size = (await lstat(full)).size
      } catch {
        unreadable++
        continue
      }
      if (d.kind === 'source' && TEMP_FILE.test(e.name)) {
        const item: CleanupItem = { path: full, relative: rel(full), kind: 'temp', bytes: 0, files: 0, reason: REASONS.temp, needsReinstall: false }
        cleanup.push(item)
        addFile(full, size, 'temp', item)
        continue
      }
      addFile(full, size, d.kind, d.item)
    }
  }

  // Duplicates: same size first, then the same SHA-256 of the whole content.
  const duplicates: StorageReport['duplicates'] = []
  let hashed = 0
  const groups = [...bySize.entries()].filter(([, l]) => l.length > 1).sort((a, b) => b[0] * (b[1].length - 1) - a[0] * (a[1].length - 1))
  for (const [bytes, list] of groups) {
    if (hashed + bytes * list.length > DUP_HASH_BUDGET || Date.now() - started > MAX_MS) {
      truncated = true
      break
    }
    const byHash = new Map<string, string[]>()
    for (const p of list) {
      const h = await hashFile(p).catch(() => null)
      hashed += bytes
      if (!h) continue
      const same = byHash.get(h) ?? []
      same.push(p)
      byHash.set(h, same)
    }
    for (const same of byHash.values()) if (same.length > 1) duplicates.push({ bytes, wasted: bytes * (same.length - 1), paths: same.map(rel) })
  }
  duplicates.sort((a, b) => b.wasted - a.wasted)

  largest.sort((a, b) => b.bytes - a.bytes)
  const cleanupSorted = cleanup.filter((c) => c.bytes > 0 || c.kind === 'temp').sort((a, b) => b.bytes - a.bytes).slice(0, 500)
  return {
    projectId,
    projectName,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    roots,
    totalBytes: Object.values(byKind).reduce((n, k) => n + k.bytes, 0),
    files,
    byKind,
    largest: largest.slice(0, 25).map((f) => ({ path: f.path, relative: rel(f.path), bytes: f.bytes, kind: f.kind })),
    duplicates: duplicates.slice(0, 50),
    duplicateWaste: duplicates.reduce((n, d) => n + d.wasted, 0),
    duplicatesNote: 'Project files of 64 KB or more, compared by their full content (SHA-256). .env files are not opened.',
    cleanup: cleanupSorted,
    cleanupBytes: cleanupSorted.reduce((n, c) => n + c.bytes, 0),
    truncated,
    unreadable,
    skippedLinks
  }
}

function hashFile(p: string): Promise<string> {
  return new Promise((resolveHash, reject) => {
    const h = createHash('sha256')
    createReadStream(p)
      .on('data', (c) => h.update(c))
      .on('end', () => resolveHash(h.digest('hex')))
      .on('error', reject)
  })
}

// ---------------------------------------------------------------- Export

const csvCell = (v: unknown): string => {
  const s = String(v ?? '')
  // Cells starting with = + - @ are written as text, so spreadsheets never run them as formulas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function storageCsv(r: StorageReport): string {
  const rows: unknown[][] = [['section', 'item', 'kind', 'bytes', 'size', 'files', 'note']]
  for (const [k, v] of Object.entries(r.byKind)) rows.push(['total', STORAGE_KIND_LABELS[k as StorageKind], k, v.bytes, formatBytes(v.bytes), v.files, ''])
  for (const f of r.largest) rows.push(['largest file', f.relative, f.kind, f.bytes, formatBytes(f.bytes), 1, ''])
  for (const d of r.duplicates) rows.push(['duplicate', d.paths.join(' | '), 'source', d.wasted, formatBytes(d.wasted), d.paths.length, `${formatBytes(d.bytes)} each`])
  for (const c of r.cleanup) rows.push(['can be made again', c.relative, c.kind, c.bytes, formatBytes(c.bytes), c.files, c.reason])
  return '\ufeff' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function storageHtml(r: StorageReport): string {
  const kinds = (Object.keys(r.byKind) as StorageKind[]).filter((k) => r.byKind[k].files)
  const table = (head: string[], body: string[][]): string =>
    `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body.map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Storage report – ${esc(r.projectName)}</title>
<style>body{font-family:Segoe UI,system-ui,sans-serif;margin:32px;color:#0f172a}h1{margin:0}h2{margin-top:28px;font-size:17px}.muted{color:#64748b;font-size:13px}table{border-collapse:collapse;width:100%;font-size:13px;margin-top:8px}th,td{border-bottom:1px solid #e2e8f0;padding:5px 8px;text-align:left;vertical-align:top}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}code{font-size:12px}</style></head><body>
<h1>Storage report: ${esc(r.projectName)}</h1>
<p class="muted">Made by DDCC on ${esc(new Date(r.scannedAt).toLocaleString())} in ${(r.durationMs / 1000).toFixed(1)} s · ${r.files.toLocaleString()} files · ${esc(formatBytes(r.totalBytes))}${r.truncated ? ' · stopped early (very large project): figures are partial' : ''}</p>
<p class="muted">Folders: ${r.roots.map((x) => `<code>${esc(x)}</code>`).join(', ')}</p>
<h2>What takes the space</h2>
${table(['Kind', 'Size', 'Files'], kinds.map((k) => [esc(STORAGE_KIND_LABELS[k]), esc(formatBytes(r.byKind[k].bytes)), r.byKind[k].files.toLocaleString()]))}
<h2>Largest files</h2>
${r.largest.length ? table(['File', 'Kind', 'Size'], r.largest.map((f) => [`<code>${esc(f.relative)}</code>`, esc(STORAGE_KIND_LABELS[f.kind]), esc(formatBytes(f.bytes))])) : '<p class="muted">No file of 5 MB or more.</p>'}
<h2>Duplicate files (${esc(formatBytes(r.duplicateWaste))} could be saved)</h2>
<p class="muted">${esc(r.duplicatesNote)}</p>
${r.duplicates.length ? table(['Same content', 'Each', 'Extra copies'], r.duplicates.map((d) => [d.paths.map((p) => `<code>${esc(p)}</code>`).join('<br>'), esc(formatBytes(d.bytes)), esc(formatBytes(d.wasted))])) : '<p class="muted">None found.</p>'}
<h2>Can be made again (${esc(formatBytes(r.cleanupBytes))})</h2>
<p class="muted">Nothing was removed. DDCC only removes items an administrator chooses, after confirmation, into the Recycle Bin.</p>
${r.cleanup.length ? table(['Item', 'Kind', 'Size', 'Why'], r.cleanup.map((c) => [`<code>${esc(c.relative)}</code>`, esc(STORAGE_KIND_LABELS[c.kind]), esc(formatBytes(c.bytes)), esc(c.reason)])) : '<p class="muted">Nothing found.</p>'}
</body></html>`
}

let testDir: string | null = null
/** Smoke tests only: save reports into this folder without the save dialog. */
export function setStorageTestDir(dir: string | null): void {
  if (process.env['DDCC_SMOKE_TEST'] === '1') testDir = dir
}

export async function exportStorageReport(actor: Actor, req: { projectId?: unknown; format?: unknown } | undefined): Promise<ActionResult & { path?: string; cancelled?: boolean }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators export storage reports.' }
  const format = String(req?.format ?? '')
  if (format !== 'csv' && format !== 'html') return { ok: false, error: 'Choose CSV or HTML.' }
  const r = lastReport(String(req?.projectId ?? ''))
  if (!r) return { ok: false, error: 'Scan the project first.' }
  const name = `DDCC-storage-${r.projectName.replace(/[^\w.-]+/g, '-').slice(0, 40)}-${r.scannedAt.slice(0, 10)}.${format}`
  let path: string
  if (testDir) path = join(testDir, name)
  else {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const opts = { title: 'Save storage report', defaultPath: join(app.getPath('documents'), name), filters: [{ name: format.toUpperCase(), extensions: [format] }] }
    const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return { ok: false, error: 'Not saved.', cancelled: true }
    path = res.filePath
  }
  // Never write a report inside the project it describes or over a folder.
  if (r.roots.some((root) => (resolve(dirname(path)) + sep).toLowerCase().startsWith((root + sep).toLowerCase()))) return { ok: false, error: 'Save the report outside the project folder.' }
  const existing = await stat(path).catch(() => null)
  if (existing?.isDirectory()) return { ok: false, error: 'Choose a file name, not a folder.' }
  try {
    await writeFile(path, format === 'csv' ? storageCsv(r) : storageHtml(r), 'utf8')
  } catch (e) {
    return { ok: false, error: `Could not save the report: ${e instanceof Error ? e.message : String(e)}` }
  }
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'storage.exported', targetType: 'Project', targetId: r.projectId, details: { format } } })
  return { ok: true, path }
}
