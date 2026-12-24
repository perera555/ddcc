// Public deployment centre (Phase 13).
//
// Provider facts are shown before any deployment. They are the providers' own published terms as DDCC's
// authors last read them (see `checked`), always with the source link: providers change plans and limits,
// so the page must be confirmed before relying on it. No prices are stored – DDCC links to the pricing page.

export type DeployTargetKey = 'VERCEL' | 'NETLIFY' | 'CLOUDFLARE_PAGES' | 'GITHUB_PAGES' | 'VPS'

/** What an app needs from a host. */
export type AppDeployKind =
  | 'static' // plain files, no build
  | 'static-build' // a build makes plain files (React/Vite, Vue, Angular, Astro, Next.js static export …)
  | 'js-framework' // a full-stack JS framework with server parts (Next.js, Nuxt, Remix, SvelteKit)
  | 'node-server' // a long-running Node.js server (Express, Fastify, NestJS …)
  | 'other-server' // PHP, Python, Java, .NET …
  | 'not-web' // desktop or mobile app: built in the Build centre, not deployed to a web host

export const KIND_TEXT: Record<AppDeployKind, string> = {
  static: 'Static website (plain files, no build step)',
  'static-build': 'Website built into plain files (no server needed once built)',
  'js-framework': 'Full-stack JavaScript framework (pages may need a server or serverless functions)',
  'node-server': 'Node.js server that keeps running (needs a host that runs Node.js all the time)',
  'other-server': 'Server app in another language (needs a host that runs it all the time)',
  'not-web': 'Desktop or mobile app – packaged in the Build centre, not deployed to a web host'
}

export type DeployFit = 'good' | 'changes' | 'no'

export interface DeployTargetInfo {
  key: DeployTargetKey
  label: string
  /** how DDCC deploys there */
  method: string
  /** never a price: what is free, and where the paid prices are */
  costs: string
  pricingUrl: string
  freeTier: string
  /** storage, bandwidth, build and file limits as published */
  limits: string
  commercialUse: string
  /** what DDCC needs before it can deploy */
  credentials: string
  /** what it cannot do for this kind of project */
  cannot: string
  termsUrl: string
  /** when these facts were last read from the provider's pages */
  checked: string
  /** which Websites › Hosting accounts provider gives the token, if any */
  hostingProvider: 'VERCEL' | 'NETLIFY' | 'CLOUDFLARE' | 'GITHUB' | null
}

const CHECKED = 'mid-2026 (from the provider\u2019s published pages; confirm before relying on it)'

export const DEPLOY_TARGETS: DeployTargetInfo[] = [
  {
    key: 'VERCEL',
    label: 'Vercel (existing project)',
    method: 'Your Vercel project builds from its GitHub repository: DDCC pushes the branch Vercel watches (Version control) and then follows the new deployment through the Vercel API.',
    costs: 'A free Hobby plan exists; Pro and Enterprise are paid. Usage beyond the plan\u2019s allowance may be billed on paid plans. DDCC never changes your plan.',
    pricingUrl: 'https://vercel.com/pricing',
    freeTier: 'Hobby plan: for personal projects; usage allowances per month (data transfer, function time, builds); when a Hobby allowance is used up, Vercel may pause the project until the next period instead of charging.',
    limits: 'Monthly allowances for data transfer, function invocations and duration, image optimisation and build time are listed on the pricing and limits pages; serverless functions have size and time limits.',
    commercialUse: 'Hobby is for personal, non-commercial use only. A site that sells or earns money needs a paid plan under Vercel\u2019s terms.',
    credentials: 'A Vercel token (Websites \u203a Hosting accounts) to read deployments; the Vercel project must already be connected to the GitHub repository; GitHub sign-in to push.',
    cannot: 'No long-running servers (Express etc. only as serverless functions, with changes); no PHP; no database on this computer can be used \u2013 the site needs an online database.',
    termsUrl: 'https://vercel.com/docs/limits/fair-use-guidelines',
    checked: CHECKED,
    hostingProvider: 'VERCEL'
  },
  {
    key: 'NETLIFY',
    label: 'Netlify',
    method: 'Either your Netlify site builds from GitHub (DDCC pushes, then follows the deploy through the Netlify API), or DDCC uploads the built folder directly after you confirm.',
    costs: 'A free plan exists; paid plans and usage-based charges are on the pricing page. Netlify moved new accounts to credit-based plans in 2025 \u2013 check which applies to your account.',
    pricingUrl: 'https://www.netlify.com/pricing/',
    freeTier: 'Free plan with a monthly allowance (bandwidth, build minutes, function use or credits, depending on the account\u2019s plan generation); sites may be paused when the allowance is used up.',
    limits: 'Bandwidth, build minutes, function invocations and form submissions are limited per month on the free plan; see the pricing page for your plan\u2019s numbers.',
    commercialUse: 'Netlify\u2019s free plan is not limited to non-commercial use in its terms as read; check the current terms for your use.',
    credentials: 'A Netlify token (Websites \u203a Hosting accounts). For direct upload the token needs write access to the site.',
    cannot: 'No long-running servers or PHP; server code only as Netlify Functions (with changes); no database on this computer can be used.',
    termsUrl: 'https://www.netlify.com/legal/terms-of-use/',
    checked: CHECKED,
    hostingProvider: 'NETLIFY'
  },
  {
    key: 'CLOUDFLARE_PAGES',
    label: 'Cloudflare Pages',
    method: 'Either the Pages project builds from GitHub (DDCC pushes and follows the deployment), or DDCC uploads the built folder directly after you confirm.',
    costs: 'A free plan exists; Workers Paid and higher plans are paid. DDCC never changes your plan.',
    pricingUrl: 'https://www.cloudflare.com/plans/developer-platform/',
    freeTier: 'Free plan: static files are served without a bandwidth charge in Cloudflare\u2019s published terms; builds per month are limited; Pages Functions count against the Workers free daily request limit. This is Cloudflare\u2019s policy, not a promise from DDCC, and Cloudflare\u2019s terms apply.',
    limits: 'Builds per month, files per site and the largest file size are limited (see the limits page); Functions use the Workers limits.',
    commercialUse: 'Commercial use is not excluded on the free plan in Cloudflare\u2019s terms as read; their acceptable-use rules apply.',
    credentials: 'A Cloudflare API token (Websites \u203a Hosting accounts) with Pages permission for direct upload, and the account ID.',
    cannot: 'No long-running Node.js servers or PHP; server code only as Pages Functions / Workers (with changes); no database on this computer can be used.',
    termsUrl: 'https://developers.cloudflare.com/pages/platform/limits/',
    checked: CHECKED,
    hostingProvider: 'CLOUDFLARE'
  },
  {
    key: 'GITHUB_PAGES',
    label: 'GitHub Pages',
    method: 'GitHub builds or serves the site from the repository (branch or GitHub Actions); DDCC pushes and you see the result on GitHub.',
    costs: 'Free for public repositories; Pages from private repositories needs a paid GitHub plan.',
    pricingUrl: 'https://github.com/pricing',
    freeTier: 'Static sites only; published sites up to about 1 GB; a soft bandwidth limit of about 100 GB per month; a soft limit on builds per hour (GitHub\u2019s published usage limits).',
    limits: 'About 1 GB per published site, about 100 GB/month soft bandwidth, soft build limit per hour \u2013 see the usage limits page.',
    commercialUse: 'Not allowed as free hosting for an online business, e-commerce site or commercial software-as-a-service (GitHub Pages usage limits).',
    credentials: 'GitHub sign-in to push (Websites \u203a Hosting accounts, GitHub connection with Contents write).',
    cannot: 'Static files only: no server code, no PHP, no database.',
    termsUrl: 'https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits',
    checked: CHECKED,
    hostingProvider: 'GITHUB'
  },
  {
    key: 'VPS',
    label: 'Your own VPS or server',
    method: 'DDCC copies the app to your server over SSH after you confirm (the server\u2019s identity is checked); you decide what runs there.',
    costs: 'Whatever your VPS provider or own hardware costs; DDCC adds no charge.',
    pricingUrl: '',
    freeTier: 'Depends on your provider (some offer small free servers with their own terms).',
    limits: 'Your server\u2019s disk, memory, CPU and your provider\u2019s traffic allowance.',
    commercialUse: 'Set by your provider\u2019s terms.',
    credentials: 'The server address, an SSH user and an SSH key (stored encrypted on this computer); the server\u2019s host key is shown for you to confirm the first time.',
    cannot: 'DDCC does not set up firewalls, domains or HTTPS on the server for you, and never opens ports on this computer.',
    termsUrl: '',
    checked: 'not applicable (your own server)',
    hostingProvider: null
  }
]

export interface DeployTargetFit {
  key: DeployTargetKey
  fit: DeployFit
  why: string
  /** a Hosting accounts connection for this provider exists and works on this computer */
  connected: boolean
}

export interface AppDeployPlan {
  appId: string
  name: string
  /** the app's part of the project: ADMIN, USER, BACKEND … */
  role: 'ADMIN' | 'USER' | 'BACKEND' | 'API' | 'WORKER' | 'SHARED' | 'CUSTOM'
  framework: string | null
  kind: AppDeployKind
  kindText: string
  /** the build script DDCC would run (approved scripts only), null = no build */
  buildCommand: string | null
  /** where the built files appear, relative to the app folder; null = not known yet */
  outputDir: string | null
  notes: string[]
  targets: DeployTargetFit[]
}

export interface ProjectDeployPlan {
  projectId: string
  /** the project uses databases on this computer: a public site cannot reach them */
  localDatabases: string[]
  apps: AppDeployPlan[]
}

// ---- Phase 13 step 2: deploying through Git to a linked hosting project ----

export type GitDeployTarget = 'VERCEL' | 'NETLIFY' | 'CLOUDFLARE_PAGES' | 'GITHUB_PAGES'
export type DeploymentState = 'pushing' | 'uploading' | 'waiting' | 'building' | 'ready' | 'error' | 'canceled' | 'timeout' | 'unknown'
export const DEPLOY_FINAL: DeploymentState[] = ['ready', 'error', 'canceled', 'timeout', 'unknown']

export interface DeployLinkView {
  target: GitDeployTarget
  connectionId: string
  connectionLabel: string
  resourceId: string
  resourceName: string
  productionBranch: string | null
}

export interface DeploymentRow {
  id: string
  target: GitDeployTarget | 'VPS'
  resourceName: string
  /** 'git' (pushed, the host builds), 'upload' (built folder uploaded) or 'ssh' (copied to your server; branch = release folder). */
  method: string
  branch: string
  commit: string
  production: boolean
  state: DeploymentState
  url: string | null
  message: string | null
  createdAt: string
  finishedAt: string | null
}

export interface AppDeployView {
  appId: string
  link: DeployLinkView | null
  /** Phase 13 step 4: linked folder on one of your servers */
  server: ServerLinkView | null
  history: DeploymentRow[]
}

export interface DeployLinkRequest {
  appId: string
  /** leave out (with unlink) to remove the link */
  target?: GitDeployTarget
  connectionId?: string
  resourceId?: string
  unlink?: boolean
}

/** What a deployment will do – shown for confirmation; the token is good for one start within 10 minutes. */
export interface DeployPreparation {
  token: string
  target: GitDeployTarget
  resourceName: string
  repo: string
  branch: string
  commit: string
  productionBranch: string | null
  production: boolean
  /** commits that will be pushed (null = the branch is new on the remote) */
  toPush: number | null
  remote: string
  warnings: string[]
}

export type DeployPrepareResult = { ok: true; prep: DeployPreparation } | { ok: false; error: string }
export type DeployStartResult = { ok: true; deployment: DeploymentRow } | { ok: false; error: string }

// ---- Phase 13 step 3: direct upload of a built folder (Netlify, Cloudflare Pages) ----

export interface UploadPreparation {
  token: string
  target: 'NETLIFY' | 'CLOUDFLARE_PAGES'
  resourceName: string
  /** the folder whose files are uploaded */
  folder: string
  files: number
  bytes: number
  /** a few of the files, for a look */
  sample: string[]
  /** left out on purpose, with the reason (secrets, hidden files, dependencies …) */
  skipped: Array<{ path: string; why: string }>
  skippedTotal: number
  production: boolean
  /** the branch name the deployment is recorded under (Cloudflare Pages) */
  branch: string
  /** when the newest file in the folder was written, and the last commit */
  builtAt: string | null
  lastCommitAt: string | null
  warnings: string[]
}

export type UploadPrepareResult = { ok: true; prep: UploadPreparation } | { ok: false; error: string }

// ---- Phase 13 step 4: your own server over SSH ----

export interface DeployServerRow {
  id: string
  label: string
  host: string
  port: number
  username: string
  /** the server's identity as confirmed when it was added */
  hostKeyType: string
  hostKeyFingerprint: string
  /** DDCC's public key – this line goes into ~/.ssh/authorized_keys on the server */
  publicKey: string
  keyFingerprint: string
  /** false when the key was saved on another computer (Windows protects it per computer and user) */
  usableHere: boolean
  lastCheckedAt: string | null
  lastError: string | null
  links: number
}

/** The server's identity, read before anything is saved – for the administrator to compare and confirm. */
export type ServerProbeResult = { ok: true; token: string; host: string; port: number; hostKeyType: string; hostKeyFingerprint: string } | { ok: false; error: string }

export interface ServerAddRequest {
  probeToken: string
  label: string
  username: string
  /** generate = DDCC makes a new key for this server (recommended); paste = the administrator's own private key */
  keyMode: 'generate' | 'paste'
  privateKey?: string
  passphrase?: string
  /** the administrator compared the fingerprint with the server */
  confirmHostKey: boolean
}

export type ServerAddResult = { ok: true; server: DeployServerRow } | { ok: false; error: string }
export type ServerTestResult = { ok: true; home: string } | { ok: false; error: string }

export interface ServerLinkView {
  serverId: string
  serverLabel: string
  host: string
  port: number
  username: string
  hostKeyFingerprint: string
  remotePath: string
  afterCommand: string | null
}

export interface ServerLinkRequest {
  appId: string
  serverId?: string
  remotePath?: string
  afterCommand?: string
  unlink?: boolean
}

export interface ServerPreparation {
  token: string
  serverLabel: string
  /** user@host:port */
  address: string
  hostKeyFingerprint: string
  remotePath: string
  /** the new folder releases/<release> */
  release: string
  /** built = the build output folder; source = the app folder (servers that run it) */
  sends: 'built' | 'source'
  folder: string
  files: number
  bytes: number
  sample: string[]
  skipped: Array<{ path: string; why: string }>
  skippedTotal: number
  afterCommand: string | null
  /** files already in the folder that are not DDCC's releases/current – they stay untouched */
  otherEntries: number
  /** earlier releases already on the server (kept) */
  releases: number
  /** "current" exists already (it will point to the new release) */
  hasCurrent: boolean
  commit: string
  builtAt: string | null
  warnings: string[]
}

export type ServerPrepareResult = { ok: true; prep: ServerPreparation } | { ok: false; error: string }
