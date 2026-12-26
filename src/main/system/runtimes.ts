import { randomBytes } from 'node:crypto'
import { shell } from 'electron'
import type {
  FixPlan,
  InstallJob,
  InstallRequest,
  RuntimeInfo,
  RuntimeReport,
  RuntimeStatus,
  SetupItem,
  SetupPlan,
  SetupRequest,
  SetupRun,
  StartInstallResult,
  StartSetupResult,
  WingetInfo
} from '../../shared/runtimes'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Actor } from '../auth/auth-service'
import { installCommandLine, INSTALLS, runAllowed, runInstall, type AllowedCommand, type AllowedInstall, type InstallResult } from '../core/safe-exec'
import { getPrisma } from '../database/client'
import { getDbStatus } from '../database/postgres-manager'
import type { ToolKey } from '../../shared/tools'
import { toolPresence } from '../security/tools'

interface Check {
  key: string
  label: string
  purpose: string
  commands: AllowedCommand[]
  required: boolean
  minVersion: string | null
  /** Optional security tool: found through the security centre's own search (known install folders too). */
  tool?: ToolKey
}

/** Tools DDCC looks for. Each is checked with a fixed "version" command from the allowlist. */
const CHECKS: Check[] = [
  { key: 'node', label: 'Node.js', purpose: 'Runs JavaScript / TypeScript projects (React, Next.js, Express…)', commands: ['node.version'], required: true, minVersion: '22.0' },
  { key: 'npm', label: 'npm', purpose: 'Installs packages for Node.js projects', commands: ['npm.version'], required: true, minVersion: '10.0' },
  { key: 'pnpm', label: 'pnpm', purpose: 'Alternative package manager used by some projects', commands: ['pnpm.version'], required: false, minVersion: '9.0' },
  { key: 'yarn', label: 'Yarn', purpose: 'Alternative package manager used by some projects', commands: ['yarn.version'], required: false, minVersion: null },
  { key: 'git', label: 'Git', purpose: 'Version control: clone, pull, commit, push', commands: ['git.version'], required: true, minVersion: '2.40' },
  { key: 'python', label: 'Python', purpose: 'Runs Python projects and tools', commands: ['python.version', 'py.version'], required: false, minVersion: '3.10' },
  { key: 'php', label: 'PHP', purpose: 'Runs PHP websites', commands: ['php.version'], required: false, minVersion: '8.2' },
  { key: 'java', label: 'Java', purpose: 'Runs Java projects; needed for Android builds', commands: ['java.version'], required: false, minVersion: '17.0' },
  { key: 'dotnet', label: '.NET SDK', purpose: 'Builds C# / .NET projects', commands: ['dotnet.version'], required: false, minVersion: '10.0' },
  { key: 'docker', label: 'Docker', purpose: 'Optional: runs projects in containers', commands: ['docker.version'], required: false, minVersion: null }
]

/** Optional security tools (Security › Tools). Not part of the System tab list; installable from the security centre. */
const TOOL_CHECKS: Check[] = [
  { key: 'gitleaks', label: 'Gitleaks', purpose: 'Finds secrets in project files', commands: [], required: false, minVersion: '8.19', tool: 'gitleaks' },
  { key: 'trivy', label: 'Trivy', purpose: 'Finds risky settings in config files', commands: [], required: false, minVersion: null, tool: 'trivy' },
  { key: 'clamav', label: 'ClamAV', purpose: 'Looks for malware in project folders', commands: [], required: false, minVersion: null, tool: 'clamav' },
  { key: 'zap', label: 'OWASP ZAP', purpose: 'Passive website scan (baseline)', commands: [], required: false, minVersion: null, tool: 'zap' }
]
const ALL_CHECKS = (): Check[] => [...CHECKS, ...TOOL_CHECKS]

const AFTER_INSTALL = 'When it has finished, close and reopen DDCC (Windows only gives the new PATH to programs started afterwards), then press "Check again".'

/** Official pages and the winget package DDCC may install. Fixed in code, never taken from a request. */
const FIXES: Record<string, { url: string; install: AllowedInstall | null; extra: string[] }> = {
  node: { url: 'https://nodejs.org/en/download', install: 'install.node', extra: ['Choose the LTS (long-term support) version. npm comes with it.'] },
  npm: { url: 'https://nodejs.org/en/download', install: 'install.node', extra: ['npm comes with Node.js: reinstalling Node.js (LTS) restores it.'] },
  pnpm: { url: 'https://pnpm.io/installation', install: 'install.pnpm', extra: [] },
  yarn: {
    url: 'https://yarnpkg.com/getting-started/install',
    install: 'install.yarn',
    extra: ['Node.js must be installed first. Without the installer: open a terminal as administrator and run "corepack enable".']
  },
  git: { url: 'https://git-scm.com/downloads/win', install: 'install.git', extra: ['The default options in the installer are fine.'] },
  python: { url: 'https://www.python.org/downloads/windows/', install: 'install.python', extra: ['If you install by hand, tick "Add python.exe to PATH" in the first installer screen.'] },
  php: {
    url: 'https://windows.php.net/download/',
    install: 'install.php',
    extra: ['Without the installer: download the "VS17 x64 Non Thread Safe" zip, unzip it to C:\\php, and add C:\\php to PATH (Settings → System → About → Advanced system settings → Environment Variables).']
  },
  java: { url: 'https://adoptium.net/temurin/releases/', install: 'install.java', extra: ['Temurin 21 (LTS) is a free, open-source Java build.'] },
  dotnet: { url: 'https://dotnet.microsoft.com/download', install: 'install.dotnet', extra: ['Install the SDK (not only the runtime).'] },
  gitleaks: { url: 'https://github.com/gitleaks/gitleaks/releases', install: 'install.gitleaks', extra: ['Then press "Verify" in Security › Tools: DDCC runs it on a small test before using it.'] },
  trivy: { url: 'https://trivy.dev/latest/getting-started/installation/', install: 'install.trivy', extra: ['Then press "Verify" in Security › Tools. The first run downloads its rule set from the internet.'] },
  clamav: {
    url: 'https://docs.clamav.net/manual/Installing/Windows.html',
    install: 'install.clamav',
    extra: [
      'After installing, set up its update tool once: in the ClamAV folder copy conf_examples\\freshclam.conf.sample to freshclam.conf, delete the line "Example", then run freshclam.exe to download the virus database.',
      'Then press "Verify" in Security › Tools.'
    ]
  },
  zap: { url: 'https://www.zaproxy.org/download/', install: 'install.zap', extra: ['ZAP needs Java 17 or newer (see the System tab).', 'Then press "Verify" in Security › Tools.'] },
  docker: {
    url: 'https://docs.docker.com/desktop/setup/install/windows-install/',
    install: 'install.docker',
    extra: ['Docker Desktop needs WSL 2 and usually a restart of Windows. Its licence is free for personal use and small businesses only.']
  }
}

/** Pulls the first version-looking number out of a tool's output, e.g. "git version 2.47.1.windows.1" → "2.47.1". */
export function parseVersion(output: string): string | null {
  return /(\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1] ?? null
}

/** Negative when a < b, 0 when equal, positive when a > b (numeric, part by part). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/** Plain-language reason for known failures; otherwise the tool's own first line. */
export function explain(output: string): string | null {
  if (/No \.NET SDKs were found|intended to execute a \.NET application/i.test(output)) {
    return 'Only the .NET runtime is installed, not the SDK. The SDK is needed to build .NET projects.'
  }
  const first = output.split(/\r?\n/).find((l) => l.trim())?.trim()
  return first ? `"${first.slice(0, 160)}"` : null
}

function info(c: Check, found: boolean, version: string | null, path: string | null, note: string | null): RuntimeInfo {
  let status: RuntimeStatus = found ? 'ok' : path ? 'broken' : 'missing'
  if (found && version && c.minVersion && compareVersions(version, c.minVersion) < 0) {
    status = 'old'
    note = `Version ${version} is older than the ${c.minVersion} DDCC recommends.`
  }
  return { key: c.key, label: c.label, purpose: c.purpose, found, version, path, note, status, required: c.required, minVersion: c.minVersion, fixable: status !== 'ok' }
}

async function check(c: Check): Promise<RuntimeInfo> {
  const forced = hooks.status?.[c.key]
  if (forced) return forced === 'ok' ? info(c, true, '99.0.0', 'C:\\test\\' + c.key, null) : info(c, forced !== 'missing', forced === 'old' ? '0.1.0' : null, forced === 'missing' ? null : 'C:\\test\\' + c.key, forced === 'missing' ? 'Not installed (or not on PATH).' : null)
  if (c.tool) {
    const t = await toolPresence(c.tool)
    return t ? info(c, !!t.version, t.version, t.path, t.version ? null : t.error) : info(c, false, null, null, 'Not installed (or not in a known folder).')
  }
  let storeStub: string | null = null
  let failed: { path: string; error: string | null } | null = null
  for (const command of c.commands) {
    const r = await runAllowed(command)
    if (!r.path) continue
    // Windows ships "python.exe" shortcuts that only open the Microsoft Store.
    if (/\\WindowsApps\\/i.test(r.path) && !r.ok) {
      storeStub = r.path
      continue
    }
    const version = parseVersion(r.output)
    if (r.ok && version) return info(c, true, version, r.path, null)
    failed ??= { path: r.path, error: explain(r.output) ?? r.error ?? 'No version reported.' }
  }
  if (failed) return info(c, false, null, failed.path, `Found, but not usable: ${failed.error}`)
  return info(c, false, null, null, storeStub ? 'Only the Microsoft Store shortcut is present, not a real installation.' : 'Not installed (or not on PATH).')
}

async function detectWinget(): Promise<WingetInfo> {
  if (hooks.winget !== undefined) return hooks.winget ? { available: true, version: '1.0.0', note: 'test' } : { available: false, version: null, note: 'Windows Package Manager (winget) is not available (test).' }
  const r = await runAllowed('winget.version')
  const version = r.ok ? parseVersion(r.output) : null
  if (version) return { available: true, version, note: 'It can install missing tools for you, only after you confirm.' }
  return {
    available: false,
    version: null,
    note: 'Windows Package Manager (winget) is not available, so tools must be installed from their download pages. It comes with "App Installer" from the Microsoft Store.'
  }
}

/** Checks only the given tools (unknown keys are skipped), in parallel. */
export async function checkRuntimeKeys(keys: string[]): Promise<RuntimeInfo[]> {
  return Promise.all(CHECKS.filter((c) => keys.includes(c.key)).map(check))
}

/** Read-only scan. Runs the checks in parallel; each has its own time limit. */
export async function detectRuntimes(): Promise<RuntimeReport> {
  const db = getDbStatus()
  const [runtimes, winget] = await Promise.all([Promise.all(CHECKS.map(check)), detectWinget()])
  return {
    checkedAt: new Date().toISOString(),
    bundled: [
      { label: 'Node.js (inside DDCC)', version: process.versions.node, note: 'Runs DDCC itself. Projects use the installed Node.js above.' },
      {
        label: 'PostgreSQL (inside DDCC)',
        version: db.version ?? 'not running',
        note: db.state === 'running' ? `Running on 127.0.0.1:${db.port} (this computer only).` : `State: ${db.state}.`
      }
    ],
    runtimes,
    winget
  }
}

// ── Guided fixes ─────────────────────────────────────────────────────────────

const TOKEN_LIFETIME_MS = 5 * 60 * 1000
const tokens = new Map<string, { key: string; actorId: string; expires: number }>()
const jobs: InstallJob[] = []

/** Test doubles, so the smoke test never installs anything or opens a browser. Refused outside tests. */
let hooks: {
  runInstall?: (id: AllowedInstall) => Promise<InstallResult>
  openUrl?: (url: string) => Promise<void>
  /** pretend a tool is in this state */
  status?: Record<string, RuntimeStatus>
  winget?: boolean
  /** pretend Node.js is (not) managed by nvm */
  nvm?: boolean
  /** pretend Windows' saved search path */
  savedPath?: () => { machine: string | null; user: string | null }
} = {}
export function setRuntimeTestHooks(h: typeof hooks): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Test hooks are only available in the smoke test.')
  hooks = h
}

function usesNvm(path: string | null): boolean {
  if (hooks.nvm !== undefined) return hooks.nvm
  return !!process.env['NVM_HOME'] || !!process.env['NVM_SYMLINK'] || /\\nvm/i.test(path ?? '')
}

function problemText(r: RuntimeInfo): string {
  const need = r.required ? 'DDCC needs it for everyday project work.' : 'Only needed for projects that use it.'
  switch (r.status) {
    case 'ok':
      return `${r.label} ${r.version} is installed and working.`
    case 'old':
      return `${r.note} ${need}`
    case 'broken':
      return `${r.label} is on this computer but does not work: ${r.note?.replace(/^Found, but not usable: /, '') ?? 'no version reported.'} ${need}`
    default:
      return `${r.label} is not installed${r.note?.includes('Microsoft Store') ? ' (only the Microsoft Store shortcut is present)' : ''}. ${need}`
  }
}

export type FixPlanResult = { ok: true; plan: FixPlan } | { ok: false; error: string }

/** Looks again at one tool and explains how to fix it. Changes nothing. */
export async function getFixPlan(actor: Actor, req: { key?: unknown } | undefined): Promise<FixPlanResult> {
  const c = ALL_CHECKS().find((x) => x.key === req?.key)
  const fix = c ? FIXES[c.key] : undefined
  if (!c || !fix) return { ok: false, error: 'Unknown runtime.' }
  const [r, winget] = await Promise.all([check(c), detectWinget()])

  const steps: string[] = []
  if (r.note?.includes('Microsoft Store')) {
    steps.push('Turn off the Store shortcut: Settings → Apps → Advanced app settings → App execution aliases → switch off "python.exe" and "python3.exe".')
  }
  steps.push(...fix.extra)

  let install: FixPlan['install'] = null
  if (r.status !== 'ok' && fix.install) {
    const nodeViaNvm = (c.key === 'node' || c.key === 'npm') && usesNvm(r.path ?? process.env['NVM_SYMLINK'] ?? null)
    const unavailableReason = nodeViaNvm
      ? 'Node.js on this computer is managed by nvm. Installing another copy would conflict: open a terminal and run "nvm install lts" then "nvm use lts".'
      : !winget.available
        ? winget.note
        : null
    let confirmToken: string | null = null
    if (!unavailableReason) {
      confirmToken = randomBytes(18).toString('base64url')
      tokens.set(confirmToken, { key: c.key, actorId: actor.id, expires: Date.now() + TOKEN_LIFETIME_MS })
    }
    install = { packageId: INSTALLS[fix.install], command: installCommandLine(fix.install), unavailableReason, confirmToken }
  }
  if (r.status !== 'ok') {
    steps.push(install && !install.unavailableReason ? `Either use "Install for me" below, or download it from the official page.` : 'Download it from the official page.')
    steps.push(AFTER_INSTALL)
  }
  return { ok: true, plan: { key: c.key, label: c.label, status: r.status, problem: problemText(r), steps, downloadUrl: fix.url, install } }
}

function audit(actor: Actor, action: string, key: string, details: Record<string, unknown>): Promise<unknown> {
  return getPrisma().auditLog.create({ data: { actorId: actor.id, action, targetType: 'Runtime', targetId: key, details: details as never } })
}

// winget result codes (shown unsigned on Windows): nothing newer to install / already installed.
const ALREADY_INSTALLED = [0x8a15002b, 0x8a150061]

function finishMessage(label: string, res: InstallResult): { ok: boolean; message: string } {
  const code = res.exitCode === null ? null : res.exitCode >>> 0
  if (res.ok) return { ok: true, message: `${label} was installed. ${AFTER_INSTALL}` }
  if ((code !== null && ALREADY_INSTALLED.includes(code)) || /already installed|No newer package versions/i.test(res.outputTail)) {
    return { ok: true, message: `winget reports ${label} is already installed and up to date. ${AFTER_INSTALL}` }
  }
  if (/cancel|declined|1223/i.test(res.outputTail)) {
    return { ok: false, message: `The installation was cancelled (for example the Windows permission prompt was declined). Nothing was changed by DDCC.` }
  }
  return { ok: false, message: `The installation did not finish: ${res.error ?? 'unknown error'} See the details below, or install it from the official page.` }
}

/**
 * Starts an install the administrator confirmed. The backend requires a fresh one-time code from
 * getFixPlan (for the same tool and the same administrator) plus licence acceptance, so nothing is
 * installed without an explicit "yes", whatever the interface sends. One install at a time.
 */
export async function startInstall(actor: Actor, req: Partial<InstallRequest> | undefined): Promise<StartInstallResult> {
  const key = String(req?.key ?? '')
  const token = String(req?.confirmToken ?? '')
  const grant = tokens.get(token)
  if (!grant || grant.key !== key || grant.actorId !== actor.id) return { ok: false, error: 'Please open "How to fix" again and confirm: the confirmation is missing or not for this tool.' }
  if (grant.expires < Date.now()) {
    tokens.delete(token)
    return { ok: false, error: 'The confirmation expired (5 minutes). Open "How to fix" again.' }
  }
  if (req?.acceptLicence !== true) return { ok: false, error: 'Tick the box to accept the package licence first.' }
  if (jobs.some((j) => j.state === 'running')) return { ok: false, error: 'Another installation is still running. Wait for it to finish.' }
  const c = ALL_CHECKS().find((x) => x.key === key)
  const installId = FIXES[key]?.install
  if (!c || !installId) return { ok: false, error: 'DDCC does not install this tool automatically.' }
  if (setupRuns[0]?.state === 'running') return { ok: false, error: 'The one-click setup is still installing programs. Wait for it to finish.' }
  tokens.delete(token)
  const { job } = await launchJob(actor, c, installId)
  return { ok: true, job: { ...job } }
}

/** Starts one winget install and records it; `done` settles when it has finished (never rejects). */
async function launchJob(actor: Actor, c: Check, installId: AllowedInstall): Promise<{ job: InstallJob; done: Promise<void> }> {
  const key = c.key
  const job: InstallJob = {
    id: randomBytes(8).toString('hex'),
    key,
    label: c.label,
    packageId: INSTALLS[installId],
    state: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    message: `Installing ${c.label} with winget. A Windows permission prompt may appear; this can take several minutes.`,
    outputTail: ''
  }
  jobs.unshift(job)
  jobs.splice(10)
  await audit(actor, 'runtime.installStarted', key, { packageId: job.packageId, command: installCommandLine(installId) })

  const done = (hooks.runInstall ?? runInstall)(installId)
    .catch((e: unknown): InstallResult => ({ ok: false, exitCode: null, outputTail: '', error: e instanceof Error ? e.message : String(e) }))
    .then(async (res) => {
      const result = finishMessage(c.label, res)
      // Windows keeps the new program folder in its saved search path: read it so the program is found now.
      if (result.ok) await refreshPath().catch(() => undefined)
      const nowFound = result.ok ? (await check(c)).status === 'ok' : false
      const message = result.ok && nowFound ? `${c.label} was installed and is ready to use.` : result.message
      // Record first, then show as finished, so a finished job always has its audit entry.
      await audit(actor, 'runtime.installFinished', key, { packageId: job.packageId, ok: result.ok, exitCode: res.exitCode }).catch(() => undefined)
      Object.assign(job, { state: result.ok ? 'succeeded' : 'failed', finishedAt: new Date().toISOString(), message, outputTail: res.outputTail })
    })
  return { job, done }
}

// ── Program search path ──────────────────────────────────────────────────────

/** Expands %NAME% with this program's environment (REG_EXPAND_SZ values). */
function expandEnv(s: string): string {
  return s.replace(/%([^%]+)%/g, (m, name: string) => {
    const k = Object.keys(process.env).find((x) => x.toLowerCase() === name.toLowerCase())
    return k ? (process.env[k] ?? m) : m
  })
}

function regValue(output: string): string | null {
  const m = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(output)
  return m ? m[1]!.trim() : null
}

/** Current PATH first (unchanged), then folders from Windows' saved machine and user path that are new. */
export function mergePath(current: string, machine: string | null, user: string | null): string {
  const norm = (d: string): string => d.trim().replace(/^"|"$/g, '').replace(/[\\/]+$/, '').toLowerCase()
  const out = current.split(delimiter).filter(Boolean)
  const seen = new Set(out.map(norm))
  for (const d of [...(machine ?? '').split(delimiter), ...(user ?? '').split(delimiter)].map((x) => expandEnv(x.trim())).filter(Boolean)) {
    if (!seen.has(norm(d))) {
      seen.add(norm(d))
      out.push(d)
    }
  }
  return out.join(delimiter)
}

/**
 * Mac / Linux: an app started from the Finder or a desktop menu gets a short PATH, so programs installed with
 * Homebrew, Volta, pnpm, Cargo etc. would not be found. These are the usual folders; only existing ones are added.
 */
function unixProgramFolders(): { machine: string; user: string } {
  const home = homedir()
  const machine = ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/local/sbin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/snap/bin']
  const user = ['.local/bin', '.volta/bin', '.bun/bin', '.cargo/bin', '.dotnet/tools', 'Library/pnpm', '.local/share/pnpm', '.npm-global/bin'].map((d) => join(home, d))
  const keep = (l: string[]): string => l.filter((d) => existsSync(d)).join(delimiter)
  return { machine: keep(machine), user: keep(user) }
}

/** Adds program folders that installers saved (Windows registry; usual folders on Mac / Linux) to DDCC's own PATH (nothing is removed). */
export async function refreshPath(): Promise<{ added: number }> {
  const saved = hooks.savedPath
    ? hooks.savedPath()
    : process.platform === 'win32'
      ? { machine: regValue((await runAllowed('reg.pathMachine')).output), user: regValue((await runAllowed('reg.pathUser')).output) }
      : unixProgramFolders()
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const before = process.env[key] ?? ''
  const next = mergePath(before, saved.machine, saved.user)
  process.env[key] = next
  return { added: next.split(delimiter).length - before.split(delimiter).filter(Boolean).length }
}

// ── One-click setup ──────────────────────────────────────────────────────────

const setupTokens = new Map<string, { actorId: string; keys: string[]; expires: number }>()
const setupRuns: SetupRun[] = []

/**
 * What the one-click setup would install: needed programs (ticked) and optional ones that are missing or
 * broken (not ticked). Node.js and npm are one install. Changes nothing.
 */
export async function setupPlan(actor: Actor): Promise<SetupPlan> {
  const [runtimes, winget] = await Promise.all([Promise.all(CHECKS.map(check)), detectWinget()])
  const items: SetupItem[] = []
  const manual: SetupPlan['manual'] = []
  const commands: Record<string, string> = {}
  for (const r of runtimes) {
    if (r.status === 'ok') continue
    const fix = FIXES[r.key]
    const nodeViaNvm = (r.key === 'node' || r.key === 'npm') && usesNvm(r.path ?? process.env['NVM_SYMLINK'] ?? null)
    const why = !fix?.install ? (fix?.extra[0] ?? 'Install it from its download page.') : nodeViaNvm ? 'Node.js here is managed by nvm: run "nvm install lts" then "nvm use lts".' : !winget.available ? winget.note : null
    if (why) {
      // Optional tools nobody asked for are not listed as "to do by hand".
      if (r.required) manual.push({ key: r.key, label: r.label, why })
      continue
    }
    const install = fix!.install!
    const existing = items.find((i) => FIXES[i.key]?.install === install)
    if (existing) {
      existing.required ||= r.required
      if (!existing.label.includes(r.label)) existing.label = `${existing.label} (with ${r.label})`
      continue
    }
    items.push({ key: r.key, label: r.label, packageId: INSTALLS[install], required: r.required, problem: problemText(r) })
    commands[r.key] = installCommandLine(install)
  }
  items.sort((a, b) => Number(b.required) - Number(a.required))
  let confirmToken: string | null = null
  if (items.length) {
    confirmToken = randomBytes(18).toString('base64url')
    setupTokens.set(confirmToken, { actorId: actor.id, keys: items.map((i) => i.key), expires: Date.now() + TOKEN_LIFETIME_MS })
  }
  return { items, manual, confirmToken, commands, autoAllowed: process.env['DDCC_SMOKE_TEST'] !== '1' }
}

/**
 * Installs the chosen programs one after another after ONE confirmation (fresh one-time code from setupPlan,
 * same administrator, only programs that plan offered, licence accepted).
 */
export async function startSetup(actor: Actor, req: Partial<SetupRequest> | undefined): Promise<StartSetupResult> {
  const token = String(req?.confirmToken ?? '')
  const grant = setupTokens.get(token)
  if (!grant || grant.actorId !== actor.id) return { ok: false, error: 'Open the setup again and confirm: the confirmation is missing or not yours.' }
  if (grant.expires < Date.now()) {
    setupTokens.delete(token)
    return { ok: false, error: 'The confirmation expired (5 minutes). Open the setup again.' }
  }
  const keys = Array.isArray(req?.keys) ? [...new Set(req.keys.map(String))] : []
  if (!keys.length) return { ok: false, error: 'Tick at least one program to install.' }
  if (keys.some((k) => !grant.keys.includes(k))) return { ok: false, error: 'That program was not in the setup you confirmed. Open the setup again.' }
  if (req?.acceptLicence !== true) return { ok: false, error: 'Tick the box to accept the package licences first.' }
  if (jobs.some((j) => j.state === 'running') || setupRuns[0]?.state === 'running') return { ok: false, error: 'An installation is still running. Wait for it to finish.' }
  setupTokens.delete(token)
  // Keep the plan's order (needed programs first).
  const ordered = grant.keys.filter((k) => keys.includes(k))
  const checks = ordered.map((k) => CHECKS.find((c) => c.key === k)!)
  const run: SetupRun = {
    id: randomBytes(8).toString('hex'),
    state: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    steps: checks.map((c) => ({ key: c.key, label: c.label, state: 'waiting', message: '' })),
    message: `Installing ${checks.length} program(s), one after another. Windows may ask for permission for each.`
  }
  setupRuns.unshift(run)
  setupRuns.splice(5)
  await audit(actor, 'runtime.setupStarted', 'setup', { programs: ordered })
  void (async () => {
    for (let i = 0; i < checks.length; i++) {
      const c = checks[i]!
      const step = run.steps[i]!
      step.state = 'running'
      step.message = 'Installing…'
      const { job, done } = await launchJob(actor, c, FIXES[c.key]!.install!)
      await done
      step.state = job.state === 'succeeded' ? 'succeeded' : 'failed'
      step.message = job.message
    }
    const ok = run.steps.filter((s) => s.state === 'succeeded').length
    const failed = run.steps.length - ok
    await audit(actor, 'runtime.setupFinished', 'setup', { installed: ok, failed }).catch(() => undefined)
    Object.assign(run, {
      state: 'finished',
      finishedAt: new Date().toISOString(),
      message: failed ? `${ok} of ${run.steps.length} installed. ${failed} did not install: see each line.` : `All ${ok} program(s) installed.`
    })
  })()
  return { ok: true, run: { ...run, steps: run.steps.map((s) => ({ ...s })) } }
}

export function setupStatus(): SetupRun | null {
  const r = setupRuns[0]
  return r ? { ...r, steps: r.steps.map((s) => ({ ...s })) } : null
}

export function resetSetupForTest(): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Only available in the smoke test.')
  setupRuns.length = 0
  setupTokens.clear()
}

export function listInstallJobs(): InstallJob[] {
  return jobs.map((j) => ({ ...j }))
}

/** Opens the official page for a tool in the browser. The address comes from the fixed table only. */
export async function openDownloadPage(req: { key?: unknown } | undefined): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const fix = typeof req?.key === 'string' && Object.hasOwn(FIXES, req.key) ? FIXES[req.key] : undefined
  if (!fix) return { ok: false, error: 'Unknown runtime.' }
  await (hooks.openUrl ?? ((u: string) => shell.openExternal(u)))(fix.url)
  return { ok: true, url: fix.url }
}

// ── Who may install programs (the Owner's switch) ────────────────────────────

const USER_INSTALL_KEY = 'runtimes.usersMayInstall'
const isAdminRole = (role: string): boolean => role === 'OWNER' || role === 'ADMIN'

/** Whether the Owner allowed normal users to install the programs DDCC needs on this computer (off unless switched on). */
export async function userInstallPolicy(): Promise<{ usersMayInstall: boolean }> {
  const s = await getPrisma().setting.findUnique({ where: { key: USER_INSTALL_KEY } })
  return { usersMayInstall: s?.value === true }
}

/** Only the Owner changes the switch. */
export async function setUserInstallPolicy(actor: Actor, req: { allow?: unknown } | undefined): Promise<{ ok: true; usersMayInstall: boolean } | { ok: false; error: string }> {
  if (actor.role !== 'OWNER') return { ok: false, error: 'Only the Owner can change who may install programs on this computer.' }
  const allow = req?.allow === true
  const prisma = getPrisma()
  await prisma.setting.upsert({ where: { key: USER_INSTALL_KEY }, create: { key: USER_INSTALL_KEY, value: allow }, update: { value: allow } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'runtimes.userInstallPolicy', details: { usersMayInstall: allow } } })
  return { ok: true, usersMayInstall: allow }
}

/**
 * Administrators may always install; a normal user only when the Owner switched it on. Checked here, in the
 * backend, for every install-related request. Installs still come only from DDCC's fixed list and still need
 * the person's own confirmation and licence acceptance.
 */
export async function assertMayInstall(actor: Actor): Promise<void> {
  if (isAdminRole(actor.role)) return
  if ((await userInstallPolicy()).usersMayInstall) return
  throw new Error('Only administrators can install programs on this computer. The Owner can allow users in System › “Let users install”.')
}
