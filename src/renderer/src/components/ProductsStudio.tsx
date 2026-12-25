import { useCallback, useEffect, useState } from 'react'
import { LICENCE_CATEGORY_TEXT, type LicenceCategory, type ProductReview, type ProductRow } from '../../../shared/products'
import type { ProjectRow } from '../../../shared/projects'
import { callBackend } from '../lib/backend'
import { ProductBrandingView } from './ProductBranding'
import { ProductPackageView } from './ProductPackage'
import { ProductLicencesView } from './ProductLicences'

const STATE_TEXT: Record<ProductRow['reviewState'], [string, string]> = {
  none: ['Not reviewed yet', 'text-slate-400'],
  blocked: ['Needs fixing before sale', 'text-red-300'],
  warnings: ['Ready, with points to check', 'text-amber-300'],
  ok: ['No problems found', 'text-emerald-300']
}
const CAT_CLS: Record<LicenceCategory, string> = {
  permissive: 'text-emerald-300',
  'weak-copyleft': 'text-amber-300',
  'strong-copyleft': 'text-red-300',
  restricted: 'text-red-300',
  unknown: 'text-amber-300'
}

/** Phase 14: Commercial Product Studio – prepare a project for sale. */
export function ProductsStudio(): React.JSX.Element {
  const [rows, setRows] = useState<ProductRow[]>([])
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [editing, setEditing] = useState<{ id?: string; projectId: string; name: string; version: string; appIds: string[] } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('products:list')
    if (r.ok && r.data) setRows(r.data)
  }, [])
  useEffect(() => {
    void load()
    void callBackend('projects:list').then((r) => r.ok && setProjects(r.data))
  }, [load])

  async function save(): Promise<void> {
    if (!editing) return
    const r = await callBackend('products:save', editing)
    if (!r.ok || !r.data.ok) return setMsg({ ok: false, text: !r.ok ? r.error : r.data.ok ? '' : r.data.error })
    setMsg({ ok: true, text: 'Saved. Run the review next.' })
    setEditing(null)
    setOpen(r.data.id)
    await load()
  }

  const project = projects.find((p) => p.id === editing?.projectId)
  return (
    <div className="space-y-4" data-testid="products-studio">
      <div className="flex items-center gap-2">
        <div>
          <h2 className="text-lg font-semibold">Product Studio</h2>
          <p className="text-xs text-slate-400">Prepare a project for sale: check it for credentials, private files and licences, then (next steps) brand it and package it. Source files are never removed or changed.</p>
        </div>
        <button className="btn-primary ml-auto text-xs" data-testid="product-new" onClick={() => setEditing({ projectId: '', name: '', version: '1.0.0', appIds: [] })}>
          New product
        </button>
      </div>
      {msg && <p className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`} data-testid="product-msg">{msg.text}</p>}

      {editing && (
        <section className="space-y-2 rounded-lg border border-slate-700 p-3 text-xs" data-testid="product-form">
          <select className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1" value={editing.projectId} data-testid="product-project"
            onChange={(e) => {
              const p = projects.find((x) => x.id === e.target.value)
              setEditing({ ...editing, projectId: e.target.value, name: editing.name || p?.name || '', appIds: p?.apps.map((a) => a.id) ?? [] })
            }}>
            <option value="">Choose the project…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {project && (
            <div className="flex flex-wrap gap-3">
              {project.apps.map((a) => (
                <label key={a.id} className="flex items-center gap-1">
                  <input type="checkbox" checked={editing.appIds.includes(a.id)}
                    onChange={(e) => setEditing({ ...editing, appIds: e.target.checked ? [...editing.appIds, a.id] : editing.appIds.filter((x) => x !== a.id) })} />
                  {a.name}
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <input className="flex-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-1" placeholder="Product name" value={editing.name} data-testid="product-name" onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <input className="w-32 rounded-md border border-slate-600 bg-slate-900 px-2 py-1" placeholder="1.0.0" value={editing.version} data-testid="product-version" onChange={(e) => setEditing({ ...editing, version: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <button className="btn-primary text-xs" onClick={() => void save()} data-testid="product-save">Save</button>
            <button className="btn-secondary text-xs" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </section>
      )}

      {!rows.length && !editing && <p className="text-sm text-slate-400">No products yet. "New product" picks a project and the apps you sell.</p>}
      <ul className="space-y-2">
        {rows.map((p) => (
          <li key={p.id} className="rounded-lg border border-slate-700 p-3" data-testid="product-row">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <button className="font-semibold hover:underline" onClick={() => setOpen(open === p.id ? null : p.id)}>{p.name}</button>
              <span className="text-xs text-slate-400">v{p.version} · {p.projectName ?? 'project removed'} · {p.apps.map((a) => a.name).join(', ')}</span>
              <span className={`ml-auto text-xs ${STATE_TEXT[p.reviewState][1]}`} data-testid="product-state">{STATE_TEXT[p.reviewState][0]}</span>
              <button className="btn-secondary text-xs" onClick={() => p.projectId && setEditing({ id: p.id, projectId: p.projectId, name: p.name, version: p.version, appIds: p.apps.map((a) => a.id) })}>Edit</button>
              <button className="btn-secondary text-xs" onClick={async () => {
                if (!window.confirm(`Remove the product record "${p.name}"? The project and its files stay as they are.`)) return
                const r = await callBackend('products:remove', { id: p.id, confirm: true })
                setMsg(r.ok && r.data.ok ? { ok: true, text: 'Product record removed.' } : { ok: false, text: r.ok ? (r.data as { error: string }).error : r.error })
                await load()
              }}>Remove</button>
            </div>
            {open === p.id && <ProductTabs id={p.id} onDone={() => void load()} />}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ProductTabs(props: { id: string; onDone: () => void }): React.JSX.Element {
  const [tab, setTab] = useState<'review' | 'branding' | 'package' | 'licences'>('review')
  return (
    <div>
      <div className="mt-3 flex gap-1 border-b border-slate-700 text-xs">
        {(['review', 'branding', 'package', 'licences'] as const).map((t) => (
          <button key={t} className={`px-3 py-1 ${tab === t ? 'border-b-2 border-sky-500 text-white' : 'text-slate-400'}`} onClick={() => setTab(t)} data-testid={`product-tab-${t}`}>
            {t === 'review' ? 'Review for sale' : t === 'branding' ? 'Branding & customers' : t === 'package' ? 'Package' : 'Licences'}
          </button>
        ))}
      </div>
      {tab === 'review' ? <ReviewView id={props.id} onDone={props.onDone} /> : tab === 'branding' ? <ProductBrandingView id={props.id} /> : tab === 'package' ? <ProductPackageView id={props.id} /> : <ProductLicencesView id={props.id} />}
    </div>
  )
}

function ReviewView(props: { id: string; onDone: () => void }): React.JSX.Element {
  const [rv, setRv] = useState<ProductReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [cat, setCat] = useState<LicenceCategory | 'all'>('all')
  useEffect(() => {
    void callBackend('products:lastReview', { id: props.id }).then((r) => r.ok && setRv(r.data))
  }, [props.id])
  async function run(): Promise<void> {
    setBusy(true)
    setErr(null)
    const r = await callBackend('products:review', { id: props.id })
    setBusy(false)
    if (!r.ok || !r.data.ok) return setErr(!r.ok ? r.error : r.data.ok ? '' : r.data.error)
    setRv(r.data.review)
    props.onDone()
  }
  const comps = rv ? rv.components.filter((c) => cat === 'all' || c.category === cat) : []
  return (
    <div className="mt-3 space-y-3 text-xs" data-testid="product-review">
      <div className="flex items-center gap-2">
        <button className="btn-primary text-xs" disabled={busy} onClick={() => void run()} data-testid="product-review-run">{busy ? 'Reviewing…' : rv ? 'Review again' : 'Review for sale'}</button>
        {rv && <span className="text-slate-500">Last review {new Date(rv.at).toLocaleString()}</span>}
      </div>
      {err && <p className="text-red-300">{err}</p>}
      {rv && (
        <>
          {rv.blockers.map((b) => <p key={b} className="text-red-300" data-testid="product-blocker">✕ {b}</p>)}
          {rv.warnings.map((w) => <p key={w} className="text-amber-300">! {w}</p>)}
          <p className="text-slate-500">Licence sorting is automatic and is not legal clearance. Unclear results need a person to check them.</p>

          <section>
            <h5 className="font-semibold">Credentials in the code</h5>
            <p className="text-slate-400">{rv.secrets.filesChecked} files checked{rv.secrets.truncated ? ' (stopped at the limit)' : ''}: {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((k) => `${rv.secrets.counts[k]} ${k.toLowerCase()}`).join(', ')}.</p>
            <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-slate-300">
              {rv.secrets.hits.slice(0, 30).map((h, i) => <li key={i}>[{h.severity}] {h.app}/{h.file}:{h.line} – {h.title} ({h.evidence})</li>)}
            </ul>
          </section>

          <section>
            <h5 className="font-semibold">Private files (never packaged, never opened)</h5>
            {rv.privateFiles.length ? (
              <ul className="mt-1 space-y-0.5 text-slate-300" data-testid="product-private">
                {rv.privateFiles.slice(0, 50).map((f) => <li key={`${f.app}/${f.file}`}>{f.app}/{f.file} – <span className="text-slate-500">{f.why}</span></li>)}
              </ul>
            ) : <p className="text-slate-400">None found.</p>}
          </section>

          <section>
            <h5 className="font-semibold">Licences</h5>
            <p className="text-slate-400">The project's own licence: {rv.ownLicence ?? 'none written in its files'}.</p>
            <div className="mt-1 flex flex-wrap gap-2">
              <button className={`rounded border px-2 py-0.5 ${cat === 'all' ? 'border-sky-500' : 'border-slate-600'}`} onClick={() => setCat('all')}>All {rv.components.length}</button>
              {(Object.keys(LICENCE_CATEGORY_TEXT) as LicenceCategory[]).map((k) => (
                <button key={k} title={LICENCE_CATEGORY_TEXT[k].meaning} className={`rounded border px-2 py-0.5 ${cat === k ? 'border-sky-500' : 'border-slate-600'}`} onClick={() => setCat(k)} data-testid={`product-cat-${k}`}>
                  <span className={CAT_CLS[k]}>{LICENCE_CATEGORY_TEXT[k].label}</span> {rv.licenceCounts[k]}
                </button>
              ))}
            </div>
            {cat !== 'all' && <p className="mt-1 text-slate-400">{LICENCE_CATEGORY_TEXT[cat].meaning}</p>}
            <div className="mt-1 max-h-64 overflow-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="text-slate-500"><tr><th>Package</th><th>Version</th><th>Licence</th><th>App</th></tr></thead>
                <tbody>
                  {comps.slice(0, 500).map((c) => (
                    <tr key={`${c.ecosystem}:${c.name}@${c.version}`}>
                      <td className="pr-2">{c.name}</td><td className="pr-2 text-slate-400">{c.version}</td><td className={`pr-2 ${CAT_CLS[c.category]}`}>{c.licence ?? 'unknown'}</td><td className="text-slate-400">{c.app}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {comps.length > 500 && <p className="text-slate-500">…and {comps.length - 500} more (all go into the SBOM file when packaging).</p>}
            </div>
            {rv.notAnalysed.length > 0 && (
              <ul className="mt-1 text-amber-300">
                {rv.notAnalysed.map((n) => <li key={n.app + n.why}>Not analysed – {n.app}: {n.why}</li>)}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}
