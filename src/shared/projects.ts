// Project import (Phase 4): read-only analysis of an existing folder, then saving it as a project.

export type AppRoleKey = 'ADMIN' | 'USER' | 'BACKEND' | 'API' | 'WORKER' | 'SHARED' | 'CUSTOM'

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
}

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
