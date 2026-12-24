import { useEffect, useRef, useState } from 'react'
import { APP_ROLE_LABELS, type AppRoleKey } from '../../../shared/projects'
import { callBackend } from '../lib/backend'

type App = { id: string; name: string; role: AppRoleKey }

/**
 * Phase 5 step 2: one-click controls for a project with several apps. Starting goes through the same ordered,
 * checked start as "Start whole project" (apps needed first, ports and health checked before success).
 */
export function MasterControls(props: { projectId: string; apps: App[] }): React.JSX.Element {
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [logs, setLogs] = useState(false)
  const [lines, setLines] = useState<{ app: string; text: string }[]>([])
  const after = useRef<Record<string, number>>({})
  const roles = [...new Set(props.apps.map((a) => a.role))]
  const appIds = props.apps.map((a) => a.id).join()

  useEffect(() => {
    if (!logs) return
    after.current = {}
    setLines([])
    let stop = false
    const tick = async (): Promise<void> => {
      const fresh: { app: string; text: string }[] = []
      for (const a of props.apps) {
        let r = await callBackend('runner:output', { appId: a.id, after: after.current[a.id] ?? 0 })
        // A new run starts counting from 0 again.
        if (r.ok && r.data && r.data.lineCount < (after.current[a.id] ?? 0)) r = await callBackend('runner:output', { appId: a.id, after: 0 })
        if (!r.ok || !r.data) continue
        after.current[a.id] = r.data.lineCount
        for (const t of r.data.lines) fresh.push({ app: a.name, text: t })
      }
      if (!stop && fresh.length) setLines((old) => [...old, ...fresh].slice(-1000))
    }
    void tick()
    const t = setInterval(() => void tick(), 1500)
    return () => {
      stop = true
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs, appIds])

  async function run(key: string, fn: () => Promise<{ ok: boolean; text: string }>): Promise<void> {
    setBusy(key)
    setNote(null)
    setNote(await fn())
    setBusy(null)
  }

  const start = (roleList: AppRoleKey[] | undefined, restart: boolean, label: string) => () =>
    run(label, async () => {
      const r = await callBackend('runner:startProject', { projectId: props.projectId, roles: roleList, restart })
      if (!r.ok) return { ok: false, text: r.error }
      if (!r.data.ok) return { ok: false, text: r.data.error }
      return { ok: true, text: `${label}: started – the progress shows above. Success is only reported after each app answers.` }
    })

  async function open(role: AppRoleKey): Promise<{ ok: boolean; text: string }> {
    const st = await callBackend('runner:status', { appIds: props.apps.filter((a) => a.role === role).map((a) => a.id) })
    const running = st.ok ? (st.data ?? []).find((x) => x.status === 'running' && x.task === 'run') : undefined
    if (!running) return { ok: false, text: `No ${APP_ROLE_LABELS[role]} app is running. Start it first.` }
    const r = await callBackend('runner:open', { appId: running.appId })
    return r.ok && r.data.ok ? { ok: true, text: `Opened ${props.apps.find((a) => a.id === running.appId)?.name ?? APP_ROLE_LABELS[role]}.` } : { ok: false, text: r.ok ? (r.data as { error: string }).error : r.error }
  }

  async function buildAll(): Promise<{ ok: boolean; text: string }> {
    const r = await callBackend('build:startAll', { projectId: props.projectId })
    if (!r.ok) return { ok: false, text: r.error }
    if (!r.data.ok) return { ok: false, text: r.data.error }
    return {
      ok: true,
      text: `Building one after another: ${r.data.queued.join(', ')}. Each keeps its own outputs (see the Build tab).${r.data.skipped.length ? ` Not built: ${r.data.skipped.map((s) => `${s.name} ${s.why}`).join('; ')}.` : ''}`
    }
  }

  async function backupAll(): Promise<{ ok: boolean; text: string }> {
    const r = await callBackend('backups:runProjectAll', { projectId: props.projectId })
    if (!r.ok) return { ok: false, text: r.error }
    if (!r.data.ok) return { ok: false, text: r.data.error }
    const bad = r.data.results.filter((x) => !x.ok)
    return { ok: !bad.length, text: r.data.results.map((x) => `${x.what}: ${x.ok ? 'backed up and checked' : x.error}`).join(' · ') }
  }

  const btn = 'btn-secondary text-xs'
  const can = (role: AppRoleKey): boolean => roles.includes(role)
  return (
    <div className="mb-3 rounded-md border border-slate-700 bg-slate-900/40 p-3 text-xs" data-testid="master-controls">
      <div className="flex flex-wrap gap-2">
        <button className={btn} disabled={!!busy} onClick={start(undefined, true, 'Restart all')} data-testid="master-restart">
          Restart all
        </button>
        {(['ADMIN', 'USER', 'BACKEND'] as AppRoleKey[]).filter(can).map((r) => (
          <button key={r} className={btn} disabled={!!busy} onClick={start([r], false, `Start ${APP_ROLE_LABELS[r]}`)} data-testid={`master-start-${r}`}>
            Start {APP_ROLE_LABELS[r]}
          </button>
        ))}
        {(['ADMIN', 'USER'] as AppRoleKey[]).filter(can).map((r) => (
          <button key={r} className={btn} disabled={!!busy} onClick={() => void run(`open-${r}`, () => open(r))} data-testid={`master-open-${r}`}>
            Open {APP_ROLE_LABELS[r]}
          </button>
        ))}
        <button className={btn} disabled={!!busy} onClick={() => void run('build', buildAll)} data-testid="master-build">
          Build all
        </button>
        <button className={btn} disabled={!!busy} onClick={() => void run('backup', backupAll)} data-testid="master-backup">
          {busy === 'backup' ? 'Backing up…' : 'Backup all'}
        </button>
        <button className={btn} onClick={() => setLogs(!logs)} data-testid="master-logs">
          {logs ? 'Hide combined logs' : 'Combined logs'}
        </button>
      </div>
      {note && (
        <p className={`mt-2 ${note.ok ? 'text-emerald-300' : 'text-amber-300'}`} data-testid="master-note">
          {note.text}
        </p>
      )}
      {logs && (
        <pre className="mt-2 max-h-72 overflow-auto rounded bg-black/60 p-2 text-[11px] leading-snug text-slate-300" data-testid="master-log">
          {lines.length ? lines.map((l, i) => <div key={i}><span className="text-sky-300">[{l.app}]</span> {l.text}</div>) : 'No output yet. Lines appear here as the apps write them (newest at the bottom).'}
        </pre>
      )}
    </div>
  )
}
