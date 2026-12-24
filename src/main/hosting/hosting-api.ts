import { createHash } from 'node:crypto'
import type { HostingProviderKey, HostingResource } from '../../shared/hosting'
import type { SeverityKey } from '../../shared/security'

/**
 * Read-only clients for the hosting providers' official APIs. Every request goes through apiGet:
 * GET only, fixed API hosts, the token only in the Authorization header, 20 s limit.
 * Nothing here can change anything at the provider.
 */

const BASE: Record<HostingProviderKey, string> = {
  VERCEL: 'https://api.vercel.com',
  NETLIFY: 'https://api.netlify.com',
  CLOUDFLARE: 'https://api.cloudflare.com',
  GITHUB: 'https://api.github.com'
}

let testRoutes: Partial<Record<HostingProviderKey, string>> | null = null
/** Smoke tests only: send a provider's requests to a local stand-in server. */
export function setHostingTestRoutes(r: typeof testRoutes): void {
  if (process.env['DDCC_SMOKE_TEST'] === '1') testRoutes = r
}

/** The API address for a provider (a local stand-in during smoke tests). */
export const providerBase = (provider: HostingProviderKey): string => testRoutes?.[provider] ?? BASE[provider]

export class HostingApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message)
  }
}

export async function apiGet<T = any>(provider: HostingProviderKey, token: string, path: string): Promise<T> {
  if (!path.startsWith('/') || path.includes('..') || /[\r\n]/.test(path)) throw new HostingApiError('Bad request path.', null)
  const base = testRoutes?.[provider] ?? BASE[provider]
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'DDCC-HostingCheck/0.1 (read-only)' }
  if (provider === 'GITHUB') Object.assign(headers, { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' })
  let res: Response
  try {
    res = await fetch(base + path, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(20000) })
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'no answer within 20 seconds' : e.message) : String(e)
    throw new HostingApiError(`Could not reach ${base.replace('https://', '')} (${msg}).`, null)
  }
  if (res.status === 401) throw new HostingApiError('The token was refused: it is wrong, expired or revoked.', 401)
  if (res.status === 403) throw new HostingApiError('The token is not allowed to read this (missing permission or plan feature).', 403)
  if (res.status === 404) throw new HostingApiError('Not found (or the token cannot see it).', 404)
  if (res.status === 429) throw new HostingApiError('The provider says too many requests; try again in a few minutes.', 429)
  if (!res.ok) throw new HostingApiError(`The provider answered ${res.status}.`, res.status)
  return (await res.json()) as T
}

export interface ProviderHit {
  severity: SeverityKey
  rule: string
  title: string
  file: string
  line: number
  evidence: string
  fingerprint: string
  recommendation: string
}

const ago = (iso: string | number | null | undefined): string => {
  if (!iso) return 'unknown time'
  const ms = Date.now() - new Date(iso).getTime()
  const h = Math.round(ms / 3600000)
  return h < 1 ? 'less than an hour ago' : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
}
const fp = (...p: string[]): string => createHash('sha256').update(p.join('|')).digest('hex')

/** Checks the token and returns the account name. */
export async function verifyToken(provider: HostingProviderKey, token: string): Promise<string> {
  switch (provider) {
    case 'VERCEL': {
      const r = await apiGet<{ user?: { username?: string; name?: string } }>('VERCEL', token, '/v2/user')
      return r.user?.username ?? r.user?.name ?? 'Vercel account'
    }
    case 'NETLIFY': {
      const r = await apiGet<{ full_name?: string; slug?: string; email?: string }>('NETLIFY', token, '/api/v1/user')
      return r.full_name || r.slug || 'Netlify account'
    }
    case 'CLOUDFLARE': {
      const r = await apiGet<{ success?: boolean; result?: Array<{ account?: { name?: string } }> }>('CLOUDFLARE', token, '/client/v4/zones?per_page=5')
      if (!r.success) throw new HostingApiError('Cloudflare did not accept the token.', null)
      return r.result?.[0]?.account?.name ?? 'Cloudflare account (no zones visible yet)'
    }
    case 'GITHUB': {
      const r = await apiGet<{ login?: string }>('GITHUB', token, '/user')
      return r.login ?? 'GitHub account'
    }
  }
}

/** Projects / sites / zones / repositories the token can see. */
export async function listResources(provider: HostingProviderKey, token: string): Promise<{ resources: HostingResource[]; note: string | null }> {
  switch (provider) {
    case 'VERCEL': {
      const teams = await apiGet<{ teams?: Array<{ id: string; name: string }> }>('VERCEL', token, '/v2/teams?limit=20').catch(() => ({ teams: [] }))
      const scopes: Array<{ id: string; name: string | null }> = [{ id: '', name: null }, ...(teams.teams ?? []).map((t) => ({ id: t.id, name: t.name }))]
      const out: HostingResource[] = []
      for (const sc of scopes) {
        const q = sc.id ? `&teamId=${encodeURIComponent(sc.id)}` : ''
        const r = await apiGet<{ projects?: Array<{ id: string; name: string; framework?: string | null }> }>('VERCEL', token, `/v9/projects?limit=100${q}`).catch(() => ({ projects: [] }))
        for (const p of r.projects ?? []) out.push({ id: `${sc.id}:${p.id}`, name: sc.name ? `${sc.name} / ${p.name}` : p.name, detail: p.framework ?? 'project', url: null })
      }
      return { resources: out, note: null }
    }
    case 'NETLIFY': {
      const r = await apiGet<Array<{ id: string; name: string; ssl_url?: string; url?: string; custom_domain?: string | null; published_deploy?: { state?: string; created_at?: string } | null }>>('NETLIFY', token, '/api/v1/sites?per_page=100&filter=all')
      return {
        resources: r.map((s) => ({ id: s.id, name: s.custom_domain || s.name, detail: `${s.name}${s.published_deploy ? ` · published ${ago(s.published_deploy.created_at)}` : ''}`, url: s.ssl_url || s.url || null })),
        note: null
      }
    }
    case 'CLOUDFLARE': {
      const r = await apiGet<{ result?: Array<{ id: string; name: string; status: string; plan?: { name?: string } }> }>('CLOUDFLARE', token, '/client/v4/zones?per_page=50')
      return { resources: (r.result ?? []).map((z) => ({ id: z.id, name: z.name, detail: `${z.status}${z.plan?.name ? ` · ${z.plan.name}` : ''}`, url: `https://${z.name}` })), note: null }
    }
    case 'GITHUB': {
      const r = await apiGet<Array<{ full_name: string; private: boolean; html_url: string; pushed_at?: string }>>('GITHUB', token, '/user/repos?per_page=100&sort=updated')
      return { resources: r.map((x) => ({ id: x.full_name, name: x.full_name, detail: `${x.private ? 'private' : 'public'} · pushed ${ago(x.pushed_at)}`, url: x.html_url })), note: r.length === 100 ? 'Showing the 100 most recently updated repositories.' : null }
    }
  }
}

/** What the account says about one resource, as facts and findings. Each part that cannot be read becomes a fact, not a failure. */
export async function resourceFacts(provider: HostingProviderKey, token: string, resourceId: string, label: string): Promise<{ facts: string[]; hits: ProviderHit[] }> {
  const facts: string[] = []
  const hits: ProviderHit[] = []
  const hit = (severity: SeverityKey, rule: string, title: string, evidence: string, recommendation: string): void => {
    hits.push({ severity, rule, title, file: label, line: 0, evidence, recommendation, fingerprint: fp(provider, resourceId, rule, evidence.slice(0, 80)) })
  }
  const part = async (what: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
    } catch (e) {
      facts.push(`${what}: could not read (${e instanceof Error ? e.message : String(e)})`)
    }
  }

  if (provider === 'VERCEL') {
    const [teamId, projectId] = resourceId.includes(':') ? resourceId.split(':') : ['', resourceId]
    const q = teamId ? `&teamId=${encodeURIComponent(teamId!)}` : ''
    await part('Deployments', async () => {
      const r = await apiGet<{ deployments?: Array<{ state?: string; readyState?: string; created?: number; url?: string }> }>('VERCEL', token, `/v6/deployments?projectId=${encodeURIComponent(projectId!)}&target=production&limit=5${q}`)
      const d = r.deployments?.[0]
      if (!d) return void facts.push('No production deployment yet.')
      const state = (d.state ?? d.readyState ?? 'unknown').toUpperCase()
      facts.push(`Latest production deployment: ${state.toLowerCase()} (${ago(d.created)})`)
      if (state === 'ERROR') hit('HIGH', 'vercel-deploy-failed', 'The latest production deployment failed', `Vercel deployment ${d.url ?? ''} ${ago(d.created)}`, 'Open the deployment in Vercel, read the build log and fix the error; the site keeps serving the last good deployment until then.')
    })
    await part('Domains', async () => {
      const r = await apiGet<{ domains?: Array<{ name: string; verified?: boolean }> }>('VERCEL', token, `/v9/projects/${encodeURIComponent(projectId!)}/domains?limit=20${q}`)
      const names = (r.domains ?? []).slice(0, 5)
      facts.push(`Domains: ${names.map((d) => d.name).join(', ') || 'none'}`)
      for (const d of names) {
        if (d.verified === false) hit('MEDIUM', 'vercel-domain-unverified', `Domain ${d.name} is not verified in Vercel`, d.name, 'In Vercel › Project › Settings › Domains, add the TXT/DNS record Vercel shows so the domain is verified.')
        const c = await apiGet<{ misconfigured?: boolean }>('VERCEL', token, `/v6/domains/${encodeURIComponent(d.name)}/config${teamId ? `?teamId=${encodeURIComponent(teamId)}` : ''}`).catch(() => null)
        if (c?.misconfigured) hit('HIGH', 'vercel-domain-misconfigured', `Domain ${d.name} does not point to Vercel correctly`, d.name, 'Vercel › Project › Settings › Domains shows the DNS records it expects; set them at your DNS provider. Until then the certificate cannot renew.')
      }
    })
  }

  if (provider === 'NETLIFY') {
    await part('Site', async () => {
      const s = await apiGet<{ ssl?: boolean; force_ssl?: boolean; custom_domain?: string | null; ssl_url?: string }>('NETLIFY', token, `/api/v1/sites/${encodeURIComponent(resourceId)}`)
      facts.push(`HTTPS certificate: ${s.ssl ? 'yes' : 'no'} · Force HTTPS: ${s.force_ssl ? 'on' : 'off'}`)
      if (!s.ssl && s.custom_domain) hit('HIGH', 'netlify-no-https', 'No HTTPS certificate for the custom domain', s.custom_domain, 'Netlify › Site › Domain management › HTTPS › Verify DNS configuration, then "Provision certificate".')
      else if (s.ssl && s.force_ssl === false) hit('MEDIUM', 'netlify-force-https-off', '"Force HTTPS" is off', 'force_ssl: false', 'Netlify › Site › Domain management › HTTPS: turn on "Force HTTPS" so http visitors are redirected.')
    })
    await part('Deploys', async () => {
      const r = await apiGet<Array<{ state?: string; created_at?: string; context?: string; error_message?: string | null }>>('NETLIFY', token, `/api/v1/sites/${encodeURIComponent(resourceId)}/deploys?per_page=10`)
      const d = r.find((x) => (x.context ?? 'production') === 'production')
      if (!d) return void facts.push('No production deploy yet.')
      facts.push(`Latest production deploy: ${d.state ?? 'unknown'} (${ago(d.created_at)})`)
      if (d.state === 'error') hit('HIGH', 'netlify-deploy-failed', 'The latest production deploy failed', (d.error_message ?? '').slice(0, 200) || `deploy ${ago(d.created_at)}`, 'Open the deploy log in Netlify and fix the build; the site keeps the last published deploy until then.')
    })
  }

  if (provider === 'CLOUDFLARE') {
    const z = encodeURIComponent(resourceId)
    const setting = async (name: string): Promise<string | null> => (await apiGet<{ result?: { value?: unknown } }>('CLOUDFLARE', token, `/client/v4/zones/${z}/settings/${name}`)).result?.value as string | null
    await part('Zone', async () => {
      const r = await apiGet<{ result?: { status?: string; paused?: boolean } }>('CLOUDFLARE', token, `/client/v4/zones/${z}`)
      facts.push(`Zone status: ${r.result?.status ?? 'unknown'}${r.result?.paused ? ' (paused)' : ''}`)
      if (r.result?.status && r.result.status !== 'active') hit('HIGH', 'cf-zone-not-active', `The Cloudflare zone is "${r.result.status}"`, r.result.status, 'Point the domain\'s name servers to the two Cloudflare name servers shown in the dashboard (at your registrar).')
      if (r.result?.paused) hit('MEDIUM', 'cf-zone-paused', 'Cloudflare is paused for this domain', 'paused', 'Unpause the zone in Cloudflare (Overview › Advanced actions) so traffic is protected again.')
    })
    await part('SSL/TLS', async () => {
      const ssl = await setting('ssl')
      facts.push(`SSL/TLS mode: ${ssl ?? 'unknown'}`)
      if (ssl === 'off') hit('HIGH', 'cf-ssl-off', 'Cloudflare SSL/TLS is off', 'ssl: off', 'Cloudflare › SSL/TLS › Overview: choose "Full (strict)" (needs a valid certificate on the server; Cloudflare Origin CA certificates are free).')
      else if (ssl === 'flexible') hit('HIGH', 'cf-ssl-flexible', 'Cloudflare SSL is "Flexible": traffic to your server is not encrypted', 'ssl: flexible', 'Install a certificate on the server (Cloudflare Origin CA is free), then switch SSL/TLS to "Full (strict)".')
      else if (ssl === 'full') hit('LOW', 'cf-ssl-not-strict', 'Cloudflare SSL is "Full", not "Full (strict)"', 'ssl: full', 'With "Full" Cloudflare accepts any certificate on the server. Use a valid one and switch to "Full (strict)".')
    })
    await part('Always Use HTTPS', async () => {
      const v = await setting('always_use_https')
      facts.push(`Always Use HTTPS: ${v ?? 'unknown'}`)
      if (v === 'off') hit('MEDIUM', 'cf-always-https-off', '"Always Use HTTPS" is off in Cloudflare', 'always_use_https: off', 'Cloudflare › SSL/TLS › Edge Certificates: turn on "Always Use HTTPS".')
    })
    await part('Minimum TLS', async () => {
      const v = await setting('min_tls_version')
      facts.push(`Minimum TLS version: ${v ?? 'unknown'}`)
      if (v === '1.0' || v === '1.1') hit('MEDIUM', 'cf-min-tls-old', `Old TLS ${v} still allowed`, `min_tls_version: ${v}`, 'Cloudflare › SSL/TLS › Edge Certificates: set "Minimum TLS Version" to 1.2.')
    })
    await part('Security level', async () => {
      const v = await setting('security_level')
      facts.push(`Security level: ${v ?? 'unknown'}`)
      if (v === 'essentially_off') hit('LOW', 'cf-security-off', 'Cloudflare security level is "Essentially off"', 'security_level: essentially_off', 'Cloudflare › Security › Settings: use "Medium" unless you have a reason not to.')
    })
  }

  if (provider === 'GITHUB') {
    const repo = resourceId.split('/').map(encodeURIComponent).join('/')
    const SEV: Record<string, SeverityKey> = { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', moderate: 'MEDIUM', low: 'LOW', note: 'INFO', warning: 'LOW', error: 'HIGH' }
    await part('Dependabot alerts', async () => {
      const r = await apiGet<Array<{ number: number; security_advisory?: { severity?: string; summary?: string; ghsa_id?: string }; dependency?: { package?: { name?: string; ecosystem?: string }; manifest_path?: string } }>>('GITHUB', token, `/repos/${repo}/dependabot/alerts?state=open&per_page=100`)
      facts.push(`Open Dependabot alerts: ${r.length}`)
      for (const a of r.slice(0, 50)) {
        hit(SEV[a.security_advisory?.severity ?? ''] ?? 'MEDIUM', `gh-dependabot-${a.number}`, `${a.dependency?.package?.name ?? 'package'}: ${a.security_advisory?.summary ?? 'vulnerability'} (Dependabot)`, `${a.dependency?.manifest_path ?? ''} ${a.security_advisory?.ghsa_id ?? ''}`.trim(), 'Merge the Dependabot pull request or update the package; see the alert on GitHub.')
      }
    })
    await part('Secret scanning alerts', async () => {
      const r = await apiGet<Array<{ number: number; secret_type_display_name?: string; created_at?: string }>>('GITHUB', token, `/repos/${repo}/secret-scanning/alerts?state=open&per_page=100`)
      facts.push(`Open secret scanning alerts: ${r.length}`)
      for (const a of r.slice(0, 50)) hit('CRITICAL', `gh-secret-${a.number}`, `${a.secret_type_display_name ?? 'Secret'} committed to the repository (GitHub secret scanning)`, `alert #${a.number}, ${ago(a.created_at)}`, 'Revoke/rotate the secret at the provider first, then remove it from the code; closing the alert alone does not make it safe.')
    })
    await part('Code scanning alerts', async () => {
      const r = await apiGet<Array<{ number: number; rule?: { security_severity_level?: string; severity?: string; description?: string }; most_recent_instance?: { location?: { path?: string; start_line?: number } } }>>('GITHUB', token, `/repos/${repo}/code-scanning/alerts?state=open&per_page=100`)
      facts.push(`Open code scanning alerts: ${r.length}`)
      for (const a of r.slice(0, 50)) {
        hit(SEV[a.rule?.security_severity_level ?? a.rule?.severity ?? ''] ?? 'MEDIUM', `gh-code-${a.number}`, `${a.rule?.description ?? 'Code problem'} (code scanning)`, `${a.most_recent_instance?.location?.path ?? ''}:${a.most_recent_instance?.location?.start_line ?? ''}`, 'Open the alert on GitHub for the explanation and fix.')
      }
    })
  }
  return { facts, hits }
}

// ---- Phase 13 step 2: deployments (read-only) ----

export type DeployProviderTarget = 'VERCEL' | 'NETLIFY' | 'CLOUDFLARE_PAGES' | 'GITHUB_PAGES'
export type RemoteDeployState = 'queued' | 'building' | 'ready' | 'error' | 'canceled'

export interface RemoteDeployment {
  id: string
  /** full commit hash the provider built ('' when it does not say) */
  commit: string
  branch: string | null
  state: RemoteDeployState
  url: string | null
  production: boolean
  createdAt: string | null
  message: string | null
}

export const providerOf = (t: DeployProviderTarget): HostingProviderKey => (t === 'CLOUDFLARE_PAGES' ? 'CLOUDFLARE' : t === 'GITHUB_PAGES' ? 'GITHUB' : t)

const teamQuery = (id: string): { team: string; project: string } => {
  const i = id.indexOf(':')
  return i < 0 ? { team: '', project: id } : { team: id.slice(0, i), project: id.slice(i + 1) }
}
const enc = encodeURIComponent

/** The projects a token can deploy to: Vercel projects, Netlify sites, Cloudflare Pages projects, GitHub repositories. */
export async function listDeployResources(target: DeployProviderTarget, token: string): Promise<HostingResource[]> {
  if (target === 'CLOUDFLARE_PAGES') {
    const accounts = await apiGet<{ result?: Array<{ id: string; name: string }> }>('CLOUDFLARE', token, '/client/v4/accounts?per_page=50')
    const out: HostingResource[] = []
    for (const a of accounts.result ?? []) {
      const r = await apiGet<{ result?: Array<{ name: string; subdomain?: string; production_branch?: string }> }>('CLOUDFLARE', token, `/client/v4/accounts/${enc(a.id)}/pages/projects`).catch(() => ({ result: [] }))
      for (const p of r.result ?? []) out.push({ id: `${a.id}:${p.name}`, name: p.name, detail: `${a.name}${p.production_branch ? ` · production branch ${p.production_branch}` : ''}`, url: p.subdomain ? `https://${p.subdomain}` : null })
    }
    return out
  }
  return (await listResources(providerOf(target), token)).resources
}

/** The branch the provider publishes as production (null when it does not say or Pages is off). */
export async function productionBranchOf(target: DeployProviderTarget, token: string, id: string): Promise<string | null> {
  try {
    if (target === 'VERCEL') {
      const { team, project } = teamQuery(id)
      const r = await apiGet<{ link?: { productionBranch?: string } }>('VERCEL', token, `/v9/projects/${enc(project)}${team ? `?teamId=${enc(team)}` : ''}`)
      return r.link?.productionBranch ?? null
    }
    if (target === 'NETLIFY') {
      const r = await apiGet<{ build_settings?: { repo_branch?: string } }>('NETLIFY', token, `/api/v1/sites/${enc(id)}`)
      return r.build_settings?.repo_branch ?? null
    }
    if (target === 'CLOUDFLARE_PAGES') {
      const { team: acc, project } = teamQuery(id)
      const r = await apiGet<{ result?: { production_branch?: string } }>('CLOUDFLARE', token, `/client/v4/accounts/${enc(acc)}/pages/projects/${enc(project)}`)
      return r.result?.production_branch ?? null
    }
    const r = await apiGet<{ source?: { branch?: string } }>('GITHUB', token, `/repos/${id.split('/').map(enc).join('/')}/pages`)
    return r.source?.branch ?? null
  } catch {
    return null
  }
}

const VERCEL_STATE: Record<string, RemoteDeployState> = { READY: 'ready', ERROR: 'error', CANCELED: 'canceled', QUEUED: 'queued', INITIALIZING: 'queued', BUILDING: 'building' }
const NETLIFY_STATE = (s: string): RemoteDeployState => (s === 'ready' ? 'ready' : s === 'error' || s === 'rejected' ? 'error' : s === 'new' || s === 'enqueued' || s === 'pending_review' ? 'queued' : 'building')

/** The latest deployments of a linked project, newest first. */
export async function recentDeployments(target: DeployProviderTarget, token: string, id: string): Promise<RemoteDeployment[]> {
  if (target === 'VERCEL') {
    const { team, project } = teamQuery(id)
    const r = await apiGet<{ deployments?: Array<{ uid: string; url?: string; state?: string; readyState?: string; created?: number; target?: string | null; meta?: Record<string, string> }> }>('VERCEL', token, `/v6/deployments?projectId=${enc(project)}&limit=10${team ? `&teamId=${enc(team)}` : ''}`)
    return (r.deployments ?? []).map((d) => ({ id: d.uid, commit: d.meta?.['githubCommitSha'] ?? d.meta?.['gitlabCommitSha'] ?? '', branch: d.meta?.['githubCommitRef'] ?? null, state: VERCEL_STATE[d.readyState ?? d.state ?? ''] ?? 'building', url: d.url ? `https://${d.url}` : null, production: d.target === 'production', createdAt: d.created ? new Date(d.created).toISOString() : null, message: null }))
  }
  if (target === 'NETLIFY') {
    const r = await apiGet<Array<{ id: string; commit_ref?: string | null; branch?: string; state?: string; deploy_ssl_url?: string; created_at?: string; context?: string; error_message?: string | null }>>('NETLIFY', token, `/api/v1/sites/${enc(id)}/deploys?per_page=10`)
    return r.map((d) => ({ id: d.id, commit: d.commit_ref ?? '', branch: d.branch ?? null, state: NETLIFY_STATE(d.state ?? ''), url: d.deploy_ssl_url ?? null, production: d.context === 'production', createdAt: d.created_at ?? null, message: d.error_message ?? null }))
  }
  if (target === 'CLOUDFLARE_PAGES') {
    const { team: acc, project } = teamQuery(id)
    const r = await apiGet<{ result?: Array<{ id: string; url?: string; environment?: string; created_on?: string; deployment_trigger?: { metadata?: { branch?: string; commit_hash?: string } }; latest_stage?: { name?: string; status?: string } }> }>('CLOUDFLARE', token, `/client/v4/accounts/${enc(acc)}/pages/projects/${enc(project)}/deployments`)
    return (r.result ?? []).slice(0, 10).map((d) => {
      const st = d.latest_stage?.status ?? ''
      const state: RemoteDeployState = st === 'failure' ? 'error' : st === 'canceled' ? 'canceled' : st === 'success' && d.latest_stage?.name === 'deploy' ? 'ready' : st === 'idle' ? 'queued' : 'building'
      return { id: d.id, commit: d.deployment_trigger?.metadata?.commit_hash ?? '', branch: d.deployment_trigger?.metadata?.branch ?? null, state, url: d.url ?? null, production: d.environment === 'production', createdAt: d.created_on ?? null, message: null }
    })
  }
  const repo = id.split('/').map(enc).join('/')
  const site = await apiGet<{ html_url?: string }>('GITHUB', token, `/repos/${repo}/pages`).catch(() => ({ html_url: undefined }))
  const r = await apiGet<Array<{ url?: string; status?: string; commit?: string; created_at?: string; error?: { message?: string | null } }>>('GITHUB', token, `/repos/${repo}/pages/builds?per_page=10`)
  return r.map((b, i) => ({ id: b.url ?? `${b.commit}-${i}`, commit: b.commit ?? '', branch: null, state: b.status === 'built' ? 'ready' : b.status === 'errored' ? 'error' : b.status === 'queued' ? 'queued' : 'building', url: site.html_url ?? null, production: true, createdAt: b.created_at ?? null, message: b.error?.message ?? null }))
}
