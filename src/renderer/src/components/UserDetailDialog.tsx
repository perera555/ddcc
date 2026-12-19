import { useEffect, useState, type ReactNode } from 'react'
import type { UserRow } from '../../../shared/ipc'
import { LIMIT_FIELDS, MODULES } from '../../../shared/plans'
import { ACTION_LABELS, type UserDetail } from '../../../shared/user-detail'
import { callBackend } from '../lib/backend'

type Tab = 'activity' | 'payments' | 'devices' | 'signins'

const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString() : '—')
const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '—')

/** Read-only overview of one user for administrators. */
export default function UserDetailDialog(props: { user: UserRow; onClose: () => void }) {
  const [detail, setDetail] = useState<UserDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('activity')

  useEffect(() => {
    void callBackend('users:detail', { userId: props.user.id }).then((r) => {
      if (!r.ok) setError(r.error)
      else if (!r.data.ok) setError(r.data.error)
      else setDetail(r.data.detail)
    })
  }, [props.user.id])

  const u = detail?.user ?? props.user
  const ent = detail?.entitlements
  const tabs: Array<[Tab, string, number | undefined]> = [
    ['activity', 'Activity', detail?.activity.length],
    ['payments', 'Payments', detail?.payments.length],
    ['devices', 'Devices', detail?.devices.length],
    ['signins', 'Sign-ins', detail?.signIns.length]
  ]

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="flex max-h-full w-full max-w-4xl flex-col rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="user-detail">
        <div className="mb-3 flex items-start gap-3">
          <div className="mr-auto">
            <h3 className="text-lg font-semibold">{u.fullName}</h3>
            <p className="text-xs text-slate-400">
              {u.username} · {u.email} · {u.role === 'OWNER' ? 'Owner' : u.role === 'ADMIN' ? 'Administrator' : 'User'}
            </p>
          </div>
          <button className="btn-secondary" onClick={props.onClose}>
            Close
          </button>
        </div>

        {error && (
          <p className="mb-3 text-sm text-red-400" role="alert">
            {error}
          </p>
        )}

        <div className="mb-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <Fact label="Status">{u.status}</Fact>
          <Fact label="Access">{u.role === 'OWNER' ? 'Free (owner)' : u.accessType}</Fact>
          <Fact label="Plan">{u.planName ?? '—'}</Fact>
          <Fact label="Access until">{u.accessExpiresAt ? day(u.accessExpiresAt) : 'no expiry'}</Fact>
          <Fact label="Registered">{day(u.createdAt)}</Fact>
          <Fact label="Last sign-in">{when(u.lastLoginAt)}</Fact>
          <Fact label="Projects">
            {ent ? `${ent.usage.projects}${ent.limits.maxProjects !== null ? ` / ${ent.limits.maxProjects}` : ''}` : '—'}
          </Fact>
          <Fact label="Devices">
            {ent ? `${ent.usage.devices}${ent.limits.maxDevices !== null ? ` / ${ent.limits.maxDevices}` : ''}` : '—'}
          </Fact>
        </div>
        {ent && (
          <p className="mb-4 text-xs text-slate-400">
            Modules:{' '}
            {ent.modules.length ? MODULES.filter((m) => ent.modules.includes(m.key)).map((m) => m.label).join(', ') : 'none'}
            {' · '}
            {LIMIT_FIELDS.filter((l) => l.key === 'maxStorageMb' || l.key === 'maxBuildsPerMonth')
              .map((l) => `${l.label} ${ent.limits[l.key] ?? 'no limit'}`)
              .join(' · ')}
          </p>
        )}

        <div className="mb-3 flex gap-1 border-b border-slate-700" data-testid="user-detail-tabs">
          {tabs.map(([key, label, count]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === key ? 'border-sky-400 text-sky-200' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
            >
              {label}
              {count !== undefined && <span className="ml-1 text-xs text-slate-500">({count})</span>}
            </button>
          ))}
        </div>

        <div className="min-h-40 overflow-y-auto">
          {!detail && !error && <p className="text-sm text-slate-400">Loading…</p>}
          {detail && tab === 'activity' && (
            <Table head={['When', 'What', 'By']} empty="No activity yet." testId="detail-activity">
              {detail.activity.map((a) => (
                <tr key={a.id} className="border-t border-slate-700">
                  <td className="px-2 py-1.5 whitespace-nowrap text-slate-400">{when(a.at)}</td>
                  <td className="px-2 py-1.5">{ACTION_LABELS[a.action] ?? a.action}</td>
                  <td className="px-2 py-1.5 text-slate-400">{a.by ?? '—'}</td>
                </tr>
              ))}
            </Table>
          )}
          {detail && tab === 'payments' && (
            <Table head={['Recorded', 'Amount', 'Period', 'Status', 'Reference']} empty="No payments." testId="detail-payments">
              {detail.payments.map((p) => (
                <tr key={p.id} className="border-t border-slate-700">
                  <td className="px-2 py-1.5 text-slate-400">{day(p.createdAt)}</td>
                  <td className="px-2 py-1.5">
                    {p.currency} {p.amount}
                    {p.refundAmount && <span className="text-xs text-amber-300"> (refunded {p.refundAmount})</span>}
                  </td>
                  <td className="px-2 py-1.5 text-xs">
                    {p.periodStart} → {p.periodEnd}
                  </td>
                  <td className="px-2 py-1.5">{p.status}</td>
                  <td className="px-2 py-1.5 text-xs text-slate-400">{p.reference ?? '—'}</td>
                </tr>
              ))}
            </Table>
          )}
          {detail && tab === 'devices' && (
            <Table head={['Computer', 'First seen', 'Last seen']} empty="No devices yet: a device is recorded at each sign-in." testId="detail-devices">
              {detail.devices.map((d) => (
                <tr key={d.id} className="border-t border-slate-700">
                  <td className="px-2 py-1.5">
                    {d.name} {d.revoked && <span className="text-xs text-red-400">(revoked)</span>}
                  </td>
                  <td className="px-2 py-1.5 text-slate-400">{when(d.firstSeenAt)}</td>
                  <td className="px-2 py-1.5 text-slate-400">{when(d.lastSeenAt)}</td>
                </tr>
              ))}
            </Table>
          )}
          {detail && tab === 'signins' && (
            <Table head={['Signed in', 'Ended', 'State']} empty="No sign-ins yet." testId="detail-signins">
              {detail.signIns.map((s) => (
                <tr key={s.id} className="border-t border-slate-700">
                  <td className="px-2 py-1.5 text-slate-400">{when(s.at)}</td>
                  <td className="px-2 py-1.5 text-slate-400">{s.endedAt ? when(s.endedAt) : s.active ? '—' : `expired ${when(s.expiresAt)}`}</td>
                  <td className="px-2 py-1.5">{s.active ? <span className="text-emerald-300">active</span> : 'ended'}</td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      </div>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-md bg-slate-900/60 px-3 py-2">
      <div className="text-xs text-slate-400">{label}</div>
      <div>{children}</div>
    </div>
  )
}

function Table({ head, empty, testId, children }: { head: string[]; empty: string; testId: string; children: ReactNode[] }) {
  if (children.length === 0) return <p className="py-4 text-center text-sm text-slate-400">{empty}</p>
  return (
    <table className="w-full text-left text-sm" data-testid={testId}>
      <thead className="text-xs text-slate-400 uppercase">
        <tr>
          {head.map((h) => (
            <th key={h} className="px-2 py-1">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  )
}
