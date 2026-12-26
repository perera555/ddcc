import { homedir } from 'node:os'
import { app } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import { TOOLS, type ToolKey, type ToolRow, type ToolsReport, type ToolVerifyResult } from '../../shared/tools'
import type { Actor } from '../auth/auth-service'
import { findOnPath, runToolCommand, type ToolCommand, type ToolExecResult, type ToolParams } from '../core/safe-exec'
import { getPrisma } from '../database/client'
import { eicar, explainClamscan, GITLEAKS_CONFIG, parseClamscan, parseGitleaks, parseTrivyConfig, parseZap, zapPlan, type ToolHit } from './tool-parse'

/**
 * Optional security tools: found on this computer, verified with a real test, then used by the checks.
 * A tool is only used after it passed verification, and again only while it is the same file
 * (a changed or moved program must be verified again). DDCC never downloads tools by itself:
 * installing goes through the System tab's confirmed winget install, or the administrator installs it.
 */

const SETTINGS_KEY = 'security.tools'
type Stored = {
  custom: Partial<Record<ToolKey, string>>
  enabled: Partial<Record<ToolKey, boolean>>
  verified: Partial<Record<ToolKey, { path: string; stamp: string; version: string | null; at: string }>>
  failed: Partial<Record<ToolKey, { path: string | null; error: string; at: string }>>
}

async function stored(): Promise<Stored> {
  const row = await getPrisma().setting.findUnique({ where: { key: SETTINGS_KEY } })
  const v = (row?.value ?? {}) as Partial<Stored>
  return { custom: v.custom ?? {}, enabled: v.enabled ?? {}, verified: v.verified ?? {}, failed: v.failed ?? {} }
}
async function save(s: Stored): Promise<void> {
  await getPrisma().setting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: s as never }, update: { value: s as never } })
}

export interface Located {
  /** The program DDCC runs (java.exe for ZAP). */
  path: string
  /** Size and time of the tool file, to notice when it changes. */
  stamp: string
  /** ZAP only. */
  jar?: string
  folder?: string
}

// ── Test hooks (smoke test only) ──
type Hooks = { locate?: (key: ToolKey) => Located | null; run?: (id: ToolCommand, program: string, params: ToolParams, opts: { stdin?: Buffer }) => Promise<ToolExecResult> }
let hooks: Hooks = {}
export function setToolTestHooks(h: Hooks): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Only available in the smoke test.')
  hooks = h
}
const run = (id: ToolCommand, program: string, params: ToolParams, opts: { timeoutMs: number; stdin?: Buffer; cwd?: string }): Promise<ToolExecResult> =>
  hooks.run ? hooks.run(id, program, params, opts) : runToolCommand(id, program, params, opts)

// ── Finding the tools ──

const stampOf = (file: string): string => {
  const s = statSync(file)
  return `${s.size}:${Math.round(s.mtimeMs)}`
}
const env = (k: string): string => process.env[k] ?? ''

function wingetPackages(prefix: string, exe: string): string[] {
  const out: string[] = []
  for (const root of [join(env('LOCALAPPDATA'), 'Microsoft', 'WinGet', 'Packages'), join(env('ProgramFiles'), 'WinGet', 'Packages')]) {
    try {
      for (const d of readdirSync(root)) if (d.startsWith(prefix)) out.push(join(root, d, exe))
    } catch {
      // folder not there
    }
  }
  return out
}

function firstFile(candidates: Array<string | null>, name: RegExp): string | null {
  for (const c of candidates) {
    try {
      if (c && isAbsolute(c) && name.test(basename(c)) && existsSync(c) && statSync(c).isFile()) return c
    } catch {
      // unreadable: skip
    }
  }
  return null
}

const WIN = process.platform === 'win32'
const exeName = (n: string): string => (WIN ? `${n}.exe` : n)
/** Mac / Linux: the usual install folders (Homebrew on Apple and Intel Macs, package managers, snap). */
const unixBins = (n: string): string[] => (WIN ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin'].map((d) => join(d, n)))

const EXE: Record<Exclude<ToolKey, 'zap'>, { name: string; re: RegExp; winget: string; extra: string[] }> = {
  gitleaks: { name: 'gitleaks', re: /^gitleaks(\.exe)?$/i, winget: 'Gitleaks.Gitleaks_', extra: WIN ? ['C:\\ProgramData\\chocolatey\\bin\\gitleaks.exe'] : unixBins('gitleaks') },
  trivy: { name: 'trivy', re: /^trivy(\.exe)?$/i, winget: 'AquaSecurity.Trivy_', extra: WIN ? ['C:\\ProgramData\\chocolatey\\bin\\trivy.exe'] : unixBins('trivy') },
  clamav: { name: 'clamscan', re: /^clamscan(\.exe)?$/i, winget: 'Cisco.ClamAV_', extra: WIN ? [join(env('ProgramFiles'), 'ClamAV', 'clamscan.exe'), join(env('ProgramFiles(x86)'), 'ClamAV', 'clamscan.exe')] : unixBins('clamscan') }
}

function zapIn(folder: string): Located | null {
  try {
    if (!existsSync(folder) || !statSync(folder).isDirectory()) return null
    const jar = readdirSync(folder).filter((f) => /^zap-\d+\.\d+\.\d+\.jar$/i.test(f)).sort().pop()
    if (!jar) return null
    const bundled = join(folder, 'jre', 'bin', exeName('java'))
    const java = existsSync(bundled) ? bundled : findOnPath('java')
    if (!java || !/^java(\.exe)?$/i.test(basename(java))) return null
    return { path: java, jar: join(folder, jar), folder, stamp: stampOf(join(folder, jar)) }
  } catch {
    return null
  }
}

export function locateTool(key: ToolKey, custom?: string | null): Located | null {
  if (hooks.locate) return hooks.locate(key)
  if (key === 'zap') {
    const folders = [
      custom ? (/\.(jar|bat|exe)$/i.test(custom) ? dirname(custom) : custom) : null,
      join(env('ProgramFiles'), 'ZAP', 'Zed Attack Proxy'),
      join(env('ProgramFiles(x86)'), 'ZAP', 'Zed Attack Proxy'),
      join(env('LOCALAPPDATA'), 'Programs', 'ZAP', 'Zed Attack Proxy'),
      // Mac app bundle; Linux packages and the official installer.
      ...(WIN ? [] : ['/Applications/ZAP.app/Contents/Java', '/opt/zaproxy', '/usr/share/zaproxy', join(homedir(), 'ZAP')])
    ]
    for (const f of folders) {
      const z = f ? zapIn(f) : null
      if (z) return z
    }
    return null
  }
  const e = EXE[key]
  const onPath = findOnPath(e.name)
  const path = firstFile(
    [custom ?? null, onPath && (WIN ? /\.exe$/i.test(onPath) : true) ? onPath : null, ...(WIN ? [join(env('LOCALAPPDATA'), 'Microsoft', 'WinGet', 'Links', `${e.name}.exe`), ...wingetPackages(e.winget, `${e.name}.exe`)] : []), ...e.extra],
    e.re
  )
  if (!path) return null
  try {
    return { path, stamp: stampOf(path) }
  } catch {
    return null
  }
}

const VERSION_CMD: Record<ToolKey, ToolCommand> = { gitleaks: 'gitleaks.version', trivy: 'trivy.version', clamav: 'clamscan.version', zap: 'zap.version' }
const versionIn = (s: string): string | null => /(\d+\.\d+(?:\.\d+)?)/.exec(s)?.[1] ?? null

function zapHome(): string {
  return join(app.getPath('userData'), 'tools', 'zap-home')
}
function trivyCache(): string {
  return join(app.getPath('userData'), 'tools', 'trivy-cache')
}

async function versionOf(key: ToolKey, loc: Located): Promise<{ version: string | null; error: string | null }> {
  const params: ToolParams = key === 'zap' ? { jar: loc.jar!, home: zapHome() } : {}
  if (key === 'zap') await mkdir(zapHome(), { recursive: true })
  const r = await run(VERSION_CMD[key], loc.path, params, { timeoutMs: key === 'zap' ? 90000 : 20000, cwd: loc.folder })
  const text = `${r.stdout}\n${r.stderr}`
  const version = key === 'zap' ? (versionIn(text) ?? versionIn(basename(loc.jar ?? ''))) : versionIn(text)
  if (version && (r.ok || key === 'zap')) return { version, error: null }
  return { version: null, error: (key === 'clamav' ? explainClamscan(text) : null) ?? r.error ?? 'No version reported.' }
}

/** For the System tab's guided install: is the tool there, and which version. */
export async function toolPresence(key: ToolKey): Promise<{ path: string; version: string | null; error: string | null } | null> {
  const s = await stored()
  const loc = locateTool(key, s.custom[key])
  if (!loc) return null
  const v = await versionOf(key, loc)
  return { path: loc.path, version: v.version, error: v.error }
}

// ── Status ──

async function rowOf(key: ToolKey, s: Stored, withVersion: boolean): Promise<ToolRow> {
  const meta = TOOLS.find((t) => t.key === key)!
  const loc = locateTool(key, s.custom[key])
  const v = s.verified[key]
  const f = s.failed[key]
  const same = !!(loc && v && v.path === loc.path && v.stamp === loc.stamp)
  let version = same ? (v?.version ?? null) : null
  const notes: string[] = []
  if (loc && !same && withVersion) {
    const r = await versionOf(key, loc)
    version = r.version
    if (r.error) notes.push(r.error)
  }
  const status: ToolRow['status'] = !loc ? 'missing' : same ? 'verified' : v ? 'changed' : f && f.path === loc.path ? 'failed' : 'found'
  if (status === 'changed') notes.push('The program changed or moved since it was verified: verify it again before DDCC uses it.')
  if (key === 'zap' && loc?.folder) notes.push(`Folder: ${loc.folder}`)
  return {
    ...meta,
    status,
    path: loc?.path ?? null,
    version,
    customPath: s.custom[key] ?? null,
    enabled: s.enabled[key] !== false,
    verifiedAt: same ? v!.at : null,
    lastError: status === 'failed' ? f!.error : null,
    notes
  }
}

export async function toolsReport(): Promise<ToolsReport> {
  const s = await stored()
  return {
    tools: await Promise.all(TOOLS.map((t) => rowOf(t.key, s, true))),
    serverSide: [
      {
        label: 'CrowdSec',
        detail:
          'Blocks attacking IP addresses on a server, using shared threat data. It runs on the web server (Linux VPS) itself, not on this Windows computer, so DDCC cannot install or verify it from here. Hosting connections (next steps) will let DDCC read its status where available.',
        url: 'https://www.crowdsec.net'
      },
      { label: 'Platform protection', detail: 'Vercel, Netlify and Cloudflare already include DDoS protection and a firewall (Cloudflare WAF). Turn them on in their dashboards.', url: 'https://developers.cloudflare.com/waf/' }
    ]
  }
}

/** The tool, if it is verified, switched on and still the same file. Used by the checks. */
export async function readyTool(key: ToolKey): Promise<Located | null> {
  const s = await stored()
  if (s.enabled[key] === false) return null
  const v = s.verified[key]
  if (!v) return null
  const loc = locateTool(key, s.custom[key])
  return loc && loc.path === v.path && loc.stamp === v.stamp ? loc : null
}

export async function readyTools(): Promise<Record<ToolKey, boolean>> {
  const out = {} as Record<ToolKey, boolean>
  for (const t of TOOLS) out[t.key] = !!(await readyTool(t.key))
  return out
}

const isTool = (k: unknown): k is ToolKey => TOOLS.some((t) => t.key === k)

export async function setTool(actor: Actor, req: { key?: unknown; enabled?: unknown; path?: unknown } | undefined): Promise<ActionResult> {
  if (!isTool(req?.key)) return { ok: false, error: 'Unknown tool.' }
  const key = req.key
  const s = await stored()
  const changes: Record<string, unknown> = {}
  if (typeof req.enabled === 'boolean') {
    s.enabled[key] = req.enabled
    changes['enabled'] = req.enabled
  }
  if (req.path !== undefined) {
    if (req.path === null || req.path === '') delete s.custom[key]
    else {
      const p = String(req.path).trim().replace(/^"|"$/g, '')
      if (!isAbsolute(p) || p.length > 400) return { ok: false, error: WIN ? 'Give the full path, for example C:\\Tools\\gitleaks.exe.' : 'Give the full path, for example /usr/local/bin/gitleaks.' }
      const expected = key === 'zap' ? null : EXE[key].re
      if (expected && !expected.test(basename(p))) return { ok: false, error: `The file must be named ${exeName(EXE[key as Exclude<ToolKey, 'zap'>].name)}.` }
      if (!existsSync(p)) return { ok: false, error: 'Nothing found at that path.' }
      if (key === 'zap' && !zapIn(/\.(jar|bat|exe)$/i.test(p) ? dirname(p) : p) && !hooks.locate) return { ok: false, error: 'No ZAP program (zap-x.y.z.jar) and no Java found for that folder.' }
      s.custom[key] = p
    }
    changes['path'] = s.custom[key] ?? '(automatic)'
  }
  await save(s)
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'security.toolChanged', targetType: 'Tool', targetId: key, details: changes as never } })
  return { ok: true }
}

// ── Verification: a real run on a small test made by DDCC ──

async function workDir(): Promise<string> {
  const d = join(app.getPath('temp'), 'ddcc-tools', randomBytes(6).toString('hex'))
  await mkdir(d, { recursive: true })
  return d
}

async function verifyRun(key: ToolKey, loc: Located): Promise<{ ok: boolean; detail: string }> {
  const dir = await workDir()
  try {
    if (key === 'gitleaks') {
      const sample = join(dir, 'sample')
      await mkdir(sample)
      const fake = `sk_live_${randomBytes(24).toString('base64url').replace(/[-_]/g, 'x')}`
      await writeFile(join(sample, 'config.js'), `const stripeKey = "${fake}"\n`)
      const out = join(dir, 'report.json')
      const config = join(dir, 'gitleaks.toml')
      await writeFile(config, GITLEAKS_CONFIG)
      await writeFile(join(sample, '.env'), `STRIPE_KEY=${fake}x\n`)
      const r = await run('gitleaks.dir', loc.path, { target: sample, out, config }, { timeoutMs: 120000 })
      const text = await readFile(out, 'utf8').catch(() => '')
      if (!text) return { ok: false, detail: `Gitleaks did not write a report. ${r.error ?? ''} ${r.stderr.slice(-300)}`.trim() }
      if (text.includes(fake)) return { ok: false, detail: 'Gitleaks did not hide the secret value in its report (--redact), so DDCC will not use it.' }
      const hits = parseGitleaks(text, sample)
      if (hits.some((h) => /(^|\/)\.env$/.test(h.file))) return { ok: false, detail: 'Gitleaks read a .env file although DDCC told it to skip them, so DDCC will not use it.' }
      return hits.some((h) => /stripe/.test(h.rule) && h.file === 'config.js' && h.line === 1)
        ? { ok: true, detail: 'Found the test key DDCC planted, hid its value and skipped the .env file.' }
        : { ok: false, detail: `Gitleaks ran but did not find the test key (found ${hits.length} other item(s)).` }
    }
    if (key === 'trivy') {
      const sample = join(dir, 'sample')
      await mkdir(sample)
      await writeFile(join(sample, 'Dockerfile'), 'FROM alpine:3.20\nUSER root\nCMD ["sh"]\n')
      const out = join(dir, 'report.json')
      await mkdir(trivyCache(), { recursive: true })
      const r = await run('trivy.config', loc.path, { target: sample, out, cache: trivyCache() }, { timeoutMs: 10 * 60000 })
      const text = await readFile(out, 'utf8').catch(() => '')
      if (!text) return { ok: false, detail: `Trivy did not write a report. ${r.error ?? ''} ${/network|dial|timeout|download/i.test(r.stderr) ? 'It needs the internet the first time to download its rules.' : r.stderr.slice(-300)}`.trim() }
      const { hits } = parseTrivyConfig(text)
      return hits.some((h) => /ds-?0*2$/.test(h.rule))
        ? { ok: true, detail: 'Found the "runs as root" problem in DDCC\'s test Dockerfile.' }
        : { ok: false, detail: `Trivy ran but did not report the test problem (found ${hits.length} item(s)).` }
    }
    if (key === 'clamav') {
      const r = await run('clamscan.stdin', loc.path, {}, { timeoutMs: 180000, stdin: eicar() })
      const text = `${r.stdout}\n${r.stderr}`
      if (r.exitCode === 1 && /FOUND/.test(text)) return { ok: true, detail: 'Detected the standard antivirus test text (EICAR), sent to it in memory.' }
      return { ok: false, detail: explainClamscan(text) ?? `ClamAV did not detect the antivirus test text. ${r.error ?? ''} ${text.slice(-300)}`.trim() }
    }
    // ZAP: a tiny local test page without security headers.
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html><head><title>DDCC ZAP test</title></head><body><a href="/about">About</a></body></html>')
    })
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()))
    try {
      const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
      const res = await zapRun(loc, url, dir, 'verify')
      if ('error' in res) return { ok: false, detail: res.error }
      return res.hits.some((h) => /zap-(10038|10020|10021)$/.test(h.rule))
        ? { ok: true, detail: 'Reported the missing security headers on DDCC\'s local test page.' }
        : { ok: false, detail: `ZAP ran but did not report the test page's missing headers (found ${res.hits.length} item(s)).` }
    } finally {
      server.close()
    }
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

const verifying = new Set<ToolKey>()

export async function verifyTool(actor: Actor, req: { key?: unknown } | undefined): Promise<ToolVerifyResult> {
  if (!isTool(req?.key)) return { ok: false, error: 'Unknown tool.' }
  const key = req.key
  if (verifying.has(key)) return { ok: false, error: 'This tool is already being verified.' }
  verifying.add(key)
  try {
    const s = await stored()
    const loc = locateTool(key, s.custom[key])
    if (!loc) return { ok: false, error: 'Not found on this computer. Install it first (Install button, or from its website), or set where it is.' }
    const ver = await versionOf(key, loc)
    const res = ver.version ? await verifyRun(key, loc) : { ok: false, detail: ver.error ?? 'It did not report a version.' }
    const at = new Date().toISOString()
    if (res.ok) {
      s.verified[key] = { path: loc.path, stamp: loc.stamp, version: ver.version, at }
      delete s.failed[key]
    } else {
      delete s.verified[key]
      s.failed[key] = { path: loc.path, error: res.detail, at }
    }
    await save(s)
    await getPrisma().auditLog.create({
      data: { actorId: actor.id, action: 'security.toolVerified', targetType: 'Tool', targetId: key, details: { ok: res.ok, version: ver.version, path: loc.path, detail: res.detail } }
    })
    const tool = await rowOf(key, s, false)
    return res.ok ? { ok: true, tool, detail: res.detail } : { ok: false, error: res.detail, tool }
  } finally {
    verifying.delete(key)
  }
}

// ── Running the tools for the checks ──

export async function runGitleaks(loc: Located, root: string): Promise<ToolHit[]> {
  const dir = await workDir()
  try {
    const out = join(dir, 'report.json')
    const config = join(dir, 'gitleaks.toml')
    await writeFile(config, GITLEAKS_CONFIG)
    const r = await run('gitleaks.dir', loc.path, { target: root, out, config }, { timeoutMs: 20 * 60000 })
    const text = await readFile(out, 'utf8').catch(() => null)
    if (text === null) throw new Error(`Gitleaks did not finish: ${r.error ?? r.stderr.slice(-200)}`)
    return parseGitleaks(text, root)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function runTrivyConfig(loc: Located, root: string): Promise<{ hits: ToolHit[]; files: number }> {
  const dir = await workDir()
  try {
    const out = join(dir, 'report.json')
    await mkdir(trivyCache(), { recursive: true })
    const r = await run('trivy.config', loc.path, { target: root, out, cache: trivyCache() }, { timeoutMs: 20 * 60000 })
    const text = await readFile(out, 'utf8').catch(() => null)
    if (text === null) throw new Error(`Trivy did not finish: ${r.error ?? r.stderr.slice(-200)}`)
    return parseTrivyConfig(text)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function runClamscan(loc: Located, root: string): Promise<ToolHit[]> {
  const r = await run('clamscan.dir', loc.path, { target: root }, { timeoutMs: 60 * 60000 })
  // 0 = clean, 1 = found; anything else is an error.
  if (r.exitCode !== 0 && r.exitCode !== 1) throw new Error(explainClamscan(`${r.stdout}\n${r.stderr}`) ?? `ClamAV did not finish: ${r.error ?? r.stderr.slice(-200)}`)
  return parseClamscan(r.stdout, root)
}

async function zapRun(loc: Located, url: string, dir: string, websiteId: string): Promise<{ hits: ToolHit[]; urls: number } | { error: string }> {
  const plan = join(dir, 'plan.yaml')
  await writeFile(plan, zapPlan(url, dir, 'zap-report.json'))
  await mkdir(zapHome(), { recursive: true })
  const r = await run('zap.autorun', loc.path, { jar: loc.jar!, home: zapHome(), plan }, { timeoutMs: 10 * 60000, cwd: loc.folder })
  const text = await readFile(join(dir, 'zap-report.json'), 'utf8').catch(() => null)
  if (text === null) return { error: `ZAP did not write a report. ${r.error ?? ''} ${(r.stdout + r.stderr).slice(-300)}`.trim() }
  return parseZap(text, websiteId)
}

export async function runZapBaseline(loc: Located, url: string, websiteId: string): Promise<{ hits: ToolHit[]; urls: number }> {
  const dir = await workDir()
  try {
    const res = await zapRun(loc, url, dir, websiteId)
    if ('error' in res) throw new Error(res.error)
    return res
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
