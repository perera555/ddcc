import { readdirSync, readFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { totalmem } from 'node:os'
import { formatBytes } from '../../shared/overview'
import type { ActionResult } from '../../shared/ipc'
import { DEFAULT_RESOURCE_LIMITS, RESOURCE_LIMIT_RANGES, type ResourceLimits, type ResourcePoint } from '../../shared/resources'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { raiseAlert } from '../security/alerts'

/**
 * Resource alerts (Phase 11 step 2), through the Alerts system (rules "resourceHigh" and "diskLow").
 *  - CPU / memory: one warning when every reading of the last N minutes is above the limit, one note when it is
 *    back below (limit − 5), so a short peak never alerts and a long one alerts once.
 *  - Disk: drives DDCC uses (its data folder, project folders, the backup folder), at most once a day per drive.
 */

const LIMITS_KEY = 'resources.limits'
const READING_SECONDS = 10
const DISK_EVERY_MS = 10 * 60 * 1000

export async function getResourceLimits(): Promise<ResourceLimits> {
  const row = await getPrisma().setting.findUnique({ where: { key: LIMITS_KEY } })
  const v = (row?.value ?? {}) as Partial<Record<keyof ResourceLimits, unknown>>
  const out = { ...DEFAULT_RESOURCE_LIMITS }
  for (const k of Object.keys(RESOURCE_LIMIT_RANGES) as Array<keyof ResourceLimits>) {
    const n = Number(v[k])
    const [lo, hi] = RESOURCE_LIMIT_RANGES[k]
    if (Number.isInteger(n) && n >= lo && n <= hi) out[k] = n
  }
  return out
}

const LABELS: Record<keyof ResourceLimits, string> = {
  cpuPercent: 'CPU limit',
  memoryPercent: 'Memory limit',
  minutes: 'Minutes',
  diskFreePercent: 'Free disk %',
  diskFreeGB: 'Free disk GB'
}

export async function saveResourceLimits(actor: Actor, req: Partial<ResourceLimits> | undefined): Promise<ActionResult> {
  if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') return { ok: false, error: 'Only administrators change alert limits.' }
  const next = { ...DEFAULT_RESOURCE_LIMITS }
  for (const k of Object.keys(RESOURCE_LIMIT_RANGES) as Array<keyof ResourceLimits>) {
    const n = Number(req?.[k])
    const [lo, hi] = RESOURCE_LIMIT_RANGES[k]
    if (!Number.isInteger(n) || n < lo || n > hi) return { ok: false, error: `${LABELS[k]} must be a whole number from ${lo} to ${hi}.` }
    next[k] = n
  }
  const prisma = getPrisma()
  await prisma.setting.upsert({ where: { key: LIMITS_KEY }, create: { key: LIMITS_KEY, value: next as never }, update: { value: next as never } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'resources.limits', targetType: 'Setting', targetId: LIMITS_KEY, details: next as never } })
  return { ok: true }
}

type Metric = 'cpu' | 'memory'
/** When the current "high" period began (null = normal). */
const episodes: Record<Metric, string | null> = { cpu: null, memory: null }

export function resetResourceAlertState(): void {
  episodes.cpu = null
  episodes.memory = null
}

const valueOf = (m: Metric, p: ResourcePoint, memTotal: number): number | null => (m === 'cpu' ? p.cpu : memTotal ? (p.memoryUsed / memTotal) * 100 : null)

/**
 * Checks the readings (newest last) against the limits; returns the alerts raised.
 * The whole window must be covered: at least 80% of the readings N minutes hold, every one above the limit.
 */
export async function evaluateResources(points: ResourcePoint[], limits: ResourceLimits, memTotal = totalmem()): Promise<string[]> {
  const raised: string[] = []
  const last = points.at(-1)
  if (!last) return raised
  const now = Date.parse(last.at)
  const from = now - limits.minutes * 60000
  const window = points.filter((p) => Date.parse(p.at) > from)
  const needed = Math.max(2, Math.floor(((limits.minutes * 60) / READING_SECONDS) * 0.8))
  for (const m of ['cpu', 'memory'] as Metric[]) {
    const limit = m === 'cpu' ? limits.cpuPercent : limits.memoryPercent
    const name = m === 'cpu' ? 'CPU' : 'Memory'
    const values = window.map((p) => valueOf(m, p, memTotal))
    const high = values.length >= needed && values.every((v) => v !== null && v > limit)
    if (!episodes[m] && high) {
      const since = window[0]!.at
      episodes[m] = since
      const nowValue = Math.round(values.at(-1)!)
      const ok = await raiseAlert({
        level: 'WARNING',
        title: `${name} above ${limit}% for ${limits.minutes} minutes`,
        message: `${name} use on this computer has stayed above ${limit}% since ${new Date(since).toLocaleTimeString()} (now ${nowValue}%). See the Resources tab for the busiest programs and Running apps for what DDCC started.`,
        source: `resources:${m}`,
        dedupeKey: `resource-high:${m}:${since}`,
        rule: 'resourceHigh'
      })
      if (ok) raised.push(`${m}-high`)
    } else if (episodes[m]) {
      const v = valueOf(m, last, memTotal)
      if (v !== null && v < limit - 5) {
        const since = episodes[m]!
        episodes[m] = null
        const ok = await raiseAlert({
          level: 'INFO',
          title: `${name} back to normal`,
          message: `${name} use is ${Math.round(v)}% again (it was above ${limit}% from ${new Date(since).toLocaleTimeString()}).`,
          source: `resources:${m}`,
          dedupeKey: `resource-normal:${m}:${since}`,
          rule: 'resourceHigh'
        })
        if (ok) raised.push(`${m}-normal`)
      }
    }
  }
  return raised
}

const REAL_FS = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'zfs', 'f2fs', 'jfs', 'reiserfs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'fuseblk', 'hfsplus', 'apfs'])

/** Pure: /proc/mounts → mount points of real (disk) file systems. Also used by the tests. */
export function parseProcMounts(text: string): string[] {
  const out = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const [dev, mnt, type] = line.split(/\s+/)
    if (!dev || !mnt || !type || !REAL_FS.has(type)) continue
    if (/^\/(proc|sys|dev|run\/user\/\d+\/doc|snap)(\/|$)/.test(mnt)) continue
    out.add(mnt.replace(/\\040/g, ' '))
  }
  return [...out].sort()
}

/** Mac / Linux: the mount points that hold disks ("/" always). Windows uses drive letters instead. */
export function unixMounts(): string[] {
  const list = new Set<string>(['/'])
  try {
    if (process.platform === 'linux') for (const m of parseProcMounts(readFileSync('/proc/mounts', 'utf8'))) list.add(m)
    if (process.platform === 'darwin') for (const v of readdirSync('/Volumes')) list.add(join('/Volumes', v))
  } catch {
    // not readable: "/" only
  }
  return [...list].sort()
}

/** The drive a path is on: "C:" on Windows, the longest matching mount point on Mac / Linux. */
export function driveOf(path: string, mounts: string[] = process.platform === 'win32' ? [] : unixMounts()): string | null {
  if (process.platform === 'win32') {
    const m = /^([a-zA-Z]):/.exec(path)
    return m ? `${m[1]!.toUpperCase()}:` : null
  }
  if (!path.startsWith('/')) return null
  let best = '/'
  for (const m of mounts) if ((path === m || path.startsWith(m.endsWith('/') ? m : `${m}/`)) && m.length > best.length) best = m
  return best
}

/** The folder statfs reads for a drive. */
export const driveRoot = (drive: string): string => (process.platform === 'win32' ? `${drive}\\` : drive)

/** Drives DDCC uses (letters on Windows, mount points on Mac / Linux): its data folder, project folders and apps, the backup folder. */
export async function watchedDrives(): Promise<string[]> {
  const prisma = getPrisma()
  const places: string[] = [paths.root]
  const projects = await prisma.project.findMany({ select: { rootPath: true, apps: { select: { path: true } } } })
  for (const p of projects) {
    if (p.rootPath) places.push(p.rootPath)
    for (const a of p.apps) places.push(a.path)
  }
  const backup = await prisma.setting.findUnique({ where: { key: 'backup.ddcc' } })
  const folder = (backup?.value as { folder?: unknown } | null)?.folder
  if (typeof folder === 'string' && folder) places.push(folder)
  const mounts = process.platform === 'win32' ? [] : unixMounts()
  const drives = new Set<string>()
  for (const p of places) {
    const d = driveOf(p, mounts)
    if (d) drives.add(d)
  }
  return [...drives].sort()
}

let lastDiskCheck = 0

/** Low-space alerts for the drives DDCC uses (once a day per drive). */
export async function checkDiskSpace(limits: ResourceLimits, today = new Date().toISOString().slice(0, 10)): Promise<string[]> {
  lastDiskCheck = Date.now()
  const raised: string[] = []
  for (const drive of await watchedDrives()) {
    let s
    try {
      s = await Promise.race([statfs(driveRoot(drive)), new Promise<null>((r) => setTimeout(() => r(null), 3000))])
    } catch {
      continue
    }
    if (!s || !s.blocks) continue
    const total = s.blocks * s.bsize
    const free = s.bavail * s.bsize
    const pct = (free / total) * 100
    if (pct >= limits.diskFreePercent && free >= limits.diskFreeGB * 1024 ** 3) continue
    const ok = await raiseAlert({
      level: free < 1024 ** 3 || pct < 2 ? 'ERROR' : 'WARNING',
      title: `Low disk space on ${drive}`,
      message: `${drive} has ${formatBytes(free)} free of ${formatBytes(total)} (${pct.toFixed(1)}%). DDCC uses this drive for ${drive === driveOf(paths.root) ? 'its own data' : 'projects or backups'}. Databases, backups and installs fail when it is full; the storage report (Resources) helps find what can go.`,
      source: `resources:disk:${drive}`,
      dedupeKey: `disk-low:${drive}:${today}`,
      rule: 'diskLow'
    })
    if (ok) raised.push(drive)
  }
  return raised
}

/** Called after every reading of the monitor. */
export async function afterReading(history: ResourcePoint[]): Promise<void> {
  const limits = await getResourceLimits()
  await evaluateResources(history, limits)
  if (Date.now() - lastDiskCheck >= DISK_EVERY_MS) await checkDiskSpace(limits)
}
