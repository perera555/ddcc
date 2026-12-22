import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, parse, resolve } from 'node:path'
import { suggestDbName } from '../../shared/project-databases'
import type { AppRoleKey, DatabasePlan, DetectedApp, ProjectAnalysis, ProjectDetails, ScanResult, ScriptInfo } from '../../shared/projects'

/**
 * Read-only project analysis. Rules:
 *  - only lists folders and reads known manifest files (size-capped); never writes anything;
 *  - never opens .env files (only their names are reported); from .env.example only variable NAMES;
 *  - never runs a project script or program;
 *  - does not follow links, skips dependency and build folders, stops at a file and time limit.
 */

export const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.output', '.turbo', '.cache',
  'coverage', 'vendor', 'venv', '.venv', 'env', '__pycache__', '.pytest_cache', '.mypy_cache', 'target', 'bin', 'obj', '.gradle',
  '.idea', '.vs', 'Pods', '.expo', '.parcel-cache', 'tmp', 'temp', 'logs'
])
const MAX_FILES = 20000
const MAX_MS = 20000
const MAX_MANIFEST_BYTES = 1024 * 1024
const APP_DEPTH = 3

type Deps = Record<string, string>

async function readText(path: string, max = MAX_MANIFEST_BYTES): Promise<string | null> {
  try {
    const s = await stat(path)
    if (!s.isFile() || s.size > max) return null
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

async function readJson(path: string): Promise<any | null> {
  const t = await readText(path)
  if (t === null) return null
  try {
    return JSON.parse(t.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

/** Removes user names, passwords and tokens from a repository address. */
export function cleanRepoUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null
  let u = url.trim().replace(/^git\+/, '')
  u = u.replace(/^(https?:\/\/)[^@/]+@/i, '$1')
  if (/^github:/.test(u)) u = `https://github.com/${u.slice(7)}`
  else if (/^[\w.-]+\/[\w.-]+$/.test(u)) u = `https://github.com/${u}`
  return u.slice(0, 300) || null
}

function str(v: unknown, max = 300): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
}

function personName(v: unknown): string | null {
  if (typeof v === 'string') return str(v.replace(/\s*<[^>]*>/, '').replace(/\s*\([^)]*\)/, ''))
  if (v && typeof v === 'object' && 'name' in v) return str((v as { name: unknown }).name)
  return null
}

/** Folder name → role guess. */
function roleFromName(name: string): AppRoleKey | null {
  const n = name.toLowerCase()
  if (/admin|dashboard|backoffice|back-office|cms/.test(n)) return 'ADMIN'
  if (/^api$|-api$|^api-|api$/.test(n)) return 'API'
  if (/server|backend|back-end/.test(n)) return 'BACKEND'
  if (/worker|jobs?$|queue|cron/.test(n)) return 'WORKER'
  if (/shared|common|^lib$|libs|utils|core|types|ui-kit|config/.test(n)) return 'SHARED'
  if (/web|client|frontend|front-end|site|app|mobile|portal|store|shop/.test(n)) return 'USER'
  return null
}

const API_FRAMEWORKS = new Set(['express', 'nestjs', 'fastify', 'koa', 'hono', 'flask', 'fastapi'])
const BACKEND_FRAMEWORKS = new Set(['spring', 'aspnet', 'dotnet', 'maven', 'gradle', 'python', 'node'])
// Full websites (pages and server together): laravel, symfony, django, php, static and the front-end frameworks.

function nodeFramework(deps: Deps): { key: string; name: string } {
  const has = (d: string): boolean => Object.hasOwn(deps, d)
  const hasPrefix = (p: string): boolean => Object.keys(deps).some((d) => d.startsWith(p))
  if (has('next')) return { key: 'nextjs', name: 'Next.js' }
  if (has('nuxt')) return { key: 'nuxt', name: 'Nuxt' }
  if (hasPrefix('@remix-run/')) return { key: 'remix', name: 'Remix' }
  if (has('@sveltejs/kit')) return { key: 'sveltekit', name: 'SvelteKit' }
  if (has('astro')) return { key: 'astro', name: 'Astro' }
  if (has('@angular/core')) return { key: 'angular', name: 'Angular' }
  if (has('electron')) return { key: 'electron', name: 'Electron' }
  if (has('expo') || has('react-native')) return { key: 'react-native', name: 'React Native' }
  if (has('@nestjs/core')) return { key: 'nestjs', name: 'NestJS' }
  if (has('vite') && has('react')) return { key: 'vite-react', name: 'React (Vite)' }
  if (has('vite') && has('vue')) return { key: 'vite-vue', name: 'Vue (Vite)' }
  if (has('vite') && has('svelte')) return { key: 'vite-svelte', name: 'Svelte (Vite)' }
  if (has('react-scripts')) return { key: 'cra', name: 'React (Create React App)' }
  if (has('express')) return { key: 'express', name: 'Express' }
  if (has('fastify')) return { key: 'fastify', name: 'Fastify' }
  if (has('koa')) return { key: 'koa', name: 'Koa' }
  if (has('hono')) return { key: 'hono', name: 'Hono' }
  if (has('vue')) return { key: 'vue', name: 'Vue' }
  if (has('react')) return { key: 'react', name: 'React' }
  if (has('vite')) return { key: 'vite', name: 'Vite' }
  return { key: 'node', name: 'Node.js' }
}

function nodeDatabases(deps: Deps): string[] {
  const out: string[] = []
  const map: Array<[string, string]> = [
    ['pg', 'PostgreSQL (pg)'], ['postgres', 'PostgreSQL (postgres.js)'], ['@neondatabase/serverless', 'PostgreSQL (Neon)'],
    ['mysql', 'MySQL'], ['mysql2', 'MySQL (mysql2)'], ['mongoose', 'MongoDB (mongoose)'], ['mongodb', 'MongoDB'],
    ['sqlite3', 'SQLite'], ['better-sqlite3', 'SQLite (better-sqlite3)'], ['sequelize', 'Sequelize'], ['typeorm', 'TypeORM'],
    ['drizzle-orm', 'Drizzle ORM'], ['knex', 'Knex'], ['@supabase/supabase-js', 'Supabase'], ['firebase', 'Firebase'], ['redis', 'Redis'], ['ioredis', 'Redis']
  ]
  for (const [dep, label] of map) if (Object.hasOwn(deps, dep)) out.push(label)
  return out
}

function portFrom(text: string): number | null {
  const m = /(?:--port[ =]|(?:^|\s)-p\s+|PORT=|port:\s*)(\d{2,5})\b/.exec(text)
  const n = m ? Number(m[1]) : NaN
  return n >= 1 && n <= 65535 ? n : null
}

function prismaProvider(schema: string): string | null {
  const block = /datasource\s+\w+\s*\{([\s\S]*?)\}/.exec(schema)?.[1] ?? ''
  return /provider\s*=\s*"([^"]+)"/.exec(block)?.[1] ?? null
}

function pythonDeps(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().toLowerCase())
    .filter((l) => l && !l.startsWith('#'))
}

interface FolderFacts {
  dir: string
  relPath: string
  names: Set<string>
}

/** Analyses one folder as an application; null when it holds no known project type. */
async function analyzeApp(f: FolderFacts): Promise<DetectedApp | null> {
  const has = (n: string): boolean => f.names.has(n)
  const name = f.relPath ? basename(f.relPath) : basename(f.dir)
  const notes: string[] = []
  const databases: string[] = []
  let language = 'Unknown'
  let fw: { key: string; name: string } | null = null
  let packageManager: string | null = null
  let scripts: ScriptInfo[] = []
  let installScripts: ScriptInfo[] = []
  let dependenciesInstalled: boolean | null = null
  let startScript: string | null = null
  let buildScript: string | null = null
  let port: number | null = null
  /** Name from a non-npm manifest (composer.json), used when there is no package.json name. */
  let ownName: string | null = null

  const pkg = has('package.json') ? await readJson(join(f.dir, 'package.json')) : null
  const nodeDeps: Deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) }
  if (has('package.json') && !pkg) notes.push('package.json could not be read (invalid JSON or too large).')

  if (has('composer.json') || has('artisan')) {
    const composer = await readJson(join(f.dir, 'composer.json'))
    ownName = str(composer?.name, 80)?.split('/').pop() ?? null
    const req: Deps = { ...(composer?.require ?? {}), ...(composer?.['require-dev'] ?? {}) }
    language = 'PHP'
    fw = has('artisan') || req['laravel/framework'] ? { key: 'laravel', name: 'Laravel' } : Object.keys(req).some((k) => k.startsWith('symfony/')) ? { key: 'symfony', name: 'Symfony' } : { key: 'php', name: 'PHP' }
    packageManager = 'composer'
    dependenciesInstalled = has('vendor')
    if (pkg) notes.push(`Front-end assets use ${pkg.packageManager ? String(pkg.packageManager).split('@')[0] : has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm'} (package.json).`)
    if (fw.key === 'laravel') port = 8000
  } else if (has('manage.py') || has('requirements.txt') || has('pyproject.toml') || has('Pipfile')) {
    const text = [(await readText(join(f.dir, 'requirements.txt'))) ?? '', (await readText(join(f.dir, 'pyproject.toml'))) ?? '', (await readText(join(f.dir, 'Pipfile'))) ?? ''].join('\n')
    const deps = pythonDeps(text)
    const uses = (d: string): boolean => deps.some((l) => l.startsWith(d) || l.includes(`"${d}`) || l.includes(`'${d}`))
    language = 'Python'
    fw = has('manage.py') || uses('django') ? { key: 'django', name: 'Django' } : uses('fastapi') ? { key: 'fastapi', name: 'FastAPI' } : uses('flask') ? { key: 'flask', name: 'Flask' } : { key: 'python', name: 'Python' }
    packageManager = has('poetry.lock') ? 'poetry' : has('uv.lock') ? 'uv' : has('Pipfile') ? 'pipenv' : 'pip'
    dependenciesInstalled = has('venv') || has('.venv')
    if (uses('psycopg') || uses('asyncpg')) databases.push('PostgreSQL (psycopg)')
    if (uses('pymysql') || uses('mysqlclient')) databases.push('MySQL')
    if (uses('pymongo') || uses('motor') || uses('mongoengine')) databases.push('MongoDB')
    if (uses('sqlalchemy')) databases.push('SQLAlchemy')
    if (fw.key === 'django' && !databases.length) databases.push('Django database (SQLite unless configured)')
  } else if (has('pom.xml') || has('build.gradle') || has('build.gradle.kts')) {
    const gradle = (await readText(join(f.dir, has('build.gradle') ? 'build.gradle' : 'build.gradle.kts'))) ?? ''
    const pom = (await readText(join(f.dir, 'pom.xml'))) ?? ''
    language = /kotlin/i.test(gradle) || has('build.gradle.kts') ? 'Kotlin / Java' : 'Java'
    const android = /com\.android|android\s*\{/.test(gradle) || has('AndroidManifest.xml') || (has('gradlew') && has('app') && (has('settings.gradle') || has('settings.gradle.kts')))
    fw = android ? { key: 'android', name: 'Android' } : null
    fw ??=/spring-boot/.test(pom + gradle) ? { key: 'spring', name: 'Spring Boot' } : { key: has('pom.xml') ? 'maven' : 'gradle', name: has('pom.xml') ? 'Java (Maven)' : 'Java (Gradle)' }
    packageManager = has('pom.xml') ? 'maven' : 'gradle'
    if (/postgresql/.test(pom + gradle)) databases.push('PostgreSQL (JDBC)')
    if (/mysql/.test(pom + gradle)) databases.push('MySQL (JDBC)')
  } else if ([...f.names].some((n) => n.endsWith('.csproj') || n.endsWith('.sln'))) {
    const csproj = [...f.names].find((n) => n.endsWith('.csproj'))
    const text = csproj ? ((await readText(join(f.dir, csproj))) ?? '') : ''
    language = 'C#'
    fw = /Microsoft\.NET\.Sdk\.Web/.test(text) ? { key: 'aspnet', name: 'ASP.NET Core' } : { key: 'dotnet', name: '.NET' }
    packageManager = 'dotnet'
    if (/Npgsql/.test(text)) databases.push('PostgreSQL (Npgsql)')
    if (/SqlServer/.test(text)) databases.push('SQL Server')
  } else if (pkg) {
    fw = nodeFramework(nodeDeps)
    language = Object.hasOwn(nodeDeps, 'typescript') || has('tsconfig.json') ? 'TypeScript' : 'JavaScript'
    const pmField = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : null
    packageManager = pmField ?? (has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun' : has('package-lock.json') ? 'npm' : null)
    dependenciesInstalled = has('node_modules')
    databases.push(...nodeDatabases(nodeDeps))
    const raw = pkg.scripts && typeof pkg.scripts === 'object' ? (pkg.scripts as Record<string, unknown>) : {}
    scripts = Object.entries(raw)
      .filter(([, v]) => typeof v === 'string')
      .slice(0, 40)
      .map(([k, v]) => ({ name: k.slice(0, 60), command: String(v).slice(0, 300) }))
    installScripts = scripts.filter((s) => ['preinstall', 'install', 'postinstall', 'prepare'].includes(s.name))
    startScript = raw['dev'] ? 'dev' : raw['start'] ? 'start' : raw['serve'] ? 'serve' : null
    buildScript = raw['build'] ? 'build' : null
    port = portFrom(scripts.find((s) => s.name === startScript)?.command ?? '')
    if (!port) {
      for (const cfg of ['vite.config.ts', 'vite.config.js', 'vite.config.mjs']) {
        if (has(cfg)) port = portFrom((await readText(join(f.dir, cfg), 200_000)) ?? '')
        if (port) break
      }
    }
  } else if (has('index.html')) {
    language = 'HTML'
    fw = { key: 'static', name: 'Static website' }
  }
  if (!fw) return null

  // Prisma: in prisma/schema.prisma (or a custom "prisma.schema" path in package.json).
  const schemaRel = typeof pkg?.prisma?.schema === 'string' ? pkg.prisma.schema : 'prisma/schema.prisma'
  const schema = has('prisma') || pkg?.prisma ? await readText(join(f.dir, schemaRel)) : null
  if (schema !== null) {
    const provider = prismaProvider(schema)
    databases.unshift(`Prisma (${provider ?? 'unknown provider'})`)
  }
  if (databases.some((d) => /MongoDB/.test(d))) notes.push('Uses MongoDB. DDCC manages PostgreSQL databases; this app keeps using its own MongoDB.')
  if (dependenciesInstalled === false) notes.push('Packages are not installed yet (DDCC will ask before installing).')

  const role = roleFromName(name) ?? (API_FRAMEWORKS.has(fw.key) ? 'API' : BACKEND_FRAMEWORKS.has(fw.key) ? 'BACKEND' : ['electron', 'vite'].includes(fw.key) ? 'CUSTOM' : 'USER')
  return {
    relPath: f.relPath,
    name: (str(pkg?.name, 80)?.replace(/^@[^/]+\//, '') ?? ownName ?? name).slice(0, 80),
    role,
    language,
    frameworkKey: fw.key,
    framework: fw.name,
    packageManager,
    scripts,
    startScript,
    buildScript,
    port,
    databases: [...new Set(databases)],
    installScripts,
    dependenciesInstalled,
    notes
  }
}

async function readDetails(root: string, names: Set<string>): Promise<ProjectDetails> {
  const pkg = names.has('package.json') ? await readJson(join(root, 'package.json')) : null
  const composer = names.has('composer.json') ? await readJson(join(root, 'composer.json')) : null
  const pyproject = names.has('pyproject.toml') ? ((await readText(join(root, 'pyproject.toml'))) ?? '') : ''
  const toml = (key: string): string | null => str(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, 'm').exec(pyproject)?.[1])
  let readmeText: string | null = null
  const readme = [...names].find((n) => /^readme(\.md|\.txt|\.rst)?$/i.test(n))
  if (readme) {
    const text = (await readText(join(root, readme), 200_000)) ?? ''
    // First real paragraph: skip headings, badges, images, HTML and empty lines.
    const para = text
      .split(/\r?\n\s*\r?\n/)
      .map((p) => p.trim())
      .find((p) => p && !/^(#|!\[|\[!\[|<|=+|-+$|```)/.test(p))
    readmeText = para ? str(para.replace(/\s+/g, ' ').replace(/[*_`]/g, ''), 300) : null
  }
  const repo = pkg?.repository
  return {
    name: str(pkg?.name, 80)?.replace(/^@[^/]+\//, '') ?? str(composer?.name, 80)?.split('/').pop() ?? toml('name'),
    description: str(pkg?.description) ?? str(composer?.description) ?? toml('description') ?? readmeText,
    version: str(pkg?.version, 40) ?? str(composer?.version, 40) ?? toml('version'),
    license: str(pkg?.license, 60) ?? (Array.isArray(composer?.license) ? str(composer.license[0], 60) : str(composer?.license, 60)) ?? toml('license'),
    author: personName(pkg?.author) ?? personName(composer?.authors?.[0]),
    homepage: str(pkg?.homepage) ?? str(composer?.homepage),
    repository: cleanRepoUrl(typeof repo === 'string' ? repo : repo?.url)
  }
}

async function readGit(root: string): Promise<ProjectAnalysis['git']> {
  try {
    const s = await lstat(join(root, '.git'))
    if (!s.isDirectory()) return { branch: null, remote: null }
  } catch {
    return null
  }
  const head = (await readText(join(root, '.git', 'HEAD'), 10_000)) ?? ''
  const config = (await readText(join(root, '.git', 'config'), 200_000)) ?? ''
  const origin = /\[remote "origin"\]([\s\S]*?)(?=\n\[|$)/.exec(config)?.[1] ?? /\[remote "[^"]+"\]([\s\S]*?)(?=\n\[|$)/.exec(config)?.[1] ?? ''
  return {
    branch: /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim() ?? null,
    remote: cleanRepoUrl(/^\s*url\s*=\s*(.+)$/m.exec(origin)?.[1])
  }
}

function planDatabase(apps: DetectedApp[], folderName: string, details: ProjectDetails): DatabasePlan {
  const all = apps.flatMap((a) => a.databases).join(' | ')
  const engine: DatabasePlan['engine'] = /postgres|Npgsql|psycopg/i.test(all)
    ? 'postgresql'
    : /MySQL/i.test(all)
      ? 'mysql'
      : /MongoDB/i.test(all)
        ? 'mongodb'
        : /SQLite/i.test(all)
          ? 'sqlite'
          : all
            ? 'other'
            : null
  if (engine === 'postgresql' || engine === 'mysql') {
    const base = suggestDbName(details.name ?? folderName) || 'project_db'
    const name = (/^(pg_|ddcc_)/.test(base) || ['postgres', 'ddcc', 'template0', 'template1', 'mysql', 'sys', 'test'].includes(base) ? `app_${base}` : base).slice(0, 40)
    return {
      engine,
      suggestedName: name.length >= 3 ? name : `${name}_db`,
      canCreate: true,
      reason:
        engine === 'postgresql'
          ? 'The project uses PostgreSQL. DDCC can create its own database and login for it on this computer.'
          : 'The project uses MySQL. DDCC can create its own database and login for it on DDCC\'s MariaDB (MySQL-compatible), on this computer.'
    }
  }
  const reasons: Record<string, string> = {
    mongodb: 'The project uses MongoDB. DDCC manages PostgreSQL only, so the project keeps its own MongoDB.',
    sqlite: 'The project uses SQLite, a file inside the project. No database server is needed.',
    other: 'The project uses a database library DDCC cannot match to a server type. You can create a PostgreSQL database later if needed.'
  }
  return { engine, suggestedName: null, canCreate: false, reason: engine ? reasons[engine]! : 'No database use found.' }
}

const DATA_PATTERN = /\.(sql|dump|backup|bak|sqlite|db)$|(^|\/)(seed|seeds|seeder|seeders|fixtures)(\.[jt]s|\.py|\/|$)/i
/** Data files and folders; structure migrations are not data. */
const DATA_FILE = { test: (p: string): boolean => DATA_PATTERN.test(p) && !/(^|\/)migrations\//i.test(p) }

/** Checks a folder may be scanned: an existing folder, not a drive root, Windows or DDCC's own data. */
export async function checkFolder(raw: unknown, forbidden: string[]): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, error: 'Choose a folder.' }
  const input = raw.trim().replace(/^"|"$/g, '')
  if (!isAbsolute(input) || input.length > 400) return { ok: false, error: 'Use a full folder path, for example D:\\Projects\\shop.' }
  const path = resolve(input)
  if (parse(path).root.toLowerCase() === path.toLowerCase() || parse(path).root.toLowerCase() === `${path.toLowerCase()}\\`) {
    return { ok: false, error: 'A whole drive cannot be a project. Choose the project folder itself.' }
  }
  const lower = path.toLowerCase()
  for (const f of forbidden) {
    const fl = resolve(f).toLowerCase()
    if (lower === fl || lower.startsWith(`${fl}\\`) || fl.startsWith(`${lower}\\`)) {
      return { ok: false, error: 'This folder belongs to Windows or to DDCC itself and cannot be a project.' }
    }
  }
  try {
    if (!(await stat(path)).isDirectory()) return { ok: false, error: 'That is a file, not a folder.' }
  } catch {
    return { ok: false, error: 'That folder does not exist or cannot be opened.' }
  }
  return { ok: true, path }
}

/** Scans a project folder (already checked with checkFolder). */
export async function analyzeFolder(root: string): Promise<ScanResult> {
  const started = Date.now()
  const warnings: string[] = []
  const candidates: FolderFacts[] = []
  const envFiles: string[] = []
  const dataFiles: string[] = []
  let fileCount = 0
  let sizeBytes = 0
  let truncated = false
  let hasDocker = false

  const queue: Array<{ dir: string; rel: string; depth: number }> = [{ dir: root, rel: '', depth: 0 }]
  while (queue.length) {
    const { dir, rel, depth } = queue.shift()!
    if (fileCount >= MAX_FILES || Date.now() - started > MAX_MS) {
      truncated = true
      break
    }
    let entries: Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      if (!rel) return { ok: false, error: 'The folder cannot be read (permission denied?).' }
      continue
    }
    const names = new Set(entries.map((e) => e.name))
    if (depth <= APP_DEPTH) candidates.push({ dir, relPath: rel, names })
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue
        if (DATA_FILE.test(`${childRel}/`) && dataFiles.length < 30) dataFiles.push(`${childRel}/`)
        queue.push({ dir: join(dir, e.name), rel: childRel, depth: depth + 1 })
        continue
      }
      if (!e.isFile()) continue
      fileCount++
      if (/^\.env(\..+)?$/i.test(e.name) && !/\.(example|sample|template|dist)$/i.test(e.name) && envFiles.length < 30) envFiles.push(childRel)
      if (/^(Dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/i.test(e.name)) hasDocker = true
      if (DATA_FILE.test(childRel) && !dataFiles.some((d) => d.endsWith('/') && childRel.startsWith(d)) && dataFiles.length < 30) dataFiles.push(childRel)
      try {
        sizeBytes += (await stat(join(dir, e.name))).size
      } catch {
        // unreadable file: skip its size
      }
      if (fileCount >= MAX_FILES) {
        truncated = true
        break
      }
    }
  }

  // Applications: the root and sub-folders (up to 3 levels) with a known project type.
  const found: DetectedApp[] = []
  for (const c of candidates) {
    // Inside an app already found, only a few well-known sub-app folders count (e.g. a Laravel app's own front-end is not separate).
    const parent = found.find((a) => a.relPath === '' ? false : c.relPath.startsWith(`${a.relPath}/`))
    if (parent) continue
    const app = await analyzeApp(c)
    if (app) found.push(app)
  }
  // A workspace root (monorepo) without its own framework is not an app itself.
  let apps = found
  const rootApp = found.find((a) => a.relPath === '')
  const subApps = found.filter((a) => a.relPath !== '')
  if (rootApp && subApps.length) {
    if (['node', 'static'].includes(rootApp.frameworkKey)) apps = subApps
    else apps = [rootApp, ...subApps.filter((a) => !a.relPath.startsWith('public') && !/(^|\/)(resources|assets|static|docs?|examples?|test|tests|e2e)(\/|$)/.test(a.relPath))]
  }
  apps = apps.slice(0, 20)
  // Inherit the workspace package manager (pnpm-lock.yaml lives at the root in monorepos).
  const rootNames = candidates[0]?.names ?? new Set<string>()
  const rootPm = rootNames.has('pnpm-lock.yaml') || rootNames.has('pnpm-workspace.yaml') ? 'pnpm' : rootNames.has('yarn.lock') ? 'yarn' : rootNames.has('package-lock.json') ? 'npm' : null
  for (const a of apps) if (!a.packageManager && a.dependenciesInstalled !== null && rootPm) a.packageManager = rootPm
  // Unique app names.
  const seen = new Map<string, number>()
  for (const a of apps) {
    const n = seen.get(a.name.toLowerCase()) ?? 0
    seen.set(a.name.toLowerCase(), n + 1)
    if (n) a.name = `${a.name}-${n + 1}`
  }

  const exampleName = [...rootNames].find((n) => /^\.env\.(example|sample|template)$/i.test(n))
  const envExampleKeys = exampleName
    ? [...new Set(((await readText(join(root, exampleName), 200_000)) ?? '').split(/\r?\n/).map((l) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1]).filter((k): k is string => !!k))].slice(0, 100)
    : []

  const details = await readDetails(root, rootNames)
  const git = await readGit(root)
  if (!details.repository && git?.remote) details.repository = git.remote
  const databasePlan = planDatabase(apps, basename(root), details)

  if (!apps.length) warnings.push('No known project type found. It can still be added as a plain folder.')
  if (envFiles.length) warnings.push(`Settings files with possible passwords found (${envFiles.join(', ')}). DDCC did not open them and never shows them.`)
  const withInstall = apps.filter((a) => a.installScripts.length)
  if (withInstall.length) {
    warnings.push(`${withInstall.map((a) => a.name).join(', ')} ${withInstall.length === 1 ? 'runs' : 'run'} scripts automatically when packages are installed (${[...new Set(withInstall.flatMap((a) => a.installScripts.map((s) => s.name)))].join(', ')}). DDCC will show them and ask before running anything.`)
  }
  if (truncated) warnings.push(`The scan stopped after ${fileCount.toLocaleString()} files / ${MAX_MS / 1000} s; very large folders are only partly counted.`)

  return {
    ok: true,
    analysis: {
      path: root,
      suggestedName: (details.name ?? basename(root)).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 80),
      apps,
      git,
      envFiles,
      envExampleKeys,
      hasDocker,
      fileCount,
      sizeBytes,
      truncated,
      warnings,
      durationMs: Date.now() - started,
      details,
      databasePlan,
      dataFiles
    }
  }
}
