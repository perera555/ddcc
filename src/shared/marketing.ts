/** Phase 18 step 1: where DDCC reads real visitor numbers for your websites. */

export const TRAFFIC_KINDS = [
  { key: 'ACCESS_LOG', label: 'Web server access log (file)', needs: 'A log file your web server writes (Apache or nginx). Read only, on this computer. Free.' },
  { key: 'PLAUSIBLE', label: 'Plausible Analytics', needs: 'Your Plausible address (plausible.io or your own), the site domain and a Stats API key.' },
  { key: 'MATOMO', label: 'Matomo', needs: 'Your Matomo address, the site ID number and an auth token (read access is enough).' },
  { key: 'GA4', label: 'Google Analytics 4', needs: 'A Google account connected in Social media accounts (Google) and the GA4 property ID (a number, in GA4 Admin › Property details).' },
  { key: 'SEARCH_CONSOLE', label: 'Google Search Console', needs: 'A Google account connected in Social media accounts (Google) and the property exactly as in Search Console (https://example.com/ or sc-domain:example.com). Shows clicks from Google Search, not all visitors.' }
] as const
export type TrafficKind = (typeof TRAFFIC_KINDS)[number]['key']

export const TRAFFIC_DAYS = [7, 30, 90] as const

export interface TrafficSourceRow {
  id: string
  kind: TrafficKind
  label: string
  /** Analytics address (Plausible/Matomo); null for a log file. */
  baseUrl: string | null
  /** Plausible site domain or Matomo site ID. */
  siteRef: string | null
  /** Log file path (ACCESS_LOG). */
  logPath: string | null
  /** Connected Google account (GA4 / SEARCH_CONSOLE). */
  googleAccountId: string | null
  /** Last 4 characters of the key, to recognise it; never the key. */
  tokenHint: string | null
  /** False when the key was saved on another computer and cannot be read here. */
  usableHere: boolean
  lastCheckedAt: string | null
  lastError: string | null
  createdAt: string
}

export interface AddTrafficSourceInput {
  kind: TrafficKind
  label?: string
  baseUrl?: string
  siteRef?: string
  token?: string
  logPath?: string
  googleAccountId?: string
}

export type TrafficSourceResult = { ok: true; source: TrafficSourceRow } | { ok: false; error: string }

export interface TrafficDay {
  date: string
  visitors: number | null
  pageviews: number | null
}

export interface TrafficReport {
  sourceId: string
  label: string
  kind: TrafficKind
  days: number
  from: string
  to: string
  fetchedAt: string
  /** What "visitors" means for this source (it differs between tools). */
  visitorsMeaning: string
  totals: { visitors: number | null; pageviews: number | null }
  series: TrafficDay[]
  topPages: Array<{ name: string; count: number }>
  referrers: Array<{ name: string; count: number }>
  notes: string[]
}

export type TrafficResult = { ok: true; report: TrafficReport } | { ok: false; error: string }
