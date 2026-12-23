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
  /** local branches (current first) */
  branches: GitBranch[]
  /** branches on the remotes (as of the last fetch), e.g. origin/feature */
  remoteBranches: string[]
  /** release tags, newest first (up to 50) */
  tags: GitTag[]
}

export interface GitTag {
  name: string
  /** the commit it marks */
  commit: string
  date: string
  /** the tag's message (annotated tags); empty for a plain tag */
  message: string
  /** true when HEAD is exactly this commit */
  atHead: boolean
}

export interface GitTagRequest {
  projectId: string
  repo: string
  /** create = tag the current commit · push = send an existing tag to the remote */
  action: 'create' | 'push'
  name: string
  /** create: release notes (required: tags are annotated) */
  message?: string
  /** create: send it to the remote straight away */
  push?: boolean
  connectionId?: string
  /** only when Git has no user.name / user.email */
  identity?: { name: string; email: string }
}

export type GitTagResult = { ok: true; message: string } | { ok: false; error: string; needIdentity?: boolean }

export interface GitBranch {
  name: string
  current: boolean
  /** the remote branch it follows, e.g. origin/main */
  upstream: string | null
  lastCommit: string
  lastDate: string
}

export interface GitBranchRequest {
  projectId: string
  repo: string
  action: 'create' | 'switch'
  /** create: the new name · switch: a local branch, or a remote one such as origin/feature */
  name: string
  /** create: switch to the new branch straight away */
  switchTo?: boolean
}

export interface GitProjectView {
  gitFound: boolean
  gitVersion: string | null
  repos: GitRepoView[]
  /** project folders that are not inside any Git repository */
  notInGit: string[]
  /** GitHub connections (Websites › Hosting accounts) whose token can be used on this computer */
  githubAccounts: GitHubAccount[]
}

export interface GitHubAccount {
  id: string
  label: string
  accountName: string | null
}

export interface GitRemoteRequest {
  projectId: string
  repo: string
  /** fetch = look for new commits (changes no files) · pull = bring them in (fast-forward only) · push = send local commits (never forced) */
  action: 'fetch' | 'pull' | 'push'
  /** a GitHub connection to sign in with; empty = none (public repositories, or a sign-in Git already has) */
  connectionId?: string
}

export type GitRemoteResult = { ok: true; message: string } | { ok: false; error: string }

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

export type GitBranchResult = { ok: true; branch: string; message: string } | { ok: false; error: string }

export type GitCommitResult =
  | { ok: true; hash: string; short: string }
  | { ok: false; error: string; warnings?: GitCommitWarning[]; needIdentity?: boolean }
