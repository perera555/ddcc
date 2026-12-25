import { useCallback, useEffect, useState } from 'react'
import { LICENCE_TYPES, type LicenceCheck, type LicenceRow, type LicenceType } from '../../../shared/licences'
import type { ProductDetail } from '../../../shared/products'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
const STATE_CLS: Record<LicenceRow['state'], string> = { active: 'text-emerald-300', expired: 'text-amber-300', revoked: 'text-red-300' }
const plusDays = (d: number): string => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10)

/** Phase 15 step 1: issue, activate, revoke and check product licences (offline-checkable signed keys). */
export function ProductLicencesView(props: { id: string }): React.JSX.Element {
  const [d, setD] = useState<ProductDetail | null>(null)
  const [rows, setRows] = useState<LicenceRow[]>([])
  const [form, setForm] = useState({ type: 'personal' as LicenceType, customerId: '', holder: '', maxDevices: 1, expiresOn: '', notes: '' })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [device, setDevice] = useState({ id: '', name: '' })
  const [check, setCheck] = useState('')
  const [checked, setChecked] = useState<LicenceCheck | null>(null)
  const [extra, setExtra] = useState<{ title: string; text: string } | null>(null)

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([callBackend('products:detail', { id: props.id }), callBackend('licences:list', { productId: props.id })])
    if (a.ok) setD(a.data)
    if (b.ok && b.data) setRows(b.data)
  }, [props.id])
  useEffect(() => {
    void load()
  }, [load])

  const result = (r: { ok: boolean; error?: string; data?: unknown }, done: string): boolean => {
    const d2 = r.data as { ok?: boolean; error?: string } | undefined
    const ok = r.ok && d2?.ok !== false
    setMsg({ ok, text: ok ? done : (r.error ?? d2?.error ?? 'Failed.') })
    return ok
  }
  const copy = (t: string): void => void navigator.clipboard.writeText(t).then(() => setMsg({ ok: true, text: 'Copied.' }))

  return (
    <div className="mt-3 space-y-3 text-xs" data-testid="product-licences">
      <p className="text-slate-400">Licences for customers of this product. Keys are signed by this DDCC and checked offline by your product with the public key (shipped in every package as licence/public-key.pem and verify-licence.js). Customer licences never affect DDCC's own users or your administrator access.</p>
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-red-300'} data-testid="licence-msg">{msg.text}</p>}

      <section className="space-y-2 rounded-lg border border-slate-700 p-3">
        <h5 className="font-semibold">Issue a licence</h5>
        <div className="flex flex-wrap gap-2">
          <select className={input} value={form.type} data-testid="licence-type" onChange={(e) => {
            const t = e.target.value as LicenceType
            const def = LICENCE_TYPES[t]
            setForm({ ...form, type: t, maxDevices: def.devices, expiresOn: def.days ? plusDays(def.days) : def.noExpiry ? '' : form.expiresOn })
          }}>
            {(Object.keys(LICENCE_TYPES) as LicenceType[]).map((t) => <option key={t} value={t}>{LICENCE_TYPES[t].label}</option>)}
          </select>
          <select className={input} value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
            <option value="">No customer record</option>
            {d?.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className={input} placeholder="Licence holder (default: customer name)" value={form.holder} data-testid="licence-holder" onChange={(e) => setForm({ ...form, holder: e.target.value })} />
          <label className="flex items-center gap-1">Devices <input type="number" min={1} className={`${input} w-20`} value={form.maxDevices} onChange={(e) => setForm({ ...form, maxDevices: Number(e.target.value) })} /></label>
          {!LICENCE_TYPES[form.type].noExpiry && (
            <label className="flex items-center gap-1">Expires <input type="date" className={input} value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} /></label>
          )}
        </div>
        <input className={`${input} w-full`} placeholder="Notes (optional, for you only)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        <button className="btn-primary text-xs" data-testid="licence-issue" onClick={async () => {
          const r = await callBackend('licences:issue', { productId: props.id, ...form, customerId: form.customerId || undefined })
          if (result(r, 'Licence issued. Copy the key and give it to the customer.')) await load()
        }}>Issue licence</button>
      </section>

      <ul className="space-y-2">
        {rows.map((l) => (
          <li key={l.id} className="rounded-lg border border-slate-700 p-2" data-testid="licence-row" data-state={l.state}>
            <div className="flex flex-wrap items-center gap-2">
              <button className="font-medium hover:underline" onClick={() => setOpen(open === l.id ? null : l.id)}>{l.holder}</button>
              <span className="text-slate-400">{LICENCE_TYPES[l.type]?.label} · {l.activeDevices}/{l.maxDevices} devices · {l.expiresAt ? `until ${l.expiresAt.slice(0, 10)}` : 'no expiry'}</span>
              <span className={`ml-auto ${STATE_CLS[l.state]}`}>{l.state}{l.revokeReason ? ` – ${l.revokeReason}` : ''}</span>
              <button className="btn-secondary text-xs" onClick={() => copy(l.key)}>Copy key</button>
              {l.state !== 'revoked' && (
                <button className="btn-secondary text-xs" onClick={async () => {
                  const reason = window.prompt(`Revoke the licence of ${l.holder}? Give the reason:`)
                  if (!reason) return
                  if (result(await callBackend('licences:revoke', { id: l.id, reason, confirm: true }), 'Revoked. Give your installations the new revocation list.')) await load()
                }}>Revoke</button>
              )}
            </div>
            {open === l.id && (
              <div className="mt-2 space-y-2">
                <p className="break-all font-mono text-[10px] text-slate-500">{l.key}</p>
                <div className="flex flex-wrap gap-2">
                  <input className={input} placeholder="Device id (shown by your product)" value={device.id} data-testid="licence-device" onChange={(e) => setDevice({ ...device, id: e.target.value })} />
                  <input className={input} placeholder="Device name (optional)" value={device.name} onChange={(e) => setDevice({ ...device, name: e.target.value })} />
                  <button className="btn-secondary text-xs" disabled={l.state !== 'active'} onClick={async () => {
                    const r = await callBackend('licences:activate', { licenceId: l.id, deviceId: device.id, deviceName: device.name })
                    if (result(r, 'Device activated. Copy its activation code to the customer.')) {
                      setDevice({ id: '', name: '' })
                      await load()
                    }
                  }}>Activate device</button>
                </div>
                <table className="w-full text-left text-[11px]">
                  <thead className="text-slate-500"><tr><th>Device</th><th>Activated</th><th>Ended</th><th /></tr></thead>
                  <tbody>
                    {l.activations.map((a) => (
                      <tr key={a.id}>
                        <td>{a.deviceName ? `${a.deviceName} – ` : ''}<span className="font-mono">{a.deviceId}</span></td>
                        <td>{new Date(a.createdAt).toLocaleString()}</td>
                        <td>{a.deactivatedAt ? new Date(a.deactivatedAt).toLocaleString() : '–'}</td>
                        <td className="space-x-1 text-right">
                          <button className="underline" onClick={() => copy(a.token)}>Copy code</button>
                          {!a.deactivatedAt && (
                            <button className="underline" onClick={async () => {
                              if (!window.confirm('Deactivate this device? Its seat becomes free; the history stays.')) return
                              if (result(await callBackend('licences:deactivate', { id: a.id, confirm: true }), 'Device deactivated.')) await load()
                            }}>Deactivate</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </li>
        ))}
      </ul>

      <section className="space-y-2 rounded-lg border border-slate-700 p-3">
        <h5 className="font-semibold">Check a key · public key · revocation list</h5>
        <div className="flex gap-2">
          <input className={`${input} flex-1 font-mono`} placeholder="Paste a licence key" value={check} data-testid="licence-check-input" onChange={(e) => setCheck(e.target.value)} />
          <button className="btn-secondary text-xs" onClick={async () => {
            const r = await callBackend('licences:check', { key: check })
            setChecked(r.ok ? r.data : null)
          }}>Check</button>
        </div>
        {checked && <p className={checked.valid && !checked.expired && !checked.revoked ? 'text-emerald-300' : 'text-amber-300'} data-testid="licence-check-result">{checked.message}{checked.payload ? ` (${checked.payload.holder}, ${checked.payload.product} ${checked.payload.ver}.x, ${checked.payload.type})` : ''}</p>}
        <div className="flex gap-2">
          <button className="btn-secondary text-xs" onClick={async () => {
            const r = await callBackend('licences:publicKey')
            if (r.ok && r.data.ok) setExtra({ title: 'Public key (safe to share; put it in your product)', text: r.data.pem })
            else result(r, '')
          }}>Show public key</button>
          <button className="btn-secondary text-xs" onClick={async () => {
            const r = await callBackend('licences:revocationList', { productId: props.id })
            if (r.ok && r.data.ok) setExtra({ title: `Revocation list (${r.data.count} revoked). Installations that work offline only learn of revocations when they receive this list.`, text: r.data.list })
            else result(r, '')
          }}>Revocation list</button>
        </div>
        {extra && (
          <div>
            <p className="text-slate-400">{extra.title}</p>
            <pre className="mt-1 overflow-auto whitespace-pre-wrap break-all rounded bg-black/50 p-2 text-[10px] text-slate-300">{extra.text}</pre>
            <button className="btn-secondary mt-1 text-xs" onClick={() => copy(extra.text)}>Copy</button>
          </div>
        )}
      </section>
    </div>
  )
}
