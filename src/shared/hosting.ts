// Hosting connections (Phase 12 step 11). Read-only: DDCC only reads from these accounts.

export type HostingProviderKey = 'VERCEL' | 'NETLIFY' | 'CLOUDFLARE' | 'GITHUB'

export interface HostingProviderMeta {
  key: HostingProviderKey
  label: string
  /** What a resource is called there. */
  resource: string
  /** Where to create the token, and which permissions to give it. */
  tokenUrl: string
  tokenHelp: string
  /** What DDCC reads. */
  reads: string
  /** Matching value of a website's "hosting" field. */
  hosting: string | null
}

export const HOSTING_PROVIDERS: HostingProviderMeta[] = [
  {
    key: 'VERCEL',
    label: 'Vercel',
    resource: 'project',
    tokenUrl: 'https://vercel.com/account/settings/tokens',
    tokenHelp: 'Account Settings › Tokens › Create. Vercel tokens cannot be limited to reading, so give it a short expiry and only the team you need. DDCC only reads with it.',
    reads: 'Projects, latest deployments (failed or not) and domain set-up.',
    hosting: 'Vercel'
  },
  {
    key: 'NETLIFY',
    label: 'Netlify',
    resource: 'site',
    tokenUrl: 'https://app.netlify.com/user/applications#personal-access-tokens',
    tokenHelp: 'User settings › Applications › Personal access tokens › New access token (set an expiry). Netlify tokens cannot be limited to reading; DDCC only reads with it.',
    reads: 'Sites, latest deploy, HTTPS certificate and "Force HTTPS".',
    hosting: 'Netlify'
  },
  {
    key: 'CLOUDFLARE',
    label: 'Cloudflare',
    resource: 'zone (domain)',
    tokenUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    tokenHelp: 'My Profile › API Tokens › Create Token › Custom token with read-only permissions: Zone › Zone › Read and Zone › Zone Settings › Read (all zones or the ones you want).',
    reads: 'Zones, SSL/TLS mode, "Always Use HTTPS", minimum TLS version, security level.',
    hosting: 'Cloudflare Pages'
  },
  {
    key: 'GITHUB',
    label: 'GitHub',
    resource: 'repository',
    tokenUrl: 'https://github.com/settings/personal-access-tokens/new',
    tokenHelp: 'Settings › Developer settings › Fine-grained tokens › Generate. Repository access: the repos you want. Permissions (Read-only): Metadata, Dependabot alerts, Secret scanning alerts, Code scanning alerts. To download private repositories add Contents: Read-only; to push from DDCC, Contents: Read and write.',
    reads: 'Repositories and their open security alerts (Dependabot, secret scanning, code scanning).',
    hosting: 'GitHub Pages'
  }
]

export interface HostingConnectionRow {
  id: string
  provider: HostingProviderKey
  label: string
  accountName: string | null
  /** e.g. "…a1B2": never the token. */
  tokenHint: string
  lastCheckedAt: string | null
  lastError: string | null
  /** False when this computer cannot decrypt the token (it was saved on another computer). */
  usableHere: boolean
  websites: number
  createdAt: string
}

export interface HostingResource {
  id: string
  name: string
  /** Short facts, e.g. "Next.js · last deploy ready 2 h ago". */
  detail: string
  url: string | null
  /** Open security alerts (GitHub), problems seen (others). */
  alerts?: { critical: number; high: number; other: number; note: string | null }
}

export type HostingResult = { ok: true; connection: HostingConnectionRow } | { ok: false; error: string }
export type HostingResourcesResult = { ok: true; resources: HostingResource[]; note: string | null } | { ok: false; error: string }

/** What the hosting account says about one website (added to its check). */
export interface HostingFacts {
  provider: HostingProviderKey
  resourceName: string
  facts: string[]
  error: string | null
}
