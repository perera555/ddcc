import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { CodeSeverity } from '../../shared/projects'

/**
 * Code checks for imported projects (Phase 4 step 5). Read-only: files are read, never changed or run.
 * Each check is a plain rule on the files; some come with a fix: the full new content of ONE file,
 * which is only written after an administrator has seen the change and approved it.
 * Secrets and package vulnerabilities are the Security centre's job and are not repeated here.
 */

export interface CheckApp {
  id: string
  name: string
  path: string
  port: number | null
}

export interface FoundProblem {
  check: string
  severity: CodeSeverity
  appId: string
  appName: string
  title: string
  detail: string
  /** Absolute path of the file the problem is in (null for none). */
  path: string | null
  line: number | null
  fix: { path: string; before: string | null; after: string; summary: string } | null
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'out', 'vendor', 'venv', '.venv', '__pycache__', 'coverage', 'target', '.turbo', '.cache', '.svelte-kit', 'bower_components'])
const TEXT_EXT = /\.(m?[jt]sx?|cjs|cts|json|css|scss|sass|less|html?|vue|svelte|astro|php|py|rb|go|rs|java|kt|cs|md|ya?ml|toml|prisma|sql|graphql|gql|xml|ini|sh|ps1)$/i
const MAX_FILES = 4000
const MAX_FILE_BYTES = 1024 * 1024

function read(path: string): string | null {
  try {
    if (statSync(path).size > MAX_FILE_BYTES) return null
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Source files of an app (dependency and build folders skipped). */
function walk(root: string, out: string[]): void {
  const stack = [root]
  while (stack.length && out.length < MAX_FILES) {
    const dir = stack.pop()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(join(dir, e.name))
      } else if (TEXT_EXT.test(e.name) && out.length < MAX_FILES) out.push(join(dir, e.name))
    }
  }
}

const eol = (s: string): string => (s.includes('\r\n') ? '\r\n' : '\n')
const lineOf = (s: string, index: number): number => s.slice(0, index).split('\n').length

function jsonErrorLine(text: string, err: unknown): number | null {
  const m = /line (\d+)/i.exec(String((err as Error).message)) ?? null
  if (m) return Number(m[1])
  const pos = /position (\d+)/i.exec(String((err as Error).message))
  return pos ? lineOf(text, Number(pos[1])) : null
}

/** A small .gitignore matcher: enough to tell whether a top-level name is covered. */
export function gitIgnores(lines: string[], name: string, isDir: boolean): boolean {
  let ignored = false
  for (const raw of lines) {
    let l = raw.trim()
    if (!l || l.startsWith('#')) continue
    const negate = l.startsWith('!')
    if (negate) l = l.slice(1)
    const dirOnly = l.endsWith('/')
    l = l.replace(/^\/+/, '').replace(/\/+$/, '').replace(/^\*\*\//, '')
    if (!l || l.includes('/')) continue
    if (dirOnly && !isDir) continue
    const re = new RegExp(`^${l.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`)
    if (re.test(name)) ignored = !negate
  }
  return ignored
}

const ENV_FILE = /^\.env(\..+)?$/
const ENV_TEMPLATE = /\.(example|sample|template|dist|defaults)$/i

/** The folder whose .gitignore applies: the nearest one up to `stop` with .git, else `fallback`. */
function gitRoot(from: string, stop: string, fallback: string): string {
  let dir = resolve(from)
  const top = resolve(stop)
  for (let i = 0; i < 30; i++) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dir.toLowerCase() === top.toLowerCase()) break
    const up = dirname(dir)
    if (up === dir || !(up + sep).toLowerCase().startsWith(top.toLowerCase() + sep) && up.toLowerCase() !== top.toLowerCase()) break
    dir = up
  }
  return fallback
}

export function checkProject(apps: CheckApp[], rootPath: string | null): { problems: FoundProblem[]; filesRead: number } {
  const problems: FoundProblem[] = []
  const seenFiles = new Set<string>()
  const gitignoreDone = new Set<string>()
  let filesRead = 0

  for (const app of apps) {
    if (!existsSync(app.path)) continue
    const base = { appId: app.id, appName: app.name }

    // 1. Unfinished Git merges.
    const files: string[] = []
    walk(app.path, files)
    for (const f of files) {
      const key = f.toLowerCase()
      if (seenFiles.has(key)) continue
      seenFiles.add(key)
      const text = read(f)
      filesRead++
      if (text === null) continue
      const m = /^<{7} .*$/m.exec(text)
      if (m && /^={7}\s*$/m.test(text) && /^>{7}( .*)?$/m.test(text)) {
        problems.push({
          ...base,
          check: 'merge-conflict',
          severity: 'error',
          title: 'Unfinished Git merge',
          detail: 'This file still contains Git conflict markers (<<<<<<<, =======, >>>>>>>), so it will not build or run. Open it, keep the right version of each part and remove the markers. DDCC cannot choose for you.',
          path: f,
          line: lineOf(text, m.index),
          fix: null
        })
      }
    }

    // 2. Broken JSON in the app's own settings files.
    let pkg: Record<string, any> | null = null
    let pkgText: string | null = null
    for (const name of ['package.json', 'composer.json', 'app.json', 'vercel.json', 'firebase.json']) {
      const f = join(app.path, name)
      const text = existsSync(f) ? read(f) : null
      if (text === null) continue
      try {
        const parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
        if (name === 'package.json') {
          pkg = parsed
          pkgText = text
        }
      } catch (err) {
        problems.push({ ...base, check: 'json-syntax', severity: 'error', title: `${name} is not valid JSON`, detail: `${String((err as Error).message).slice(0, 200)}. Tools that read this file will fail until it is fixed.`, path: f, line: jsonErrorLine(text, err), fix: null })
      }
    }

    if (pkg && pkgText !== null) {
      const pkgPath = join(app.path, 'package.json')
      // 3. Scripts that start a file that is not there.
      const scripts = (pkg['scripts'] ?? {}) as Record<string, unknown>
      for (const [name, cmd] of Object.entries(scripts)) {
        if (typeof cmd !== 'string') continue
        const m = /\b(?:node|nodemon|ts-node|tsx|bun)\s+(?:--?[\w-]+(?:=\S+)?\s+)*([\w./\\-]+\.(?:m?[jt]s|c[jt]s))(?=\s|$|&|;|\|)/.exec(cmd)
        if (m && !existsSync(join(app.path, m[1]!))) {
          problems.push({ ...base, check: 'missing-script-file', severity: 'warning', title: `Script "${name}" starts a file that does not exist`, detail: `"${cmd}" runs ${m[1]}, which is not in the app folder. If it is created by a build step, run that first; otherwise correct the script.`, path: pkgPath, line: lineOf(pkgText, pkgText.indexOf(`"${name}"`)), fix: null })
        }
      }
      if (typeof pkg['main'] === 'string' && pkg['main'] && !existsSync(join(app.path, pkg['main'])) && !/^(dist|build|out|lib)\//.test(pkg['main'].replace(/^\.\//, ''))) {
        problems.push({ ...base, check: 'missing-main', severity: 'warning', title: '"main" points to a file that does not exist', detail: `package.json says the app starts at ${pkg['main']}, but that file is not there.`, path: pkgPath, line: lineOf(pkgText, pkgText.indexOf('"main"')), fix: null })
      }

      // 4. The same package in dependencies and devDependencies.
      const deps = (pkg['dependencies'] ?? {}) as Record<string, string>
      const dev = (pkg['devDependencies'] ?? {}) as Record<string, string>
      const both = Object.keys(dev).filter((k) => k in deps)
      if (both.length && typeof dev === 'object') {
        const nl = eol(pkgText)
        const indent = /^[ \t]+(?=")/m.exec(pkgText)?.[0] ?? '  '
        const copy = JSON.parse(pkgText.replace(/^\uFEFF/, '')) as Record<string, any>
        for (const k of both) delete copy['devDependencies'][k]
        const after = (pkgText.startsWith('\uFEFF') ? '\uFEFF' : '') + JSON.stringify(copy, null, indent).replace(/\n/g, nl) + (/\r?\n$/.test(pkgText) ? nl : '')
        problems.push({
          ...base,
          check: 'dependency-twice',
          severity: 'warning',
          title: `${both.length} package(s) listed in both dependencies and devDependencies`,
          detail: `${both.map((k) => `${k} (${deps[k]} / ${dev[k]})`).join(', ')}. Installs then depend on which list wins. The fix keeps them in dependencies (needed when the app runs) and removes them from devDependencies.`,
          path: pkgPath,
          line: lineOf(pkgText, pkgText.indexOf('"devDependencies"')),
          fix: { path: pkgPath, before: pkgText, after, summary: `Remove ${both.join(', ')} from devDependencies in package.json` }
        })
      }

      // 5. No lock file: every install can bring different versions.
      const hasDeps = Object.keys(deps).length + Object.keys(dev).length > 0
      const locks = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock', 'npm-shrinkwrap.json']
      const lockHere = locks.some((l) => existsSync(join(app.path, l)) || (rootPath && existsSync(join(rootPath, l))))
      if (hasDeps && !lockHere) {
        problems.push({ ...base, check: 'no-lockfile', severity: 'info', title: 'No lock file', detail: 'Without package-lock.json (or yarn/pnpm/bun lock) each install may bring different versions, so a build can break without any change in the code. Create one by installing the packages once and commit it.', path: pkgPath, line: null, fix: null })
      }
    }

    // 6. Database address with password written into schema.prisma.
    for (const rel of ['prisma/schema.prisma', 'schema.prisma']) {
      const f = join(app.path, ...rel.split('/'))
      const text = existsSync(f) ? read(f) : null
      if (text === null) continue
      const block = /datasource\s+\w+\s*\{[^}]*\}/.exec(text)
      const url = block ? /(\burl\s*=\s*)("([^"\\]|\\.)*")/.exec(block[0]) : null
      if (block && url) {
        const literal = url[2]!
        const secret = /:\/\/[^/\s"]*:[^@\s"]*@/.test(literal)
        const at = block.index + url.index + url[1]!.length
        problems.push({
          ...base,
          check: 'prisma-url-in-code',
          severity: secret ? 'error' : 'warning',
          title: secret ? 'Database password written in schema.prisma' : 'Database address written in schema.prisma',
          detail: `The datasource url is written in the file${secret ? ', including a password,' : ''} so it ends up in Git and cannot differ per computer. The fix reads it from the DATABASE_URL setting instead: put DATABASE_URL in the app's .env file (DDCC never opens .env files).${secret ? ' Change that database password, because it has been in the code.' : ''}`,
          path: f,
          line: lineOf(text, at),
          fix: { path: f, before: text, after: text.slice(0, at) + 'env("DATABASE_URL")' + text.slice(at + literal.length), summary: 'Read the database address from DATABASE_URL in schema.prisma' }
        })
      }
    }

    // 7. Secret settings files or installed packages not ignored by Git.
    const ignoreDir = gitRoot(app.path, rootPath ?? app.path, rootPath ?? app.path)
    const giPath = join(ignoreDir, '.gitignore')
    const giKey = giPath.toLowerCase()
    if (!gitignoreDone.has(giKey)) {
      const giText = existsSync(giPath) ? read(giPath) : null
      const lines = (giText ?? '').split(/\r?\n/)
      // Lines in the app's own .gitignore count too.
      const appGi = resolve(app.path) !== resolve(ignoreDir) && existsSync(join(app.path, '.gitignore')) ? (read(join(app.path, '.gitignore')) ?? '').split(/\r?\n/) : []
      const covered = (name: string, dir: boolean): boolean => gitIgnores([...lines, ...appGi], name, dir)
      const envFiles = new Set<string>()
      for (const dir of new Set([ignoreDir, app.path])) {
        try {
          for (const n of readdirSync(dir)) if (ENV_FILE.test(n) && !ENV_TEMPLATE.test(n)) envFiles.add(n)
        } catch {
          // Unreadable folder: nothing to report.
        }
      }
      const envOpen = [...envFiles].filter((n) => !covered(n, false))
      const modulesOpen = existsSync(join(app.path, 'node_modules')) && !covered('node_modules', true)
      if (envOpen.length || modulesOpen) {
        gitignoreDone.add(giKey)
        const add: string[] = []
        if (envOpen.length) add.push('.env', '.env.*', '!.env.example')
        if (modulesOpen) add.push('node_modules/')
        const nl = giText ? eol(giText) : '\n'
        const before = giText ?? ''
        const after = before + (before && !/\n$/.test(before) ? nl : '') + (before ? nl : '') + `# Added by DDCC: keep secrets and installed packages out of Git${nl}` + add.join(nl) + nl
        const what = [envOpen.length ? `secret settings files (${envOpen.join(', ')})` : '', modulesOpen ? 'the installed packages folder (node_modules)' : ''].filter(Boolean).join(' and ')
        problems.push({
          ...base,
          check: 'gitignore',
          severity: envOpen.length ? 'warning' : 'info',
          title: envOpen.length ? 'Secret settings files are not ignored by Git' : 'node_modules is not ignored by Git',
          detail: `${what[0]!.toUpperCase()}${what.slice(1)} could be committed and pushed${envOpen.length ? ', publishing passwords and keys' : ''}. The fix adds ${add.join(', ')} to ${giText === null ? 'a new .gitignore' : '.gitignore'}.${envOpen.length ? ' If such a file was already committed, also remove it from Git and change the secrets in it.' : ''}`,
          path: giPath,
          line: null,
          fix: { path: giPath, before: giText, after, summary: `${giText === null ? 'Create .gitignore with' : 'Add to .gitignore:'} ${add.join(' ')}` }
        })
      }
    }
  }

  // 8. Two apps of the project on the same port.
  for (const app of apps) {
    const other = apps.find((x) => x !== app && x.port !== null && x.port === app.port && apps.indexOf(x) < apps.indexOf(app))
    if (other) {
      problems.push({ appId: app.id, appName: app.name, check: 'port-clash', severity: 'warning', title: `Same port as ${other.name} (${app.port})`, detail: 'Both apps cannot run at the same time. Change the port of one of them in Details and in its own settings.', path: null, line: null, fix: null })
    }
  }

  const rank: Record<CodeSeverity, number> = { error: 0, warning: 1, info: 2 }
  problems.sort((a, b) => rank[a.severity] - rank[b.severity])
  return { problems, filesRead }
}

export const relativeTo = (app: string, path: string): string => relative(app, path).split(sep).join('/') || '.'
