import { useCallback, useEffect, useState } from 'react'
import type { RuntimeReport } from '../../../shared/runtimes'
import { callBackend } from '../lib/backend'

/** Read-only list of the tools installed on this computer. */
export default function SystemPanel() {
  const [report, setReport] = useState<RuntimeReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const scan = useCallback(async () => {
    setBusy(true)
    const r = await callBackend('system:runtimes')
    setBusy(false)
    if (r.ok) {
      setReport(r.data)
      setError(null)
    } else setError(r.error)
  }, [])

  useEffect(() => {
    void scan()
  }, [scan])

  const found = report?.runtimes.filter((r) => r.found).length ?? 0
  return (
    <section className="w-full max-w-6xl space-y-5" data-testid="system-panel">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Runtimes on this computer</h2>
        <button className="btn-secondary text-xs" onClick={() => void scan()} disabled={busy}>
          {busy ? 'Checking…' : 'Check again'}
        </button>
      </div>
      <p className="text-sm text-slate-400">
        DDCC only reads version numbers here, using a fixed list of safe commands. Nothing is installed or changed.
        {report && ` Checked ${new Date(report.checkedAt).toLocaleTimeString()}: ${found} of ${report.runtimes.length} found.`}
      </p>
      {error && (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      {report && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {report.bundled.map((b) => (
              <div key={b.label} className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
                <div className="text-sm font-medium">
                  ✓ {b.label} <span className="text-emerald-200">{b.version}</span>
                </div>
                <div className="text-xs text-slate-300">{b.note}</div>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-700">
            <table className="w-full text-left text-sm" data-testid="runtime-table">
              <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
                <tr>
                  <th className="px-3 py-2">Runtime</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Version</th>
                  <th className="px-3 py-2">Used for</th>
                  <th className="px-3 py-2">Location</th>
                </tr>
              </thead>
              <tbody>
                {report.runtimes.map((r) => (
                  <tr key={r.key} className="border-t border-slate-700" data-testid={`runtime-${r.key}`}>
                    <td className="px-3 py-2 font-medium">{r.label}</td>
                    <td className="px-3 py-2">
                      {r.found ? (
                        <span className="text-emerald-300">✓ Installed</span>
                      ) : r.path ? (
                        <span className="text-amber-300">! Problem</span>
                      ) : (
                        <span className="text-slate-400">— Not found</span>
                      )}
                      {r.note && <div className="text-xs text-slate-400">{r.note}</div>}
                    </td>
                    <td className="px-3 py-2">{r.version ?? '—'}</td>
                    <td className="px-3 py-2 text-xs text-slate-300">{r.purpose}</td>
                    <td className="px-3 py-2 font-mono text-xs break-all text-slate-400">{r.path ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            Missing tools are only needed for projects that use them. Guided installation and repair come in a later step and always ask first.
          </p>
        </>
      )}
    </section>
  )
}
