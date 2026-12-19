import { useEffect, useState } from 'react'
import type { FreeAccessPolicy } from '../../../shared/access'
import { LIMIT_FIELDS, MODULES, type ModuleKey } from '../../../shared/plans'
import { callBackend } from '../lib/backend'

/** Administrator decides what FREE users may use. Enforced in the backend; this card only edits the setting. */
export default function FreeAccessCard() {
  const [policy, setPolicy] = useState<FreeAccessPolicy | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void callBackend('access:getFree').then((r) => (r.ok ? setPolicy(r.data) : setMessage({ ok: false, text: r.error })))
  }, [])

  if (!policy) return message ? <p className="mb-4 text-sm text-red-400">{message.text}</p> : null

  function toggle(m: ModuleKey): void {
    if (!policy) return
    const modules = policy.modules.includes(m) ? policy.modules.filter((x) => x !== m) : [...policy.modules, m]
    setPolicy({ ...policy, modules })
    setMessage(null)
  }

  async function save(): Promise<void> {
    if (!policy) return
    setBusy(true)
    const r = await callBackend('access:saveFree', policy)
    setBusy(false)
    if (!r.ok) setMessage({ ok: false, text: r.error })
    else if (!r.data.ok) setMessage({ ok: false, text: r.data.error })
    else setMessage({ ok: true, text: 'Saved. FREE users get this access from their next request.' })
  }

  return (
    <div className="mb-6 rounded-lg border border-slate-700 bg-slate-800/60 p-4" data-testid="free-access">
      <h3 className="mb-1 font-semibold">FREE user access</h3>
      <p className="mb-3 text-xs text-slate-400">
        What FREE users (and PAID users without a plan) may use. FREE users are never charged. Administrators always have everything.
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        {MODULES.map((m) => (
          <label key={m.key} className="flex items-center gap-1.5 rounded border border-slate-600 px-2 py-1 text-sm">
            <input type="checkbox" checked={policy.modules.includes(m.key)} onChange={() => toggle(m.key)} />
            {m.label}
          </label>
        ))}
      </div>
      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {LIMIT_FIELDS.map(({ key, label }) => (
          <div key={key}>
            <label className="mb-1 block text-xs text-slate-300">{label}</label>
            <input
              type="number"
              min={0}
              placeholder="no limit"
              className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm"
              value={policy.limits[key] ?? ''}
              onChange={(e) => {
                setPolicy({ ...policy, limits: { ...policy.limits, [key]: e.target.value === '' ? null : Number(e.target.value) } })
                setMessage(null)
              }}
            />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save FREE access'}
        </button>
        {message && <span className={`text-sm ${message.ok ? 'text-emerald-300' : 'text-red-400'}`}>{message.text}</span>}
      </div>
    </div>
  )
}
