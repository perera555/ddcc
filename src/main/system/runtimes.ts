import type { RuntimeInfo, RuntimeReport } from '../../shared/runtimes'
import { runAllowed, type AllowedCommand } from '../core/safe-exec'
import { getDbStatus } from '../database/postgres-manager'

/** Tools DDCC looks for. Each is checked with a fixed "version" command from the allowlist. */
const CHECKS: Array<{ key: string; label: string; purpose: string; commands: AllowedCommand[] }> = [
  { key: 'node', label: 'Node.js', purpose: 'Runs JavaScript / TypeScript projects (React, Next.js, Express…)', commands: ['node.version'] },
  { key: 'npm', label: 'npm', purpose: 'Installs packages for Node.js projects', commands: ['npm.version'] },
  { key: 'pnpm', label: 'pnpm', purpose: 'Alternative package manager used by some projects', commands: ['pnpm.version'] },
  { key: 'yarn', label: 'Yarn', purpose: 'Alternative package manager used by some projects', commands: ['yarn.version'] },
  { key: 'git', label: 'Git', purpose: 'Version control: clone, pull, commit, push', commands: ['git.version'] },
  { key: 'python', label: 'Python', purpose: 'Runs Python projects and tools', commands: ['python.version', 'py.version'] },
  { key: 'php', label: 'PHP', purpose: 'Runs PHP websites', commands: ['php.version'] },
  { key: 'java', label: 'Java', purpose: 'Runs Java projects; needed for Android builds', commands: ['java.version'] },
  { key: 'dotnet', label: '.NET SDK', purpose: 'Builds C# / .NET projects', commands: ['dotnet.version'] },
  { key: 'docker', label: 'Docker', purpose: 'Optional: runs projects in containers', commands: ['docker.version'] }
]

/** Pulls the first version-looking number out of a tool's output, e.g. "git version 2.47.1.windows.1" → "2.47.1". */
export function parseVersion(output: string): string | null {
  return /(\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1] ?? null
}

/** Plain-language reason for known failures; otherwise the tool's own first line. */
export function explain(output: string): string | null {
  if (/No \.NET SDKs were found|intended to execute a \.NET application/i.test(output)) {
    return 'Only the .NET runtime is installed, not the SDK. The SDK is needed to build .NET projects.'
  }
  const first = output.split(/\r?\n/).find((l) => l.trim())?.trim()
  return first ? `"${first.slice(0, 160)}"` : null
}

async function check(c: (typeof CHECKS)[number]): Promise<RuntimeInfo> {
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
    if (r.ok && version) return { key: c.key, label: c.label, purpose: c.purpose, found: true, version, path: r.path, note: null }
    failed ??= { path: r.path, error: explain(r.output) ?? r.error ?? 'No version reported.' }
  }
  if (failed) {
    return { key: c.key, label: c.label, purpose: c.purpose, found: false, version: null, path: failed.path, note: `Found, but not usable: ${failed.error}` }
  }
  return {
    key: c.key,
    label: c.label,
    purpose: c.purpose,
    found: false,
    version: null,
    path: null,
    note: storeStub ? 'Only the Microsoft Store shortcut is present, not a real installation.' : 'Not installed (or not on PATH).'
  }
}

/** Read-only scan. Runs the checks in parallel; each has its own time limit. */
export async function detectRuntimes(): Promise<RuntimeReport> {
  const db = getDbStatus()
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
    runtimes: await Promise.all(CHECKS.map(check))
  }
}
