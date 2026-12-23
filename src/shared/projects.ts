// Project import (Phase 4): read-only analysis of an existing folder, then saving it as a project.

export type AppRoleKey = 'ADMIN' | 'USER' | 'BACKEND' | 'API' | 'WORKER' | 'SHARED' | 'CUSTOM'
export const APP_ROLES: readonly AppRoleKey[] = ['ADMIN', 'USER', 'BACKEND', 'API', 'WORKER', 'SHARED', 'CUSTOM']
export const APP_ROLE_LABELS: Record<AppRoleKey, string> = {
  ADMIN: 'Admin panel',
  USER: 'User app',
  BACKEND: 'Backend',
  API: 'API',
  WORKER: 'Worker',
  SHARED: 'Shared code',
  CUSTOM: 'Other'
}

export interface ScriptInfo {
  name: string
  /** The command text as written in the project. Shown only, never run by the scan. */
  command: string
}

/** One application found in the folder (the folder itself, or a sub-folder of a multi-app project). */
export interface DetectedApp {
  /** Path relative to the project folder; '' for the folder itself. Uses "/" separators. */
  relPath: string
  name: string
  /** Best guess from the folder name and framework; the administrator can change it later. */
  role: AppRoleKey
  language: string
  /** Machine key, e.g. nextjs, vite-react, express, laravel, django, static. */
  frameworkKey: string
  /** Human name, e.g. "Next.js". */
  framework: string
  packageManager: string | null
  scripts: ScriptInfo[]
  /** Script names DDCC would use later (never run without approval). */
  startScript: string | null
  buildScript: string | null
  /** Port written in the scripts or config, if any. */
  port: number | null
  /** Database technologies seen, e.g. "Prisma (postgresql)", "MongoDB (mongoose)". */
  databases: string[]
  /** Scripts that run automatically when packages are installed (postinstall etc.). */
  installScripts: ScriptInfo[]
  /** node_modules / vendor / venv present (null when not applicable). */
  dependenciesInstalled: boolean | null
  /** Plain-language notes, e.g. "Uses MongoDB; DDCC databases are PostgreSQL". */
  notes: string[]
}

export interface ProjectAnalysis {
  path: string
  suggestedName: string
  apps: DetectedApp[]
  git: { branch: string | null; remote: string | null } | null
  /** Names of .env files found. Their contents are never read. */
  envFiles: string[]
  /** Variable names from .env.example / .env.sample (names only, no values). */
  envExampleKeys: string[]
  hasDocker: boolean
  /** Files counted (dependency and build folders skipped). */
  fileCount: number
  sizeBytes: number
  /** True when the scan stopped at its file limit. */
  truncated: boolean
  warnings: string[]
  durationMs: number
  /** Filled in automatically from package.json / composer.json / pyproject.toml / README. */
  details: ProjectDetails
  /** What database the project needs and whether DDCC can create it now. */
  databasePlan: DatabasePlan
  /** Data the project brings: SQL dumps, seed scripts, fixtures (relative paths). Not run by the scan. */
  dataFiles: string[]
}

export interface ProjectDetails {
  name: string | null
  description: string | null
  version: string | null
  license: string | null
  author: string | null
  homepage: string | null
  /** Repository address with any user name or token removed. */
  repository: string | null
}

export interface DatabasePlan {
  engine: 'postgresql' | 'mysql' | 'mongodb' | 'sqlite' | 'other' | null
  /** Suggested name for a DDCC database (PostgreSQL only). */
  suggestedName: string | null
  /** True when DDCC can create a matching database on its own PostgreSQL. */
  canCreate: boolean
  /** Plain explanation shown next to the tick box. */
  reason: string
}

export type ScanResult = { ok: true; analysis: ProjectAnalysis } | { ok: false; error: string }

export interface AddProjectInput {
  path: string
  name: string
  description?: string
  /** Create and link a database on DDCC's PostgreSQL (administrators; only when the plan allows it). */
  createDatabase?: boolean
}

/** The three parts of a project kept in separate folders or repositories. */
export const PART_ROLES = ['ADMIN', 'BACKEND', 'USER'] as const
export type PartRole = (typeof PART_ROLES)[number]
export const PART_LABELS: Record<PartRole, string> = { ADMIN: 'Admin panel', BACKEND: 'Backend', USER: 'User app' }

export interface AddPartsInput {
  name: string
  description?: string
  /** One to three parts, each in its own folder (a folder DDCC downloaded counts as from GitHub). */
  parts: Array<{ role: PartRole; path: string }>
  /** Create a database for the backend (administrators; only when its plan allows it). */
  createDatabase?: boolean
}

export type AddProjectResult =
  | {
      ok: true
      id: string
      apps: number
      /** Name of the database created for the project, if any. */
      database: string | null
      /** Why the database was not created, when it was asked for (the project itself is still saved). */
      databaseNote: string | null
    }
  | { ok: false; error: string }

export interface ProjectAppRow {
  id: string
  name: string
  role: AppRoleKey
  path: string
  framework: string | null
  language: string | null
  packageManager: string | null
  startCommand: string | null
  buildCommand: string | null
  commandsApproved: boolean
  repoUrl: string | null
  source: 'LOCAL' | 'GITHUB'
  /** Names of the apps this one needs running first (e.g. the backend). */
  needs: string[]
}

export interface ProjectRow {
  id: string
  name: string
  slug: string
  description: string | null
  rootPath: string | null
  ownerName: string
  createdAt: string
  lastAnalyzedAt: string | null
  /** False when the folder can no longer be found (moved, USB drive removed…). */
  folderFound: boolean
  apps: ProjectAppRow[]
  databases: number
  details: ProjectDetails | null
  dataFiles: string[]
  /** GITHUB when DDCC downloaded it from a repository, else LOCAL. */
  source: 'LOCAL' | 'GITHUB'
  /** 'parts' when admin, backend and user come from separate folders or repositories. */
  layout: 'single' | 'parts'
}

// ── Project details page (Phase 4 step 3) ───────────────────────────────────

export interface ProjectAppDetail extends ProjectAppRow {
  port: number | null
  startOrder: number
  ownsMigrations: boolean
  branch: string | null
  /** Scripts found in the app's package file: the only commands DDCC can be set to run. */
  scripts: ScriptInfo[]
  /** Scripts that run by themselves when packages are installed (postinstall …). */
  installScripts: ScriptInfo[]
  /** Script names currently chosen for start and build (null when none). */
  startScript: string | null
  buildScript: string | null
  databases: string[]
  notes: string[]
  folderFound: boolean
  lastAnalyzedAt: string | null
  /** Ids of the apps this one needs running first. */
  needsIds: string[]
  approvedAt: string | null
  approvedBy: string | null
}

export interface ProjectDetail {
  project: ProjectRow
  apps: ProjectAppDetail[]
  warnings: string[]
  envFiles: string[]
  /** Variable names only (from .env.example), never values. */
  envExampleKeys: string[]
  hasDocker: boolean
  fileCount: number
  sizeBytes: number
  /** Only administrators approve scripts. */
  canApprove: boolean
}

export interface UpdateProjectInput {
  id: string
  name: string
  description: string
}

export interface UpdateAppInput {
  id: string
  name: string
  role: AppRoleKey
  /** 1–65535, or null for none. */
  port: number | null
  startOrder: number
  /** A script name from the app's own scripts, or null. */
  startScript: string | null
  buildScript: string | null
  ownsMigrations: boolean
  /** Ids of apps of the same project that must run first. */
  needs: string[]
}

export type RescanResult = { ok: true; changes: string[] } | { ok: false; error: string }

// ── Loading project data into its database (Phase 4 step 4) ─────────────────

export interface DataSource {
  /** Server-side id ("file:<path in the project>" or "prisma:<app id>"); paths are never taken from the screen. */
  id: string
  label: string
  kind: 'sql' | 'prisma' | 'other'
  loadable: boolean
  /** Why it cannot be loaded here (seed scripts, SQLite files …). */
  reason: string | null
  size: number | null
}

export interface DataTarget {
  id: string
  label: string
  database: string
}

export interface DataSourcesView {
  sources: DataSource[]
  /** The project's databases on DDCC's PostgreSQL (the only ones data can be loaded into). */
  databases: DataTarget[]
  /** Loading needs an administrator's approval. */
  canLoad: boolean
  /** Last loads, newest first. */
  history: Array<{ at: string; by: string; source: string; database: string; ok: boolean; summary: string }>
}

export interface DataPreviewTable {
  name: string
  /** created / rows added / changed / emptied / removed … */
  actions: string[]
  rows: number
}

export interface DataPreviewLine {
  line: number
  text: string
  why: string
}

export type DataPreview =
  | {
      ok: true
      sourceId: string
      label: string
      /** SHA-256 of what was read: loading refuses a file that changed after the preview. */
      sha256: string
      size: number
      statements: number
      counts: Record<string, number>
      tables: DataPreviewTable[]
      skipped: DataPreviewLine[]
      blocked: DataPreviewLine[]
      warnings: string[]
      /** Prisma migrations: each with its state in the chosen database. */
      migrations: Array<{ name: string; state: 'pending' | 'applied' | 'changed' }> | null
      database: { id: string; name: string; tables: number } | null
      canLoad: boolean
    }
  | { ok: false; error: string }

export interface DataLoadInput {
  projectId: string
  sourceId: string
  databaseId: string
  sha256: string
  confirm: boolean
}

export type DataLoadResult =
  | { ok: true; statements: number; rows: number; skipped: number; migrations: number; ms: number }
  | { ok: false; error: string; line?: number }

// ── Code problems with suggested fixes (Phase 4 step 5) ─────────────────────

export type CodeSeverity = 'error' | 'warning' | 'info'

export interface CodeDiffLine {
  kind: ' ' | '-' | '+'
  text: string
  line: number
}

export interface CodeFixPreview {
  /** Stable id of this fix for this file ("<check>:<app id>:<file>"). */
  id: string
  /** What the fix does, in plain words. */
  summary: string
  /** File the fix writes, relative to the app folder. */
  file: string
  creates: boolean
  /** SHA-256 of the file now (empty when it does not exist) and after the fix: applying checks both. */
  beforeSha: string
  afterSha: string
  hunks: Array<{ oldStart: number; newStart: number; lines: CodeDiffLine[] }>
}

export interface CodeProblem {
  check: string
  severity: CodeSeverity
  appId: string
  appName: string
  title: string
  /** Plain explanation and what to do. */
  detail: string
  /** File (relative to the app folder) and line, when known. */
  file: string | null
  line: number | null
  fix: CodeFixPreview | null
}

export interface AppliedFix {
  id: string
  appName: string
  file: string
  summary: string
  appliedAt: string
  appliedBy: string
  undoneAt: string | null
  /** Undo is possible while the file is still exactly as the fix left it. */
  canUndo: boolean
}

export interface CodeCheckView {
  checkedAt: string
  filesRead: number
  problems: CodeProblem[]
  applied: AppliedFix[]
  /** Administrators apply and undo fixes. */
  canFix: boolean
}

export interface ApplyFixInput {
  projectId: string
  fixId: string
  beforeSha: string
  afterSha: string
  confirm: boolean
}

// ── Import from GitHub (and GitLab / Bitbucket) ─────────────────────────────

export const GIT_HOSTS = ['github.com', 'gitlab.com', 'bitbucket.org'] as const

export interface RepoRef {
  host: (typeof GIT_HOSTS)[number]
  owner: string
  repo: string
  /** Canonical https address DDCC clones, e.g. https://github.com/owner/repo.git */
  url: string
  /** Branch taken from a ".../tree/<branch>" address, if any. */
  branch: string | null
}

/**
 * Accepts "github.com/owner/repo", "https://github.com/owner/repo(.git)", ".../tree/branch".
 * Refuses other protocols (ssh, file, ext:: …), other hosts, and addresses with a user name or token.
 */
export function parseRepoUrl(raw: string): RepoRef | { error: string } {
  const input = raw.trim()
  if (!input) return { error: 'Paste the repository address.' }
  if (input.length > 300) return { error: 'The address is too long.' }
  if (/^[a-z][a-z0-9+.-]*::/i.test(input) || /^(ssh|git|file|ftp|http):/i.test(input) || /^[\w.-]+@[\w.-]+:/.test(input)) {
    return { error: 'Use the https address of the repository (for example https://github.com/owner/repo).' }
  }
  const withScheme = /^https:\/\//i.test(input) ? input : `https://${input}`
  let u: URL
  try {
    u = new URL(withScheme)
  } catch {
    return { error: 'That is not a valid address.' }
  }
  if (u.username || u.password) return { error: 'Remove the user name or token from the address. Never paste passwords or tokens here.' }
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  if (!(GIT_HOSTS as readonly string[]).includes(host)) return { error: 'Only GitHub, GitLab and Bitbucket addresses are supported.' }
  if (u.port || u.search || u.hash) return { error: 'Use the plain repository address, without extra parts.' }
  const parts = u.pathname.split('/').filter(Boolean)
  const owner = parts[0] ?? ''
  const repo = (parts[1] ?? '').replace(/\.git$/i, '')
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9_])?$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..') {
    return { error: 'The address must look like https://github.com/owner/repository.' }
  }
  let branch: string | null = null
  if (parts.length > 2) {
    if (parts[2] === 'tree' && parts.length > 3) branch = decodeURIComponent(parts.slice(3).join('/'))
    else return { error: 'Use the address of the repository itself (https://github.com/owner/repository).' }
  }
  if (branch !== null && validateBranch(branch)) return { error: validateBranch(branch)! }
  return { host: host as RepoRef['host'], owner, repo, url: `https://${host}/${owner}/${repo}.git`, branch }
}

/** Branch names: letters, digits, . _ - /; no "..", no leading "-", no trailing "/" or ".lock". */
export function validateBranch(branch: string): string | null {
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch.startsWith('-') || branch.startsWith('/') || branch.endsWith('/') || branch.includes('..') || branch.includes('//') || branch.endsWith('.lock')) {
    return 'That branch name is not valid.'
  }
  return null
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/** Name of the new folder the repository is downloaded into. */
export function validateFolderName(name: string): string | null {
  if (!/^[A-Za-z0-9._ -]{1,80}$/.test(name) || name === '.' || name === '..' || /[. ]$/.test(name) || name.startsWith(' ') || WINDOWS_RESERVED.test(name)) {
    return 'Folder name: letters, digits, spaces, dot, dash and underscore only (up to 80).'
  }
  return null
}

export interface CloneRequest {
  url: string
  /** Empty for the repository's default branch. */
  branch?: string
  /** Existing folder the new project folder is created in. */
  parentFolder: string
  folderName: string
  /** administrators: a GitHub connection whose token signs in (private repositories) */
  connectionId?: string
}

export type CloneState = 'running' | 'done' | 'failed'

export interface CloneJob {
  id: string
  url: string
  branch: string | null
  /** Full path of the new folder. */
  path: string
  state: CloneState
  /** 0–100 while known, else null. */
  percent: number | null
  /** Plain words: "Downloading", "Unpacking", "Checking out files", "Reading the project"… */
  stage: string
  message: string
  startedAt: string
  finishedAt: string | null
  /** The automatic analysis once the download has finished. */
  analysis: ProjectAnalysis | null
}

export type StartCloneResult = { ok: true; job: CloneJob } | { ok: false; error: string }

export const PROJECT_NAME_MIN = 2
export const PROJECT_NAME_MAX = 80

export function slugify(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'project'
  )
}
