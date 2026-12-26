/** Phase 18 step 2: social media accounts, connected through official sign-in or an official access token. */

export const SOCIAL_MAX_PER_PLATFORM = 10

export interface SocialPlatformInfo {
  key: SocialPlatform
  label: string
  /** Official browser sign-in from DDCC is possible (the platform accepts a redirect to this computer). */
  signIn: boolean
  /** Extra ID the platform needs besides the token (WhatsApp: phone number ID). */
  extraRef?: string
  /** Where to create the developer app or the token. */
  developerUrl: string
  /** Costs, reviews and limits, as plainly as we know them. Always check the platform's current terms. */
  note: string
  /** The platform charges for API access or limits it heavily. */
  paidOrLimited: boolean
  /** Connected only to read visitor numbers (Google Analytics / Search Console); never posts. */
  statsOnly?: boolean
}

export const SOCIAL_PLATFORMS = [
  { key: 'FACEBOOK', label: 'Facebook (Pages)', signIn: true, developerUrl: 'https://developers.facebook.com/apps', paidOrLimited: false, note: 'Free API. Meta reviews the app before it may post for Pages other than your own test setup.' },
  { key: 'INSTAGRAM', label: 'Instagram (professional account)', signIn: false, developerUrl: 'https://developers.facebook.com/apps', paidOrLimited: false, note: 'Free API for business and creator accounts. Meta app review needed. Sign-in needs an https web address, so paste a token from Meta\u2019s developer tools.' },
  { key: 'THREADS', label: 'Threads', signIn: false, developerUrl: 'https://developers.facebook.com/apps', paidOrLimited: false, note: 'Free API. Meta app review needed. Sign-in needs an https web address, so paste a token from Meta\u2019s developer tools.' },
  { key: 'WHATSAPP', label: 'WhatsApp Business', signIn: false, extraRef: 'Phone number ID', developerUrl: 'https://business.facebook.com/settings/system-users', paidOrLimited: true, note: 'Uses a system-user token and the phone number ID from Meta Business. Meta charges for business messages.' },
  { key: 'LINKEDIN', label: 'LinkedIn', signIn: true, developerUrl: 'https://www.linkedin.com/developers/apps', paidOrLimited: false, note: 'Free API. Add the products \u201cSign In with LinkedIn using OpenID Connect\u201d and \u201cShare on LinkedIn\u201d to your app.' },
  { key: 'YOUTUBE', label: 'YouTube', signIn: true, developerUrl: 'https://console.cloud.google.com/apis/credentials', paidOrLimited: false, note: 'Free API with a daily quota. Until Google verifies the app, uploads stay private.' },
  { key: 'X', label: 'X (Twitter)', signIn: true, developerUrl: 'https://developer.x.com/en/portal/dashboard', paidOrLimited: true, note: 'Posting through the API needs an X developer plan; the free level is very limited and higher levels cost money.' },
  { key: 'TIKTOK', label: 'TikTok', signIn: false, developerUrl: 'https://developers.tiktok.com/apps', paidOrLimited: false, note: 'Free API. Until TikTok audits the app, posts are private. Sign-in needs an https web address, so paste a token.' },
  { key: 'PINTEREST', label: 'Pinterest', signIn: true, developerUrl: 'https://developers.pinterest.com/apps', paidOrLimited: false, note: 'Free API. New apps start with limited (trial) access until Pinterest approves them.' },
  { key: 'GOOGLE', label: 'Google (Analytics & Search Console)', signIn: true, statsOnly: true, developerUrl: 'https://console.cloud.google.com/apis/credentials', paidOrLimited: false, note: 'Free APIs. In your Google Cloud project enable “Google Analytics Data API” and “Google Search Console API”. DDCC asks for read-only access and never posts with this account. Then add it as a visitor source.' }
] as const

export const platformInfo = (k: SocialPlatform): SocialPlatformInfo => SOCIAL_PLATFORMS.find((p) => p.key === k) as SocialPlatformInfo

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]['key']

/** The address to register in each developer app for browser sign-in. */
export const SOCIAL_REDIRECT_PORT = 47811
export const SOCIAL_REDIRECT_URI = `http://127.0.0.1:${SOCIAL_REDIRECT_PORT}/callback`

export interface SocialAppRow {
  platform: SocialPlatform
  clientId: string
  hasSecret: boolean
  updatedAt: string
}

export interface SocialAccountRow {
  id: string
  platform: SocialPlatform
  label: string
  /** The platform's own ID and name for the account, as it reported them. */
  accountId: string
  accountName: string
  method: 'signin' | 'token'
  extraRef: string | null
  tokenHint: string
  expiresAt: string | null
  canRefresh: boolean
  usableHere: boolean
  lastCheckedAt: string | null
  lastError: string | null
  createdAt: string
}

export type SocialAccountResult = { ok: true; account: SocialAccountRow } | { ok: false; error: string }

export interface SignInStatus {
  state: 'waiting' | 'done' | 'failed'
  platform: SocialPlatform
  account?: SocialAccountRow
  error?: string
}
