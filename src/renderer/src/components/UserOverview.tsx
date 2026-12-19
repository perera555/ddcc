import { useCallback, useEffect, useState } from 'react'
import type { UserOverview as Overview } from '../../../shared/overview'
import { callBackend } from '../lib/backend'
import IssueList from './IssueList'
import MyAccess from './MyAccess'

const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '—')

/** The signed-in user's own dashboard: access, what to do next, payments, messages. */
export default function UserOverview() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('me:overview')
    if (r.ok) setData(r.data)
    else setError(r.error)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (!data) return <p className="text-sm text-slate-400">{error ?? 'Loading…'}</p>
  const unread = data.notifications.filter((n) => !n.read).length

  return (
    <section className="w-full max-w-4xl space-y-5" data-testid="user-overview">
      <h1 className="text-2xl font-semibold">My dashboard</h1>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Fact label="Access" value={data.accessType} />
        <Fact label="Plan" value={data.planName ?? '—'} />
        <Fact label="Access until" value={data.accessExpiresAt ? day(data.accessExpiresAt) : 'no end date'} />
        <Fact label="Days left" value={data.daysLeft === null ? '—' : String(data.daysLeft)} alert={data.daysLeft !== null && data.daysLeft <= 7} />
      </div>

      <IssueList issues={data.issues} emptyText="Everything is in order." />

      <MyAccess />

      <div className="grid gap-5 md:grid-cols-2">
        <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-4">
          <h2 className="mb-2 font-semibold">My payments</h2>
          {data.payments.length === 0 ? (
            <p className="text-sm text-slate-400">No payments yet.</p>
          ) : (
            <ul className="text-sm" data-testid="my-payments">
              {data.payments.map((p) => (
                <li key={p.id} className="flex justify-between border-t border-slate-700 py-1.5 first:border-t-0">
                  <span>
                    {p.currency} {p.amount}
                    <span className="ml-2 text-xs text-slate-400">
                      {p.periodStart} → {p.periodEnd}
                    </span>
                  </span>
                  <span className="text-xs">{p.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-4">
          <div className="mb-2 flex items-center">
            <h2 className="mr-auto font-semibold">Messages{unread ? ` (${unread} new)` : ''}</h2>
            {unread > 0 && (
              <button
                className="text-xs text-sky-300 hover:underline"
                onClick={() => void callBackend('me:markRead').then(() => load())}
              >
                Mark all read
              </button>
            )}
          </div>
          {data.notifications.length === 0 ? (
            <p className="text-sm text-slate-400">No messages.</p>
          ) : (
            <ul className="text-sm" data-testid="my-notifications">
              {data.notifications.map((n) => (
                <li key={n.id} className={`border-t border-slate-700 py-1.5 first:border-t-0 ${n.read ? 'text-slate-400' : ''}`}>
                  <span className="font-medium">{n.title}</span>
                  <span className="text-xs text-slate-400"> · {day(n.at)}</span>
                  <div className="text-xs text-slate-400">{n.message}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

function Fact(props: { label: string; value: string; alert?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${props.alert ? 'border-amber-500/60 bg-amber-500/10' : 'border-slate-700 bg-slate-800/60'}`}>
      <div className="text-xs text-slate-400">{props.label}</div>
      <div className="text-lg font-semibold">{props.value}</div>
    </div>
  )
}
