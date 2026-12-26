import { useCallback, useEffect, useState } from 'react'
import type { InstallJob, RuntimeReport } from '../../../shared/runtimes'
import { callBackend } from '../lib/backend'
import { FixDialog, JobList, SetupCard } from './SystemPanel'

/**
 * A user's "This computer" card: shown only when the Owner allowed users to install the programs DDCC needs.
 * The backend checks the same switch for every request, so hiding the card is not the protection.
 */
export function UserComputerSetup(): React.JSX.Element | null {
  const [allowed, setAllowed] = useState(false)
  const [report, setReport] = useState<RuntimeReport | null>(null)
  const [jobs, setJobs] = useState<InstallJob[]>([])
  const [fixing, setFixing] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async () => {
    const p = await callBackend('runtimes:installPolicy')
    const ok = p.ok && p.data.usersMayInstall
    setAllowed(ok)
    if (!ok) return
    setRefreshKey((k) => k + 1)
    const [r, j] = await Promise.all([callBackend('system:runtimes'), callBackend('runtimes:jobs')])
    if (r.ok) setReport(r.data)
    if (j.ok) setJobs(j.data)
  }, [])
  useEffect(() => void load(), [load])

  const running = jobs.some((j) => j.state === 'running')
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => void callBackend('runtimes:jobs').then((j) => j.ok && setJobs(j.data)), 2000)
    return () => clearInterval(t)
  }, [running])
  const wasRunning = useState({ v: false })[0]
  useEffect(() => {
    if (wasRunning.v && !running) void load()
    wasRunning.v = running
  }, [running, load, wasRunning])

  if (!allowed) return null
  const todo = report?.runtimes.filter((r) => r.status !== 'ok' && r.fixable) ?? []
  return (
    <section className="w-full max-w-3xl space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4" data-testid="user-computer">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">This computer</h2>
        <button className="btn-secondary text-xs" onClick={() => void load()}>
          Check again
        </button>
      </div>
      <p className="text-sm text-slate-400">Programs your projects need. DDCC installs them from the official source after you confirm.</p>
      <SetupCard refreshKey={refreshKey} onFinished={() => void load()} />
      {jobs.length > 0 && <JobList jobs={jobs} />}
      {report && todo.length === 0 && <p className="text-sm text-emerald-300">✓ Everything DDCC can install is installed and working.</p>}
      {todo.length > 0 && (
        <ul className="divide-y divide-slate-700 rounded-lg border border-slate-700 text-sm">
          {todo.map((r) => (
            <li key={r.key} className="flex items-center justify-between gap-2 px-3 py-2" data-testid={`user-runtime-${r.key}`}>
              <span>
                <span className="font-medium">{r.label}</span> <span className="text-xs text-slate-400">{r.status === 'missing' ? (r.required ? 'needed, not installed' : 'optional, not installed') : 'not working'} – {r.purpose}</span>
              </span>
              <button className="btn-secondary text-xs whitespace-nowrap" onClick={() => setFixing(r.key)} data-testid={`user-fix-${r.key}`}>
                {r.status === 'missing' ? 'Install' : 'Fix'}
              </button>
            </li>
          ))}
        </ul>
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
