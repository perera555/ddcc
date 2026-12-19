import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { formatBytes, type AdminOverview as Overview, type Issue, type IssueFix } from '../../../shared/overview'
import { ACTION_LABELS } from '../../../shared/user-detail'
import { callBackend } from '../lib/backend'
import IssueList from './IssueList'

// Categorical slots 1 and 2 of the validated chart palette, dark-mode steps.
const FREE_COLOR = '#338ced'
const PAID_COLOR = '#e76624'

const when = (iso: string): string => new Date(iso).toLocaleString()

/** Administrator dashboard: numbers, coverage, problems with fix buttons, data, recent activity. */
export default function AdminOverview(props: { onOpen: (fix: Extract<IssueFix, { kind: 'open' }>) => void }) {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('overview:admin')
    if (r.ok) {
      setData(r.data)
      setError(null)
    } else setError(r.error)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function fix(issue: Issue): Promise<void> {
    const f = issue.fix
    if (!f) return
    if (f.kind === 'open') return props.onOpen(f)
    if (!window.confirm(`Approve ${f.username}? They will be able to sign in.`)) return
    setBusyId(issue.id)
    const r = await callBackend('users:setStatus', { userId: f.userId, status: 'ACTIVE' })
    setBusyId(null)
    if (!r.ok) setError(r.error)
    else if (!r.data.ok) setError(r.data.error)
    await load()
  }

  async function markRead(): Promise<void> {
    await callBackend('overview:markRead')
    await load()
  }

  if (!data) return <section className="w-full max-w-6xl text-sm text-slate-400">{error ?? 'Loading overview…'}</section>
  const u = data.users
  const unread = data.notifications.filter((n) => !n.read).length

  return (
    <section className="w-full max-w-6xl space-y-6" data-testid="admin-overview">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Overview</h2>
        <button className="btn-secondary text-xs" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {error && (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Tile label="Customers" value={u.customers} hint={`${u.admins} administrator(s)`} />
        <Tile label="Active" value={u.active} />
        <Tile label="Waiting approval" value={u.pending} alert={u.pending > 0} />
        <Tile label="Suspended / disabled" value={u.suspended + u.disabled} />
        <Tile label="Payments to review" value={data.payments.pending} alert={data.payments.pending > 0} />
        <Tile
          label="Approved this month"
          value={data.payments.approvedThisMonth.length ? '' : '0'}
          hint={data.payments.approvedThisMonth.length ? undefined : 'no payments yet'}
        >
          {data.payments.approvedThisMonth.map((a) => (
            <div key={a.currency} className="text-lg font-semibold">
              {a.currency} {Number(a.total).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              <span className="ml-1 text-xs font-normal text-slate-400">({a.count})</span>
            </div>
          ))}
        </Tile>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="User coverage: FREE and PAID">
          <Coverage free={u.free} paid={u.paid} />
          {data.expiringSoon.length > 0 && (
            <div className="mt-4">
              <p className="mb-1 text-xs text-slate-400">Access ending in the next 7 days</p>
              <ul className="text-sm" data-testid="expiring-soon">
                {data.expiringSoon.map((e) => (
                  <li key={e.id} className="flex justify-between border-t border-slate-700 py-1">
                    <button className="text-left hover:underline" onClick={() => props.onOpen({ kind: 'open', tab: 'users', search: e.username, label: '' })}>
                      {e.fullName} <span className="text-xs text-slate-400">({e.username})</span>
                    </button>
                    <span className="text-xs text-slate-300">{new Date(e.expiresAt).toLocaleDateString()}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card title={`Problems${data.issues.length ? ` (${data.issues.length})` : ''}`}>
          <IssueList issues={data.issues} onFix={(i) => void fix(i)} busyId={busyId} emptyText="No problems found." />
        </Card>
      </div>

      <Card title="Data coverage">
        <DataSection data={data.data} />
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Recent activity">
          <ul className="text-sm" data-testid="recent-activity">
            {data.recent.map((r) => (
              <li key={r.id} className="flex gap-3 border-t border-slate-700 py-1.5 first:border-t-0">
                <span className="w-40 shrink-0 text-xs text-slate-400">{when(r.at)}</span>
                <span className="mr-auto">{ACTION_LABELS[r.action] ?? r.action}</span>
                <span className="text-xs text-slate-400">{r.by ?? '—'}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card
          title={`Notifications${unread ? ` (${unread} new)` : ''}`}
          action={
            unread > 0 ? (
              <button className="text-xs text-sky-300 hover:underline" onClick={() => void markRead()}>
                Mark all read
              </button>
            ) : null
          }
        >
          {data.notifications.length === 0 ? (
            <p className="text-sm text-slate-400">No notifications.</p>
          ) : (
            <ul className="text-sm" data-testid="admin-notifications">
              {data.notifications.map((n) => (
                <li key={n.id} className={`border-t border-slate-700 py-1.5 first:border-t-0 ${n.read ? 'text-slate-400' : ''}`}>
                  <span className="font-medium">{n.title}</span> <span className="text-xs text-slate-400">· {when(n.at)}</span>
                  <div className="text-xs text-slate-400">{n.message}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </section>
  )
}

function Tile(props: { label: string; value: number | string; hint?: string; alert?: boolean; children?: ReactNode }) {
  return (
    <div className={`rounded-lg border p-3 ${props.alert ? 'border-amber-500/60 bg-amber-500/10' : 'border-slate-700 bg-slate-800/60'}`}>
      <div className="text-xs text-slate-400">{props.label}</div>
      {props.value !== '' && <div className="text-2xl font-semibold">{props.value}</div>}
      {props.children}
      {props.hint && <div className="text-xs text-slate-500">{props.hint}</div>}
    </div>
  )
}

function Card(props: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-4">
      <div className="mb-3 flex items-center">
        <h3 className="mr-auto font-semibold">{props.title}</h3>
        {props.action}
      </div>
      {props.children}
    </div>
  )
}

/** Two-part bar: share of customers on FREE vs PAID. Legend + direct labels, values in text colour. */
function Coverage({ free, paid }: { free: number; paid: number }) {
  const total = free + paid
  if (total === 0) return <p className="text-sm text-slate-400">No customers yet.</p>
  const pct = (n: number): number => Math.round((n / total) * 100)
  const parts = [
    { key: 'FREE', n: free, color: FREE_COLOR },
    { key: 'PAID', n: paid, color: PAID_COLOR }
  ].filter((p) => p.n > 0)
  return (
    <div data-testid="coverage">
      <div className="flex h-4 w-full gap-0.5" role="img" aria-label={`FREE ${free} (${pct(free)}%), PAID ${paid} (${pct(paid)}%)`}>
        {parts.map((p) => (
          <div
            key={p.key}
            title={`${p.key}: ${p.n} customer(s), ${pct(p.n)}%`}
            className="h-full rounded"
            style={{ width: `${(p.n / total) * 100}%`, background: p.color }}
          />
        ))}
      </div>
      <div className="mt-2 flex gap-5 text-sm">
        {[
          { key: 'FREE', n: free, color: FREE_COLOR },
          { key: 'PAID', n: paid, color: PAID_COLOR }
        ].map((p) => (
          <span key={p.key} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />
            {p.key} <strong>{p.n}</strong> <span className="text-slate-400">({pct(p.n)}%)</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function DataSection({ data }: { data: Overview['data'] }) {
  const used = data.diskTotalBytes !== null && data.diskFreeBytes !== null ? data.diskTotalBytes - data.diskFreeBytes : null
  const usedPct = used !== null && data.diskTotalBytes ? Math.round((used / data.diskTotalBytes) * 100) : null
  const slipPct = data.evidence.total ? Math.round((data.evidence.withSlip / data.evidence.total) * 100) : null
  return (
    <div className="space-y-4" data-testid="data-coverage">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Database size" value={formatBytes(data.databaseBytes)} />
        <Tile label="Bank slip files" value={data.evidenceFiles} hint={formatBytes(data.evidenceBytes)} />
        <Tile
          label="Payments with a bank slip"
          value={`${data.evidence.withSlip} / ${data.evidence.total}`}
          hint={slipPct === null ? 'no payments yet' : `${slipPct}%${data.evidence.missingFile ? ` · ${data.evidence.missingFile} file(s) missing` : ''}`}
          alert={data.evidence.missingFile > 0}
        />
        <Tile label="Free disk space" value={formatBytes(data.diskFreeBytes)} hint={data.diskTotalBytes !== null ? `of ${formatBytes(data.diskTotalBytes)}` : undefined} />
      </div>
      {usedPct !== null && (
        <div>
          <div className="mb-1 flex justify-between text-xs text-slate-400">
            <span>Disk used on the data drive</span>
            <span>{usedPct}%</span>
          </div>
          <div className="h-2 w-full rounded bg-slate-700" title={`${formatBytes(used)} used of ${formatBytes(data.diskTotalBytes)}`}>
            <div className="h-full rounded" style={{ width: `${usedPct}%`, background: FREE_COLOR }} />
          </div>
        </div>
      )}
      <div>
        <p className="mb-1 text-xs text-slate-400">Records stored</p>
        <div className="flex flex-wrap gap-2 text-sm">
          {data.records.map((r) => (
            <span key={r.label} className="rounded border border-slate-700 px-2 py-1">
              {r.label} <strong>{r.count.toLocaleString()}</strong>
            </span>
          ))}
        </div>
      </div>
      <p className="text-xs text-slate-500">
        Data folder: <span className="font-mono">{data.dataFolder}</span> (kept when DDCC is uninstalled)
      </p>
    </div>
  )
}
