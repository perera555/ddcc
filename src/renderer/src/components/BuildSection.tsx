import { useCallback, useEffect, useState } from 'react'
import { BUILD_TARGETS, type BuildFit, type BuildRow, type ProjectBuildPlan } from '../../../shared/build'
import { callBackend } from '../lib/backend'

const FIT: Record<BuildFit, { text: string; cls: string }> = {
  ready: { text: 'Can build here', cls: 'border-emerald-700 bg-emerald-950/40 text-emerald-200' },
  setup: { text: 'Needs setup first', cls: 'border-sky-700 bg-sky-950/30 text-sky-200' },
  changes: { text: 'App needs changes', cls: 'border-amber-700 bg-amber-950/30 text-amber-200' },
  elsewhere: { text: 'Needs another computer', cls: 'border-violet-700 bg-violet-950/30 text-violet-200' },
  no: { text: 'Not for this app', cls: 'border-slate-700 bg-slate-900/40 text-slate-500' }
}
const TOOL_LABEL: Record<keyof ProjectBuildPlan['tools'], string> = { node: 'Node.js', java: 'Java JDK', androidSdk: 'Android SDK', rust: 'Rust', flutter: 'Flutter', wix: 'WiX Toolset' }

/** Phase 10: what each app can be packaged as on this computer, and what is missing (read-only). */
export function BuildSection(props: { projectId: string }) {
  const [plan, setPlan] = useState<ProjectBuildPlan | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [history, setHistory] = useState<BuildRow[]>([])
  const [msg, setMsg] = useState<{ appId: string; text: string; error: boolean } | null>(null)
  const [showLog, setShowLog] = useState<string | null>(null)
  const loadHistory = useCallback(async () => {
    const r = await callBackend('build:history', { projectId: props.projectId })
    if (r.ok && r.data) setHistory(r.data)
  }, [props.projectId])
  useEffect(() => {
    void callBackend('build:plan', { projectId: props.projectId }).then((r) => r.ok && setPlan(r.data))
    void loadHistory()
  }, [props.projectId, loadHistory])
  const building = history.some((b) => b.state === 'running')
  useEffect(() => {
    if (!building) return
    const t = setInterval(() => void loadHistory(), 1500)
    return () => clearInterval(t)
  }, [building, loadHistory])
  const build = async (appId: string): Promise<void> => {
    setMsg(null)
    const r = await callBackend('build:start', { appId })
    const ok = r.ok && r.data.ok
    setMsg({ appId, text: ok ? 'Building… (output also in Running apps)' : r.ok ? (r.data as { error: string }).error : r.error, error: !ok })
    void loadHistory()
  }
  const [removing, setRemoving] = useState<string | null>(null)
  const [older, setOlder] = useState<{ builds: number; bytes: number } | null>(null)
  const removeOne = async (id: string): Promise<void> => {
    const r = await callBackend('build:remove', { id, confirm: true })
    setRemoving(null)
    if (!r.ok || !r.data.ok) setMsg({ appId: '', text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
    void loadHistory()
  }
  const previewOlder = async (): Promise<void> => {
    const r = await callBackend('build:removeOlder', { projectId: props.projectId, keep: 3, confirm: false })
    if (r.ok && r.data.ok) setOlder({ builds: r.data.builds, bytes: r.data.bytes })
  }
  const removeOlder = async (): Promise<void> => {
    const r = await callBackend('build:removeOlder', { projectId: props.projectId, keep: 3, confirm: true })
    setOlder(null)
    setMsg({ appId: '', text: r.ok && r.data.ok ? `Removed the outputs of ${r.data.builds} older build(s), ${(r.data.bytes / 1024 / 1024).toFixed(1)} MB freed.` : 'Removing failed.', error: !(r.ok && r.data.ok) })
    void loadHistory()
  }
  const kept = history.filter((b) => b.outputPath)
  const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`
  const openFolder = async (id: string): Promise<void> => {
    const r = await callBackend('build:open', { id })
    if (!r.ok || !r.data.ok) setMsg({ appId: '', text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
  }
  if (!plan) return null
  return (
    <section className="rounded-lg border border-slate-700 bg-slate-900/40 p-4 text-xs" data-testid="build-section">
      <h4 className="mb-1 text-sm font-semibold">Build centre</h4>
      <p className="mb-2 text-slate-400">
        What each app can be packaged as on this computer – checked before anything is built (nothing is run here). Apple packages (macOS, iOS) need a Mac; store and installer signing needs your own certificates or keys.
      </p>
      <p className="mb-3 text-slate-400" data-testid="build-tools">
        Tools on this computer:{' '}
        {(Object.keys(TOOL_LABEL) as Array<keyof ProjectBuildPlan['tools']>).map((k, i) => (
          <span key={k}>
            {i > 0 && ' · '}
            <span className={plan.tools[k] ? 'text-emerald-300' : 'text-slate-500'}>
              {plan.tools[k] ? '✓' : '–'} {TOOL_LABEL[k]}
            </span>
          </span>
        ))}
      </p>
      {kept.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-slate-300" data-testid="build-storage">
          Kept builds: <b>{kept.length}</b> · {mb(kept.reduce((n, b) => n + b.bytes, 0))} in DDCC&apos;s builds folder
          {older ? (
            older.builds ? (
              <button className="btn-secondary text-xs text-red-300" onClick={() => void removeOlder()} data-testid="build-remove-older-confirm">
                Remove {older.builds} older build(s), {mb(older.bytes)}? (the newest 3 per app stay)
              </button>
            ) : (
              <span className="text-slate-500">Nothing older than the newest 3 per app.</span>
            )
          ) : (
            <button className="btn-secondary text-xs" onClick={() => void previewOlder()} data-testid="build-remove-older">
              Remove older outputs…
            </button>
          )}
        </div>
      )}
      {msg && !msg.appId && (
        <p className={`mb-2 ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="build-message">
          {msg.text}
        </p>
      )}
      <div className="space-y-3">
        {plan.apps.map((a) => (
          <div key={a.appId} className="rounded-md border border-slate-700/70 bg-slate-950/40 p-3" data-testid="build-app" data-app={a.name}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-semibold text-slate-100">{a.name}</span>
              <span className="text-slate-400">{a.stack.join(' · ') || 'not recognised'}</span>
              {!a.scriptsApproved && <span className="text-amber-300">scripts not approved yet</span>}
              {a.buildScript && (
                <button className="btn-primary ml-auto text-xs" disabled={history.some((b) => b.appId === a.appId && b.state === 'running')} onClick={() => void build(a.appId)} data-testid="build-start">
                  {history.some((b) => b.appId === a.appId && b.state === 'running') ? 'Building…' : `Build now (npm run ${a.buildScript})`}
                </button>
              )}
            </div>
            {msg?.appId === a.appId && (
              <p className={`mt-1 ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="build-message">
                {msg.text}
              </p>
            )}
            {(['Web', 'Windows', 'macOS', 'Android', 'iOS'] as const).map((g) => (
              <div key={g} className="mt-2 flex flex-wrap items-center gap-2">
                <span className="w-16 text-slate-400">{g}</span>
                {BUILD_TARGETS.filter((t) => t.group === g).map((t) => {
                  const f = a.targets.find((x) => x.key === t.key)!
                  const id = `${a.appId}:${t.key}`
                  return (
                    <button key={t.key} className={`rounded-md border px-2 py-1 text-left ${FIT[f.fit].cls} ${open === id ? 'ring-2 ring-sky-500' : ''}`} onClick={() => setOpen(open === id ? null : id)} data-testid="build-target" data-target={t.key} data-fit={f.fit}>
                      <span className="block font-medium">{t.label}</span>
                      <span className="block text-[11px] opacity-80">{FIT[f.fit].text}</span>
                    </button>
                  )
                })}
              </div>
            ))}
            {a.targets
              .filter((t) => open === `${a.appId}:${t.key}`)
              .map((t) => (
                <div key={t.key} className="mt-2 rounded-md border border-slate-600 bg-slate-900/70 p-2" data-testid="build-detail">
                  <p>
                    <span className="text-slate-400">How: </span>
                    {t.how}
                  </p>
                  {t.needs.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-slate-300">
                      {t.needs.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            {history.some((b) => b.appId === a.appId) && (
              <ul className="mt-3 space-y-1" data-testid="build-history">
                {history
                  .filter((b) => b.appId === a.appId)
                  .map((b) => (
                    <li key={b.id} className="rounded border border-slate-700/70 px-2 py-1" data-testid="build-row" data-state={b.state}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={b.state === 'succeeded' ? 'font-semibold text-emerald-300' : b.state === 'running' ? 'font-semibold text-sky-300' : 'font-semibold text-red-300'}>
                          {{ running: 'Building…', succeeded: 'Built', failed: 'Failed', stopped: 'Stopped', unknown: 'Unknown' }[b.state]}
                        </span>
                        <span className="font-mono text-slate-400">{b.command}</span>
                        {b.artifacts.map((x) => (
                          <span key={x.name} className="rounded border border-slate-600 px-1.5 text-slate-300" title={x.from}>
                            {x.kind}: {x.name} ({(x.bytes / 1024 / 1024).toFixed(1)} MB)
                          </span>
                        ))}
                        <span className="ml-auto text-slate-500">{new Date(b.startedAt).toLocaleString()}</span>
                        {b.outputPath && (
                          <button className="btn-secondary text-xs" onClick={() => void openFolder(b.id)} data-testid="build-open">
                            Open folder
                          </button>
                        )}
                        {b.outputPath &&
                          (removing === b.id ? (
                            <button className="btn-secondary text-xs text-red-300" onClick={() => void removeOne(b.id)} data-testid="build-remove-confirm">
                              Remove {mb(b.bytes)}? (DDCC&apos;s copy only)
                            </button>
                          ) : (
                            <button className="btn-secondary text-xs" onClick={() => setRemoving(b.id)} data-testid="build-remove">
                              Remove outputs
                            </button>
                          ))}
                        {b.log && (
                          <button className="btn-secondary text-xs" onClick={() => setShowLog(showLog === b.id ? null : b.id)}>
                            Log
                          </button>
                        )}
                      </div>
                      {b.message && <div className="text-slate-400">{b.message}</div>}
                      {showLog === b.id && b.log && <pre className="mt-1 max-h-48 overflow-auto rounded bg-black/40 p-2 text-[11px] whitespace-pre-wrap text-slate-300">{b.log}</pre>}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
