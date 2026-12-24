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
