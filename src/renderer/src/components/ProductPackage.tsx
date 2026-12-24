import { useCallback, useEffect, useState } from 'react'
import { formatBytes } from '../../../shared/overview'
import type { PackagePlan, PackageRow, ProductDetail } from '../../../shared/products'
import { callBackend } from '../lib/backend'

/** Phase 14 step 3: prepare → check what goes in → approve → package (a new ZIP each time). */
export function ProductPackageView(props: { id: string }): React.JSX.Element {
  const [d, setD] = useState<ProductDetail | null>(null)
  const [customerId, setCustomerId] = useState('')
  const [accept, setAccept] = useState(false)
  const [plan, setPlan] = useState<PackagePlan | null>(null)
  const [notes, setNotes] = useState('')
  const [licence, setLicence] = useState('')
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [pkgs, setPkgs] = useState<PackageRow[]>([])

  const load = useCallback(async () => {
    const r = await callBackend('products:detail', { id: props.id })
    if (r.ok) setD(r.data)
    const p = await callBackend('products:packages', { id: props.id })
    if (p.ok && p.data) setPkgs(p.data)
  }, [props.id])
  useEffect(() => {
    void load()
  }, [load])

  async function prepare(): Promise<void> {
    setBusy(true)
    setMsg(null)
    setApproved(false)
    const r = await callBackend('products:preparePackage', { id: props.id, customerId: customerId || undefined, acceptReview: accept })
    setBusy(false)
    if (!r.ok) return setMsg({ ok: false, text: r.error })
    if ('error' in r.data) return setMsg({ ok: false, text: r.data.error })
    setPlan(r.data)
  }

  async function make(): Promise<void> {
    if (!plan?.token) return
    setBusy(true)
    const r = await callBackend('products:startPackage', { token: plan.token, confirm: true, releaseNotes: notes, licenceText: licence })
    setBusy(false)
    setPlan(null)
    if (!r.ok || !r.data.ok) return setMsg({ ok: false, text: !r.ok ? r.error : r.data.ok ? '' : r.data.error })
    setMsg({ ok: true, text: `Package made: ${r.data.file} (${formatBytes(r.data.bytes)}), SHA-256 ${r.data.sha256.slice(0, 16)}…` })
    await load()
  }

  return (
    <div className="mt-3 space-y-3 text-xs" data-testid="product-package">
      <div className="flex flex-wrap items-center gap-2">
        <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1" value={customerId} onChange={(e) => (setCustomerId(e.target.value), setPlan(null))} data-testid="package-customer">
          <option value="">General package (no customer)</option>
          {d?.customers.map((c) => (
            <option key={c.id} value={c.id}>For {c.name}</option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-slate-300">
          <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          A person has reviewed the points the review flagged
        </label>
        <button className="btn-primary text-xs" disabled={busy} onClick={() => void prepare()} data-testid="package-prepare">{busy && !plan ? 'Checking…' : 'Prepare package'}</button>
      </div>
      <p className="text-slate-500">Uses the latest successful build of each app (Build tab). Nothing in the project is changed or removed.</p>
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-red-300'} data-testid="package-msg">{msg.text}</p>}

      {plan && (
        <section className="space-y-2 rounded-lg border border-slate-600 p-3" data-testid="package-plan">
          <p className="font-semibold">{plan.fileName} – {formatBytes(plan.bytes)} of application files{plan.customer ? `, for ${plan.customer}` : ''}</p>
          {plan.blockers.map((b) => <p key={b} className="text-red-300" data-testid="package-blocker">✕ {b}</p>)}
          {plan.warnings.map((w) => <p key={w} className="text-amber-300">! {w}</p>)}
          <ul className="text-slate-300">
            {plan.apps.map((a) => <li key={a.name}>{a.name}: {a.build ? `build of ${new Date(a.build).toLocaleString()}, ${a.files} files, ${formatBytes(a.bytes)}` : 'no build'}</li>)}
          </ul>
          <p className="text-slate-400">Generated: {plan.documents.join(', ')}</p>
          {plan.excluded.length > 0 && (
            <details>
              <summary className="cursor-pointer text-slate-400">{plan.excluded.length} file(s) left out</summary>
              <ul className="ml-4 font-mono text-[11px] text-slate-400">{plan.excluded.map((x) => <li key={x.file}>{x.file} – {x.why}</li>)}</ul>
            </details>
          )}
          {plan.token && (
            <>
              <textarea className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1" rows={3} placeholder="Release notes (what is new in this version)" value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="package-notes" />
              <details>
                <summary className="cursor-pointer text-slate-400">Use your own licence text instead of DDCC's template</summary>
                <textarea className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1" rows={5} placeholder="Paste your licence (EULA) here" value={licence} onChange={(e) => setLicence(e.target.value)} />
              </details>
              <label className="flex items-center gap-1 text-slate-200">
                <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} data-testid="package-approve" />
                I approve this package with the contents listed above
              </label>
              <button className="btn-primary text-xs" disabled={!approved || busy} onClick={() => void make()} data-testid="package-make">{busy ? 'Packaging…' : 'Make the package'}</button>
            </>
          )}
        </section>
      )}

      <section>
        <h5 className="font-semibold">Packages made</h5>
        {!pkgs.length && <p className="text-slate-400">None yet.</p>}
        <ul className="space-y-1">
          {pkgs.map((p) => (
            <li key={p.file} className="flex flex-wrap items-center gap-2" data-testid="package-row">
              <span className="font-mono">{p.file}</span>
              <span className="text-slate-400">{formatBytes(p.bytes)} · {new Date(p.createdAt).toLocaleString()}</span>
              {p.sha256 && <span className="font-mono text-[10px] text-slate-500" title={p.sha256}>SHA-256 {p.sha256.slice(0, 12)}…</span>}
              <button className="btn-secondary ml-auto text-xs" onClick={() => void callBackend('products:showPackage', { id: props.id, file: p.file })}>Show in folder</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
