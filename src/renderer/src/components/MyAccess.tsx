import { useEffect, useState } from 'react'
import type { Entitlements } from '../../../shared/access'
import { LIMIT_FIELDS, MODULES } from '../../../shared/plans'
import { callBackend } from '../lib/backend'

/** The signed-in user's modules, limits and usage, as the backend enforces them. */
export default function MyAccess() {
  const [ent, setEnt] = useState<Entitlements | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void callBackend('me:entitlements').then((r) => (r.ok ? setEnt(r.data) : setError(r.error)))
  }, [])

  if (error) return <p className="text-sm text-red-400">{error}</p>
  if (!ent) return null
  return (
    <div className="w-full max-w-xl rounded-lg border border-slate-700 bg-slate-800/60 p-4" data-testid="my-access">
      <h2 className="mb-2 font-semibold">What you can use{ent.source === 'plan' && ent.planName ? ` (${ent.planName})` : ''}</h2>
      {ent.modules.length === 0 ? (
        <p className="mb-2 text-sm text-slate-400">No modules yet. Ask an administrator for access.</p>
      ) : (
        <ul className="mb-2 flex flex-wrap gap-2">
          {MODULES.filter((m) => ent.modules.includes(m.key)).map((m) => (
            <li key={m.key} className="rounded bg-emerald-500/15 px-2 py-1 text-xs text-emerald-300">
              {m.label}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-400">
        {LIMIT_FIELDS.map(({ key, label }) => `${label}: ${ent.limits[key] ?? 'no limit'}`).join(' · ')}
      </p>
      <p className="text-xs text-slate-400">
        Using {ent.usage.projects} project(s) and {ent.usage.devices} device(s).
      </p>
    </div>
  )
}
