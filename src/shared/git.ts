// GitHub and version control (Phase 9).

export interface GitChange {
  path: string
  /** what changed, in words: modified, added, deleted, renamed, untracked, conflict … */
  state: string
  staged: boolean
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
}

export interface GitProjectView {
  gitFound: boolean
  gitVersion: string | null
  repos: GitRepoView[]
  /** project folders that are not inside any Git repository */
  notInGit: string[]
}
