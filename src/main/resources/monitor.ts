import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import { join } from 'node:path'
import type { DatabaseUse, DriveUse, ProcessGroup, ResourcePoint, ResourcesView } from '../../shared/resources'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { APP_DATABASE, getDbStatus } from '../database/postgres-manager'
import { runningOverview } from '../runner/app-runner'
import { sampleProcesses, type Sample } from '../runner/resources'
import { afterReading, driveOf, driveRoot, getResourceLimits, unixMounts, watchedDrives } from './resource-alerts'

/**
 * Capacity and resource manager, step 1 (Phase 11): read-only figures about this computer.
 *  - CPU and memory from Node's own os module; network from Windows' netstat -e (fixed program and arguments).
 *  - A reading every 10 seconds, 30 minutes kept in memory (nothing stored, nothing sent anywhere).
 *  - Drives with statfs; databases with pg_database_size; programs from the shared process reading.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const EVERY_MS = 10000
const KEEP = 180

const history: ResourcePoint[] = []
let timer: NodeJS.Timeout | null = null
let lastCpu: { idle: number; total: number } | null = null
let lastNet: { at: number; rx: number; tx: number } | null = null

function cpuTimes(): { idle: number; total: number } {
  let idle = 0
  let total = 0
  for (const c of cpus()) {
    const t = c.times
    idle += t.idle
    total += t.user + t.nice + t.sys + t.idle + t.irq
  }
  return { idle, total }
}

/** Pure: Linux /proc/net/dev → bytes received and sent by all adapters except loopback. Also used by the tests. */
export function parseProcNetDev(text: string): { rx: number; tx: number } | null {
  let rx = 0
  let tx = 0
  let found = false
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([^:\s]+):\s*(.*)$/.exec(line)
    if (!m || m[1] === 'lo') continue
    const n = m[2]!.trim().split(/\s+/).map(Number)
    if (n.length < 9 || !Number.isFinite(n[0]) || !Number.isFinite(n[8])) continue
    rx += n[0]!
    tx += n[8]!
    found = true
  }
  return found ? { rx, tx } : null
}

/** Pure: Mac `netstat -ib` → bytes of all adapters except loopback (one <Link#> line per adapter). Also used by the tests. */
export function parseNetstatIb(text: string): { rx: number; tx: number } | null {
  const lines = text.split(/\r?\n/)
  const head = (lines[0] ?? '').trim().split(/\s+/)
  const ib = head.indexOf('Ibytes')
  const ob = head.indexOf('Obytes')
  if (ib < 0 || ob < 0) return null
  let rx = 0
  let tx = 0
  let found = false
  const seen = new Set<string>()
  for (const line of lines.slice(1)) {
    const c = line.trim().split(/\s+/)
    if (!c[0] || c[0].startsWith('lo') || !/^<Link#/.test(c[2] ?? '') || seen.has(c[0])) continue
    // Adapters without a hardware address have one column fewer.
    const shift = c.length === head.length ? 0 : c.length === head.length - 1 ? -1 : null
    if (shift === null) continue
    const r = Number(c[ib + shift])
    const t = Number(c[ob + shift])
    if (!Number.isFinite(r) || !Number.isFinite(t)) continue
    seen.add(c[0])
    rx += r
    tx += t
    found = true
  }
  return found ? { rx, tx } : null
}

/** Total bytes received and sent by all network adapters (Windows: netstat -e; Linux: /proc/net/dev; Mac: netstat -ib). */
export function readNetwork(): Promise<{ rx: number; tx: number } | null> {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'NETSTAT.EXE')
  return new Promise((resolve) => {
    if (process.platform === 'linux') {
      try {
        return resolve(parseProcNetDev(readFileSync('/proc/net/dev', 'utf8')))
      } catch {
        return resolve(null)
      }
    }
    if (process.platform === 'darwin') {
      execFile('/usr/sbin/netstat', ['-ib'], { timeout: 10000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? null : parseNetstatIb(String(out))))
      return
    }
    if (process.platform !== 'win32') return resolve(null)
    execFile(exe, ['-e'], { windowsHide: true, timeout: 10000 }, (err, out) => {
      if (err) return resolve(null)
      for (const line of String(out).split(/\r?\n/)) {
        const m = /^\s*\S[^\d]*?\s(\d+)\s+(\d+)\s*$/.exec(line)
        if (m) return resolve({ rx: Number(m[1]), tx: Number(m[2]) })
      }
      resolve(null)
    })
  })
}

/** Takes one reading and adds it to the history (also used by the tests). */
export async function sampleSystem(): Promise<ResourcePoint> {
  const now = cpuTimes()
  let cpu: number | null = null
  if (lastCpu && now.total > lastCpu.total) cpu = Math.round((1 - (now.idle - lastCpu.idle) / (now.total - lastCpu.total)) * 1000) / 10
  lastCpu = now
  const net = await readNetwork()
  const at = Date.now()
  let netIn: number | null = null
  let netOut: number | null = null
  if (net && lastNet && at > lastNet.at) {
    const s = (at - lastNet.at) / 1000
    // Counters restart (adapter reset): no rate for this reading.
    if (net.rx >= lastNet.rx && net.tx >= lastNet.tx) {
      netIn = Math.round((net.rx - lastNet.rx) / s)
      netOut = Math.round((net.tx - lastNet.tx) / s)
    }
  }
  if (net) lastNet = { at, ...net }
  const point: ResourcePoint = { at: new Date(at).toISOString(), cpu: cpu === null ? null : Math.max(0, Math.min(100, cpu)), memoryUsed: totalmem() - freemem(), netIn, netOut }
  history.push(point)
  if (history.length > KEEP) history.splice(0, history.length - KEEP)
  for (const l of listeners) l(point)
  return point
}

type Listener = (p: ResourcePoint) => void
const listeners: Listener[] = []
/** Step 2 (alerts) listens to every reading. */
export function onReading(l: Listener): void {
  listeners.push(l)
}

export function startResourceMonitor(): void {
  if (timer || process.env['DDCC_SMOKE_TEST'] === '1') return
  // Alerts (step 2) look at every reading.
  onReading(() => void afterReading([...history]).catch(() => undefined))
  void sampleSystem().catch(() => undefined)
  timer = setInterval(() => void sampleSystem().catch(() => undefined), EVERY_MS)
  timer.unref()
}
export function stopResourceMonitor(): void {
  if (timer) clearInterval(timer)
  timer = null
}

async function drives(): Promise<DriveUse[]> {
  const out: DriveUse[] = []
  const dataDrive = driveOf(paths.root)
  const list = process.platform === 'win32' ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((l) => `${l}:`) : unixMounts()
  for (const drive of list) {
    const root = driveRoot(drive)
    if (!existsSync(root)) continue
    try {
      // A drive that hangs (disconnected network or USB drive) must not hold up the page.
      const s = await Promise.race([statfs(root), new Promise<null>((r) => setTimeout(() => r(null), 3000))])
      if (!s || !s.blocks) continue
      out.push({ drive, total: s.blocks * s.bsize, free: s.bavail * s.bsize, ddccData: dataDrive === drive })
    } catch {
      // not ready (empty card reader, …)
    }
  }
  return out
}

async function databases(): Promise<{ list: DatabaseUse[]; error: string | null }> {
  const db = getDbStatus()
  if (db.state !== 'running') return { list: [], error: `The database is ${db.state}.` }
  try {
    const prisma = getPrisma()
    const rows = await prisma.$queryRaw<Array<{ name: string; size: bigint }>>`
      SELECT datname AS name, pg_database_size(datname) AS size FROM pg_database WHERE NOT datistemplate ORDER BY pg_database_size(datname) DESC`
    const linked = await prisma.projectDatabase.findMany({ where: { kind: 'LOCAL', host: null, engine: 'postgresql' }, select: { database: true, project: { select: { name: true } } } })
    const owner = new Map(linked.map((l) => [l.database, l.project?.name ?? null]))
    return {
      list: rows.map((r) => ({ name: r.name, sizeBytes: Number(r.size), project: owner.get(r.name) ?? null, system: r.name === APP_DATABASE || r.name === 'postgres' })),
      error: null
    }
  } catch (err) {
    return { list: [], error: `Database sizes could not be read: ${(err as Error).message}` }
  }
}

const lastProc = new Map<number, { at: number; cpuTime: number }>()
let lastGroups: { at: number; groups: ProcessGroup[] } | null = null
/** Programs grouped by name; the same reading again gives the same answer (CPU needs two different readings). */
function processGroups(sample: Sample): ProcessGroup[] {
  if (lastGroups && lastGroups.at === sample.at) return lastGroups.groups
  const groups = new Map<string, ProcessGroup>()
  const n = Math.max(1, cpus().length)
  for (const p of sample.procs.values()) {
    if (p.pid === 0) continue // "System Idle Process"
    const g = groups.get(p.name) ?? { name: p.name, count: 0, memory: 0, cpu: null }
    g.count++
    g.memory += p.memory
    const before = lastProc.get(p.pid)
    if (before && sample.at > before.at) {
      const pct = ((Math.max(0, p.cpuTime - before.cpuTime) / 1e4 / (sample.at - before.at)) * 100) / n
      g.cpu = (g.cpu ?? 0) + pct
    }
    groups.set(p.name, g)
  }
  if (![...lastProc.values()].some((v) => v.at === sample.at)) {
    lastProc.clear()
    for (const p of sample.procs.values()) lastProc.set(p.pid, { at: sample.at, cpuTime: p.cpuTime })
  }
  const list = [...groups.values()]
    .map((g) => ({ ...g, cpu: g.cpu === null ? null : Math.round(Math.min(100, g.cpu) * 10) / 10 }))
    .sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0) || b.memory - a.memory)
    .slice(0, 12)
  lastGroups = { at: sample.at, groups: list }
  return list
}

export async function resourcesView(actor: Actor): Promise<ResourcesView | null> {
  if (!isAdmin(actor)) return null
  // A fresh reading when the last one is older than 3 seconds (the first view after start-up has no CPU yet).
  const last = history.at(-1)
  const now = last && Date.now() - Date.parse(last.at) < 3000 ? last : await sampleSystem()
  const [driveList, dbs, sample, apps, limits, watched] = await Promise.all([drives(), databases(), sampleProcesses(), runningOverview(actor), getResourceLimits(), watchedDrives()])
  return {
    limits,
    watchedDrives: watched,
    now,
    history: [...history],
    memoryTotal: totalmem(),
    processors: cpus().length,
    drives: driveList,
    databases: dbs.list,
    databasesError: dbs.error,
    processes: processGroups(sample),
    processesError: sample.error,
    ddccApps: { running: apps?.totals.running ?? 0, memory: apps?.totals.memory ?? 0 },
    builds: { running: 0, note: 'Builds are watched here once the build centre (Phase 10) exists; DDCC runs no builds yet.' }
  }
}
