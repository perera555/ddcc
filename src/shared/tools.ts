// Optional security tools (Phase 12 step 10).

export type ToolKey = 'gitleaks' | 'trivy' | 'clamav' | 'zap'

export interface ToolMeta {
  key: ToolKey
  label: string
  purpose: string
  /** Where DDCC uses it once verified. */
  usedFor: string
  url: string
  licence: string
  /** What it needs besides itself. */
  needs: string | null
}

export const TOOLS: ToolMeta[] = [
  {
    key: 'gitleaks',
    label: 'Gitleaks',
    purpose: 'Finds secrets (API keys, tokens, private keys) in files with hundreds of patterns.',
    usedFor: 'Added to "Secrets in files" for every project scan.',
    url: 'https://github.com/gitleaks/gitleaks',
    licence: 'MIT',
    needs: null
  },
  {
    key: 'trivy',
    label: 'Trivy',
    purpose: 'Finds risky settings in Dockerfiles, Kubernetes, Terraform, CloudFormation, Helm and similar files.',
    usedFor: 'The "Config files" project check.',
    url: 'https://trivy.dev',
    licence: 'Apache-2.0',
    needs: 'Internet the first time (it downloads its rule set, then refreshes it daily).'
  },
  {
    key: 'clamav',
    label: 'ClamAV',
    purpose: 'Open-source antivirus: looks for known malware in project folders (uploads, copied files, packages).',
    usedFor: 'The "Malware" project check.',
    url: 'https://www.clamav.net',
    licence: 'GPL-2.0',
    needs: 'Its virus database: run "freshclam" once after installing (and regularly to update it).'
  },
  {
    key: 'zap',
    label: 'OWASP ZAP',
    purpose: 'Web scanner. DDCC uses only its baseline mode: it browses the site like a visitor and reports what it sees (no attacks).',
    usedFor: 'The "ZAP baseline scan" in website Details (only for sites you confirmed you own).',
    url: 'https://www.zaproxy.org',
    licence: 'Apache-2.0',
    needs: 'Java 17 or newer (see the System tab).'
  }
]

export type ToolStatus = 'missing' | 'found' | 'verified' | 'failed' | 'changed'

export interface ToolRow extends ToolMeta {
  status: ToolStatus
  path: string | null
  version: string | null
  /** Administrator-chosen location, if any. */
  customPath: string | null
  enabled: boolean
  verifiedAt: string | null
  lastError: string | null
  notes: string[]
}

export interface ToolsReport {
  tools: ToolRow[]
  /** CrowdSec and similar server-side protection, explained (not installable here). */
  serverSide: Array<{ label: string; detail: string; url: string }>
}

export type ToolVerifyResult = { ok: true; tool: ToolRow; detail: string } | { ok: false; error: string; tool?: ToolRow }
