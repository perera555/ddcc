import { useEffect, useState } from 'react'
import { GRAPHIC_SIZES, GRAPHIC_TEMPLATES, type GraphicInput } from '../../../shared/graphics'
import type { ProductRow } from '../../../shared/products'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
const START: GraphicInput = { template: 'bold', size: 'share', title: '', subtitle: '', cta: '', badge: '', footer: '', background: '#0f172a', text: '#f8fafc', accent: '#38bdf8' }

export function GraphicsMaker(): React.JSX.Element {
  const [f, setF] = useState<GraphicInput>(START)
  const [products, setProducts] = useState<ProductRow[]>([])
  const [png, setPng] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => void callBackend('products:list').then((r) => r.ok && r.data && setProducts(r.data)), [])
  const set = <K extends keyof GraphicInput>(k: K, v: GraphicInput[K]): void => setF((x) => ({ ...x, [k]: v }))

  const preview = async (): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const r = await callBackend('graphics:render', f)
    setBusy(false)
    if (!r.ok) return setMsg({ ok: false, text: r.error })
    if (!r.data.ok) return setMsg({ ok: false, text: r.data.error })
    setPng(r.data.png)
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    const r = await callBackend('graphics:save', f)
    setBusy(false)
    if (!r.ok) setMsg({ ok: false, text: r.error })
    else if (!r.data.ok) {
      if (!r.data.cancelled) setMsg({ ok: false, text: r.data.error })
    } else setMsg({ ok: true, text: `Saved ${r.data.path}` })
  }
  const pick = async (): Promise<void> => {
    const r = await callBackend('graphics:pickImage')
    if (r.ok && r.data) set('imagePath', r.data)
  }
  const size = GRAPHIC_SIZES.find((s) => s.key === f.size)!

  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4 text-xs" data-testid="graphics-panel">
      <div>
        <h3 className="text-sm font-semibold">Pictures for social media</h3>
        <p className="text-slate-400">Make posters, link previews and post pictures from templates. DDCC draws them on this computer: free, offline, nothing is uploaded. Save the picture, then use its address in a post or upload it on the platform.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {products.length > 0 && (
          <select className={input} value="" onChange={(e) => { const p = products.find((x) => x.id === e.target.value); if (p) set('title', p.name) }} data-testid="graphics-product">
            <option value="">Start from a product…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} {p.version}
              </option>
            ))}
          </select>
        )}
        <select className={input} value={f.template} onChange={(e) => set('template', e.target.value as GraphicInput['template'])} data-testid="graphics-template">
          {GRAPHIC_TEMPLATES.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </select>
        <select className={input} value={f.size} onChange={(e) => set('size', e.target.value as GraphicInput['size'])} data-testid="graphics-size">
          {GRAPHIC_SIZES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <input className={input} placeholder="Title (required)" maxLength={90} value={f.title} onChange={(e) => set('title', e.target.value)} data-testid="graphics-title" />
        <input className={input} placeholder="Subtitle" maxLength={160} value={f.subtitle} onChange={(e) => set('subtitle', e.target.value)} />
        <input className={input} placeholder="Button, e.g. Order now" maxLength={30} value={f.cta} onChange={(e) => set('cta', e.target.value)} />
        <input className={input} placeholder="Badge, e.g. 20% OFF" maxLength={20} value={f.badge} onChange={(e) => set('badge', e.target.value)} />
        <input className={input} placeholder="Website, e.g. shop.example.com" maxLength={60} value={f.footer} onChange={(e) => set('footer', e.target.value)} />
        <div className="flex items-center gap-3">
          {(['background', 'text', 'accent'] as const).map((k) => (
            <label key={k} className="flex items-center gap-1 text-slate-400">
              <input type="color" value={f[k]} onChange={(e) => set(k, e.target.value)} />
              {k === 'background' ? 'Background' : k === 'text' ? 'Text' : 'Accent'}
            </label>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-secondary text-xs" onClick={() => void pick()}>
          Choose picture…
        </button>
        {f.imagePath && (
          <span className="text-slate-400">
            {f.imagePath.split(/[\\/]/).pop()}{' '}
            <button className="text-sky-300 underline" onClick={() => set('imagePath', undefined)}>
              remove
            </button>
          </span>
        )}
        <button className="btn-primary text-xs" disabled={busy || !f.title.trim()} onClick={() => void preview()} data-testid="graphics-preview">
          {busy ? 'Drawing…' : 'Preview'}
        </button>
        <button className="btn-secondary text-xs" disabled={busy || !f.title.trim()} onClick={() => void save()} data-testid="graphics-save">
          Save as PNG
        </button>
      </div>
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-rose-300'}>{msg.text}</p>}
      {png && (
        <div>
          <p className="mb-1 text-slate-500">
            Preview ({size.w} × {size.h} pixels)
          </p>
          <img src={png} alt="Preview of the picture" className="max-h-96 max-w-full rounded border border-slate-700" data-testid="graphics-img" />
        </div>
      )}
    </div>
  )
}
