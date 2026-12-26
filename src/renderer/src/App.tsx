import { useEffect, useState } from 'react'
import type { AccountStatus, AppInfo, CurrentUser, DbStatus, SetupStatus } from '../../shared/ipc'
import type { AdminTab, IssueFix } from '../../shared/overview'
import AdminOverview from './components/AdminOverview'
import MarketingPanel from './components/MarketingPanel'
import { ProductsStudio } from './components/ProductsStudio'
import { AutoSetup } from './components/AutoSetup'
import { MarketplacePanel } from './components/MarketplacePanel'
import ChangePasswordScreen from './components/ChangePasswordScreen'
import DatabasePanel from './components/DatabasePanel'
import LoginScreen from './components/LoginScreen'
import UserOverview from './components/UserOverview'
import { MyPromotion } from './components/MyPromotion'
import { UserComputerSetup } from './components/UserComputerSetup'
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

const TAB_LABELS: Record<AdminTab, string> = {
  overview: 'Overview',
  projects: 'Projects',
  users: 'Users',
  plans: 'Plans',
  payments: 'Payments',
  system: 'System',
  databases: 'Databases',
  websites: 'Websites',
  security: 'Security',
  computers: 'Computers',
  backups: 'Backups',
  running: 'Running apps',
  resources: 'Resources',
  products: 'Products',
  marketplace: 'Marketplace',
  marketing: 'Marketing'
}

/**
 * DDCC's three parts in order (user request 2026-12-25): 1 Setup (this computer, the other computers, users and
 * payments), 2 Web manager (projects, websites, security, products), 3 Marketing (Phase 18, not built yet). Each part
 * shows only its own pages. On sign-in the setup check runs first (AutoSetup) and then moves on to the Web manager.
 */
type PartKey = 'web' | 'setup' | 'marketing'
const PARTS: Array<{ key: PartKey; label: string; groups: Array<{ label: string; tabs: AdminTab[] }> }> = [
  {
    key: 'setup',
    label: 'Setup',
    groups: [
      { label: 'Computers', tabs: ['system', 'computers', 'resources', 'backups'] },
      { label: 'Users & payments', tabs: ['users', 'plans', 'payments'] }
    ]
  },
  { key: 'web', label: 'Web manager', groups: [{ label: '', tabs: ['overview', 'projects', 'running', 'databases', 'websites', 'security', 'products', 'marketplace'] }] },
  { key: 'marketing', label: 'Marketing', groups: [{ label: '', tabs: ['marketing'] }] }
]
const partOf = (t: AdminTab): PartKey => PARTS.find((p) => p.groups.some((g) => g.tabs.includes(t)))!.key

export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [db, setDb] = useState<DbStatus | null>(null)
  const [setup, setSetup] = useState<SetupStatus | null>(null)
  const [user, setUser] = useState<CurrentUser | null>(null)
  const [tab, setTabRaw] = useState<AdminTab>('overview')
  // The page last open in each part, so switching parts comes back to it.
  const [lastTab, setLastTab] = useState<Partial<Record<PartKey, AdminTab>>>({})
  const setTab = (t: AdminTab): void => {
    setTabRaw(t)
    setLastTab((m) => ({ ...m, [partOf(t)]: t }))
  }
  /** Set by an overview "Fix" button: which users to show when the Users tab opens. */
  /** The automatic setup check has finished (ready, or showing what it installs). */
  const [setupChecked, setSetupChecked] = useState(false)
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
            <AutoSetup
              onReady={() => {
                setSetupChecked(true)
                setTabRaw((t) => (t === 'system' ? 'overview' : t))
              }}
              onNeedsSetup={() => {
                setSetupChecked(true)
                setTab('system')
              }}
            />
            <div className={`flex w-full max-w-6xl gap-2 ${setupChecked ? '' : 'hidden'}`} data-testid="part-tabs">
              {PARTS.map((p) => (
                <button
                  key={p.key}
                  onClick={() => setTab(lastTab[p.key] ?? p.groups[0]!.tabs[0]!)}
                  className={`rounded-lg border px-5 py-2 text-sm font-semibold ${partOf(tab) === p.key ? 'border-sky-500 bg-sky-500/15 text-white' : 'border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200'}`}
                  data-testid={`part-tab-${p.key}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {/* All page buttons stay in the page (other parts hidden), so links and shortcuts to any page keep working. */}
            <nav className={`flex w-full max-w-6xl flex-wrap items-end gap-x-4 gap-y-2 border-b border-slate-700 ${setupChecked ? '' : 'hidden'}`} data-testid="admin-tabs">
              {PARTS.map((p) =>
                p.groups.map((g) => (
                  <div key={`${p.key}-${g.label}`} className={partOf(tab) === p.key && !(p.key === 'marketing') ? 'flex flex-col' : 'hidden'} data-testid="admin-tab-group" data-part={p.key}>
                    {g.label && <span className="px-3 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">{g.label}</span>}
                    <div className="flex flex-wrap">
                      {g.tabs.map((t) => (
                        <button
                          key={t}
                          onClick={() => {
                            if (t === 'users') setUsersView((v) => ({ n: v.n + 1 }))
                            setTab(t)
                          }}
                          className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? 'border-sky-500 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
                        >
                          {TAB_LABELS[t]}
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </nav>
            {setupChecked && (
              <>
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
            {tab === 'products' && <ProductsStudio />}
            {tab === 'marketplace' && <MarketplacePanel />}
            {tab === 'marketing' && <MarketingPanel />}
              </>
            )}
            {status}
          </main>
        ) : (
          <main className="flex flex-1 flex-col items-center gap-6 overflow-y-auto p-6">
            <UserOverview />
            <MyPromotion />
            <UserComputerSetup />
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
