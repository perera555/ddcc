// Phase 5 step 3: relationship map between the apps of one project, from evidence only.

export type RelationKind = 'configured' | 'calls' | 'package'

export const RELATION_TEXT: Record<RelationKind, string> = {
  configured: 'set in DDCC ("Needs running first")',
  calls: 'calls its local address',
  package: 'uses it as a code package'
}

export interface RelationEvidence {
  /** Path relative to the app folder, "/" separators. */
  file: string
  line: number
  /** The matching line, shortened; values that look like secrets are masked. */
  text: string
}

export interface AppRelation {
  fromId: string
  toId: string
  kind: RelationKind
  evidence: RelationEvidence[]
}

export interface RelationApp {
  id: string
  name: string
  role: string
  port: number | null
  framework: string | null
  /** Database technologies the scan saw ("Prisma (postgresql)"). */
  databases: string[]
  /** Migration folders found (relative paths). */
  migrations: string[]
  ownsMigrations: boolean
  /** Folder missing or unreadable. */
  missing: boolean
}

export interface ProjectRelations {
  apps: RelationApp[]
  links: AppRelation[]
  /** Plain-language warnings, e.g. more than one app with migrations. */
  notes: string[]
  /** Files read per app (limited), so the reader knows how deep the look went. */
  scanned: number
  truncated: boolean
}
