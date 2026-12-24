import { useCallback, useEffect, useState } from 'react'
import { formatBytes } from '../../../shared/overview'
import type { RunningOverview, RunningOverviewRow } from '../../../shared/runner'
import { callBackend } from '../lib/backend'

/** Phase 6 step 4: everything DDCC started on this computer, with memory and CPU use. */

function uptime(s: number | null): string {
  if (s === null) return '–'
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  const h = Math.floor(s / 3600)
  return h < 48 ? `${h} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(h / 24)} days`
}

function statusText(r: RunningOverviewRow): { text: string; cls: string } {
  if (r.task === 'build') return r.status === 'crashed' ? { text: 'Build failed', cls: 'text-red-300' } : r.status === 'stopped' ? { text: 'Built', cls: 'text-slate-400' } : { text: 'Building…', cls: 'text-sky-300' }
  if (r.task === 'install') return r.status === 'crashed' ? { text: 'Install failed', cls: 'text-red-300' } : { text: 'Installing packages…', cls: 'text-sky-300' }
  switch (r.status) {
    case 'starting':
      return { text: 'Starting…', cls: 'text-sky-300' }
    case 'running':
      return { text: 'Running', cls: 'text-emerald-300' }
    case 'stopping':
      return { text: 'Stopping…', cls: 'text-slate-300' }
    case 'crashed':
      return { text: `Stopped by itself${r.exitCode !== null ? ` (exit code ${r.exitCode})` : ''}`, cls: 'text-red-300' }
    default:
      return { text: 'Stopped', cls: 'text-slate-400' }
  }
}

export default function RunningAppsPanel() {
  const [data, setData] = useState<RunningOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)

  const load = useCallback(async () => {
    const r = await callBackend('runner:overview')
    if (!r.ok) setError(r.error)
    else {
      setError(null)
      setData(r.data)
    }
  }, [])
  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 5000)
    return () => clearInterval(t)
  }, [load])

  async function stop(row: RunningOverviewRow): Promise<void> {
    setBusy(row.appId)
    setMsg(null)
    const r = await callBackend('runner:stop', { appId: row.appId })
    setBusy(null)
    if (!r.ok || !r.data.ok) setMsg(r.ok ? (r.data as { error: string }).error : r.error)
    await load()
  }
  async function stopAll(): Promise<void> {
    setBusy('all')
    setMsg(null)
    const r = await callBackend('runner:stopAll')
    setBusy(null)
    setConfirmAll(false)
    setMsg(r.ok && r.data.ok ? `Stopped ${r.data.stopped ?? 0} app(s).` : r.ok ? (r.data as { error: string }).error : r.error)
    await load()
  }
  async function open(row: RunningOverviewRow): Promise<void> {
    const r = await callBackend('runner:open', { appId: row.appId })
    if (!r.ok || !r.data.ok) setMsg(r.ok ? (r.data as { error: string }).error : r.error)
  }

  const rows = data?.rows ?? []
  const tile = 'rounded-lg border border-slate-700 bg-slate-800/60 p-4'
  return (
    <section className="w-full max-w-6xl space-y-4" data-testid="running-panel">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 className="text-lg font-semibold">Running apps</h2>
          <p className="text-xs text-slate-400">Apps DDCC started on this computer. Start them from a project's Details. Use is read from Windows every few seconds.</p>
        </div>
        <span className="ml-auto flex items-center gap-2">
          {confirmAll ? (
            <>
              <span className="text-xs text-amber-300">Stop every app DDCC started?</span>
              <button className="btn-primary text-xs" onClick={() => void stopAll()} disabled={busy !== null} data-testid="running-stopall-yes">
                {busy === 'all' ? 'Stopping…' : 'Yes, stop all'}
              </button>
              <button className="btn-secondary text-xs" onClick={() => setConfirmAll(false)} disabled={busy !== null}>
                Cancel
              </button>
            </>
          ) : (
            <button className="btn-secondary text-xs" onClick={() => setConfirmAll(true)} disabled={!data?.totals.running} data-testid="running-stopall">
              Stop all
            </button>
          )}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className={tile} data-testid="running-count">
          <div className="text-xs text-slate-400">Running</div>
          <div className="text-2xl font-semibold">{data ? data.totals.running : '…'}</div>
        </div>
        <div className={tile} data-testid="running-memory">
          <div className="text-xs text-slate-400">Memory in use</div>
          <div className="text-2xl font-semibold">{data ? (data.totals.running ? formatBytes(data.totals.memory) : '–') : '…'}</div>
        </div>
        <div className={tile} data-testid="running-cpu">
          <div className="text-xs text-slate-400">CPU (share of this computer)</div>
          <div className="text-2xl font-semibold">{data?.totals.cpu !== null && data?.totals.cpu !== undefined ? `${data.totals.cpu}%` : '–'}</div>
        </div>
      </div>

      {error && <p className="text-sm text-red-300">{error}</p>}
      {data?.sampleError && <p className="text-xs text-amber-300">{data.sampleError}</p>}
      {msg && (
        <p className="text-xs text-slate-300" data-testid="running-msg">
          {msg}
        </p>
      )}

      {data && rows.length === 0 ? (
        <p className="rounded-lg border border-slate-700 bg-slate-800/40 p-6 text-center text-sm text-slate-400" data-testid="running-empty">
          Nothing is running. Open a project in the Projects tab and use Run or Start whole project.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-700">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-800/80 text-xs text-slate-400">
              <tr>
                <th className="px-3 py-2">Project / app</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Address</th>
                <th className="px-3 py-2">Running for</th>
                <th className="px-3 py-2 text-right">Memory</th>
                <th className="px-3 py-2 text-right">CPU</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = statusText(r)
                const live = r.status === 'starting' || r.status === 'running'
                return (
                  <tr key={r.appId} className="border-t border-slate-700/70" data-testid={`running-row-${r.appId}`} data-status={r.status}>
                    <td className="px-3 py-2">
                      <div className="text-xs text-slate-400">{r.projectName}</div>
                      <div className="font-medium">{r.appName}</div>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      <span className={st.cls}>{st.text}</span>
                      {r.task === 'run' && r.status === 'running' && r.health !== 'unknown' && (
                        <span className={`ml-2 ${r.health === 'ok' ? 'text-emerald-300' : 'text-red-300'}`} title={r.healthNote ?? ''}>
                          {r.health === 'ok' ? '· healthy' : '· health check failing'}
                        </span>
                      )}
                      {r.restarts > 0 && <div className="text-amber-300">restarted {r.restarts}× in 10 min</div>}
                      {r.status === 'running' && r.exposure === 'network' && <div className="text-amber-300">! reachable from the network</div>}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {r.url ? (
                        <button className="font-mono text-sky-300 underline" onClick={() => void open(r)}>
                          {r.url}
                        </button>
                      ) : (
                        <span className="text-slate-500">{r.port ? `port ${r.port}` : '–'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-300">{uptime(r.uptimeSeconds)}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs" data-testid="running-row-memory">
                      {r.memory !== null ? formatBytes(r.memory) : '–'}
                      {r.processes > 1 && <div className="text-[10px] text-slate-500">{r.processes} processes</div>}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs">{r.cpu !== null ? `${r.cpu}%` : '–'}</td>
                    <td className="px-3 py-2 text-right">
                      {live && (
                        <button className="btn-secondary text-xs" onClick={() => void stop(r)} disabled={busy !== null} data-testid="running-stop">
                          {busy === r.appId ? 'Stopping…' : 'Stop'}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {data?.sampledAt && <p className="text-[11px] text-slate-500">Use read at {new Date(data.sampledAt).toLocaleTimeString()}. CPU shows after the second reading.</p>}
    </section>
  )
}
