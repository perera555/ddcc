// Security alerts and automatic check schedules (Phase 12 step 7).

export type AlertRuleKey = 'siteDown' | 'sslExpiry' | 'domainExpiry' | 'dnsChange' | 'newSerious' | 'backupFailed' | 'resourceHigh' | 'diskLow'

export const ALERT_RULES: Array<{ key: AlertRuleKey; label: string; detail: string }> = [
  { key: 'siteDown', label: 'Website down / back up', detail: 'Once when a site stops answering, and once when it is back.' },
  { key: 'sslExpiry', label: 'SSL certificate problems', detail: 'Invalid certificate, or 14 / 7 days before it expires.' },
  { key: 'domainExpiry', label: 'Domain expiry', detail: '30 / 14 days before the domain expires, and when it has expired.' },
  { key: 'dnsChange', label: 'DNS changes', detail: 'Whenever DNS records differ from the previous check.' },
  { key: 'newSerious', label: 'New critical or high findings', detail: 'Website checks, secrets in project files and package vulnerabilities.' },
  { key: 'backupFailed', label: 'Scheduled backup failed', detail: 'Once a day for each backup that could not be made.' },
  { key: 'resourceHigh', label: 'CPU or memory high for a while', detail: 'Once when it stays above the limit (Resources tab), and once when it is back to normal.' },
  { key: 'diskLow', label: 'Low disk space', detail: 'Once a day per drive DDCC uses (its data, projects, backups) when free space is below the limit.' }
]

/** Minutes between automatic website checks; 0 = off. */
export const WEBSITE_INTERVALS = [0, 15, 30, 60, 360, 1440] as const
/** Minutes between automatic project scans (secrets + packages); 0 = off. */
export const PROJECT_INTERVALS = [0, 1440, 10080] as const

export interface AlertSettings {
  websiteInterval: (typeof WEBSITE_INTERVALS)[number]
  projectInterval: (typeof PROJECT_INTERVALS)[number]
  rules: Record<AlertRuleKey, boolean>
  /** Windows notification pop-ups for warnings and errors. */
  desktop: boolean
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  websiteInterval: 0,
  projectInterval: 0,
  rules: { siteDown: true, sslExpiry: true, domainExpiry: true, dnsChange: true, newSerious: true, backupFailed: true, resourceHigh: true, diskLow: true },
  desktop: true
}

export function intervalLabel(minutes: number): string {
  if (!minutes) return 'Off'
  if (minutes < 60) return `Every ${minutes} minutes`
  if (minutes === 60) return 'Every hour'
  if (minutes < 1440) return `Every ${minutes / 60} hours`
  if (minutes === 1440) return 'Every day'
  if (minutes === 10080) return 'Every week'
  return `Every ${Math.round(minutes / 1440)} days`
}

export type AlertLevel = 'INFO' | 'WARNING' | 'ERROR'

export interface AlertRow {
  id: string
  level: AlertLevel
  title: string
  message: string
  source: string | null
  createdAt: string
  read: boolean
}

export interface AlertCentre {
  settings: AlertSettings
  alerts: AlertRow[]
  unread: number
  scheduler: { running: boolean; lastRunAt: string | null; nextWebsiteRunAt: string | null; nextProjectRunAt: string | null; lastError: string | null }
}
