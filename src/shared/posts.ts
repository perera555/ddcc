import type { PostMetrics } from './marketing-reports'
import type { SocialPlatform } from './social'

/** Phase 18 step 3: posts, approved by an administrator before anything is published. */

/** How DDCC can publish to each platform. 'copy' = DDCC prepares the text; you post it yourself. */
export const POST_SUPPORT: Record<SocialPlatform, { mode: 'direct' | 'copy'; maxChars: number; needsImage?: boolean; needsTarget?: 'page' | 'board'; why?: string }> = {
  FACEBOOK: { mode: 'direct', maxChars: 63206, needsTarget: 'page' },
  INSTAGRAM: { mode: 'direct', maxChars: 2200, needsImage: true },
  THREADS: { mode: 'direct', maxChars: 500 },
  X: { mode: 'direct', maxChars: 280 },
  LINKEDIN: { mode: 'direct', maxChars: 3000 },
  PINTEREST: { mode: 'direct', maxChars: 500, needsImage: true, needsTarget: 'board' },
  TIKTOK: { mode: 'copy', maxChars: 2200, why: 'TikTok only takes videos and photos through its API; video posting comes later.' },
  YOUTUBE: { mode: 'copy', maxChars: 5000, why: 'YouTube takes videos only; video upload comes later.' },
  WHATSAPP: { mode: 'copy', maxChars: 4096, why: 'WhatsApp is for messages to customers, not posts; messaging comes with campaigns.' },
  GOOGLE: { mode: 'copy', maxChars: 0, why: 'Connected only to read visitor numbers; it cannot post.' }
}

/** A scheduled post more than this late (DDCC was closed) is not published by itself; it waits for you. */
export const POST_LATE_LIMIT_HOURS = 6

export type PostStatus = 'draft' | 'approved' | 'publishing' | 'done' | 'partly' | 'failed' | 'missed' | 'cancelled'
export type TargetStatus = 'pending' | 'published' | 'failed' | 'copy' | 'posted-by-you'

export interface PostTargetInput {
  accountId: string
  /** Facebook Page ID or Pinterest board ID. */
  targetRef?: string
  targetName?: string
}

export interface SavePostInput {
  id?: string
  text: string
  link?: string
  imageUrl?: string
  /** ISO time, or empty for "publish when I click Publish now". */
  scheduledAt?: string
  targets: PostTargetInput[]
  campaignId?: string
}

export interface PostTargetRow {
  id: string
  accountId: string | null
  platform: SocialPlatform
  accountName: string
  targetRef: string | null
  targetName: string | null
  status: TargetStatus
  remoteId: string | null
  remoteUrl: string | null
  error: string | null
  publishedAt: string | null
  /** Results as the platform reported them (Phase 18 step 5). */
  metrics: PostMetrics | null
  metricsAt: string | null
  metricsError: string | null
}

export interface PostRow {
  id: string
  text: string
  link: string | null
  imageUrl: string | null
  status: PostStatus
  scheduledAt: string | null
  campaignId: string | null
  approvedBy: string | null
  approvedAt: string | null
  createdAt: string
  updatedAt: string
  targets: PostTargetRow[]
  /** Problems that block approval (too long, missing picture, ...). */
  problems: string[]
}

export type PostResult = { ok: true; post: PostRow } | { ok: false; error: string; problems?: string[] }
