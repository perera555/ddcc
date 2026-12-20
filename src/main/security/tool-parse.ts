import { createHash } from 'node:crypto'
import { isAbsolute, relative } from 'node:path'
import type { SeverityKey } from '../../shared/security'

/**
 * Reads the output of the optional security tools (Gitleaks, Trivy, ClamAV, OWASP ZAP) into DDCC findings.
 * Pure functions (no Electron, no database), also used by the tests with real tool output.
 */

export interface ToolHit {
  severity: SeverityKey
  rule: string
  title: string
  file: string
  line: number
  evidence: string
  fingerprint: string
  recommendation: string
}

const fp = (...parts: Array<string | number>): string => createHash('sha256').update(parts.join('|')).digest('hex')
const rel = (root: string, file: string): string => (isAbsolute(file) ? relative(root, file) : file).replace(/\\/g, '/')
const clip = (s: unknown, n = 300): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const stripHtml = (s: unknown): string => clip(String(s ?? '').replace(/<[^>]+>/g, ' '), 600)

// ── Gitleaks ──

const GITLEAKS_CRITICAL = /private-key|aws-access|aws-secret|stripe|github-(pat|app|oauth|fine)|gitlab-pat|gcp-service|azure|slack-(bot|user|app)|twilio|sendgrid|openai|anthropic|databricks|shopify|square-access|paypal/i

/** Gitleaks JSON report (run with --redact: secrets arrive as "REDACTED"). */
export function parseGitleaks(json: string, root: string): ToolHit[] {
  const list = JSON.parse(json || '[]') as Array<Record<string, unknown>>
  if (!Array.isArray(list)) throw new Error('Gitleaks report is not a list.')
  return list.slice(0, 2000).map((x) => {
    const rule = String(x['RuleID'] ?? 'secret')
    const file = rel(root, String(x['File'] ?? ''))
    const line = Number(x['StartLine'] ?? 0) || 0
    const match = clip(x['Match'], 120)
    return {
      severity: GITLEAKS_CRITICAL.test(rule) ? 'CRITICAL' : 'HIGH',
      rule: `gitleaks-${rule}`,
      title: `${clip(x['Description'], 140) || 'Possible secret'} (Gitleaks: ${rule})`,
      file,
      line,
      // Gitleaks already replaced the secret with REDACTED; make sure nothing else slips through.
      evidence: /REDACTED/.test(match) ? match : 'value hidden',
      fingerprint: fp('gitleaks', file, line, rule),
      recommendation: 'Remove the secret from the file, move it to an environment variable or secret store, and change (rotate) it at the provider: anyone who saw the file may have it.'
    }
  })
}

/**
 * DDCC's Gitleaks settings: the standard rules, and .env files are skipped without being read
 * (DDCC never opens them). Also means a project's own .gitleaks.toml cannot switch rules off.
 */
export const GITLEAKS_CONFIG = `title = "DDCC"

[extend]
useDefault = true

[allowlist]
description = "DDCC never reads .env files"
paths = ['''(^|[\\\\/])\\.env(\\.[^\\\\/]*)?$''']
`

// ── Trivy (configuration files) ──

const TRIVY_SEV: Record<string, SeverityKey> = { CRITICAL: 'CRITICAL', HIGH: 'HIGH', MEDIUM: 'MEDIUM', LOW: 'LOW', UNKNOWN: 'INFO' }

export function parseTrivyConfig(json: string): { hits: ToolHit[]; files: number } {
  const r = JSON.parse(json || '{}') as { Results?: Array<{ Target?: string; Type?: string; Misconfigurations?: Array<Record<string, any>> }> }
  const hits: ToolHit[] = []
  let files = 0
  for (const res of r.Results ?? []) {
    files++
    const file = String(res.Target ?? '').replace(/\\/g, '/')
    for (const m of res.Misconfigurations ?? []) {
      if (m['Status'] && m['Status'] !== 'FAIL') continue
      const id = String(m['ID'] ?? m['AVDID'] ?? 'config')
      const line = Number(m['CauseMetadata']?.['StartLine'] ?? 0) || 0
      hits.push({
        severity: TRIVY_SEV[String(m['Severity'] ?? 'UNKNOWN').toUpperCase()] ?? 'INFO',
        rule: `trivy-${id.toLowerCase()}`,
        title: `${clip(m['Title'], 140)} (${res.Type ?? 'config'}, Trivy ${id})`,
        file,
        line,
        evidence: clip(m['Message'], 200),
        fingerprint: fp('trivy', file, id, line),
        recommendation: `${clip(m['Resolution'], 300) || 'See the reference.'}${m['PrimaryURL'] ? ` More: ${clip(m['PrimaryURL'], 200)}` : ''}`
      })
    }
  }
  return { hits, files }
}

// ── ClamAV ──

/** "path: Signature FOUND" lines from clamscan --infected. */
export function parseClamscan(stdout: string, root: string): ToolHit[] {
  const hits: ToolHit[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^(.*): (.+) FOUND$/.exec(line.trim())
    if (!m) continue
    const file = rel(root, m[1]!)
    hits.push({
      severity: 'CRITICAL',
      rule: 'malware',
      title: `Malware signature found: ${clip(m[2], 120)}`,
      file,
      line: 0,
      evidence: `ClamAV: ${clip(m[2], 120)}`,
      fingerprint: fp('clamav', file, m[2]!),
      recommendation: 'Do not run or deploy this file. Check where it came from (a package, an upload, a copied folder); delete or replace it yourself after checking, then scan again. DDCC never deletes files.'
    })
  }
  return hits
}

/** clamscan's own error, in plain words. */
export function explainClamscan(output: string): string | null {
  if (/No supported database files found|cli_loaddb|Can't open file or directory.*database/i.test(output)) {
    return 'ClamAV has no virus database yet. Run "freshclam" once (from the ClamAV folder) to download it, then verify again.'
  }
  if (/freshclam\.conf|clamd\.conf/i.test(output)) return 'ClamAV is not set up yet: copy the example .conf files in its "conf_examples" folder as described in its Windows guide, then run "freshclam".'
  return null
}

/** The standard antivirus test text (harmless). Stored encoded so DDCC's own files are not flagged. */
export function eicar(): Buffer {
  return Buffer.from('WDVPIVAlQEFQWzRcUFpYNTQoUF4pN0NDKTd9JEVJQ0FSLVNUQU5EQVJELUFOVElWSVJVUy1URVNULUZJTEUhJEgrSCo=', 'base64')
}

// ── OWASP ZAP (baseline: spider + passive scan, no attacks) ──

const yamlStr = (s: string): string => JSON.stringify(s)
const reEscape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** ZAP Automation Framework plan: crawl the site for up to 2 minutes and report passive findings. No active scan. */
export function zapPlan(url: string, reportDir: string, reportFile: string): string {
  const u = new URL(url)
  const base = `${u.protocol}//${u.host}`
  return `env:
  contexts:
    - name: ddcc
      urls: [${yamlStr(url)}]
      includePaths: [${yamlStr(`${reEscape(base)}.*`)}]
  parameters:
    failOnError: false
    failOnWarning: false
    progressToStdout: true
jobs:
  - type: passiveScan-config
    parameters:
      maxAlertsPerRule: 10
  - type: spider
    parameters:
      context: ddcc
      maxDuration: 2
      maxDepth: 3
      maxChildren: 30
  - type: passiveScan-wait
    parameters:
      maxDuration: 5
  - type: report
    parameters:
      template: traditional-json
      reportDir: ${yamlStr(reportDir)}
      reportFile: ${yamlStr(reportFile)}
`
}

const ZAP_SEV: Record<string, SeverityKey> = { '3': 'HIGH', '2': 'MEDIUM', '1': 'LOW', '0': 'INFO' }

export function parseZap(json: string, websiteId: string): { hits: ToolHit[]; urls: number } {
  const r = JSON.parse(json || '{}') as { site?: Array<{ '@name'?: string; alerts?: Array<Record<string, any>> }> }
  const hits: ToolHit[] = []
  const urls = new Set<string>()
  for (const site of r.site ?? []) {
    for (const a of site.alerts ?? []) {
      const plugin = String(a['pluginid'] ?? '0')
      const inst = (a['instances'] as Array<Record<string, string>> | undefined) ?? []
      for (const i of inst) if (i['uri']) urls.add(i['uri'])
      const first = inst[0]?.['uri'] ?? site['@name'] ?? ''
      hits.push({
        severity: ZAP_SEV[String(a['riskcode'])] ?? 'INFO',
        rule: `zap-${plugin}`,
        title: `${clip(a['alert'] ?? a['name'], 140)} (ZAP ${plugin})`,
        file: clip(first, 300),
        line: 0,
        evidence: `${inst.length} place(s)${inst[0]?.['evidence'] ? `; e.g. ${clip(inst[0]['evidence'], 120)}` : ''}${a['cweid'] && a['cweid'] !== '-1' ? `; CWE-${a['cweid']}` : ''}`,
        fingerprint: fp('zap', websiteId, plugin),
        recommendation: stripHtml(a['solution']) || 'See the ZAP alert description.'
      })
    }
  }
  return { hits, urls: urls.size }
}
