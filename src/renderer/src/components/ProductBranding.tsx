import { useCallback, useEffect, useState } from 'react'
import { EMPTY_BRANDING, type ProductBranding, type ProductConfigPreview, type ProductCustomerRow, type ProductDetail, type ProductSetting } from '../../../shared/products'
import { callBackend } from '../lib/backend'

type Msg = { ok: boolean; text: string } | null
const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
const say = (r: { ok: boolean; error?: string; data?: unknown }): Msg => {
  if (!r.ok) return { ok: false, text: r.error ?? 'Failed.' }
  const d = r.data as { ok: boolean; error?: string }
  return d.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: d.error ?? 'Failed.' }
}

const dataOf = <T,>(r: { ok: true; data: T | null } | { ok: false; error: string }): T | null => (r.ok ? r.data : null)

function Logo(props: { productId: string; file: string | null | undefined }): React.JSX.Element | null {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!props.file) return setSrc(null)
    void callBackend('products:logo', { id: props.productId, file: props.file }).then((r) => r.ok && setSrc(r.data))
  }, [props.productId, props.file])
  return src ? <img src={src} alt="Logo" className="h-10 max-w-[160px] object-contain" /> : null
}

function BrandingFields(props: { value: Partial<ProductBranding>; onChange: (b: Partial<ProductBranding>) => void; placeholder?: ProductBranding }): React.JSX.Element {
  const ph = props.placeholder
  const f = (k: keyof ProductBranding, label: string): React.JSX.Element => (
    <label className="block">
      <span className="text-slate-400">{label}</span>
      <input className={input} value={(props.value[k] as string) ?? ''} placeholder={ph ? String(ph[k] ?? '') : ''} data-testid={`brand-${k}`} onChange={(e) => props.onChange({ ...props.value, [k]: e.target.value })} />
    </label>
  )
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {f('productName', 'Product name shown to customers')}
      {f('company', 'Company')}
      {f('website', 'Website (https://…)')}
      {f('supportEmail', 'Support email')}
      {f('copyright', 'Copyright line')}
      <div className="flex items-end gap-3">
        {(['primaryColor', 'accentColor'] as const).map((k) => (
          <label key={k} className="flex items-center gap-1">
            <input type="color" value={(props.value[k] as string) || ph?.[k] || EMPTY_BRANDING[k]} onChange={(e) => props.onChange({ ...props.value, [k]: e.target.value })} />
            <span className="text-slate-400">{k === 'primaryColor' ? 'Main colour' : 'Accent'}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

/** Phase 14 step 2: branding, the settings each customer gets, and customers with their own branding and values. */
export function ProductBrandingView(props: { id: string }): React.JSX.Element {
  const [d, setD] = useState<ProductDetail | null>(null)
  const [branding, setBranding] = useState<Partial<ProductBranding>>({})
  const [settings, setSettings] = useState<ProductSetting[]>([])
  const [msg, setMsg] = useState<Msg>(null)
  const [cust, setCust] = useState<(Partial<ProductCustomerRow> & { name: string }) | null>(null)
  const [preview, setPreview] = useState<ProductConfigPreview | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('products:detail', { id: props.id })
    if (r.ok && r.data) {
      setD(r.data)
      setBranding(r.data.branding)
      setSettings(r.data.settings)
    }
  }, [props.id])
  useEffect(() => {
    void load()
  }, [load])

  async function logo(customerId?: string, clear = false): Promise<void> {
    const picked = clear ? null : await callBackend('products:pickLogo')
    const path = picked && picked.ok ? picked.data : null
    if (!clear && !path) return
    const r = await callBackend('products:setLogo', { id: props.id, customerId, path: path ?? null })
    setMsg(say(r))
    await load()
  }

  if (!d) return <p className="mt-3 text-xs text-slate-400">Loading…</p>
  return (
    <div className="mt-3 space-y-4 text-xs" data-testid="product-branding">
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-red-300'} data-testid="brand-msg">{msg.text}</p>}
      <section className="space-y-2">
        <h5 className="font-semibold">Branding</h5>
        <BrandingFields value={branding} onChange={setBranding} />
        <div className="flex items-center gap-2">
          <Logo productId={d.id} file={d.branding.logo} />
          <button className="btn-secondary text-xs" onClick={() => void logo()}>{d.branding.logo ? 'Change logo…' : 'Add logo…'}</button>
          {d.branding.logo && <button className="btn-secondary text-xs" onClick={() => void logo(undefined, true)}>No logo</button>}
          <span className="text-slate-500">PNG, JPG or plain SVG, up to 2 MB; a copy is kept by DDCC.</span>
        </div>
      </section>

      <section className="space-y-1">
        <h5 className="font-semibold">Settings each customer copy gets</h5>
        <p className="text-slate-400">For example SITE_TITLE or DEFAULT_LANGUAGE. Never passwords or keys: the customer enters those when installing, and DDCC refuses them here.</p>
        {settings.map((s, i) => (
          <div key={i} className="flex gap-2">
            <input className={`${input} w-48 font-mono`} value={s.key} placeholder="SITE_TITLE" data-testid="setting-key" onChange={(e) => setSettings(settings.map((x, j) => (j === i ? { ...x, key: e.target.value.toUpperCase() } : x)))} />
            <input className={input} value={s.label} placeholder="What it is" onChange={(e) => setSettings(settings.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <input className={input} value={s.default} placeholder="Default value" onChange={(e) => setSettings(settings.map((x, j) => (j === i ? { ...x, default: e.target.value } : x)))} />
            <button className="btn-secondary text-xs" onClick={() => setSettings(settings.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        <button className="btn-secondary text-xs" onClick={() => setSettings([...settings, { key: '', label: '', default: '' }])}>Add setting</button>
      </section>
      <button className="btn-primary text-xs" data-testid="brand-save" onClick={async () => {
        const r = await callBackend('products:saveBranding', { id: d.id, branding, settings })
        setMsg(say(r))
        await load()
      }}>Save branding and settings</button>

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h5 className="font-semibold">Customers</h5>
          <button className="btn-secondary ml-auto text-xs" data-testid="customer-new" onClick={() => setCust({ name: '', email: '', branding: {}, values: {}, notes: '' })}>Add customer</button>
        </div>
        {!d.customers.length && <p className="text-slate-400">No customers yet. Each customer can have their own name, colours, logo and setting values.</p>}
        <ul className="space-y-1">
          {d.customers.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-700 px-2 py-1" data-testid="customer-row">
              <Logo productId={d.id} file={c.branding.logo} />
              <span className="font-medium">{c.name}</span>
              <span className="text-slate-500">{c.email}</span>
              <span className="ml-auto flex gap-1">
                <button className="btn-secondary text-xs" onClick={() => setCust({ ...c, email: c.email ?? '', notes: c.notes ?? '' })}>Edit</button>
                <button className="btn-secondary text-xs" onClick={() => void logo(c.id)}>Logo…</button>
                <button className="btn-secondary text-xs" onClick={async () => setPreview(dataOf(await callBackend('products:preview', { id: d.id, customerId: c.id })))}>Preview</button>
                <button className="btn-secondary text-xs" onClick={async () => {
                  if (!window.confirm(`Remove the customer "${c.name}" from this product?`)) return
                  setMsg(say(await callBackend('products:removeCustomer', { id: c.id, confirm: true })))
                  await load()
                }}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
        <button className="btn-secondary text-xs" onClick={async () => setPreview(dataOf(await callBackend('products:preview', { id: d.id })))}>Preview the general product</button>
      </section>

      {cust && (
        <section className="space-y-2 rounded-lg border border-slate-600 p-3" data-testid="customer-form">
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={input} value={cust.name} placeholder="Customer name" data-testid="customer-name" onChange={(e) => setCust({ ...cust, name: e.target.value })} />
            <input className={input} value={cust.email ?? ''} placeholder="Email (optional)" onChange={(e) => setCust({ ...cust, email: e.target.value })} />
          </div>
          <p className="text-slate-400">Branding for this customer (empty = the product's):</p>
          <BrandingFields value={cust.branding ?? {}} onChange={(b) => setCust({ ...cust, branding: b })} placeholder={d.branding} />
          {d.settings.length > 0 && <p className="text-slate-400">Setting values (empty = the default):</p>}
          {d.settings.map((s) => (
            <label key={s.key} className="flex items-center gap-2">
              <span className="w-48 font-mono text-slate-300">{s.key}</span>
              <input className={input} value={cust.values?.[s.key] ?? ''} placeholder={s.default || s.label} data-testid={`customer-value-${s.key}`} onChange={(e) => setCust({ ...cust, values: { ...(cust.values ?? {}), [s.key]: e.target.value } })} />
            </label>
          ))}
          <textarea className={input} rows={2} value={cust.notes ?? ''} placeholder="Notes (optional)" onChange={(e) => setCust({ ...cust, notes: e.target.value })} />
          <div className="flex gap-2">
            <button className="btn-primary text-xs" data-testid="customer-save" onClick={async () => {
              const { logo: _l, ...b } = cust.branding ?? {}
              const r = await callBackend('products:saveCustomer', { productId: d.id, id: cust.id, name: cust.name, email: cust.email ?? '', branding: b, values: cust.values ?? {}, notes: cust.notes ?? '' })
              setMsg(say(r))
              if (r.ok && r.data.ok) setCust(null)
              await load()
            }}>Save customer</button>
            <button className="btn-secondary text-xs" onClick={() => setCust(null)}>Cancel</button>
          </div>
        </section>
      )}

      {preview && (
        <section className="rounded-lg border border-slate-700 p-3" data-testid="brand-preview">
          <div className="flex items-center gap-2">
            <h5 className="font-semibold">What the {preview.customer ? `package for ${preview.customer}` : 'general package'} will carry</h5>
            <button className="btn-secondary ml-auto text-xs" onClick={() => setPreview(null)}>Close</button>
          </div>
          <div className="mt-2 flex items-center gap-3 rounded p-3" style={{ background: preview.branding.primaryColor, color: '#fff' }}>
            <Logo productId={d.id} file={preview.branding.logo} />
            <span className="text-base font-semibold">{preview.branding.productName}</span>
            <span className="ml-auto rounded px-2 py-0.5 text-xs" style={{ background: preview.branding.accentColor }}>{preview.branding.company || 'Company not set'}</span>
          </div>
          <pre className="mt-2 overflow-auto rounded bg-black/50 p-2 text-[11px] text-slate-300">{JSON.stringify(preview.settings, null, 2)}</pre>
          {preview.empty.length > 0 && <p className="text-amber-300">No value yet: {preview.empty.join(', ')}</p>}
        </section>
      )}
    </div>
  )
}
