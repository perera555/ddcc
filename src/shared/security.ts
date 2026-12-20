// Security centre (Phase 12): checks, active sessions, sign-in locks and the audit log.

export type CheckStatus = 'ok' | 'warning' | 'problem' | 'info'

export interface SecurityCheck {
  key: string
  label: string
  status: CheckStatus
  /** Plain explanation of what was checked and what was found. */
  detail: string
}

export interface SessionRow {
  id: string
  userId: string
  userName: string
  username: string
  role: 'OWNER' | 'ADMIN' | 'USER'
  createdAt: string
  expiresAt: string
  /** The session of the person looking at the list. */
  current: boolean
  /** Whether the viewer may end it (not their own current session; only the Owner ends the Owner's). */
  canEnd: boolean
}

export interface LockedLogin {
  login: string
  minutesLeft: number
}

export interface SecurityReport {
  checkedAt: string
  checks: SecurityCheck[]
  sessions: SessionRow[]
  locked: LockedLogin[]
  failedLast24h: number
}

export interface AuditQuery {
  /** Matches the action, its plain name, the person's name or username, or the target id. */
  search?: string
  /** Only entries on or after this date (YYYY-MM-DD). */
  from?: string
  /** Cursor from the previous page. */
  before?: string
}

export interface AuditRow {
  id: string
  at: string
  actorName: string | null
  action: string
  label: string
  targetType: string | null
  targetId: string | null
  /** Details with anything that looks like a secret removed. */
  details: unknown
}

export interface AuditPage {
  rows: AuditRow[]
  nextCursor: string | null
}

// ── Scans and findings ──────────────────────────────────────────────────────

export type SeverityKey = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO'
export const SEVERITIES: Array<{ key: SeverityKey; label: string }> = [
  { key: 'CRITICAL', label: 'Critical' },
  { key: 'HIGH', label: 'High' },
  { key: 'MEDIUM', label: 'Medium' },
  { key: 'LOW', label: 'Low' },
  { key: 'INFO', label: 'Informational' }
]

export interface FindingRow {
  id: string
  severity: SeverityKey
  rule: string
  title: string
  file: string | null
  line: number | null
  /** Masked, never the full secret. */
  evidence: string | null
  recommendation: string
  /** Not in the previous scan of this project. */
  isNew: boolean
}

/** Project scan kinds (website checks are kind "website", stored per website). */
export type ScanKind = 'secrets' | 'packages' | 'config' | 'malware' | 'integrity' | 'backups'
/** "tool": needs that optional tool to be installed and verified (Security › Tools). */
export const SCAN_KINDS: Array<{ key: ScanKind; label: string; button: string; tool?: import('./tools').ToolKey }> = [
  { key: 'secrets', label: 'Secrets in files', button: 'Scan' },
  { key: 'packages', label: 'Package vulnerabilities', button: 'Check packages' },
  { key: 'config', label: 'Config files (Trivy)', button: 'Check config', tool: 'trivy' },
  { key: 'malware', label: 'Malware (ClamAV)', button: 'Scan for malware', tool: 'clamav' },
  { key: 'integrity', label: 'File integrity', button: 'Check files' },
  { key: 'backups', label: 'Backups', button: 'Check backups' }
]

export interface ScanSummary {
  counts: Record<SeverityKey, number>
  /** Secrets: files read. Packages: lock files read. */
  filesChecked: number
  /** True when a file, time or size limit stopped the scan early. */
  truncated: boolean
  newCount: number
  resolvedCount: number
  /** Secrets scan: .env files found (names only). */
  envFiles?: string[]
  /** Packages scan: exact package versions checked, lock files read, advisories found. */
  packages?: number
  lockFiles?: string[]
  advisories?: number
  /** Things that could not be checked, in plain words. */
  notes?: string[]
  /** Optional tools that took part, e.g. "Gitleaks 8.30.1". */
  tools?: string[]
  /** File integrity: compared with the baseline of this date (created = this check recorded it). */
  integrity?: { baselineAt: string; created: boolean; added: number; removed: number; modified: number; largeFiles: number; envSkipped: number }
  /** Backup check: plain facts (folder, newest backup, age). */
  backupFacts?: string[]
  /** Website check: what the site answered. */
  site?: import('./websites').SiteCheckSummary
}

export interface ScanInfo {
  id: string
  at: string
  summary: ScanSummary | null
}

export interface ProjectScanRow {
  projectId: string
  projectName: string
  rootPath: string | null
  folderFound: boolean
  last: Partial<Record<ScanKind, ScanInfo>>
  /** File integrity baseline, if recorded. */
  baseline: { at: string; files: number } | null
  /** Backup folder to check, if set. */
  backup: { folder: string; maxAgeHours: number } | null
}

export type ScanRunResult = { ok: true; scanId: string; summary: ScanSummary; findings: FindingRow[] } | { ok: false; error: string }
export type ScanSecretsResult = ScanRunResult

/** Removes values whose key looks secret, at any depth. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '…'
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = /pass(word)?|secret|token|hash|fingerprint|credential|apikey|api_key|private/i.test(k) ? '[hidden]' : redact(v, depth + 1)
    }
    return out
  }
  if (typeof value === 'string' && value.length > 500) return `${value.slice(0, 500)}…`
  return value
}
