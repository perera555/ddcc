import { useEffect, useState } from 'react'
import type { AccountStatus, AppInfo, CurrentUser, DbStatus, SetupStatus } from '../../shared/ipc'
import type { AdminTab, IssueFix } from '../../shared/overview'
import AdminOverview from './components/AdminOverview'
import ChangePasswordScreen from './components/ChangePasswordScreen'
import DatabasePanel from './components/DatabasePanel'
import LoginScreen from './components/LoginScreen'
import UserOverview from './components/UserOverview'
import PaymentsPanel from './components/PaymentsPanel'
import PlansPanel from './components/PlansPanel'
import ProjectsPanel from './components/ProjectsPanel'
import SecurityPanel from './components/SecurityPanel'
import WebsitesPanel from './components/WebsitesPanel'
import ComputersPanel from './components/ComputersPanel'
import BackupsPanel from './components/BackupsPanel'
import RunningAppsPanel from './components/RunningAppsPanel'
import ResourcesPanel from './components/ResourcesPanel'
import SetupWizard from './components/SetupWizard'
import SystemPanel from './components/SystemPanel'
import UsersPanel from './components/UsersPanel'
import { callBackend } from './lib/backend'

export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [db, setDb] = useState<DbStatus | null>(null)
  const [setup, setSetup] = useState<SetupStatus | null>(null)
  const [user, setUser] = useState<CurrentUser | null>(null)
  const [tab, setTab] = useState<AdminTab>('overview')
  /** Set by an overview "Fix" button: which users to show when the Users tab opens. */
  const [usersView, setUsersView] = useState<{ filter?: AccountStatus; search?: string; n: number }>({ n: 0 })

  function openFrom(fix: Extract<IssueFix, { kind: 'open' }>): void {
    if (fix.tab === 'users') setUsersView((v) => ({ filter: fix.filter, search: fix.search, n: v.n + 1 }))
    setTab(fix.tab)
  }

  useEffect(() => {
    const refresh = (): void => {
      void callBackend('db:status').then((res) => res.ok && setDb(res.data))
    }
    refresh()
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    void callBackend('app:getInfo').then((res) => {
      if (res.ok) setInfo(res.data)
      else setError(res.error)
    })
  }, [])

  const dbRunning = db?.state === 'running'
  useEffect(() => {
    if (!dbRunning) return
    void callBackend('setup:status').then((res) => res.ok && setSetup(res.data))
    void callBackend('auth:me').then((res) => res.ok && setUser(res.data))
  }, [dbRunning])

  async function signOut(): Promise<void> {
    await callBackend('auth:logout')
    setUser(null)
  }

  const status = <SystemStatus info={info} error={error} db={db} />

  if (setup?.needsSetup) {
    return <SetupWizard onDone={() => setSetup({ dbReady: true, needsSetup: false })} />
  }

  if (setup && !user) {
    return (
      <div className="flex h-full flex-col bg-slate-900">
        <div className="flex-1">
          <LoginScreen onSignedIn={setUser} />
        </div>
        <div className="flex justify-center pb-4">{status}</div>
      </div>
    )
  }

  if (user?.mustChangePassword) {
    return (
      <ChangePasswordScreen
        user={user}
        onSignOut={() => void signOut()}
        onDone={() => setUser({ ...user, mustChangePassword: false })}
      />
    )
  }

  if (user) {
    const isAdmin = user.role === 'OWNER' || user.role === 'ADMIN'
    return (
      <div className="flex h-full flex-col bg-slate-900 text-slate-100">
        <header className="flex items-center justify-between border-b border-slate-700 px-6 py-3">
          <span className="font-bold">DDCC</span>
          <span className="text-sm text-slate-300" data-testid="signed-in-as">
            {user.fullName} · {user.role === 'OWNER' ? 'Owner' : user.role === 'ADMIN' ? 'Administrator' : 'User'}
            {!isAdmin && ` · ${user.accessType}`}
          </span>
          <button className="btn-secondary" onClick={() => void signOut()}>
            Sign out
          </button>
        </header>
        {isAdmin ? (
          <main className="flex flex-1 flex-col items-center gap-6 overflow-y-auto p-6">
            <nav className="flex w-full max-w-6xl flex-wrap gap-x-1 gap-y-1 border-b border-slate-700" data-testid="admin-tabs">
              {(['overview', 'projects', 'websites', 'users', 'plans', 'payments', 'system', 'databases', 'security', 'computers', 'backups', 'running', 'resources'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    if (t === 'users') setUsersView((v) => ({ n: v.n + 1 }))
                    setTab(t)
                  }}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? 'border-sky-500 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
                >
                  {{ overview: 'Overview', projects: 'Projects', users: 'Users', plans: 'Plans', payments: 'Payments', system: 'System', databases: 'Databases', websites: 'Websites', security: 'Security', computers: 'Computers', backups: 'Backups', running: 'Running apps', resources: 'Resources' }[t]}
                </button>
              ))}
            </nav>
            {tab === 'overview' && <AdminOverview onOpen={openFrom} />}
            {tab === 'projects' && <ProjectsPanel isAdmin />}
            {tab === 'users' && <UsersPanel key={usersView.n} initialFilter={usersView.filter} initialSearch={usersView.search} />}
            {tab === 'plans' && <PlansPanel />}
            {tab === 'payments' && <PaymentsPanel />}
            {tab === 'system' && <SystemPanel />}
            {tab === 'databases' && <DatabasePanel />}
            {tab === 'websites' && <WebsitesPanel onOpenSecurity={() => setTab('security')} />}
            {tab === 'security' && <SecurityPanel />}
            {tab === 'computers' && <ComputersPanel />}
            {tab === 'backups' && <BackupsPanel />}
            {tab === 'running' && <RunningAppsPanel />}
            {tab === 'resources' && <ResourcesPanel />}
            {status}
          </main>
        ) : (
          <main className="flex flex-1 flex-col items-center gap-6 overflow-y-auto p-6">
            <UserOverview />
            <ProjectsPanel isAdmin={false} />
            {status}
          </main>
        )}
      </div>
    )
  }

  return <main className="flex h-full items-center justify-center bg-slate-900 text-slate-100">{status}</main>
}

function SystemStatus({ info, error, db }: { info: AppInfo | null; error: string | null; db: DbStatus | null }) {
  return (
    <section className="w-96 rounded-lg border border-slate-700 bg-slate-800 p-4 text-sm text-slate-100">
      <h2 className="mb-2 font-semibold text-slate-300">System check</h2>
      {error && <p className="text-red-400">Backend error: {error}</p>}
      {!info && !error && <p className="text-slate-400">Connecting to backend…</p>}
      {info && (
        <dl className="grid grid-cols-2 gap-y-1" data-testid="app-info">
          <dt className="text-slate-400">Version</dt>
          <dd>{info.version}</dd>
          <dt className="text-slate-400">Platform</dt>
          <dd>
            {info.platform} ({info.arch})
          </dd>
          <dt className="text-slate-400">Electron</dt>
          <dd>{info.electron}</dd>
          <dt className="text-slate-400">Bundled Node.js</dt>
          <dd>{info.node}</dd>
        </dl>
      )}
      {db && (
        <dl className="mt-1 grid grid-cols-2 gap-y-1" data-testid="db-status">
          <dt className="text-slate-400">Database</dt>
          <dd className={db.state === 'running' ? 'text-emerald-400' : db.state === 'error' ? 'text-red-400' : 'text-amber-300'}>
            {db.state === 'running' ? `PostgreSQL ${db.version} · local only, port ${db.port}` : db.state}
          </dd>
          {db.schemaVersion && (
            <>
              <dt className="text-slate-400">Schema</dt>
              <dd>{db.schemaVersion}</dd>
            </>
          )}
          {db.error && <dd className="col-span-2 text-xs wrap-break-word text-red-400">{db.error}</dd>}
        </dl>
      )}
    </section>
  )
}
