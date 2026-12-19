import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { AccountStatus, UserRow } from '../../../shared/ipc'
import { callBackend } from '../lib/backend'

type Filter = 'ALL' | AccountStatus
type PendingAction =
  | { kind: 'status'; user: UserRow; status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED' }
  | { kind: 'access'; user: UserRow; accessType: 'FREE' | 'PAID' }

const STATUS_STYLE: Record<AccountStatus, string> = {
  PENDING: 'bg-amber-500/20 text-amber-300',
  ACTIVE: 'bg-emerald-500/20 text-emerald-300',
  SUSPENDED: 'bg-orange-500/20 text-orange-300',
  DISABLED: 'bg-slate-500/30 text-slate-300'
}

const fmtDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '—')

export default function UsersPanel() {
  const [users, setUsers] = useState<UserRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('ALL')
  const [search, setSearch] = useState('')
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await callBackend('users:list')
    if (res.ok) {
      setUsers(res.data)
      setError(null)
    } else setError(res.error)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function confirm(): Promise<void> {
    if (!pending) return
    setBusy(true)
    const res =
      pending.kind === 'status'
        ? await callBackend('users:setStatus', { userId: pending.user.id, status: pending.status })
        : await callBackend('users:setAccess', { userId: pending.user.id, accessType: pending.accessType })
    setBusy(false)
    setPending(null)
    if (!res.ok) setError(res.error)
    else if (!res.data.ok) setError(res.data.error)
    await load()
  }

  const counts = (users ?? []).reduce<Record<string, number>>((acc, u) => {
    acc[u.status] = (acc[u.status] ?? 0) + 1
    acc[u.accessType] = (acc[u.accessType] ?? 0) + 1
    return acc
  }, {})
  const q = search.trim().toLowerCase()
  const shown = (users ?? []).filter(
    (u) =>
      (filter === 'ALL' || u.status === filter) &&
      (!q || u.fullName.toLowerCase().includes(q) || u.username.includes(q) || u.email.includes(q))
  )

  return (
    <section className="w-full max-w-6xl" data-testid="users-panel">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">User management</h2>
        <span className="text-sm text-slate-400">
          {users?.length ?? 0} users · {counts.PENDING ?? 0} pending · {counts.FREE ?? 0} free · {counts.PAID ?? 0} paid
        </span>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {(['ALL', 'PENDING', 'ACTIVE', 'SUSPENDED', 'DISABLED'] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-xs ${filter === f ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-300 hover:bg-slate-600'}`}
          >
            {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
            {f !== 'ALL' && counts[f] ? ` (${counts[f]})` : ''}
          </button>
        ))}
        <input
          placeholder="Search name, username or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="ml-auto w-64 rounded-md border border-slate-600 bg-slate-900 px-3 py-1 text-sm outline-none focus:border-sky-500"
        />
      </div>

      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-700">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
            <tr>
              <th className="px-3 py-2">User</th>
              <th className="px-3 py-2">Role</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Access</th>
              <th className="px-3 py-2">Registered</th>
              <th className="px-3 py-2">Last login</th>
              <th className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id} className="border-t border-slate-700" data-testid={`user-row-${u.username}`}>
                <td className="px-3 py-2">
                  <div className="font-medium">{u.fullName}</div>
                  <div className="text-xs text-slate-400">
                    {u.username} · {u.email}
                  </div>
                </td>
                <td className="px-3 py-2">{u.role === 'OWNER' ? 'Owner' : u.role === 'ADMIN' ? 'Admin' : 'User'}</td>
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[u.status]}`}>{u.status}</span>
                </td>
                <td className="px-3 py-2">{u.role === 'OWNER' ? 'Free (owner)' : u.accessType}</td>
                <td className="px-3 py-2">{fmtDate(u.createdAt)}</td>
                <td className="px-3 py-2">{fmtDate(u.lastLoginAt)}</td>
                <td className="px-3 py-2">
                  {u.canManage ? (
                    <div className="flex flex-wrap justify-end gap-1">
                      {u.status !== 'ACTIVE' && (
                        <ActionButton onClick={() => setPending({ kind: 'status', user: u, status: 'ACTIVE' })}>
                          {u.status === 'PENDING' ? 'Approve' : 'Activate'}
                        </ActionButton>
                      )}
                      {u.status === 'ACTIVE' && (
                        <ActionButton onClick={() => setPending({ kind: 'status', user: u, status: 'SUSPENDED' })}>
                          Suspend
                        </ActionButton>
                      )}
                      {u.status !== 'DISABLED' && (
                        <ActionButton onClick={() => setPending({ kind: 'status', user: u, status: 'DISABLED' })}>
                          Disable
                        </ActionButton>
                      )}
                      {u.accessType === 'FREE' ? (
                        <ActionButton onClick={() => setPending({ kind: 'access', user: u, accessType: 'PAID' })}>
                          SET AS PAID
                        </ActionButton>
                      ) : (
                        <ActionButton onClick={() => setPending({ kind: 'access', user: u, accessType: 'FREE' })}>
                          SET AS FREE
                        </ActionButton>
                      )}
                    </div>
                  ) : (
                    <p className="text-right text-xs text-slate-500">—</p>
                  )}
                </td>
              </tr>
            ))}
            {users && shown.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                  No users match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pending && (
        <div className="fixed inset-0 flex items-center justify-center bg-black/60 p-6" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="confirm-dialog">
            <h3 className="mb-3 text-lg font-semibold">Please confirm</h3>
            <p className="mb-2 text-sm text-slate-300">{describe(pending)}</p>
            <p className="mb-5 text-xs text-slate-400">
              {pending.kind === 'access'
                ? "The user's projects and data are not changed."
                : pending.status === 'ACTIVE'
                  ? 'The user will be able to sign in.'
                  : 'If the user is signed in, they are signed out immediately. Their data is kept.'}
            </p>
            <div className="flex justify-end gap-3">
              <button className="btn-secondary" onClick={() => setPending(null)} disabled={busy}>
                Cancel
              </button>
              <button className="btn-primary" onClick={() => void confirm()} disabled={busy}>
                {busy ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function describe(a: PendingAction): string {
  const who = `${a.user.fullName} (${a.user.username})`
  if (a.kind === 'access') return `Change ${who} from ${a.user.accessType} to ${a.accessType}?`
  const verb = { ACTIVE: a.user.status === 'PENDING' ? 'Approve' : 'Activate', SUSPENDED: 'Suspend', DISABLED: 'Disable' }[a.status]
  return `${verb} ${who}?`
}

function ActionButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700">
      {children}
    </button>
  )
}
