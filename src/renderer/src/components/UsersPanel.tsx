import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { AccountStatus, UserRow } from '../../../shared/ipc'
import type { Entitlements, ModuleOverride } from '../../../shared/access'
import { LIMIT_FIELDS, MODULES, type ModuleKey, type PlanRow } from '../../../shared/plans'
import { validateProfile, type FieldErrors } from '../../../shared/validation'
import { callBackend } from '../lib/backend'
import Field from './Field'
import UserDetailDialog from './UserDetailDialog'

type Filter = 'ALL' | AccountStatus
type PendingAction =
  | { kind: 'status'; user: UserRow; status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED' }
  | { kind: 'access'; user: UserRow; accessType: 'FREE' | 'PAID' }
  | { kind: 'reset'; user: UserRow }

const STATUS_STYLE: Record<AccountStatus, string> = {
  PENDING: 'bg-amber-500/20 text-amber-300',
  ACTIVE: 'bg-emerald-500/20 text-emerald-300',
  SUSPENDED: 'bg-orange-500/20 text-orange-300',
  DISABLED: 'bg-slate-500/30 text-slate-300'
}

const fmtDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '—')

export default function UsersPanel(props: { initialFilter?: AccountStatus; initialSearch?: string }) {
  const [users, setUsers] = useState<UserRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>(props.initialFilter ?? 'ALL')
  const [search, setSearch] = useState(props.initialSearch ?? '')
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [deleting, setDeleting] = useState<UserRow | null>(null)
  const [tempPassword, setTempPassword] = useState<{ user: UserRow; password: string } | null>(null)
  const [assigning, setAssigning] = useState<UserRow | null>(null)
  const [accessFor, setAccessFor] = useState<UserRow | null>(null)
  const [detailFor, setDetailFor] = useState<UserRow | null>(null)
  const [newAdmin, setNewAdmin] = useState<{ fullName: string; email: string; username: string } | null>(null)
  const [adminResult, setAdminResult] = useState<{ username: string; password: string } | null>(null)

  async function changeRole(u: UserRow, role: 'ADMIN' | 'USER'): Promise<void> {
    const text = role === 'ADMIN' ? `Make ${u.fullName} an administrator? They get every module and can manage users.` : `Change ${u.fullName} back to a normal user?`
    if (!window.confirm(text)) return
    const res = await callBackend('users:setRole', { userId: u.id, role, confirm: true })
    if (!res.ok) setError(res.error)
    else if (!res.data.ok) setError(res.data.error)
    await load()
  }

  async function addAdmin(): Promise<void> {
    if (!newAdmin) return
    const res = await callBackend('users:createAdmin', newAdmin)
    if (!res.ok) return setError(res.error)
    if (!res.data.ok) return setError(Object.values(res.data.fieldErrors ?? {}).join(' ') || res.data.error)
    setError(null)
    setAdminResult({ username: newAdmin.username, password: res.data.temporaryPassword })
    setNewAdmin(null)
    await load()
  }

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
    setError(null)
    if (pending.kind === 'reset') {
      const res = await callBackend('users:resetPassword', { userId: pending.user.id })
      setBusy(false)
      setPending(null)
      if (!res.ok) setError(res.error)
      else if (!res.data.ok) setError(res.data.error)
      else setTempPassword({ user: pending.user, password: res.data.temporaryPassword })
      return
    }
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
        <button className="btn-secondary text-sm" onClick={() => setNewAdmin({ fullName: '', email: '', username: '' })} data-testid="add-admin">
          Add administrator
        </button>
        <span className="text-sm text-slate-400">
          {users?.length ?? 0} users · {counts.PENDING ?? 0} pending · {counts.FREE ?? 0} free · {counts.PAID ?? 0} paid
        </span>
      </div>

      {newAdmin && (
        <div className="mb-4 space-y-2 rounded-lg border border-slate-700 p-3 text-sm" data-testid="add-admin-form">
          <p className="font-semibold">New administrator</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {(['fullName', 'email', 'username'] as const).map((k) => (
              <input key={k} className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1" placeholder={k === 'fullName' ? 'Full name' : k === 'email' ? 'Email' : 'User name'} value={newAdmin[k]} data-testid={`add-admin-${k}`} onChange={(e) => setNewAdmin({ ...newAdmin, [k]: e.target.value })} />
            ))}
          </div>
          <p className="text-xs text-slate-400">DDCC makes a temporary password, shown once. They must choose their own at the first sign-in.</p>
          <div className="flex gap-2">
            <button className="btn-primary text-sm" onClick={() => void addAdmin()} data-testid="add-admin-save">Create administrator</button>
            <button className="btn-secondary text-sm" onClick={() => setNewAdmin(null)}>Cancel</button>
          </div>
        </div>
      )}
      {adminResult && (
        <div className="mb-4 rounded-lg border border-emerald-700 p-3 text-sm" data-testid="add-admin-result">
          <p>Administrator <b>{adminResult.username}</b> created. Temporary password (shown only now): <span className="font-mono">{adminResult.password}</span></p>
          <button className="btn-secondary mt-2 text-xs" onClick={() => setAdminResult(null)}>Done</button>
        </div>
      )}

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
              <th className="px-3 py-2">Plan</th>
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
                <td className="px-3 py-2">
                  {u.planName ?? '—'}
                  {u.accessExpiresAt && (
                    <div className={`text-xs ${new Date(u.accessExpiresAt) < new Date() ? 'text-red-400' : 'text-slate-400'}`}>
                      until {fmtDate(u.accessExpiresAt)}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2">{fmtDate(u.createdAt)}</td>
                <td className="px-3 py-2">{fmtDate(u.lastLoginAt)}</td>
                <td className="px-3 py-2">
                  {u.canManage ? (
                    <div className="flex flex-wrap justify-end gap-1">
                      <ActionButton onClick={() => setDetailFor(u)}>Details</ActionButton>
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
                      <ActionButton onClick={() => setAssigning(u)}>Plan</ActionButton>
                      {u.role === 'USER' && <ActionButton onClick={() => setAccessFor(u)}>Access</ActionButton>}
                      {u.role === 'USER' && u.status === 'ACTIVE' && <ActionButton onClick={() => void changeRole(u, 'ADMIN')}>Make administrator</ActionButton>}
                      {u.role === 'ADMIN' && <ActionButton onClick={() => void changeRole(u, 'USER')}>Make normal user</ActionButton>}
                      <ActionButton onClick={() => setEditing(u)}>Edit</ActionButton>
                      <ActionButton onClick={() => setPending({ kind: 'reset', user: u })}>Reset password</ActionButton>
                      <ActionButton onClick={() => setDeleting(u)} danger>
                        Delete
                      </ActionButton>
                    </div>
                  ) : (
                    <div className="flex justify-end">
                      <ActionButton onClick={() => setDetailFor(u)}>Details</ActionButton>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {users && shown.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-400">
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
              {pending.kind === 'reset'
                ? 'A temporary password is created and shown to you once. The user is signed out and must choose a new password at the next sign-in.'
                : pending.kind === 'access'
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

      {editing && (
        <EditDialog
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void load()
          }}
        />
      )}

      {assigning && (
        <AssignPlanDialog
          user={assigning}
          onClose={() => setAssigning(null)}
          onSaved={() => {
            setAssigning(null)
            void load()
          }}
        />
      )}

      {accessFor && <AccessDialog user={accessFor} onClose={() => setAccessFor(null)} />}
      {detailFor && <UserDetailDialog user={detailFor} onClose={() => setDetailFor(null)} />}

      {deleting && (
        <DeleteDialog
          user={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null)
            void load()
          }}
        />
      )}

      {tempPassword && (
        <Modal testId="temp-password">
          <h3 className="mb-3 text-lg font-semibold">Temporary password</h3>
          <p className="mb-3 text-sm text-slate-300">
            Give this password to {tempPassword.user.fullName} ({tempPassword.user.username}). It is shown only now.
          </p>
          <p className="mb-4 rounded-md bg-slate-900 px-4 py-3 text-center font-mono text-xl tracking-wider select-all">
            {tempPassword.password}
          </p>
          <div className="flex justify-end gap-3">
            <button className="btn-secondary" onClick={() => void navigator.clipboard.writeText(tempPassword.password)}>
              Copy
            </button>
            <button className="btn-primary" onClick={() => setTempPassword(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}

function Modal({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid={testId}>
        {children}
      </div>
    </div>
  )
}

function EditDialog(props: { user: UserRow; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ fullName: props.user.fullName, email: props.user.email, username: props.user.username })
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    const found = validateProfile(form)
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return
    setBusy(true)
    const res = await callBackend('users:update', { userId: props.user.id, ...form })
    setBusy(false)
    if (!res.ok) return setFormError(res.error)
    if (!res.data.ok) {
      setErrors(res.data.fieldErrors ?? {})
      return setFormError(res.data.error)
    }
    props.onSaved()
  }

  const set = (key: keyof typeof form) => (v: string) => setForm({ ...form, [key]: v })
  return (
    <Modal testId="edit-dialog">
      <form onSubmit={save} noValidate>
        <h3 className="mb-4 text-lg font-semibold">Edit {props.user.username}</h3>
        <Field label="Full name" type="text" autoComplete="off" value={form.fullName} error={errors.fullName} onChange={set('fullName')} />
        <Field label="Email" type="email" autoComplete="off" value={form.email} error={errors.email} onChange={set('email')} />
        <Field label="Username" type="text" autoComplete="off" value={form.username} error={errors.username} onChange={set('username')} />
        {formError && (
          <p className="mb-3 text-sm text-red-400" role="alert">
            {formError}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function AssignPlanDialog(props: { user: UserRow; onClose: () => void; onSaved: () => void }) {
  const [plans, setPlans] = useState<PlanRow[]>([])
  const [planId, setPlanId] = useState(props.user.planId ?? '')
  const [startsAt, setStartsAt] = useState(props.user.accessStartsAt ? isoDay(props.user.accessStartsAt) : '')
  const [expiresAt, setExpiresAt] = useState(props.user.accessExpiresAt ? isoDay(props.user.accessExpiresAt) : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void callBackend('plans:list').then((res) => res.ok && setPlans(res.data))
  }, [])

  async function save(): Promise<void> {
    setBusy(true)
    setError(null)
    const res = await callBackend('users:assignPlan', {
      userId: props.user.id,
      planId: planId || null,
      startsAt: startsAt || null,
      expiresAt: expiresAt || null
    })
    setBusy(false)
    if (!res.ok) return setError(res.error)
    if (!res.data.ok) return setError(res.data.error)
    props.onSaved()
  }

  const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm'
  const chosen = plans.find((p) => p.id === planId)
  return (
    <Modal testId="assign-plan">
      <h3 className="mb-4 text-lg font-semibold">Plan for {props.user.fullName}</h3>
      <label className="mb-1 block text-sm text-slate-300">Plan</label>
      <select className={`${input} mb-3`} value={planId} onChange={(e) => setPlanId(e.target.value)}>
        <option value="">No plan</option>
        {plans
          .filter((p) => p.isActive || p.id === props.user.planId)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} — {Number(p.price) === 0 ? 'free' : `${p.currency} ${p.price}`}
            </option>
          ))}
      </select>
      <div className="mb-3 grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1 block text-sm text-slate-300">Start date</label>
          <input type="date" className={input} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-sm text-slate-300">Expiry date (optional)</label>
          <input type="date" className={input} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
        </div>
      </div>
      <p className="mb-4 text-xs text-slate-400">
        After the expiry date the user cannot sign in until you extend it. FREE / PAID access is set separately
        {chosen && Number(chosen.price) > 0 && props.user.accessType === 'FREE' ? ': this user is currently FREE.' : '.'}
      </p>
      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button className="btn-secondary" onClick={props.onClose} disabled={busy}>
          Cancel
        </button>
        <button className="btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Modal>
  )
}

const SOURCE_TEXT: Record<Entitlements['source'], string> = {
  administrator: 'Administrator: every module, no limits',
  plan: 'From the plan',
  free: 'FREE access (set in the Plans tab)'
}

/** Shows what the user can actually use and lets the administrator allow / deny single modules. */
function AccessDialog(props: { user: UserRow; onClose: () => void }) {
  const [ent, setEnt] = useState<Entitlements | null>(null)
  const [overrides, setOverrides] = useState<Partial<Record<ModuleKey, ModuleOverride>>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const r = await callBackend('users:entitlements', { userId: props.user.id })
    if (!r.ok) return setError(r.error)
    setEnt(r.data)
    setOverrides(r.data?.overrides ?? {})
  }, [props.user.id])

  useEffect(() => {
    void load()
  }, [load])

  async function save(): Promise<void> {
    setBusy(true)
    setError(null)
    const r = await callBackend('users:setPermissions', { userId: props.user.id, overrides })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    if (!r.data.ok) return setError(r.data.error)
    await load()
  }

  const select = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
  return (
    <Modal testId="access-dialog">
      <h3 className="mb-1 text-lg font-semibold">Access for {props.user.fullName}</h3>
      {ent && (
        <>
          <p className="mb-1 text-xs text-slate-400">
            {props.user.accessType} · {SOURCE_TEXT[ent.source]}
            {ent.planName && ent.source === 'plan' ? `: ${ent.planName}` : ''}
          </p>
          {ent.note && <p className="mb-2 text-xs text-amber-300">{ent.note}</p>}
          <table className="mb-3 w-full text-sm">
            <tbody>
              {MODULES.map((m) => (
                <tr key={m.key} className="border-t border-slate-700">
                  <td className="py-1.5">{m.label}</td>
                  <td className={`py-1.5 text-xs ${ent.modules.includes(m.key) ? 'text-emerald-300' : 'text-slate-500'}`}>
                    {ent.modules.includes(m.key) ? 'allowed' : 'not allowed'}
                  </td>
                  <td className="py-1.5 text-right">
                    <select
                      className={select}
                      value={overrides[m.key] ?? 'default'}
                      onChange={(e) => setOverrides({ ...overrides, [m.key]: e.target.value as ModuleOverride })}
                    >
                      <option value="default">As plan / FREE</option>
                      <option value="allow">Always allow</option>
                      <option value="deny">Always deny</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mb-3 text-xs text-slate-400">
            Limits:{' '}
            {LIMIT_FIELDS.map(({ key, label }) => `${label} ${ent.limits[key] ?? 'no limit'}`).join(' · ')}
            <br />
            Using: {ent.usage.projects} project(s), {ent.usage.devices} device(s).
          </p>
        </>
      )}
      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button className="btn-secondary" onClick={props.onClose} disabled={busy}>
          Close
        </button>
        <button className="btn-primary" onClick={() => void save()} disabled={busy || !ent}>
          {busy ? 'Saving…' : 'Save exceptions'}
        </button>
      </div>
    </Modal>
  )
}

/** Local yyyy-mm-dd for a stored timestamp. */
function isoDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function DeleteDialog(props: { user: UserRow; onClose: () => void; onDeleted: () => void }) {
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function remove(): Promise<void> {
    setBusy(true)
    setError(null)
    const res = await callBackend('users:delete', { userId: props.user.id, confirmUsername: typed })
    setBusy(false)
    if (!res.ok) return setError(res.error)
    if (!res.data.ok) return setError(res.data.error)
    props.onDeleted()
  }

  return (
    <Modal testId="delete-dialog">
      <h3 className="mb-3 text-lg font-semibold text-red-300">Delete account</h3>
      <p className="mb-2 text-sm text-slate-300">
        This permanently deletes the account of {props.user.fullName}. It cannot be undone. Accounts that own projects
        or have payment records cannot be deleted; disable them instead.
      </p>
      <Field
        label={`Type ${props.user.username} to confirm`}
        type="text"
        autoComplete="off"
        value={typed}
        onChange={setTyped}
      />
      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button className="btn-secondary" onClick={props.onClose} disabled={busy}>
          Cancel
        </button>
        <button
          className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
          onClick={() => void remove()}
          disabled={busy || typed.trim().toLowerCase() !== props.user.username}
        >
          {busy ? 'Deleting…' : 'Delete permanently'}
        </button>
      </div>
    </Modal>
  )
}

function describe(a: PendingAction): string {
  const who = `${a.user.fullName} (${a.user.username})`
  if (a.kind === 'reset') return `Reset the password of ${who}?`
  if (a.kind === 'access') return `Change ${who} from ${a.user.accessType} to ${a.accessType}?`
  const verb = { ACTIVE: a.user.status === 'PENDING' ? 'Approve' : 'Activate', SUSPENDED: 'Suspend', DISABLED: 'Disable' }[a.status]
  return `${verb} ${who}?`
}

function ActionButton({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`rounded border px-2 py-1 text-xs ${danger ? 'border-red-700 text-red-300 hover:bg-red-900/40' : 'border-slate-600 hover:bg-slate-700'}`}
    >
      {children}
    </button>
  )
}
