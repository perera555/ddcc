import { useCallback, useEffect, useState, type FormEvent } from 'react'
import FreeAccessCard from './FreeAccessCard'
import {
  BILLING_LABELS,
  BILLING_PERIODS,
  LIMIT_FIELDS,
  MODULES,
  PLAN_TIERS,
  validatePlan,
  type PlanErrors,
  type PlanInput,
  type PlanRow
} from '../../../shared/plans'
import { callBackend } from '../lib/backend'
import Field from './Field'

const label = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase()

const EMPTY: PlanInput = {
  name: '',
  tier: 'FREE',
  description: '',
  price: '0',
  currency: 'LKR',
  billingPeriod: 'NONE',
  modules: ['projects'],
  limits: { maxProjects: null, maxStorageMb: null, maxDevices: null, maxBuildsPerMonth: null },
  isActive: true
}

export default function PlansPanel() {
  const [plans, setPlans] = useState<PlanRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<PlanInput | null>(null)

  const load = useCallback(async () => {
    const res = await callBackend('plans:list')
    if (res.ok) setPlans(res.data)
    else setError(res.error)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function toggleActive(p: PlanRow): Promise<void> {
    const res = await callBackend('plans:save', { ...p, isActive: !p.isActive })
    if (!res.ok) setError(res.error)
    else if (!res.data.ok) setError(res.data.error)
    await load()
  }

  async function remove(p: PlanRow): Promise<void> {
    if (!window.confirm(`Delete the plan "${p.name}"? This cannot be undone.`)) return
    const res = await callBackend('plans:delete', { id: p.id })
    if (!res.ok) setError(res.error)
    else if (!res.data.ok) setError(res.data.error)
    await load()
  }

  return (
    <section className="w-full max-w-6xl" data-testid="plans-panel">
      <div className="mb-4 flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Plans</h2>
        <button className="btn-primary" onClick={() => setEditing({ ...EMPTY })}>
          New plan
        </button>
      </div>
      <p className="mb-4 text-sm text-slate-400">
        You set every price and limit. Plans apply to users and customers only: the Owner account is never on a plan.
        PAID users get their plan's modules and limits; FREE users get the access below.
      </p>
      <FreeAccessCard />
      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-700">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
            <tr>
              <th className="px-3 py-2">Plan</th>
              <th className="px-3 py-2">Price</th>
              <th className="px-3 py-2">Modules</th>
              <th className="px-3 py-2">Limits</th>
              <th className="px-3 py-2">Users</th>
              <th className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {plans?.map((p) => (
              <tr key={p.id} className={`border-t border-slate-700 ${p.isActive ? '' : 'opacity-50'}`} data-testid={`plan-row-${p.name}`}>
                <td className="px-3 py-2">
                  <div className="font-medium">
                    {p.name} {!p.isActive && <span className="text-xs text-slate-400">(inactive)</span>}
                  </div>
                  <div className="text-xs text-slate-400">{label(p.tier)}</div>
                </td>
                <td className="px-3 py-2">
                  {Number(p.price) === 0 ? 'Free' : `${p.currency} ${Number(p.price).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                  {p.billingPeriod !== 'NONE' && <span className="text-xs text-slate-400"> / {BILLING_LABELS[p.billingPeriod]}</span>}
                </td>
                <td className="px-3 py-2 text-xs">{p.modules.length ? p.modules.map((m) => MODULES.find((x) => x.key === m)?.label).join(', ') : '—'}</td>
                <td className="px-3 py-2 text-xs">
                  {LIMIT_FIELDS.map(({ key, label: l }) => (
                    <div key={key}>
                      {l}: {p.limits[key] ?? 'no limit'}
                    </div>
                  ))}
                </td>
                <td className="px-3 py-2">{p.userCount}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap justify-end gap-1">
                    <button className="rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700" onClick={() => setEditing(p)}>
                      Edit
                    </button>
                    <button className="rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700" onClick={() => void toggleActive(p)}>
                      {p.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                    {p.userCount === 0 && p.paymentCount === 0 && (
                      <button className="rounded border border-red-700 px-2 py-1 text-xs text-red-300 hover:bg-red-900/40" onClick={() => void remove(p)}>
                        Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {plans?.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                  No plans yet. Create your first plan with "New plan".
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <PlanEditor
          plan={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void load()
          }}
        />
      )}
    </section>
  )
}

function PlanEditor(props: { plan: PlanInput; onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState<PlanInput>(props.plan)
  const [errors, setErrors] = useState<PlanErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    const found = validatePlan(p)
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return
    setBusy(true)
    const res = await callBackend('plans:save', p)
    setBusy(false)
    if (!res.ok) return setFormError(res.error)
    if (!res.data.ok) {
      setErrors(res.data.fieldErrors ?? {})
      return setFormError(res.data.error)
    }
    props.onSaved()
  }

  const select = 'w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm'
  return (
    <div className="fixed inset-0 flex items-center justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <form onSubmit={save} noValidate className="w-full max-w-2xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="plan-editor">
        <h3 className="mb-4 text-lg font-semibold">{p.id ? `Edit plan: ${props.plan.name}` : 'New plan'}</h3>
        <div className="grid grid-cols-2 gap-x-4">
          <Field label="Plan name" type="text" autoComplete="off" value={p.name} error={errors.name} onChange={(v) => setP({ ...p, name: v })} />
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">Tier</label>
            <select className={select} value={p.tier} onChange={(e) => setP({ ...p, tier: e.target.value as PlanInput['tier'] })}>
              {PLAN_TIERS.map((t) => (
                <option key={t} value={t}>
                  {label(t)}
                </option>
              ))}
            </select>
          </div>
          <Field label="Price" type="text" autoComplete="off" value={p.price} error={errors.price} onChange={(v) => setP({ ...p, price: v })} />
          <Field label="Currency" type="text" autoComplete="off" value={p.currency} error={errors.currency} onChange={(v) => setP({ ...p, currency: v.toUpperCase() })} />
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">Billing period</label>
            <select className={select} value={p.billingPeriod} onChange={(e) => setP({ ...p, billingPeriod: e.target.value as PlanInput['billingPeriod'] })}>
              {BILLING_PERIODS.map((b) => (
                <option key={b} value={b}>
                  {BILLING_LABELS[b]}
                </option>
              ))}
            </select>
            {errors.billingPeriod && <p className="mt-1 text-xs text-red-400">{errors.billingPeriod}</p>}
          </div>
          <Field label="Description (optional)" type="text" autoComplete="off" value={p.description} onChange={(v) => setP({ ...p, description: v })} />
        </div>

        <p className="mt-2 mb-2 text-sm text-slate-300">Modules included</p>
        <div className="mb-4 grid grid-cols-2 gap-1 text-sm">
          {MODULES.map((m) => (
            <label key={m.key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={p.modules.includes(m.key)}
                onChange={(e) =>
                  setP({ ...p, modules: e.target.checked ? [...p.modules, m.key] : p.modules.filter((x) => x !== m.key) })
                }
              />
              {m.label}
            </label>
          ))}
        </div>

        <p className="mb-2 text-sm text-slate-300">Limits (leave empty for no limit)</p>
        <div className="mb-2 grid grid-cols-4 gap-2">
          {LIMIT_FIELDS.map(({ key, label: l }) => (
            <div key={key}>
              <label className="mb-1 block text-xs text-slate-400">{l}</label>
              <input
                type="number"
                min={0}
                value={p.limits[key] ?? ''}
                onChange={(e) => setP({ ...p, limits: { ...p.limits, [key]: e.target.value === '' ? null : Number(e.target.value) } })}
                className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm"
              />
            </div>
          ))}
        </div>
        {errors.limits && <p className="mb-2 text-xs text-red-400">{errors.limits}</p>}

        {formError && (
          <p className="mt-2 mb-3 text-sm text-red-400" role="alert">
            {formError}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save plan'}
          </button>
        </div>
      </form>
    </div>
  )
}
