// GitHub and version control (Phase 9).

export interface GitChange {
  path: string
  /** what changed, in words: modified, added, deleted, renamed, untracked, conflict … */
  state: string
  staged: boolean
  /** the old name of a renamed or copied file */
  from?: string
}

export interface GitCommitRow {
  hash: string
  short: string
  author: string
  date: string
  subject: string
}

export interface GitRepoView {
  /** folder that holds the .git folder */
  path: string
  /** the project's apps inside this repository */
  apps: string[]
  /** null when DDCC refused to run Git here (see blocked) */
  branch: string | null
  detached: boolean
  upstream: string | null
  /** commits not on / only on the upstream, as of the last fetch */
  ahead: number
  behind: number
  changes: GitChange[]
  changesTotal: number
  commits: GitCommitRow[]
  /** remote addresses with any user name / password / token removed */
  remotes: Array<{ name: string; url: string }>
  /** settings in this repository that would make Git run programs: DDCC does not run Git here */
  blocked: string[]
  error: string | null
  /** who commits are made as (Git's user.name / user.email); null = not set, so DDCC asks */
  identity: { name: string; email: string } | null
}

export interface GitProjectView {
  gitFound: boolean
  gitVersion: string | null
  repos: GitRepoView[]
  /** project folders that are not inside any Git repository */
  notInGit: string[]
}

/** Something in the chosen files that should not usually be committed. Secrets are never shown, only a masked hint. */
export interface GitCommitWarning {
  file: string
  line: number
  why: string
}

export interface GitCommitRequest {
  projectId: string
  /** the repository folder, as listed by git:project */
  repo: string
  files: string[]
  message: string
  /** the administrator has seen the warnings and still wants to commit */
  acceptWarnings?: boolean
  /** only when the repository has no Git user.name / user.email */
  identity?: { name: string; email: string }
}

export type GitCommitResult =
  | { ok: true; hash: string; short: string }
  | { ok: false; error: string; warnings?: GitCommitWarning[]; needIdentity?: boolean }
