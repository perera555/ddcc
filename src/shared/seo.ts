/** Phase 18 step 6a: website marketing check – how search engines and social media see your website. */

export type SeoStatus = 'pass' | 'warn' | 'fail' | 'info'

export interface SeoItem {
  key: string
  group: 'Search engines' | 'Sharing previews' | 'Page basics'
  label: string
  status: SeoStatus
  detail: string
  /** What to change, in plain words (only when not passing). */
  fix?: string
}

/** What a social media post with a link to this page will show (from the page's own tags). */
export interface SharePreview {
  title: string | null
  description: string | null
  image: string | null
  imageOk: boolean | null
  siteName: string | null
  url: string
}

export interface SeoCheckRow {
  id: string
  websiteId: string
  url: string
  passed: number
  warnings: number
  problems: number
  items: SeoItem[]
  preview: SharePreview | null
  error: string | null
  createdAt: string
}

export type SeoCheckResult = { ok: true; check: SeoCheckRow } | { ok: false; error: string }
