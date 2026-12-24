// Phase 14: Commercial Product Studio.
import type { SeverityKey } from './security'

/** How a dependency licence is treated when the product is sold. Automated sorting only – never legal clearance. */
export type LicenceCategory = 'permissive' | 'weak-copyleft' | 'strong-copyleft' | 'restricted' | 'unknown'

export const LICENCE_CATEGORY_TEXT: Record<LicenceCategory, { label: string; meaning: string }> = {
  permissive: { label: 'Permissive', meaning: 'Usually fine in a sold product; keep the copyright and licence notice (DDCC puts them in the third-party notices).' },
  'weak-copyleft': { label: 'Weak copyleft', meaning: 'Usable when kept as a separate library; changes to the library itself must be shared. Check how it is included.' },
  'strong-copyleft': { label: 'Strong copyleft', meaning: 'GPL / AGPL style: selling closed-source software that includes it is usually not allowed. Needs human review.' },
  restricted: { label: 'Commercial restriction', meaning: 'Non-commercial, source-available or "no licence" terms. Needs human review or a paid licence from the author.' },
  unknown: { label: 'Unknown', meaning: 'No licence could be read. Find the licence before selling.' }
}

export interface SbomComponent {
  name: string
  version: string
  /** As written by the package (SPDX expression where given). */
  licence: string | null
  category: LicenceCategory
  /** Name of the app that uses it. */
  app: string
  /** npm, composer */
  ecosystem: 'npm' | 'composer'
}

export interface ProductReviewSecret {
  app: string
  severity: SeverityKey
  title: string
  file: string
  line: number
  /** Masked, e.g. "ghp_…x9 (40 characters)". */
  evidence: string
}

export interface ProductReview {
  at: string
  apps: { id: string; name: string; path: string; missing: boolean }[]
  secrets: { counts: Record<SeverityKey, number>; hits: ProductReviewSecret[]; filesChecked: number; truncated: boolean }
  /** Files that must never be in a customer package (.env, keys, certificates, tokens…). Names only; never opened. */
  privateFiles: { app: string; file: string; why: string }[]
  components: SbomComponent[]
  licenceCounts: Record<LicenceCategory, number>
  /** Dependency lists DDCC could not read, and why. */
  notAnalysed: { app: string; why: string }[]
  /** The project's own licence as written in its files (null = none found). */
  ownLicence: string | null
  /** Must be fixed or reviewed before final packaging. */
  blockers: string[]
  warnings: string[]
}

export interface ProductRow {
  id: string
  projectId: string | null
  projectName: string | null
  name: string
  version: string
  apps: { id: string; name: string }[]
  reviewedAt: string | null
  /** Short state of the last review. */
  reviewState: 'none' | 'blocked' | 'warnings' | 'ok'
  createdAt: string
}

export interface ProductInput {
  id?: string
  projectId: string
  name: string
  version: string
  appIds: string[]
}

export const PRODUCT_VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,20})?$/

// ── Phase 14 step 2: branding and customers ─────────────────────────────────

export interface ProductBranding {
  productName: string
  company: string
  website: string
  supportEmail: string
  /** #rrggbb */
  primaryColor: string
  accentColor: string
  /** File name of the logo copied into DDCC's data folder (null = none). */
  logo: string | null
  copyright: string
}

export const EMPTY_BRANDING: ProductBranding = { productName: '', company: '', website: '', supportEmail: '', primaryColor: '#2563eb', accentColor: '#0ea5e9', logo: null, copyright: '' }

/** A setting every customer copy gets (for example SITE_TITLE). Never a password or key: those are entered at installation. */
export interface ProductSetting {
  key: string
  label: string
  default: string
}

export interface ProductCustomerRow {
  id: string
  name: string
  email: string | null
  /** Only the fields that differ from the product's branding. */
  branding: Partial<ProductBranding>
  values: Record<string, string>
  notes: string | null
}

export interface ProductDetail {
  id: string
  name: string
  version: string
  branding: ProductBranding
  settings: ProductSetting[]
  customers: ProductCustomerRow[]
}

/** What a customer package would carry: product branding with the customer's changes, and every setting filled in. */
export interface ProductConfigPreview {
  customer: string | null
  branding: ProductBranding
  settings: Record<string, string>
  /** Settings with no value (neither the customer's nor a default). */
  empty: string[]
}

export const SETTING_KEY_RE = /^[A-Z][A-Z0-9_]{1,63}$/
/** Setting names that point to secrets: refused – secrets are never stored in a product or a package. */
export const SECRET_KEY_RE = /(PASS|SECRET|TOKEN|PRIVATE|API_?KEY|ACCESS_?KEY|CREDENTIAL|DATABASE_URL|DSN|SALT|SIGNING)/i

// ── Phase 14 step 3: final package ──────────────────────────────────────────

export interface PackagePlan {
  /** Present only when nothing blocks; approve with it within 15 minutes. */
  token: string | null
  customer: string | null
  fileName: string
  apps: { name: string; build: string | null; files: number; bytes: number }[]
  /** Generated: licence, notices, SBOM, docs, branding/settings. */
  documents: string[]
  /** Left out of the package (private files, source maps). */
  excluded: { file: string; why: string }[]
  bytes: number
  blockers: string[]
  warnings: string[]
}

export interface PackageRow {
  file: string
  bytes: number
  sha256: string | null
  createdAt: string
}
