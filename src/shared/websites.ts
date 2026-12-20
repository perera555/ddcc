// Websites registry (Phase 12 step 4): the sites the administrator manages and protects.
import type { SeverityKey } from './security'

export type SiteEnvironmentKey = 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT' | 'OTHER'
export const SITE_ENVIRONMENTS: Array<{ key: SiteEnvironmentKey; label: string }> = [
  { key: 'PRODUCTION', label: 'Production' },
  { key: 'STAGING', label: 'Staging' },
  { key: 'DEVELOPMENT', label: 'Development' },
  { key: 'OTHER', label: 'Other' }
]

/** Suggestions only; any short text is accepted. */
export const HOSTING_OPTIONS = ['Vercel', 'Cloudflare Pages', 'Netlify', 'VPS', 'Shared hosting', 'This computer (DDCC)', 'GitHub Pages', 'Other'] as const

export interface WebsiteInput {
  url: string
  name?: string
  environment?: SiteEnvironmentKey
  hosting?: string
  projectId?: string | null
  notes?: string
  /** "I own this website or have written permission to test it" – required. */
  ownershipConfirmed?: boolean
}

export interface WebsiteUpdate extends Partial<Omit<WebsiteInput, 'url' | 'ownershipConfirmed'>> {
  id: string
}

export interface WebsiteRow {
  id: string
  name: string
  url: string
  domain: string
  environment: SiteEnvironmentKey
  hosting: string | null
  projectId: string | null
  projectName: string | null
  notes: string | null
  ownershipConfirmedAt: string
  archived: boolean
  createdAt: string
  /** Open findings from the linked project's latest secrets and package checks (real results only). */
  projectFindings: { counts: Record<SeverityKey, number>; checkedAt: string | null; kinds: string[] } | null
}

export type WebsiteResult = { ok: true; website: WebsiteRow } | { ok: false; error: string; field?: keyof WebsiteInput }

export const MAX_URL = 2048

/** Checks and normalises a website address. Only http(s); no user name or password; a real host name. */
export function normaliseSiteUrl(raw: string): { ok: true; url: string; domain: string } | { ok: false; error: string } {
  let text = String(raw ?? '').trim()
  if (!text) return { ok: false, error: 'Enter the website address.' }
  if (text.length > MAX_URL) return { ok: false, error: 'The address is too long.' }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`
  let u: URL
  try {
    u = new URL(text)
  } catch {
    return { ok: false, error: 'This is not a valid website address.' }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Only http:// and https:// addresses can be added.' }
  if (u.username || u.password) return { ok: false, error: 'Remove the user name or password from the address. Sign-in details are never stored in addresses.' }
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')
  if (!host || (!isIp && host !== 'localhost' && !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(host))) {
    return { ok: false, error: 'The address needs a full host name, such as example.com.' }
  }
  const port = u.port ? `:${u.port}` : ''
  const path = u.pathname.replace(/\/+$/, '')
  return { ok: true, url: `${u.protocol}//${host}${port}${path}`, domain: host }
}

/** "www.shop.example.com" → "Shop". */
export function suggestSiteName(domain: string): string {
  const parts = domain.replace(/^www\./, '').split('.')
  const main = parts.length > 2 ? parts[0]! : parts.length === 2 ? parts[0]! : domain
  return main ? main.charAt(0).toUpperCase() + main.slice(1) : domain
}
