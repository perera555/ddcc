import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'

/**
 * Memory and CPU use of the programs DDCC started (Phase 6 step 4).
 * One reading of all processes (fixed program and arguments: PowerShell's Get-CimInstance Win32_Process on Windows,
 * ps on Mac and Linux),
 * reused for a few seconds; an app's use is the sum over its whole process tree (npm → node → workers).
 * CPU is the share of the whole computer between two readings, so the first reading shows memory only.
 */

export interface ProcInfo {
  pid: number
  name: string
  ppid: number
  /** bytes */
  memory: number
  /** kernel + user time, in 100-nanosecond units */
  cpuTime: number
  /** when Windows started it (ms since 1970); with the pid it names one process, even after the pid is reused */
  created: number
}

export interface Sample {
  at: number
  procs: Map<number, ProcInfo>
  error: string | null
}

const REUSE_MS = 4000
let last: Sample | null = null
let pending: Promise<Sample> | null = null

const SCRIPT =
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,KernelModeTime,UserModeTime,@{n=\'Created\';e={[long](($_.CreationDate.ToUniversalTime() - [datetime]\'1970-01-01\').TotalMilliseconds)}} | ConvertTo-Json -Compress'

/** "[[dd-]hh:]mm:ss[.ff]" (ps time) → seconds. */
function psSeconds(v: string): number {
  const [d, rest] = v.includes('-') ? v.split('-') : ['0', v]
  const parts = (rest ?? '').split(':').map(Number)
  let s = 0
  for (const p of parts) s = s * 60 + (Number.isFinite(p) ? p : 0)
  return Number(d) * 86400 + s
}

/** Pure: `ps -A -o pid=,ppid=,rss=,time=,lstart=,comm=` (C locale) → processes. Also used by the tests. */
export function parsePs(out: string): Map<number, ProcInfo> {
  const procs = new Map<number, ProcInfo>()
  for (const line of out.split(/\r?\n/)) {
    // pid ppid rss time  Wkd Mon dd hh:mm:ss yyyy  command
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{1,2}:\d{2}:\d{2}\s+\d{4})\s+(.+)$/.exec(line)
    if (!m) continue
    const pid = Number(m[1])
    const created = Date.parse(m[5]!.replace(/\s+/g, ' '))
    const name = m[6]!.trim().split('/').pop() ?? '?'
    procs.set(pid, { pid, ppid: Number(m[2]), memory: Number(m[3]) * 1024, cpuTime: Math.round(psSeconds(m[4]!) * 1e7), created: Number.isFinite(created) ? created : 0, name: name.slice(0, 80) })
  }
  return procs
}

function readUnixProcesses(): Promise<Sample> {
  const ps = ['/bin/ps', '/usr/bin/ps'].find((p) => existsSync(p))
  return new Promise((resolve) => {
    if (!ps) return resolve({ at: Date.now(), procs: new Map(), error: 'The ps program was not found.' })
    execFile(ps, ['-A', '-o', 'pid=,ppid=,rss=,time=,lstart=,comm='], { timeout: 30000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', LANG: 'C' } }, (err, out) => {
      const at = Date.now()
      if (err) return resolve({ at, procs: new Map(), error: `The process list could not be read: ${err.message.split('\n')[0]}` })
      const procs = parsePs(String(out))
      resolve({ at, procs, error: procs.size ? null : 'The process list could not be read.' })
    })
  })
}

function readProcesses(): Promise<Sample> {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return void readUnixProcesses().then(resolve)
    execFile(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], { windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024 }, (err, out) => {
      const at = Date.now()
      if (err) return resolve({ at, procs: new Map(), error: `Windows did not report process use: ${err.message.split('\n')[0]}` })
      try {
        const raw = JSON.parse(String(out)) as Array<Record<string, unknown>> | Record<string, unknown>
        const list = Array.isArray(raw) ? raw : [raw]
        const procs = new Map<number, ProcInfo>()
        for (const p of list) {
          const pid = Number(p['ProcessId'])
          if (!Number.isFinite(pid)) continue
          procs.set(pid, { pid, name: String(p['Name'] ?? '?').slice(0, 80), ppid: Number(p['ParentProcessId']) || 0, memory: Number(p['WorkingSetSize']) || 0, cpuTime: (Number(p['KernelModeTime']) || 0) + (Number(p['UserModeTime']) || 0), created: Number(p['Created']) || 0 })
        }
        resolve({ at, procs, error: null })
      } catch {
        resolve({ at, procs: new Map(), error: 'Windows process list could not be read.' })
      }
    })
  })
}

/** A new reading now (used when stopping apps, where an old reading could miss a just-started process). */
export async function freshProcesses(): Promise<Sample> {
  const s = await readProcesses()
  if (!s.error) last = s
  return s
}

/** The latest reading (at most a few seconds old); concurrent callers share one reading. */
export async function sampleProcesses(): Promise<Sample> {
  if (last && Date.now() - last.at < REUSE_MS) return last
  if (!pending) {
    pending = readProcesses().then((s) => {
      last = s
      pending = null
      return s
    })
  }
  return pending
}

/** A process and everything below it. */
export function treeOf(root: number, procs: Map<number, ProcInfo>): ProcInfo[] {
  if (!procs.has(root)) return []
  const children = new Map<number, number[]>()
  for (const p of procs.values()) {
    if (p.pid === p.ppid) continue
    const list = children.get(p.ppid) ?? []
    list.push(p.pid)
    children.set(p.ppid, list)
  }
  const out: ProcInfo[] = []
  const seen = new Set<number>()
  const stack = [root]
  while (stack.length) {
    const pid = stack.pop()!
    if (seen.has(pid)) continue
    seen.add(pid)
    const p = procs.get(pid)
    if (p) out.push(p)
    stack.push(...(children.get(pid) ?? []))
  }
  return out
}

const previous = new Map<string, { at: number; cpuTime: number; cpu: number | null }>()

/** Memory (bytes) and CPU (% of the whole computer) of a process tree; CPU needs an earlier reading of the same key. */
export function usageOf(key: string, root: number, sample: Sample): { memory: number | null; cpu: number | null; processes: number } {
  const tree = treeOf(root, sample.procs)
  if (!tree.length) {
    previous.delete(key)
    return { memory: null, cpu: null, processes: 0 }
  }
  const memory = tree.reduce((n, p) => n + p.memory, 0)
  const cpuTime = tree.reduce((n, p) => n + p.cpuTime, 0)
  const before = previous.get(key)
  // The same reading again: same answer.
  if (before && before.at === sample.at) return { memory, cpu: before.cpu, processes: tree.length }
  let cpu: number | null = null
  if (before && sample.at > before.at) {
    const ms = sample.at - before.at
    const used = Math.max(0, cpuTime - before.cpuTime) / 1e4 // ms of CPU time
    cpu = Math.min(100, Math.round((used / ms / Math.max(1, cpus().length)) * 1000) / 10)
  }
  previous.set(key, { at: sample.at, cpuTime, cpu })
  return { memory, cpu, processes: tree.length }
}
