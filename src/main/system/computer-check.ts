import { readFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { arch, cpus, hostname, release, totalmem } from 'node:os'
import { parse } from 'node:path'
import type { ComputerCheck, ComputerItem, ComputerItemStatus, ComputerOverall } from '../../shared/computer'
import { paths } from '../core/paths'
import { detectRuntimes } from './runtimes'

/** What DDCC reads about the computer (read-only). */
export interface ComputerFacts {
  /** win32 (default), darwin or linux */
  platform?: string
  /** Mac: macOS major version (12 = Monterey …); Linux: the distribution's name */
  macMajor?: number
  linuxName?: string
  kernel?: string
  windowsBuild: number
  arch: string
  memoryGB: number
  logicalCpus: number
  cpuModel: string
  dataDrive: string
  freeGB: number | null
  winget: boolean
  /** tools DDCC needs for everyday project work (Node.js, npm, Git) */
  tools: Array<{ label: string; status: 'ok' | 'old' | 'broken' | 'missing'; version: string | null }>
}

let testFacts: Partial<ComputerFacts> | null = null
/** Test-only: pretend values (e.g. a computer with too little memory). */
export function setComputerTestFacts(f: Partial<ComputerFacts> | null): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Only available in the smoke test.')
  testFacts = f
}

const gb = (n: number): string => `${n >= 10 ? Math.round(n) : n.toFixed(1)} GB`

function windowsName(build: number): string {
  return build >= 22000 ? `Windows 11 (build ${build})` : build >= 10240 ? `Windows 10 (build ${build})` : `Windows (build ${build})`
}

/** The verdict, from facts only (no reading), so it can be checked with any values. */
export function judgeComputer(f: ComputerFacts): { overall: ComputerOverall; items: ComputerItem[] } {
  const items: ComputerItem[] = []
  const add = (key: string, label: string, value: string, minimum: string, recommended: string, status: ComputerItemStatus, note: string): void => {
    items.push({ key, label, value, minimum, recommended, status, note })
  }
  const platform = f.platform ?? 'win32'
  if (platform === 'darwin') {
    // The Electron version inside DDCC needs macOS 12 (Monterey) or newer.
    const v = f.macMajor ?? 0
    add('os', 'macOS', v ? `macOS ${v}` : 'unknown version', 'macOS 12', 'macOS 14 or newer', v && v < 12 ? 'fail' : v && v < 14 ? 'low' : 'ok', v && v < 12 ? 'Too old: DDCC needs macOS 12 (Monterey) or newer.' : v && v < 14 ? 'Works; install the macOS updates when you can.' : 'Supported.')
  } else if (platform === 'linux') {
    add('os', 'Linux', [f.linuxName, f.kernel && `kernel ${f.kernel}`].filter(Boolean).join(', ') || 'Linux', '64-bit Linux with a desktop', 'Ubuntu 22.04 / Debian 12 / Fedora 40 or newer', 'ok', 'Supported.')
  } else {
    add(
      'windows',
      'Windows',
      windowsName(f.windowsBuild),
      'Windows 10 (1809)',
      'Windows 10 22H2 or Windows 11',
      f.windowsBuild < 17763 ? 'fail' : f.windowsBuild < 19045 ? 'low' : 'ok',
      f.windowsBuild < 17763 ? 'Too old: DDCC and the program installer (winget) need Windows 10 version 1809 or newer.' : f.windowsBuild < 19045 ? 'Install the Windows updates (Settings → Windows Update).' : 'Supported.'
    )
  }
  const is64 = f.arch === 'x64' || f.arch === 'arm64'
  const armNote = platform === 'darwin' ? 'Apple chip: supported.' : 'ARM computer: most tools work; some projects may need x64 emulation.'
  add('arch', '64-bit system', f.arch, '64-bit', '64-bit (x64)', is64 ? 'ok' : 'fail', is64 ? (f.arch === 'arm64' ? armNote : 'Supported.') : 'DDCC needs a 64-bit system.')
  add(
    'memory',
    'Memory (RAM)',
    gb(f.memoryGB),
    '4 GB',
    '8 GB or more (16 GB for several projects)',
    f.memoryGB < 3.5 ? 'fail' : f.memoryGB < 7.5 ? 'low' : 'ok',
    f.memoryGB < 3.5 ? 'Not enough memory for DDCC, its database and a project at the same time.' : f.memoryGB < 7.5 ? 'Run one project at a time; building may be slow.' : 'Enough.'
  )
  add(
    'cpu',
    'Processor',
    `${f.logicalCpus} threads – ${f.cpuModel.trim() || 'unknown model'}`,
    '2 threads',
    '4 threads or more',
    f.logicalCpus < 2 ? 'fail' : f.logicalCpus < 4 ? 'low' : 'ok',
    f.logicalCpus < 2 ? 'Too slow for DDCC.' : f.logicalCpus < 4 ? 'Builds and scans will be slow.' : 'Enough.'
  )
  add(
    'disk',
    `Free space on ${f.dataDrive}`,
    f.freeGB === null ? 'could not be read' : `${gb(f.freeGB)} free`,
    '5 GB',
    '20 GB or more',
    f.freeGB === null ? 'low' : f.freeGB < 5 ? 'fail' : f.freeGB < 20 ? 'low' : 'ok',
    f.freeGB !== null && f.freeGB < 5
      ? 'DDCC keeps its database, backups and project packages on this drive: free some space (Resources › storage report helps).'
      : f.freeGB !== null && f.freeGB < 20
        ? 'Projects, their packages and backups need room: free some space soon.'
        : 'Enough.'
  )
  if (platform === 'win32') add(
    'winget',
    'Program installer (winget)',
    f.winget ? 'available' : 'not available',
    'optional',
    'available',
    f.winget ? 'ok' : 'low',
    f.winget ? 'DDCC can install the programs below for you.' : 'Without it, programs must be installed from their download pages. Install "App Installer" from the Microsoft Store.'
  )
  for (const t of f.tools) {
    add(
      `tool-${t.label.toLowerCase().replace(/[^a-z]/g, '')}`,
      t.label,
      t.version ? `${t.label} ${t.version}` : 'not installed',
      'installed',
      'installed, current version',
      t.status === 'ok' ? 'ok' : 'todo',
      t.status === 'ok' ? 'Installed.' : t.status === 'old' ? 'Old version: update it.' : t.status === 'broken' ? 'Installed but not working: reinstall it.' : 'Needed for running and building projects: install it.'
    )
  }
  const has = (s: ComputerItemStatus): boolean => items.some((i) => i.status === s)
  const overall: ComputerOverall = has('fail') ? 'notReady' : has('todo') ? 'setup' : has('low') ? 'limited' : 'ready'
  return { overall, items }
}

/** Darwin kernel major → macOS major version (Darwin 20 = macOS 11, 25 = macOS 26). */
export function macFromDarwin(d: number): number {
  if (!Number.isFinite(d) || d < 20) return 0
  return d >= 25 ? d + 1 : d - 9
}

function linuxName(): string | undefined {
  try {
    return /^PRETTY_NAME="?([^"\n]+)"?/m.exec(readFileSync('/etc/os-release', 'utf8'))?.[1]
  } catch {
    return undefined
  }
}

async function readFacts(): Promise<ComputerFacts> {
  const drive = parse(paths.root).root || paths.root
  let freeGB: number | null = null
  try {
    const s = await Promise.race([statfs(drive), new Promise<null>((r) => setTimeout(() => r(null), 3000))])
    if (s) freeGB = (Number(s.bavail) * Number(s.bsize)) / 1024 ** 3
  } catch {
    freeGB = null
  }
  const report = await detectRuntimes()
  const c = cpus()
  return {
    platform: process.platform,
    // Darwin 21 = macOS 12, 22 = 13, 23 = 14, 24 = 15, 25 = 26.
    macMajor: process.platform === 'darwin' ? macFromDarwin(Number(release().split('.')[0])) : undefined,
    linuxName: process.platform === 'linux' ? linuxName() : undefined,
    kernel: process.platform === 'linux' ? release() : undefined,
    windowsBuild: process.platform === 'win32' ? Number(release().split('.')[2] ?? 0) : 0,
    arch: arch(),
    memoryGB: totalmem() / 1024 ** 3,
    logicalCpus: c.length,
    cpuModel: c[0]?.model ?? '',
    dataDrive: drive.replace(/\\$/, ''),
    freeGB,
    winget: report.winget.available,
    tools: report.runtimes.filter((r) => r.required).map((r) => ({ label: r.label, status: r.status, version: r.version }))
  }
}

/** Read-only check of this computer against DDCC's minimum and recommended requirements. */
export async function checkComputer(): Promise<ComputerCheck> {
  const facts = { ...(await readFacts()), ...(testFacts ?? {}) }
  const { overall, items } = judgeComputer(facts)
  return { checkedAt: new Date().toISOString(), computerName: hostname(), overall, items }
}
