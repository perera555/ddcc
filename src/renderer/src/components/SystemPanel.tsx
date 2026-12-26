import { useCallback, useEffect, useState } from 'react'
import { COMPUTER_OVERALL_TEXT, type ComputerCheck, type ComputerItemStatus } from '../../../shared/computer'
import type { FixPlan, InstallJob, RuntimeInfo, RuntimeReport, SetupPlan, SetupRun } from '../../../shared/runtimes'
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

/** Setup assistant step 2: one confirmation installs every chosen program, one after another. */
export function SetupCard(props: { refreshKey: number; onFinished: () => void }) {
  const [plan, setPlan] = useState<SetupPlan | null>(null)
  const [run, setRun] = useState<SetupRun | null>(null)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [accept, setAccept] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const loadPlan = useCallback(async () => {
    const [p, st] = await Promise.all([callBackend('computerSetup:plan'), callBackend('computerSetup:status')])
    if (p.ok) {
      setPlan(p.data)
      setPicked(p.data.items.filter((i) => i.required).map((i) => i.key))
    }
    if (st.ok) setRun(st.data)
  }, [])
  useEffect(() => {
    void loadPlan()
  }, [loadPlan, props.refreshKey])
  const running = run?.state === 'running'
  const { onFinished } = props
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => {
      void callBackend('computerSetup:status').then((r) => {
        if (!r.ok) return
        setRun(r.data)
        if (r.data?.state === 'finished') onFinished()
      })
    }, 2000)
    return () => clearInterval(t)
  }, [running, onFinished])

  const start = async (): Promise<void> => {
    if (!plan?.confirmToken) return
    setBusy(true)
    setMsg(null)
    const r = await callBackend('computerSetup:start', { confirmToken: plan.confirmToken, keys: picked, acceptLicence: accept })
    setBusy(false)
    if (!r.ok) return setMsg(r.error)
    if (!r.data.ok) {
      setMsg(r.data.error)
      if (/expired|again/.test(r.data.error)) void loadPlan()
      return
    }
    setRun(r.data.run)
    setOpen(false)
    setAccept(false)
  }

  const showRun = run && (running || Date.now() - new Date(run.finishedAt ?? run.startedAt).getTime() < 30 * 60 * 1000)
  if (!plan) return null
  if (!plan.items.length && !plan.manual.length && !showRun) return null
  return (
    <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-4" data-testid="setup-card">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="mr-auto text-base font-semibold">Set up this computer</h3>
        {plan.items.length > 0 && !running && !open && (
          <button className="btn-primary text-sm" onClick={() => (setOpen(true), void loadPlan())} data-testid="setup-open">
            Install what is missing ({plan.items.filter((i) => i.required).length || plan.items.length})
          </button>
        )}
      </div>
      {!open && !running && plan.items.length > 0 && (
        <p className="mt-1 text-sm text-slate-300">
          {plan.items.filter((i) => i.required).length
            ? `Needed: ${plan.items.filter((i) => i.required).map((i) => i.label).join(', ')}. `
            : ''}
          One confirmation installs everything you tick, one after another; DDCC finds the new programs without a restart.
        </p>
      )}
      {open && !running && (
        <div className="mt-3 space-y-2 text-sm" data-testid="setup-plan">
          {plan.items.map((i) => (
            <label key={i.key} className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={picked.includes(i.key)}
                onChange={() => setPicked((p) => (p.includes(i.key) ? p.filter((x) => x !== i.key) : [...p, i.key]))}
                data-testid={`setup-item-${i.key}`}
              />
              <span>
                <span className="font-medium">{i.label}</span> {i.required ? <span className="text-amber-300">(needed)</span> : <span className="text-slate-400">(optional)</span>}
                <span className="block text-xs text-slate-400">{i.problem}</span>
              </span>
            </label>
          ))}
          <details className="text-xs text-slate-400">
            <summary className="cursor-pointer">Exact commands DDCC will run</summary>
            <pre className="mt-1 overflow-auto whitespace-pre-wrap">{picked.map((k) => plan.commands[k]).join('\n')}</pre>
          </details>
          <label className="flex cursor-pointer items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="setup-accept" />
            I accept the licences of these packages (from the official winget source) and want DDCC to install them. Windows may ask for permission for each one.
          </label>
          <div className="flex gap-2">
            <button className="btn-primary text-sm" disabled={busy || !accept || picked.length === 0} onClick={() => void start()} data-testid="setup-start">
              {busy ? 'Starting…' : `Install ${picked.length} program(s)`}
            </button>
            <button className="btn-secondary text-sm" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {plan.manual.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-amber-200" data-testid="setup-manual">
          {plan.manual.map((m) => (
            <li key={m.key}>
              ! {m.label}: {m.why}
            </li>
          ))}
        </ul>
      )}
      {showRun && run && (
        <div className="mt-3 space-y-1 text-sm" data-testid="setup-run" data-state={run.state}>
          <p className={run.state === 'running' ? 'text-sky-200' : run.steps.every((x) => x.state === 'succeeded') ? 'text-emerald-300' : 'text-amber-300'} data-testid="setup-run-message">
            {run.message}
          </p>
          {run.steps.map((st) => (
            <div key={st.key} className="flex gap-2" data-testid={`setup-step-${st.key}`} data-state={st.state}>
              <span className="w-5">{st.state === 'succeeded' ? '✓' : st.state === 'failed' ? '✕' : st.state === 'running' ? '…' : '·'}</span>
              <span className="w-28 shrink-0 font-medium">{st.label}</span>
              <span className="text-xs text-slate-300">{st.message || 'Waiting'}</span>
            </div>
          ))}
        </div>
      )}
      {msg && <p className="mt-2 text-sm text-red-300">{msg}</p>}
    </div>
  )
}

/** The Owner's switch: may normal users install the programs DDCC needs on this computer? */
function InstallPolicyCard() {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [owner, setOwner] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    void callBackend('runtimes:installPolicy').then((r) => r.ok && setAllowed(r.data.usersMayInstall))
    void callBackend('auth:me').then((r) => r.ok && setOwner(r.data?.role === 'OWNER'))
  }, [])
  const change = async (allow: boolean): Promise<void> => {
    const r = await callBackend('runtimes:setInstallPolicy', { allow })
    if (!r.ok) return setMsg(r.error)
    if (!r.data.ok) return setMsg(r.data.error)
    setAllowed(r.data.usersMayInstall)
    setMsg(null)
  }
  if (allowed === null) return null
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-3 text-sm" data-testid="install-policy">
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={allowed} disabled={!owner} onChange={(e) => void change(e.target.checked)} data-testid="install-policy-switch" />
        <span>
          <span className="font-medium">Let users install the programs DDCC needs on this computer</span>
          <span className="block text-xs text-slate-400">
            {allowed ? 'On: ' : 'Off: '}
            signed-in users {allowed ? 'see' : 'do not see'} Install / Fix on their own page. They can only install from DDCC&apos;s fixed list of official packages, each one after their own confirmation, and every install is in the activity log.
            {!owner && ' Only the Owner can change this.'}
          </span>
        </span>
      </label>
      {msg && <p className="mt-1 text-xs text-rose-300">{msg}</p>}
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
  const onSetupFinished = useCallback(() => void scan(), [scan])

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
        DDCC reads version numbers with a fixed list of safe commands. It never installs or changes anything unless you confirm it (in "Set up this computer", or with Install / Fix).
        {report && ` Checked ${new Date(report.checkedAt).toLocaleTimeString()}: ${found} of ${report.runtimes.length} working.`}
      </p>
      <ComputerCard refreshKey={refreshKey} />
      <InstallPolicyCard />
      <SetupCard refreshKey={refreshKey} onFinished={onSetupFinished} />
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
                          {r.status === 'missing' ? 'Install' : 'Fix'}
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
          {plan?.status === 'missing' ? 'Install' : 'Fix'} {plan?.label ?? '…'}
        </h3>
        {!plan && !message && <p className="text-sm text-slate-400">Checking again…</p>}
        {plan && (
          <>
            <p className="mb-3 text-sm text-slate-300" data-testid="fix-problem">
              {plan.problem}
            </p>
            {plan.install && plan.status !== 'ok' && (
              <div className="mb-4 rounded-lg border border-slate-600 bg-slate-900/60 p-3" data-testid="fix-install">
                <div className="mb-1 text-sm font-medium">DDCC installs it for you</div>
                {plan.install.unavailableReason ? (
                  <p className="text-xs text-amber-300">! {plan.install.unavailableReason}</p>
                ) : (
                  <>
                    <p className="mb-2 text-xs text-slate-400">Tick the box and click {plan.status === 'missing' ? 'Install' : 'Fix'}: DDCC downloads it from the official source, installs it and checks it again. Windows may ask for permission. It can take several minutes.</p>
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
            {plan.steps.length > 0 && (
              <details className="mb-4 text-sm text-slate-300" open={!plan.install || !!plan.install.unavailableReason}>
                <summary className="cursor-pointer text-xs text-slate-400">{plan.install && !plan.install.unavailableReason ? 'Do it yourself instead' : 'How to do it'}</summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  {plan.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </details>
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
              {busy ? 'Starting…' : props.installRunning ? 'Another install is running' : plan.status === 'missing' ? 'Install' : 'Fix'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
