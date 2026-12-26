/** Phase 18 step 4: campaigns, free promotion for chosen customers, and paid boosts you run yourself. */

export const CAMPAIGN_STATUSES = ['planned', 'active', 'finished', 'cancelled'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]

export interface CampaignPostRef {
  id: string
  text: string
  status: string
  scheduledAt: string | null
  platforms: string[]
}

export interface CampaignRow {
  id: string
  name: string
  goal: string | null
  websiteUrl: string | null
  startsOn: string | null
  endsOn: string | null
  /** Your planned budget (information only: DDCC never spends money). */
  budgetPlanned: string | null
  currency: string | null
  status: CampaignStatus
  posts: CampaignPostRef[]
  boosts: number
  /** Sum of the amounts you recorded as actually spent on its boosts. */
  spentRecorded: string | null
  createdAt: string
}

export interface SaveCampaignInput {
  id?: string
  name: string
  goal?: string
  websiteUrl?: string
  startsOn?: string
  endsOn?: string
  budgetPlanned?: string
  currency?: string
}

export type CampaignResult = { ok: true; campaign: CampaignRow } | { ok: false; error: string }

// ---------- free promotion ----------

export interface PromotionSettings {
  /** How many customers may have free promotion at the same time (0 = off). */
  maxFreeCustomers: number
  activeGrants: number
}

export interface PromotionGrantRow {
  userId: string
  username: string
  fullName: string
  perMonth: number
  usedThisMonth: number
  active: boolean
  note: string | null
}

export type RequestStatus = 'pending' | 'approved' | 'rejected'

export interface PromotionRequestRow {
  id: string
  userId: string
  username: string
  url: string
  text: string
  month: string
  status: RequestStatus
  reason: string | null
  postId: string | null
  postStatus: string | null
  createdAt: string
  decidedAt: string | null
}

export interface MyPromotion {
  grant: { perMonth: number; usedThisMonth: number; left: number } | null
  requests: PromotionRequestRow[]
}

// ---------- paid boosts ----------

export const BOOST_STATUSES = ['planned', 'approved', 'launched', 'finished', 'cancelled'] as const
export type BoostStatus = (typeof BOOST_STATUSES)[number]

export interface BoostRow {
  id: string
  campaignId: string | null
  campaignName: string | null
  platform: string
  what: string
  budget: string
  currency: string
  days: number
  audience: string | null
  status: BoostStatus
  approvedBy: string | null
  approvedAt: string | null
  spent: string | null
  results: string | null
  createdAt: string
}

export interface SaveBoostInput {
  id?: string
  campaignId?: string
  platform: string
  what: string
  budget: string
  currency: string
  days: number
  audience?: string
}

export type BoostResult = { ok: true; boost: BoostRow } | { ok: false; error: string }

/** Where you start a boost yourself (DDCC does not launch adverts or spend money). */
export const ADS_MANAGERS: Record<string, string> = {
  FACEBOOK: 'https://adsmanager.facebook.com',
  INSTAGRAM: 'https://adsmanager.facebook.com',
  THREADS: 'https://adsmanager.facebook.com',
  WHATSAPP: 'https://adsmanager.facebook.com',
  LINKEDIN: 'https://www.linkedin.com/campaignmanager',
  YOUTUBE: 'https://ads.google.com',
  X: 'https://ads.x.com',
  TIKTOK: 'https://ads.tiktok.com',
  PINTEREST: 'https://ads.pinterest.com'
}

/** Phase 18 step 6d: launch checklist of a campaign, worked out from what DDCC really has (nothing ticked by hand). */
export interface LaunchStep {
  key: string
  label: string
  done: boolean
  /** What was found, or what is missing. */
  detail: string
  /** Where in DDCC to do it. */
  where: string
}
export type LaunchChecklistResult = { ok: true; steps: LaunchStep[]; done: number } | { ok: false; error: string }
