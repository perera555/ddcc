import { useCallback, useEffect, useState } from 'react'
import { COMPUTER_OVERALL_TEXT, type ComputerCheck, type ComputerItemStatus } from '../../../shared/computer'
import type { FixPlan, InstallJob, RuntimeInfo, RuntimeReport } from '../../../shared/runtimes'
import { callBackend } from '../lib/backend'

function StatusCell({ r }: { r: RuntimeInfo }) {
  if (r.status === 'ok') return <span className="text-emerald-300">✓ Installed</span>
  if (r.status === 'old') return <span className="text-amber-300">! Old version</span>
  if (r.status === 'broken') return <span className="text-red-300">✕ Not working</span>
  return r.required ? <span className="text-amber-300">! Not found (needed)</span> : <span className="text-slate-400">— Not found (optional)</span>
}

const ITEM_STYLE: Record<ComputerItemStatus, [string, string]> = {
  ok: ['✓', 'text-emerald-300'],
  low: ['!', 'text-amber-300'],
  todo: ['↓', 'text-sky-300'],
  fail: ['✕', 'text-red-300']
}

/** Setup assistant step 1: this computer against DDCC's minimum and recommended requirements. */
function ComputerCard(props: { refreshKey: number }) {
  const [c, setC] = useState<ComputerCheck | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    void callBackend('system:computer').then((r) => (r.ok ? (setC(r.data), setError(null)) : setError(r.error)))
  }, [props.refreshKey])
  if (error) return <p className="text-sm text-red-400">{error}</p>
  if (!c) return <p className="text-sm text-slate-400">Checking this computer…</p>
  const tone =
    c.overall === 'ready'
      ? 'border-emerald-500/40 bg-emerald-500/10'
      : c.overall === 'notReady'
        ? 'border-red-500/50 bg-red-500/10'
        : c.overall === 'setup'
          ? 'border-sky-500/40 bg-sky-500/10'
          : 'border-amber-500/40 bg-amber-500/10'
  return (
    <div className={`rounded-lg border p-4 ${tone}`} data-testid="computer-check" data-overall={c.overall}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-base font-semibold">This computer: {c.computerName}</h3>
        <span className="text-sm" data-testid="computer-overall">
          {COMPUTER_OVERALL_TEXT[c.overall]}
        </span>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-400 uppercase">
            <tr>
              <th className="py-1 pr-3">Check</th>
              <th className="py-1 pr-3">This computer</th>
              <th className="py-1 pr-3">Minimum</th>
              <th className="py-1 pr-3">Recommended</th>
              <th className="py-1">What it means</th>
            </tr>
          </thead>
          <tbody>
            {c.items.map((i) => (
              <tr key={i.key} className="border-t border-slate-700/60" data-testid={`computer-item-${i.key}`} data-status={i.status}>
                <td className="py-1.5 pr-3 font-medium">
                  <span className={ITEM_STYLE[i.status][1]}>{ITEM_STYLE[i.status][0]}</span> {i.label}
                </td>
                <td className="py-1.5 pr-3">{i.value}</td>
                <td className="py-1.5 pr-3 text-slate-400">{i.minimum}</td>
                <td className="py-1.5 pr-3 text-slate-400">{i.recommended}</td>
                <td className={`py-1.5 text-xs ${i.status === 'ok' ? 'text-slate-400' : ITEM_STYLE[i.status][1]}`}>{i.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Customers do not install a database: PostgreSQL comes inside DDCC. Each computer that runs DDCC checks itself here.
      </p>
    </div>
  )
}

/** Tools on this computer, their health, and guided fixes that always ask first. */
export default function SystemPanel() {
  const [report, setReport] = useState<RuntimeReport | null>(null)
  const [jobs, setJobs] = useState<InstallJob[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [fixing, setFixing] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const scan = useCallback(async () => {
    setBusy(true)
    setRefreshKey((k) => k + 1)
    const [r, j] = await Promise.all([callBackend('system:runtimes'), callBackend('runtimes:jobs')])
    setBusy(false)
    if (r.ok) {
      setReport(r.data)
      setError(null)
    } else setError(r.error)
    if (j.ok) setJobs(j.data)
  }, [])

  useEffect(() => {
    void scan()
  }, [scan])

  // While an install runs, follow its progress.
  const running = jobs.some((j) => j.state === 'running')
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => {
      void callBackend('runtimes:jobs').then((j) => j.ok && setJobs(j.data))
    }, 2000)
    return () => clearInterval(t)
  }, [running])

  const found = report?.runtimes.filter((r) => r.status === 'ok').length ?? 0
  const needed = report?.runtimes.filter((r) => r.required && r.status !== 'ok') ?? []
  return (
    <section className="w-full max-w-6xl space-y-5" data-testid="system-panel">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">This computer and its programs</h2>
        <button className="btn-secondary text-xs" onClick={() => void scan()} disabled={busy}>
          {busy ? 'Checking…' : 'Check again'}
        </button>
      </div>
      <p className="text-sm text-slate-400">
        DDCC reads version numbers with a fixed list of safe commands. It never installs or changes anything unless you confirm it in "How to fix".
        {report && ` Checked ${new Date(report.checkedAt).toLocaleTimeString()}: ${found} of ${report.runtimes.length} working.`}
      </p>
      <ComputerCard refreshKey={refreshKey} />
      {error && (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      {report && (
        <>
          <div
            className={`rounded-lg border p-3 text-sm ${needed.length ? 'border-amber-500/40 bg-amber-500/10' : 'border-emerald-500/40 bg-emerald-500/10'}`}
            data-testid="runtime-health"
          >
            {needed.length
              ? `! ${needed.map((r) => r.label).join(', ')} ${needed.length === 1 ? 'needs' : 'need'} attention: DDCC uses ${needed.length === 1 ? 'it' : 'them'} for everyday project work.`
              : '✓ Health: everything DDCC needs for everyday project work is installed.'}
            <div className="mt-1 text-xs text-slate-400">
              {report.winget.available ? `Windows Package Manager ${report.winget.version}: ` : ''}
              {report.winget.note}
            </div>
          </div>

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

          {jobs.length > 0 && <JobList jobs={jobs} />}

          <div className="overflow-x-auto rounded-lg border border-slate-700">
            <table className="w-full text-left text-sm" data-testid="runtime-table">
              <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
                <tr>
                  <th className="px-3 py-2">Runtime</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Version</th>
                  <th className="px-3 py-2">Used for</th>
                  <th className="px-3 py-2">Location</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {report.runtimes.map((r) => (
                  <tr key={r.key} className="border-t border-slate-700" data-testid={`runtime-${r.key}`}>
                    <td className="px-3 py-2 font-medium">{r.label}</td>
                    <td className="px-3 py-2">
                      <StatusCell r={r} />
                      {r.note && <div className="text-xs text-slate-400">{r.note}</div>}
                    </td>
                    <td className="px-3 py-2">
                      {r.version ?? '—'}
                      {r.minVersion && <div className="text-xs text-slate-500">recommended {r.minVersion}+</div>}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-300">{r.purpose}</td>
                    <td className="px-3 py-2 font-mono text-xs break-all text-slate-400">{r.path ?? '—'}</td>
                    <td className="px-3 py-2 text-right">
                      {r.fixable && (
                        <button className="btn-secondary text-xs whitespace-nowrap" onClick={() => setFixing(r.key)} data-testid={`fix-${r.key}`}>
                          {r.status === 'missing' ? 'How to install' : 'How to fix'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">Optional tools are only needed for projects that use them.</p>
        </>
      )}

      {fixing && (
        <FixDialog
          runtimeKey={fixing}
          installRunning={running}
          onClose={() => setFixing(null)}
          onStarted={(job) => {
            setJobs((js) => [job, ...js.filter((j) => j.id !== job.id)])
            setFixing(null)
          }}
        />
      )}
    </section>
  )
}

export function JobList({ jobs }: { jobs: InstallJob[] }) {
  return (
    <div className="space-y-2" data-testid="install-jobs">
      {jobs.map((j) => (
        <div
          key={j.id}
          className={`rounded-lg border p-3 text-sm ${
            j.state === 'running' ? 'border-sky-500/40 bg-sky-500/10' : j.state === 'succeeded' ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-red-500/40 bg-red-500/10'
          }`}
          data-testid={`install-job-${j.key}`}
        >
          <div className="font-medium">
            {j.state === 'running' ? '… Installing' : j.state === 'succeeded' ? '✓ Done' : '✕ Not installed'}: {j.label}{' '}
            <span className="font-mono text-xs text-slate-400">({j.packageId})</span>
          </div>
          <div className="text-xs text-slate-300">{j.message}</div>
          {j.outputTail && (
            <details className="mt-1 text-xs text-slate-400">
              <summary className="cursor-pointer">Details from winget</summary>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{j.outputTail}</pre>
            </details>
          )}
        </div>
      ))}
    </div>
  )
}

export function FixDialog(props: { runtimeKey: string; installRunning: boolean; onClose: () => void; onStarted: (job: InstallJob) => void }) {
  const [plan, setPlan] = useState<FixPlan | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [accept, setAccept] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void callBackend('runtimes:fixPlan', { key: props.runtimeKey }).then((r) => {
      if (!r.ok) setMessage(r.error)
      else if (!r.data.ok) setMessage(r.data.error)
      else setPlan(r.data.plan)
    })
  }, [props.runtimeKey])

  const openPage = async (): Promise<void> => {
    const r = await callBackend('runtimes:openDownload', { key: props.runtimeKey })
    setMessage(r.ok && r.data.ok ? `Opened ${r.data.url} in your browser.` : r.ok && !r.data.ok ? r.data.error : !r.ok ? r.error : null)
  }

  const install = async (): Promise<void> => {
    if (!plan?.install?.confirmToken) return
    setBusy(true)
    const r = await callBackend('runtimes:install', { key: plan.key, confirmToken: plan.install.confirmToken, acceptLicence: accept })
    setBusy(false)
    if (r.ok && r.data.ok) props.onStarted(r.data.job)
    else setMessage(r.ok && !r.data.ok ? r.data.error : !r.ok ? r.error : null)
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="fix-dialog">
        <h3 className="mb-1 text-lg font-semibold">
          {plan?.status === 'missing' ? 'How to install' : 'How to fix'} {plan?.label ?? '…'}
        </h3>
        {!plan && !message && <p className="text-sm text-slate-400">Checking again…</p>}
        {plan && (
          <>
            <p className="mb-3 text-sm text-slate-300" data-testid="fix-problem">
              {plan.problem}
            </p>
            {plan.steps.length > 0 && (
              <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-300">
                {plan.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            )}
            {plan.install && plan.status !== 'ok' && (
              <div className="mb-4 rounded-lg border border-slate-600 bg-slate-900/60 p-3" data-testid="fix-install">
                <div className="mb-1 text-sm font-medium">Install for me (Windows Package Manager)</div>
                {plan.install.unavailableReason ? (
                  <p className="text-xs text-amber-300">! {plan.install.unavailableReason}</p>
                ) : (
                  <>
                    <p className="mb-2 text-xs text-slate-400">DDCC will run exactly this command. Windows may ask for permission. It can take several minutes.</p>
                    <pre className="mb-2 overflow-x-auto rounded bg-black/40 p-2 text-xs whitespace-pre-wrap text-slate-200" data-testid="fix-command">
                      {plan.install.command}
                    </pre>
                    <label className="flex items-start gap-2 text-xs text-slate-300">
                      <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="fix-accept" />
                      <span>
                        I accept the licence of <span className="font-mono">{plan.install.packageId}</span> and want DDCC to run this command.
                      </span>
                    </label>
                  </>
                )}
              </div>
            )}
          </>
        )}
        {message && (
          <p className="mb-3 text-sm text-slate-300" role="status" data-testid="fix-message">
            {message}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <button className="btn-secondary" onClick={props.onClose} disabled={busy}>
            Close
          </button>
          {plan && (
            <button className="btn-secondary" onClick={() => void openPage()} disabled={busy}>
              Open official download page
            </button>
          )}
          {plan?.install?.confirmToken && (
            <button className="btn-primary" onClick={() => void install()} disabled={busy || !accept || props.installRunning} data-testid="fix-run">
              {busy ? 'Starting…' : props.installRunning ? 'Another install is running' : 'Install for me'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
