/** Phase 18 step 5: marketing reports – only numbers DDCC recorded itself or a platform reported. */

export interface PostMetrics {
  views: number | null
  likes: number | null
  comments: number | null
  shares: number | null
  clicks: number | null
}

export const METRIC_KEYS = ['views', 'likes', 'comments', 'shares', 'clicks'] as const
export type MetricKey = (typeof METRIC_KEYS)[number]

/** Totals: null means no platform reported that number in the period. */
export type MetricTotals = Record<MetricKey, number | null>

export interface PlatformLine extends MetricTotals {
  platform: string
  published: number
  failed: number
  /** Published posts whose results were fetched at least once. */
  withResults: number
}

export interface CampaignLine extends MetricTotals {
  id: string
  name: string
  status: string
  posts: number
  published: number
  budgetPlanned: string | null
  currency: string | null
  spent: Array<{ currency: string; amount: string }>
}

export interface MarketingReport {
  days: number
  from: string
  to: string
  madeAt: string
  totals: MetricTotals & { published: number; failed: number; byHand: number }
  platforms: PlatformLine[]
  campaigns: CampaignLine[]
  /** Oldest "results fetched at" among published posts in the period (null = never fetched). */
  oldestResults: string | null
  boosts: { spent: Array<{ currency: string; amount: string }>; approvedNotFinished: Array<{ currency: string; amount: string }>; finished: number }
  promotion: { activeGrants: number; requests: { pending: number; approved: number; rejected: number } }
  visitors: null | { source: string; total: number | null; pageviews: number | null; fromSocial: Array<{ name: string; count: number }>; meaning: string; error?: string }
}

export type MarketingReportResult = { ok: true; report: MarketingReport } | { ok: false; error: string }

/** Referrer host names counted as "came from social media". */
export const SOCIAL_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|m\.facebook\.com|l\.facebook\.com)$/i, 'Facebook'],
  [/(^|\.)instagram\.com$/i, 'Instagram'],
  [/(^|\.)threads\.net$/i, 'Threads'],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/i, 'X'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/i, 'LinkedIn'],
  [/(^|\.)(youtube\.com|youtu\.be)$/i, 'YouTube'],
  [/(^|\.)tiktok\.com$/i, 'TikTok'],
  [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/i, 'Pinterest'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/i, 'WhatsApp']
]
/** Analytics tools name sources by word (Plausible: "Facebook"). */
export function socialName(source: string): string | null {
  const s = source.trim()
  for (const [re, name] of SOCIAL_HOSTS) if (re.test(s) || s.toLowerCase() === name.toLowerCase()) return name
  return null
}
