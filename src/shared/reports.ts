// Security reports (Phase 12 step 8).

export type ReportFormat = 'html' | 'csv' | 'pdf'
export type ReportScope = 'all' | 'website' | 'project'

export const REPORT_FORMATS: Array<{ key: ReportFormat; label: string; detail: string }> = [
  { key: 'pdf', label: 'PDF', detail: 'To print or send.' },
  { key: 'html', label: 'HTML', detail: 'Opens in any browser.' },
  { key: 'csv', label: 'CSV', detail: 'One finding per row, for Excel or Google Sheets.' }
]

export interface ReportRequest {
  scope: ReportScope
  /** Website or project id when scope is 'website' or 'project'. */
  id?: string
  format: ReportFormat
}

export type ReportResult = { ok: true; path: string; bytes: number; findings: number } | { ok: false; error: string; cancelled?: boolean }
