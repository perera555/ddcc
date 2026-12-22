import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { CheckState, DatabaseCentre } from '../../../shared/databases'
import { formatBytes } from '../../../shared/overview'
import { callBackend } from '../lib/backend'
import type { MariaInstallPlan, MariaStatus } from '../../../shared/mariadb'
import ProjectDatabases from './ProjectDatabases'

// Status: icon + word + colour, never colour alone.
const STATE: Record<CheckState, { icon: string; word: string; style: string }> = {
  pass: { icon: '✓', word: 'OK', style: 'text-emerald-300' },
  warn: { icon: '!', word: 'Check', style: 'text-amber-300' },
  fail: { icon: '✕', word: 'Problem', style: 'text-red-300' }
}

/** Setup assistant step 4: the MariaDB (MySQL-compatible) server for projects that use MySQL. */
export function MariaCard() {
  const [st, setSt] = useState<MariaStatus | null>(null)
  const [plan, setPlan] = useState<MariaInstallPlan | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const r = await callBackend('mariadb:status')
    if (r.ok) setSt(r.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const working = st && ['downloading', 'installing', 'starting', 'stopping'].includes(st.state)
  useEffect(() => {
    if (!working) return
    const t = setInterval(() => void load(), 1500)
    return () => clearInterval(t)
  }, [working, load])
  const openPlan = async (): Promise<void> => {
    setMsg(null)
    const r = await callBackend('mariadb:plan')
    if (!r.ok) return setMsg(r.error)
    if (!r.data.ok) return setMsg(r.data.error)
    setPlan(r.data.plan)
  }
  const install = async (): Promise<void> => {
    if (!plan) return
    setBusy(true)
    const r = await callBackend('mariadb:install', { confirmToken: plan.confirmToken })
    setBusy(false)
    setPlan(null)
    if (!r.ok) return setMsg(r.error)
    if (!r.data.ok) return setMsg(r.data.error)
    void load()
  }
  const startStop = async (start: boolean): Promise<void> => {
    setBusy(true)
    const r = await callBackend('mariadb:startStop', { start })
    setBusy(false)
    if (!r.ok) return setMsg(r.error)
    if (!r.data.ok) return setMsg(r.data.error)
    setSt(r.data.status)
  }
  if (!st) return null
  const label: Record<MariaStatus['state'], string> = {
    notInstalled: 'Not installed',
    downloading: `Downloading${st.percent !== null ? ` ${st.percent}%` : ''}…`,
    installing: 'Installing…',
    stopped: 'Stopped',
    starting: 'Starting…',
    running: 'Running',
    stopping: 'Stopping…',
    error: 'Problem'
  }
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800 p-4" data-testid="mariadb-card" data-state={st.state}>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-semibold">MariaDB for MySQL projects</h3>
        <span className={st.state === 'running' ? 'text-emerald-300' : st.state === 'error' ? 'text-red-300' : 'text-slate-300'} data-testid="mariadb-state">
          {st.state === 'running' ? '✓ ' : st.state === 'error' ? '✕ ' : ''}
          {label[st.state]}
          {st.state === 'running' && st.port ? ` on ${st.listenAddress}:${st.port} (this computer only)` : ''}
        </span>
        <span className="ml-auto flex gap-2">
          {!st.installed && !working && !plan && (
            <button className="btn-primary text-xs" onClick={() => void openPlan()} data-testid="mariadb-open-install">
              Install MariaDB {st.version}
            </button>
          )}
          {st.installed && st.state !== 'running' && !working && (
            <button className="btn-secondary text-xs" disabled={busy} onClick={() => void startStop(true)} data-testid="mariadb-start">
              Start
            </button>
          )}
          {st.state === 'running' && (
            <button className="btn-secondary text-xs" disabled={busy} onClick={() => void startStop(false)} data-testid="mariadb-stop">
              Stop
            </button>
          )}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Only needed for projects that use MySQL. DDCC runs its own copy (version {st.version}) inside its data folder, on this computer only, with a random administrator password stored encrypted. It starts and stops with DDCC.
      </p>
      {st.message && working && <p className="mt-1 text-xs text-sky-200">{st.message}</p>}
      {st.error && (
        <p className="mt-1 text-xs text-red-300" data-testid="mariadb-error">
          {st.error}
        </p>
      )}
      {plan && (
        <div className="mt-3 space-y-1 rounded-md border border-sky-500/40 bg-sky-500/10 p-3 text-xs" data-testid="mariadb-plan">
          <p>
            DDCC will download MariaDB {plan.version} (about {plan.sizeMB} MB, free and open-source, GPL licence) from the official MariaDB site, check its fingerprint, and unpack it to:
          </p>
          <p className="font-mono break-all text-slate-300">{plan.folder}</p>
          <p className="break-all text-slate-400">
            {plan.url}
            <br />
            SHA-256 {plan.sha256}
          </p>
          <div className="flex gap-2 pt-1">
            <button className="btn-primary text-xs" disabled={busy} onClick={() => void install()} data-testid="mariadb-install">
              Download and install
            </button>
            <button className="btn-secondary text-xs" onClick={() => setPlan(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && <p className="mt-1 text-xs text-red-300">{msg}</p>}
    </div>
  )
}

/** Database centre: read-only view of the PostgreSQL inside DDCC. */
export default function DatabasePanel() {
  const [centre, setCentre] = useState<DatabaseCentre | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    const r = await callBackend('db:centre')
    setBusy(false)
    if (!r.ok) return setError(r.error)
    if (!r.data.ok) return setError(r.data.error)
    setCentre(r.data.centre)
    setError(null)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const problems = centre?.health.filter((h) => h.state !== 'pass').length ?? 0
  return (
    <section className="w-full max-w-6xl space-y-5" data-testid="database-panel">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Database centre</h2>
        <button className="btn-secondary text-xs" onClick={() => void load()} disabled={busy}>
          {busy ? 'Checking…' : 'Check again'}
        </button>
      </div>
      <p className="text-sm text-slate-400">
        The PostgreSQL database inside DDCC. This page only reads information; it never changes data or structure, and never shows passwords.
      </p>
      {error && (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      {centre && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Fact label="PostgreSQL">{centre.server.version}</Fact>
            <Fact label="Address">
              {centre.server.listen}:{centre.server.port}
            </Fact>
            <Fact label="Running since">{centre.server.startedAt ? new Date(centre.server.startedAt).toLocaleString() : '—'}</Fact>
            <Fact label="Connections">
              {centre.server.activeConnections} / {centre.server.maxConnections}
            </Fact>
          </div>

          <Card title={`Health${problems ? ` (${problems} to check)` : ': all good'}`}>
            <ul className="grid gap-2 md:grid-cols-2" data-testid="db-health">
              {centre.health.map((h) => {
                const s = STATE[h.state]
                return (
                  <li key={h.key} className="flex gap-2 text-sm" data-testid={`db-check-${h.key}`}>
                    <span className={`w-20 shrink-0 font-medium ${s.style}`}>
                      {s.icon} {s.word}
                    </span>
                    <span>
                      <span className="font-medium">{h.label}</span>
                      <span className="block text-xs text-slate-400">{h.detail}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </Card>

          <ProjectDatabases onChanged={() => void load()} />

          <MariaCard />

          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Card title="Databases">
              <Table head={['Name', 'Size', 'Connections', '']} testId="db-list">
                {centre.databases.map((d) => (
                  <tr key={d.name} className="border-t border-slate-700" data-testid={`db-row-${d.name}`}>
                    <td className="px-2 py-1.5 font-medium">{d.name}</td>
                    <td className="px-2 py-1.5">{formatBytes(d.sizeBytes)}</td>
                    <td className="px-2 py-1.5">{d.connections}</td>
                    <td className="px-2 py-1.5 text-xs text-slate-400">{d.system ? (d.name === 'ddcc' ? 'DDCC data (system)' : 'system') : 'project'}</td>
                  </tr>
                ))}
              </Table>
              <p className="mt-2 text-xs text-slate-500">
                Every database on DDCC's server, including project databases. Data folder:{' '}
                <span className="font-mono">{centre.server.dataFolder}</span>
              </p>
            </Card>

            <Card title="Structure updates (migrations)">
              {centre.pendingMigrations.length > 0 && (
                <p className="mb-2 text-sm text-red-300">✕ Not applied: {centre.pendingMigrations.join(', ')}</p>
              )}
              <Table head={['Update', 'Applied']} testId="db-migrations">
                {centre.migrations.map((m) => (
                  <tr key={m.name} className="border-t border-slate-700">
                    <td className="px-2 py-1.5 font-mono text-xs">{m.name}</td>
                    <td className="px-2 py-1.5 text-xs text-slate-400">{new Date(m.appliedAt).toLocaleString()}</td>
                  </tr>
                ))}
              </Table>
            </Card>
          </div>

          <Card title="Tables in DDCC's database">
            <Table head={['Table', 'Rows (estimate)', 'Size']} testId="db-tables">
              {centre.tables.map((t) => (
                <tr key={t.name} className="border-t border-slate-700">
                  <td className="px-2 py-1.5 font-mono text-xs">{t.name}</td>
                  <td className="px-2 py-1.5">{t.rows.toLocaleString()}</td>
                  <td className="px-2 py-1.5">{formatBytes(t.sizeBytes)}</td>
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-xs text-slate-500">Row counts are PostgreSQL's own estimates and update after routine maintenance.</p>
          </Card>
        </>
      )}
    </section>
  )
}

function Fact(props: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-3">
      <div className="text-xs text-slate-400">{props.label}</div>
      <div className="text-lg font-semibold">{props.children}</div>
    </div>
  )
}

function Card(props: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-4">
      <h3 className="mb-3 font-semibold">{props.title}</h3>
      {props.children}
    </div>
  )
}

function Table(props: { head: string[]; testId: string; children: ReactNode }) {
  return (
    <table className="w-full text-left text-sm" data-testid={props.testId}>
      <thead className="text-xs text-slate-400 uppercase">
        <tr>
          {props.head.map((h, i) => (
            <th key={i} className="px-2 py-1">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{props.children}</tbody>
    </table>
  )
}
