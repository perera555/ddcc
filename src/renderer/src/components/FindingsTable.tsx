import { SEVERITIES, type FindingRow, type SeverityKey } from '../../../shared/security'

export const SEV_CLS: Record<SeverityKey, string> = {
  CRITICAL: 'border-red-500/60 bg-red-500/15 text-red-200',
  HIGH: 'border-orange-500/60 bg-orange-500/15 text-orange-200',
  MEDIUM: 'border-amber-500/60 bg-amber-500/15 text-amber-200',
  LOW: 'border-sky-500/60 bg-sky-500/15 text-sky-200',
  INFO: 'border-slate-500/60 bg-slate-500/15 text-slate-300'
}

export function SeverityBadge({ s }: { s: SeverityKey }) {
  return <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium ${SEV_CLS[s]}`}>{SEVERITIES.find((x) => x.key === s)!.label}</span>
}

/** Severity count chips ("1 Critical", "2 High"…); nothing when all are zero. */
export function SeverityCounts({ counts }: { counts: Record<SeverityKey, number> }) {
  return (
    <>
      {SEVERITIES.filter((x) => counts[x.key] > 0).map((x) => (
        <span key={x.key} className={`rounded border px-1.5 py-0.5 text-[11px] ${SEV_CLS[x.key]}`}>
          {counts[x.key]} {x.label}
        </span>
      ))}
    </>
  )
}

export function FindingsTable({ findings, whereLabel = 'Where' }: { findings: FindingRow[]; whereLabel?: string }) {
  if (!findings.length) return <p className="mt-2 text-sm text-emerald-300">✓ Nothing found.</p>
  return (
    <div className="mt-3 overflow-x-auto rounded-lg border border-slate-700">
      <table className="w-full text-left text-sm" data-testid="scan-findings">
        <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
          <tr>
            <th className="px-3 py-2">Severity</th>
            <th className="px-3 py-2">What</th>
            {whereLabel && <th className="px-3 py-2">{whereLabel}</th>}
            <th className="px-3 py-2">How to fix</th>
          </tr>
        </thead>
        <tbody>
          {findings.map((f) => (
            <tr key={f.id} className="border-t border-slate-700 align-top" data-testid="finding-row">
              <td className="px-3 py-2 whitespace-nowrap">
                <SeverityBadge s={f.severity} />
                {f.isNew && <span className="ml-1 text-[11px] text-sky-300">new</span>}
              </td>
              <td className="px-3 py-2">
                {f.title}
                {f.evidence && <div className="font-mono text-xs break-all text-slate-400">{f.evidence}</div>}
              </td>
              {whereLabel && (
                <td className="px-3 py-2 font-mono text-xs text-slate-300">
                  {f.file}
                  {f.line ? `:${f.line}` : ''}
                </td>
              )}
              <td className="max-w-md px-3 py-2 text-xs text-slate-300">{f.recommendation}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
