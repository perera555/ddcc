import { useCallback, useEffect, useState } from 'react'
import { LICENCE_TYPES, type LicenceType } from '../../../shared/licences'
import { PAYMENT_METHODS, type MarketSummary, type OrderRow, type PaymentMethodKey, type ReleaseRow, type TicketRow } from '../../../shared/marketplace'
import type { PackageRow, ProductDetail, ProductRow } from '../../../shared/products'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
type Msg = { ok: boolean; text: string } | null
const STATUS_CLS: Record<string, string> = { pending: 'text-amber-300', paid: 'text-emerald-300', refunded: 'text-slate-400', cancelled: 'text-slate-500', open: 'text-amber-300', answered: 'text-sky-300', closed: 'text-slate-500' }

function useResult(setMsg: (m: Msg) => void) {
  return (r: { ok: boolean; error?: string; data?: unknown }, done: string): boolean => {
    const d = r.data as { ok?: boolean; error?: string } | undefined
    const ok = r.ok && d?.ok !== false
    setMsg({ ok, text: ok ? done : (r.error ?? d?.error ?? 'Failed.') })
    return ok
  }
}

/** Phase 15 step 2: optional marketplace administration. DDCC records; it never moves money. */
export function MarketplacePanel(): React.JSX.Element {
  const [tab, setTab] = useState<'orders' | 'support' | 'releases'>('orders')
  const [sum, setSum] = useState<MarketSummary | null>(null)
  const [products, setProducts] = useState<ProductRow[]>([])
  const refresh = useCallback(async () => {
    const [s, p] = await Promise.all([callBackend('market:summary'), callBackend('products:list')])
    if (s.ok) setSum(s.data)
    if (p.ok && p.data) setProducts(p.data)
  }, [])
  useEffect(() => {
    void refresh()
  }, [refresh])

  return (
    <div className="space-y-4" data-testid="marketplace">
      <div>
        <h2 className="text-lg font-semibold">Marketplace</h2>
        <p className="text-xs text-slate-400">Orders, payments you check yourself (bank transfer and others), refunds, deliveries, support and releases for your products. Optional. DDCC records what happened – it never takes, sends or refunds money, and stores no prices.</p>
      </div>
      {sum && (
        <div className="grid gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6" data-testid="market-summary">
          {[
            ['Products', sum.products],
            ['Customers', sum.customers],
            ['Waiting for payment', sum.orders.pending],
            ['Paid orders', sum.orders.paid],
            ['Refunded', sum.orders.refunded],
            ['Open support', sum.openTickets]
          ].map(([l, v]) => (
            <div key={String(l)} className="rounded-lg border border-slate-700 p-2">
              <div className="text-slate-400">{l}</div>
              <div className="text-lg font-semibold">{v}</div>
            </div>
          ))}
          {sum.revenue.length > 0 && (
            <div className="rounded-lg border border-slate-700 p-2 sm:col-span-3 lg:col-span-6">
              <span className="text-slate-400">Recorded income: </span>
              {sum.revenue.map((r) => `${r.currency} ${r.paid} paid${Number(r.refunded) ? `, ${r.refunded} refunded` : ''}`).join(' · ')}
            </div>
          )}
        </div>
      )}
      <div className="flex gap-1 border-b border-slate-700 text-xs">
        {(['orders', 'support', 'releases'] as const).map((t) => (
          <button key={t} className={`px-3 py-1 ${tab === t ? 'border-b-2 border-sky-500 text-white' : 'text-slate-400'}`} onClick={() => setTab(t)} data-testid={`market-tab-${t}`}>
            {t === 'orders' ? 'Orders & payments' : t === 'support' ? 'Support' : 'Releases & user guide'}
          </button>
        ))}
      </div>
      {!products.length && <p className="text-sm text-slate-400">Create a product under Products first.</p>}
      {products.length > 0 && tab === 'orders' && <Orders products={products} onChange={() => void refresh()} />}
      {products.length > 0 && tab === 'support' && <Support products={products} onChange={() => void refresh()} />}
      {products.length > 0 && tab === 'releases' && <Releases products={products} />}
    </div>
  )
}

function Orders(props: { products: ProductRow[]; onChange: () => void }): React.JSX.Element {
  const [rows, setRows] = useState<OrderRow[]>([])
  const [msg, setMsg] = useState<Msg>(null)
  const result = useResult(setMsg)
  const [form, setForm] = useState<{ productId: string; customerId: string; licenceType: LicenceType; devices: number; expiresOn: string; amount: string; currency: string; method: PaymentMethodKey; notes: string } | null>(null)
  const [detail, setDetail] = useState<ProductDetail | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [pay, setPay] = useState({ reference: '', evidencePath: '', issueLicence: true })
  const [refund, setRefund] = useState({ amount: '', reason: '', revokeLicence: true })
  const [pkgs, setPkgs] = useState<PackageRow[]>([])
  const [key, setKey] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await callBackend('market:orders', {})
    if (r.ok && r.data) setRows(r.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (form?.productId) void callBackend('products:detail', { id: form.productId }).then((r) => r.ok && setDetail(r.data))
  }, [form?.productId])
  const changed = async (): Promise<void> => {
    await load()
    props.onChange()
  }

  return (
    <div className="space-y-3 text-xs">
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-red-300'} data-testid="order-msg">{msg.text}</p>}
      {key && (
        <div className="rounded border border-emerald-700 p-2">
          <p className="text-emerald-300">Licence issued for the order – give this key to the customer:</p>
          <p className="break-all font-mono text-[10px]">{key}</p>
          <button className="btn-secondary mt-1 text-xs" onClick={() => void navigator.clipboard.writeText(key)}>Copy</button>
        </div>
      )}
      <button className="btn-primary text-xs" data-testid="order-new" onClick={() => setForm({ productId: props.products[0].id, customerId: '', licenceType: 'personal', devices: 1, expiresOn: '', amount: '', currency: 'LKR', method: 'bank-transfer', notes: '' })}>New order</button>
      {form && (
        <section className="space-y-2 rounded-lg border border-slate-700 p-3">
          <div className="flex flex-wrap gap-2">
            <select className={input} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value, customerId: '' })}>
              {props.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select className={input} value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} data-testid="order-customer">
              <option value="">Customer…</option>
              {detail?.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className={input} value={form.licenceType} onChange={(e) => setForm({ ...form, licenceType: e.target.value as LicenceType, devices: LICENCE_TYPES[e.target.value as LicenceType].devices })}>
              {(Object.keys(LICENCE_TYPES) as LicenceType[]).map((t) => <option key={t} value={t}>{LICENCE_TYPES[t].label}</option>)}
            </select>
            <label className="flex items-center gap-1">Devices <input type="number" min={1} className={`${input} w-16`} value={form.devices} onChange={(e) => setForm({ ...form, devices: Number(e.target.value) })} /></label>
            <label className="flex items-center gap-1">Expires <input type="date" className={input} value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            <select className={input} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMethodKey, amount: e.target.value === 'free' ? '0' : form.amount })}>
              {(Object.keys(PAYMENT_METHODS) as PaymentMethodKey[]).map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m]}</option>)}
            </select>
            <input className={`${input} w-28`} placeholder="Amount" value={form.amount} data-testid="order-amount" onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            <input className={`${input} w-20`} placeholder="LKR" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
            <input className={`${input} flex-1`} placeholder="Notes (optional)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <button className="btn-primary text-xs" data-testid="order-save" onClick={async () => {
              if (result(await callBackend('market:createOrder', form), 'Order created. Approve the payment when the money has arrived.')) {
                setForm(null)
                await changed()
              }
            }}>Create order</button>
            <button className="btn-secondary text-xs" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </section>
      )}

      <ul className="space-y-2">
        {rows.map((o) => (
          <li key={o.id} className="rounded-lg border border-slate-700 p-2" data-testid="order-row" data-status={o.status}>
            <div className="flex flex-wrap items-center gap-2">
              <button className="font-mono hover:underline" onClick={async () => {
                setOpen(open === o.id ? null : o.id)
                const p = await callBackend('products:packages', { id: o.productId })
                setPkgs(p.ok && p.data ? p.data : [])
              }}>{o.number}</button>
              <span>{o.customerName}</span>
              <span className="text-slate-400">{o.productName} · {LICENCE_TYPES[o.licenceType]?.label} · {o.currency} {o.amount} · {PAYMENT_METHODS[o.method]}</span>
              <span className={`ml-auto ${STATUS_CLS[o.status]}`}>{o.status}</span>
            </div>
            {open === o.id && (
              <div className="mt-2 space-y-2">
                {o.reference && <p className="text-slate-400">Reference: {o.reference}{o.hasEvidence ? ' · slip kept' : ''}{o.licenceId ? ` · licence ${o.licenceId}` : ''}</p>}
                {o.refundReason && <p className="text-slate-400">Refunded {o.currency} {o.refundAmount}: {o.refundReason}</p>}
                {o.status === 'pending' && (
                  <div className="space-y-1 rounded border border-slate-700 p-2">
                    <p className="font-semibold">Approve payment (only after you have seen the money arrive)</p>
                    <div className="flex flex-wrap gap-2">
                      <input className={input} placeholder="Bank reference" value={pay.reference} data-testid="order-reference" onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
                      <button className="btn-secondary text-xs" onClick={async () => {
                        const r = await callBackend('market:pickEvidence')
                        if (r.ok && r.data) setPay({ ...pay, evidencePath: r.data })
                      }}>{pay.evidencePath ? 'Slip chosen ✓' : 'Attach slip…'}</button>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={pay.issueLicence} onChange={(e) => setPay({ ...pay, issueLicence: e.target.checked })} />Issue the licence now</label>
                    </div>
                    <div className="flex gap-2">
                      <button className="btn-primary text-xs" data-testid="order-approve" onClick={async () => {
                        if (!window.confirm(`Confirm that ${o.currency} ${o.amount} from ${o.customerName} has arrived?`)) return
                        const r = await callBackend('market:approvePayment', { id: o.id, ...pay, evidencePath: pay.evidencePath || undefined, confirm: true })
                        if (result(r, 'Payment approved.')) {
                          if (r.ok && r.data.ok) setKey(r.data.licenceKey)
                          setPay({ reference: '', evidencePath: '', issueLicence: true })
                          await changed()
                        }
                      }}>Approve payment</button>
                      <button className="btn-secondary text-xs" onClick={async () => {
                        if (!window.confirm('Cancel this unpaid order?')) return
                        if (result(await callBackend('market:cancelOrder', { id: o.id, confirm: true }), 'Order cancelled.')) await changed()
                      }}>Cancel order</button>
                    </div>
                  </div>
                )}
                {o.status === 'paid' && (
                  <>
                    <div className="space-y-1 rounded border border-slate-700 p-2">
                      <p className="font-semibold">Deliver a package</p>
                      {!pkgs.length && <p className="text-slate-400">No package yet – make one under Products › Package.</p>}
                      {pkgs.map((p) => (
                        <div key={p.file} className="flex items-center gap-2">
                          <span className="font-mono">{p.file}</span>
                          <button className="btn-secondary text-xs" onClick={async () => {
                            const f = await callBackend('projects:pickFolder')
                            if (!f.ok || !f.data) return
                            if (result(await callBackend('market:deliver', { id: o.id, packageFile: p.file, destFolder: f.data }), 'Package copied with its checksum file.')) await changed()
                          }}>Copy to a folder…</button>
                        </div>
                      ))}
                      {o.deliveries.map((d) => <p key={d.id} className="text-slate-400">Delivered {new Date(d.createdAt).toLocaleString()}: {d.destination}</p>)}
                    </div>
                    <div className="space-y-1 rounded border border-slate-700 p-2">
                      <p className="font-semibold">Record a refund (you send the money yourself)</p>
                      <div className="flex flex-wrap gap-2">
                        <input className={`${input} w-28`} placeholder={o.amount} value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} />
                        <input className={`${input} flex-1`} placeholder="Reason" value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.target.value })} />
                        {o.licenceId && <label className="flex items-center gap-1"><input type="checkbox" checked={refund.revokeLicence} onChange={(e) => setRefund({ ...refund, revokeLicence: e.target.checked })} />Revoke the licence</label>}
                        <button className="btn-secondary text-xs" onClick={async () => {
                          if (!window.confirm(`Record a refund of ${o.currency} ${refund.amount || '?'} to ${o.customerName}?`)) return
                          if (result(await callBackend('market:refund', { id: o.id, ...refund, confirm: true }), 'Refund recorded.')) await changed()
                        }}>Record refund</button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Support(props: { products: ProductRow[]; onChange: () => void }): React.JSX.Element {
  const [rows, setRows] = useState<TicketRow[]>([])
  const [msg, setMsg] = useState<Msg>(null)
  const result = useResult(setMsg)
  const [form, setForm] = useState({ productId: props.products[0].id, subject: '', text: '' })
  const [reply, setReply] = useState<Record<string, string>>({})
  const load = useCallback(async () => {
    const r = await callBackend('market:tickets', {})
    if (r.ok && r.data) setRows(r.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const changed = async (): Promise<void> => {
    await load()
    props.onChange()
  }
  return (
    <div className="space-y-3 text-xs">
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-red-300'}>{msg.text}</p>}
      <section className="space-y-2 rounded-lg border border-slate-700 p-3">
        <p className="font-semibold">New support request (what the customer sent you)</p>
        <div className="flex gap-2">
          <select className={input} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
            {props.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input className={`${input} flex-1`} placeholder="Subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        </div>
        <textarea className={`${input} w-full`} rows={2} placeholder="The customer's message" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
        <button className="btn-primary text-xs" onClick={async () => {
          if (result(await callBackend('market:createTicket', form), 'Support request saved.')) {
            setForm({ ...form, subject: '', text: '' })
            await changed()
          }
        }}>Save request</button>
      </section>
      <ul className="space-y-2">
        {rows.map((t) => (
          <li key={t.id} className="rounded-lg border border-slate-700 p-2" data-testid="ticket-row">
            <div className="flex items-center gap-2">
              <span className="font-medium">{t.subject}</span>
              <span className="text-slate-400">{t.productName}{t.customerName ? ` · ${t.customerName}` : ''}</span>
              <span className={`ml-auto ${STATUS_CLS[t.status]}`}>{t.status}</span>
            </div>
            <ul className="mt-1 space-y-0.5">
              {t.messages.map((m, i) => <li key={i} className={m.from === 'you' ? 'text-sky-200' : 'text-slate-300'}>{m.from === 'you' ? 'You' : 'Customer'} ({new Date(m.at).toLocaleString()}): {m.text}</li>)}
            </ul>
            {t.status !== 'closed' && (
              <div className="mt-1 flex gap-2">
                <input className={`${input} flex-1`} placeholder="Your answer (send it to the customer yourself)" value={reply[t.id] ?? ''} onChange={(e) => setReply({ ...reply, [t.id]: e.target.value })} />
                <button className="btn-secondary text-xs" onClick={async () => {
                  if (result(await callBackend('market:ticketMessage', { id: t.id, from: 'you', text: reply[t.id] ?? '' }), 'Answer saved.')) {
                    setReply({ ...reply, [t.id]: '' })
                    await changed()
                  }
                }}>Save answer</button>
                <button className="btn-secondary text-xs" onClick={async () => {
                  if (result(await callBackend('market:ticketMessage', { id: t.id, status: 'closed' }), 'Closed.')) await changed()
                }}>Close</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Releases(props: { products: ProductRow[] }): React.JSX.Element {
  const [productId, setProductId] = useState(props.products[0].id)
  const [data, setData] = useState<{ releases: ReleaseRow[]; docs: string } | null>(null)
  const [docs, setDocs] = useState('')
  const [rel, setRel] = useState({ version: '', notes: '' })
  const [msg, setMsg] = useState<Msg>(null)
  const result = useResult(setMsg)
  const load = useCallback(async () => {
    const r = await callBackend('market:releases', { productId })
    if (r.ok && r.data) {
      setData(r.data)
      setDocs(r.data.docs)
    }
  }, [productId])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <div className="space-y-3 text-xs">
      <select className={input} value={productId} onChange={(e) => setProductId(e.target.value)}>
        {props.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-red-300'}>{msg.text}</p>}
      <section className="space-y-1">
        <p className="font-semibold">Releases (recorded automatically when a package is made)</p>
        <ul className="space-y-0.5">
          {data?.releases.map((r) => <li key={r.id}><span className="font-mono">{r.version}</span> <span className="text-slate-500">{new Date(r.createdAt).toLocaleDateString()}</span> {r.notes && <span className="text-slate-400">– {r.notes.slice(0, 200)}</span>}</li>)}
        </ul>
        <div className="flex gap-2">
          <input className={`${input} w-28`} placeholder="1.2.0" value={rel.version} onChange={(e) => setRel({ ...rel, version: e.target.value })} />
          <input className={`${input} flex-1`} placeholder="What changed" value={rel.notes} onChange={(e) => setRel({ ...rel, notes: e.target.value })} />
          <button className="btn-secondary text-xs" onClick={async () => {
            if (result(await callBackend('market:addRelease', { productId, ...rel }), 'Release recorded.')) {
              setRel({ version: '', notes: '' })
              await load()
            }
          }}>Record release</button>
        </div>
      </section>
      <section className="space-y-1">
        <p className="font-semibold">User guide (Markdown – shipped in every package as USER-GUIDE.md)</p>
        <textarea className={`${input} w-full font-mono`} rows={10} value={docs} onChange={(e) => setDocs(e.target.value)} />
        <button className="btn-primary text-xs" onClick={async () => {
          if (result(await callBackend('market:saveDocs', { productId, docs }), 'User guide saved.')) await load()
        }}>Save guide</button>
      </section>
    </div>
  )
}
