import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { UserRow } from '../../../shared/ipc'
import {
  ACCESS_DURATIONS,
  EVIDENCE_MAX_BYTES,
  type AccessDuration,
  PAYMENT_METHODS,
  localDay,
  periodEndFor,
  validatePayment,
  type PaymentErrors,
  type PaymentRow,
  type PaymentStatus,
  type RecordPaymentInput
} from '../../../shared/payments'
import type { PlanRow } from '../../../shared/plans'
import { callBackend } from '../lib/backend'
import Field from './Field'

type Filter = PaymentStatus | 'ALL'
const label = (s: string): string => (s.charAt(0) + s.slice(1).toLowerCase()).replace('_', ' ')
const money = (currency: string, amount: string): string =>
  `${currency} ${Number(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const STATUS_STYLE: Record<PaymentStatus, string> = {
  PENDING: 'bg-amber-500/20 text-amber-300',
  APPROVED: 'bg-emerald-500/20 text-emerald-300',
  REJECTED: 'bg-red-500/20 text-red-300',
  REFUNDED: 'bg-slate-500/30 text-slate-300'
}

type Dialog =
  | { kind: 'record' }
  | { kind: 'review'; payment: PaymentRow; decision: 'APPROVE' | 'REJECT' }
  | { kind: 'refund'; payment: PaymentRow }
  | { kind: 'image'; dataUrl: string }

export default function PaymentsPanel() {
  const [filter, setFilter] = useState<Filter>('PENDING')
  const [payments, setPayments] = useState<PaymentRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)

  const load = useCallback(async () => {
    const res = await callBackend('payments:list', { status: filter })
    if (res.ok) setPayments(res.data)
    else setError(res.error)
  }, [filter])
  useEffect(() => {
    void load()
  }, [load])

  async function evidence(p: PaymentRow): Promise<void> {
    const res = await callBackend('payments:evidence', { paymentId: p.id })
    if (!res.ok) return setError(res.error)
    if (!res.data.ok) return setError(res.data.error)
    if (res.data.kind === 'image') setDialog({ kind: 'image', dataUrl: res.data.dataUrl })
  }

  const done = (): void => {
    setDialog(null)
    void load()
  }

  return (
    <section className="w-full max-w-6xl" data-testid="payments-panel">
      <div className="mb-4 flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Payments</h2>
        <button className="btn-primary" onClick={() => setDialog({ kind: 'record' })}>
          Record payment
        </button>
      </div>
      <p className="mb-4 text-sm text-slate-400">
        Manual payments such as bank transfers. Nothing is charged automatically. Approving a payment sets the user to
        PAID and extends their access to the end of the paid period.
      </p>
      <div className="mb-3 flex gap-2">
        {(['PENDING', 'APPROVED', 'REJECTED', 'REFUNDED', 'ALL'] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-xs ${filter === f ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-300 hover:bg-slate-600'}`}
          >
            {label(f)}
          </button>
        ))}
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
              <th className="px-3 py-2">Amount</th>
              <th className="px-3 py-2">Plan / period</th>
              <th className="px-3 py-2">Method / reference</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {payments?.map((p) => (
              <tr key={p.id} className="border-t border-slate-700" data-testid={`payment-row-${p.reference ?? p.id}`}>
                <td className="px-3 py-2">
                  <div className="font-medium">{p.userName}</div>
                  <div className="text-xs text-slate-400">
                    {p.username} · recorded {new Date(p.createdAt).toLocaleDateString()}
                  </div>
                </td>
                <td className="px-3 py-2">
                  {money(p.currency, p.amount)}
                  {p.refundAmount && <div className="text-xs text-slate-400">refunded {money(p.currency, p.refundAmount)}</div>}
                </td>
                <td className="px-3 py-2">
                  {p.planName ?? '—'}
                  <div className="text-xs text-slate-400">
                    {p.periodStart} → {p.periodEnd}
                  </div>
                </td>
                <td className="px-3 py-2">
                  {label(p.method)}
                  <div className="text-xs text-slate-400">{p.reference ?? '—'}</div>
                </td>
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[p.status]}`}>{p.status}</span>
                  {p.reviewedBy && <div className="text-xs text-slate-400">by {p.reviewedBy}</div>}
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap justify-end gap-1">
                    {p.evidenceType && <Small onClick={() => void evidence(p)}>{p.evidenceType === 'pdf' ? 'Open slip (PDF)' : 'View slip'}</Small>}
                    {p.status === 'PENDING' && (
                      <>
                        <Small onClick={() => setDialog({ kind: 'review', payment: p, decision: 'APPROVE' })}>Approve</Small>
                        <Small onClick={() => setDialog({ kind: 'review', payment: p, decision: 'REJECT' })}>Reject</Small>
                      </>
                    )}
                    {p.status === 'APPROVED' && <Small onClick={() => setDialog({ kind: 'refund', payment: p })}>Record refund</Small>}
                  </div>
                </td>
              </tr>
            ))}
            {payments?.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                  No payments here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {dialog?.kind === 'record' && <RecordDialog onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === 'review' && <ReviewDialog payment={dialog.payment} decision={dialog.decision} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'refund' && <RefundDialog payment={dialog.payment} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'image' && (
        <Modal wide>
          <img src={dialog.dataUrl} alt="Payment evidence" className="mb-4 max-h-[70vh] w-full object-contain" />
          <div className="flex justify-end">
            <button className="btn-primary" onClick={() => setDialog(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}

function RecordDialog(props: { onClose: () => void; onSaved: () => void }) {
  const today = localDay(new Date())
  const [users, setUsers] = useState<UserRow[]>([])
  const [plans, setPlans] = useState<PlanRow[]>([])
  const [p, setP] = useState<RecordPaymentInput>({
    userId: '',
    planId: null,
    amount: '',
    currency: 'LKR',
    method: 'BANK_TRANSFER',
    reference: '',
    notes: '',
    periodStart: today,
    periodEnd: periodEndFor(today, 'MONTHLY'),
    evidence: null
  })
  /** How long the payment buys. 'CUSTOM' = the administrator typed the end date. */
  const [duration, setDuration] = useState<AccessDuration | 'CUSTOM'>('MONTHLY')
  const [fileName, setFileName] = useState('')
  const [errors, setErrors] = useState<PaymentErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void callBackend('users:list').then((r) => r.ok && setUsers(r.data.filter((u) => u.canManage)))
    void callBackend('plans:list').then((r) => r.ok && setPlans(r.data.filter((x) => x.isActive)))
  }, [])

  /** Choosing a user or plan pre-fills plan, amount, currency and the next period. The admin can change them. */
  function fill(userId: string, planId: string | null): void {
    const user = users.find((u) => u.id === userId)
    const plan = plans.find((x) => x.id === planId)
    let start = today
    if (user?.accessExpiresAt && new Date(user.accessExpiresAt) > new Date()) {
      const next = new Date(user.accessExpiresAt)
      next.setDate(next.getDate() + 1)
      start = localDay(next)
    }
    const planDuration = ACCESS_DURATIONS.find((x) => x.key === plan?.billingPeriod)?.key
    const next = plan ? (planDuration ?? 'CUSTOM') : duration
    setDuration(next)
    setP({
      ...p,
      userId,
      planId,
      amount: plan ? plan.price : p.amount,
      currency: plan ? plan.currency : p.currency,
      periodStart: start,
      periodEnd:
        next !== 'CUSTOM' ? periodEndFor(start, next) : plan ? periodEndFor(start, plan.billingPeriod) : p.periodEnd
    })
  }

  function chooseDuration(value: AccessDuration | 'CUSTOM'): void {
    setDuration(value)
    if (value !== 'CUSTOM') setP({ ...p, periodEnd: periodEndFor(p.periodStart, value) })
  }

  function changeStart(start: string): void {
    setP({ ...p, periodStart: start, periodEnd: duration !== 'CUSTOM' && start ? periodEndFor(start, duration) : p.periodEnd })
  }

  async function pickFile(file: File | undefined): Promise<void> {
    setErrors({ ...errors, evidence: undefined })
    if (!file) return setP({ ...p, evidence: null })
    if (file.size > EVIDENCE_MAX_BYTES) return setErrors({ ...errors, evidence: 'The file is larger than 10 MB.' })
    const bytes = new Uint8Array(await file.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    setFileName(file.name)
    setP({ ...p, evidence: { fileName: file.name, dataBase64: btoa(bin) } })
  }

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    const found = validatePayment(p)
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return
    setBusy(true)
    const res = await callBackend('payments:record', p)
    setBusy(false)
    if (!res.ok) return setFormError(res.error)
    if (!res.data.ok) {
      setErrors(res.data.fieldErrors ?? {})
      return setFormError(res.data.error)
    }
    props.onSaved()
  }

  const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm'
  return (
    <Modal wide>
      <form onSubmit={save} noValidate data-testid="record-payment">
        <h3 className="mb-4 text-lg font-semibold">Record payment</h3>
        <div className="grid grid-cols-2 gap-x-4">
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">User</label>
            <select className={input} value={p.userId} onChange={(e) => fill(e.target.value, p.planId)}>
              <option value="">Choose…</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} ({u.username})
                </option>
              ))}
            </select>
            {errors.userId && <p className="mt-1 text-xs text-red-400">{errors.userId}</p>}
          </div>
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">Plan</label>
            <select className={input} value={p.planId ?? ''} onChange={(e) => fill(p.userId, e.target.value || null)}>
              <option value="">No plan</option>
              {plans.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
          <Field label="Amount" type="text" autoComplete="off" value={p.amount} error={errors.amount} onChange={(v) => setP({ ...p, amount: v })} />
          <Field label="Currency" type="text" autoComplete="off" value={p.currency} error={errors.currency} onChange={(v) => setP({ ...p, currency: v.toUpperCase() })} />
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">Method</label>
            <select className={input} value={p.method} onChange={(e) => setP({ ...p, method: e.target.value as RecordPaymentInput['method'] })}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {label(m)}
                </option>
              ))}
            </select>
          </div>
          <Field label="Bank reference" type="text" autoComplete="off" value={p.reference} error={errors.reference} onChange={(v) => setP({ ...p, reference: v })} />
        </div>
        <div className="mb-3">
          <label className="mb-1 block text-sm text-slate-300">Access for</label>
          <div className="flex flex-wrap gap-2" data-testid="access-duration">
            {[...ACCESS_DURATIONS, { key: 'CUSTOM' as const, label: 'Custom dates' }].map((d) => (
              <button
                key={d.key}
                type="button"
                onClick={() => chooseDuration(d.key)}
                className={`rounded-md border px-3 py-1.5 text-sm ${duration === d.key ? 'border-sky-400 bg-sky-500/20 text-sky-200' : 'border-slate-600 text-slate-300 hover:bg-slate-700'}`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-4">
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">Access from</label>
            <input type="date" className={input} value={p.periodStart} onChange={(e) => changeStart(e.target.value)} />
          </div>
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">until (last day, inclusive)</label>
            <input
              type="date"
              className={input}
              value={p.periodEnd}
              onChange={(e) => {
                setDuration('CUSTOM')
                setP({ ...p, periodEnd: e.target.value })
              }}
            />
          </div>
        </div>
        {errors.period && <p className="mb-2 text-xs text-red-400">{errors.period}</p>}
        <div className="mb-3">
          <label className="mb-1 block text-sm text-slate-300">Bank slip (optional: PNG, JPG, WEBP or PDF, max 10 MB)</label>
          <input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf" onChange={(e) => void pickFile(e.target.files?.[0])} className="text-sm" />
          {fileName && <p className="mt-1 text-xs text-slate-400">{fileName}</p>}
          {errors.evidence && <p className="mt-1 text-xs text-red-400">{errors.evidence}</p>}
        </div>
        <Field label="Notes (optional)" type="text" autoComplete="off" value={p.notes} onChange={(v) => setP({ ...p, notes: v })} />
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
            {busy ? 'Saving…' : 'Record as pending'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function ReviewDialog(props: { payment: PaymentRow; decision: 'APPROVE' | 'REJECT'; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const p = props.payment
  const approve = props.decision === 'APPROVE'

  async function go(): Promise<void> {
    setBusy(true)
    const res = await callBackend('payments:review', { paymentId: p.id, decision: props.decision, note })
    setBusy(false)
    if (!res.ok) return setError(res.error)
    if (!res.data.ok) return setError(res.data.error)
    props.onDone()
  }

  return (
    <Modal>
      <h3 className="mb-3 text-lg font-semibold">{approve ? 'Approve payment' : 'Reject payment'}</h3>
      <p className="mb-2 text-sm text-slate-300">
        {money(p.currency, p.amount)} from {p.userName} ({p.username}), reference {p.reference ?? '—'}.
      </p>
      <p className="mb-4 text-xs text-slate-400">
        {approve
          ? `${p.username} becomes PAID${p.planName ? ` on ${p.planName}` : ''}, with access until at least ${p.periodEnd}. An existing later expiry date is kept.`
          : `The user's access does not change. They get a notification.`}
      </p>
      <Field label="Note (optional)" type="text" autoComplete="off" value={note} onChange={setNote} />
      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button className="btn-secondary" onClick={props.onClose} disabled={busy}>
          Cancel
        </button>
        <button className="btn-primary" onClick={() => void go()} disabled={busy}>
          {busy ? 'Saving…' : approve ? 'Approve' : 'Reject'}
        </button>
      </div>
    </Modal>
  )
}

function RefundDialog(props: { payment: PaymentRow; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(props.payment.amount)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function go(): Promise<void> {
    setBusy(true)
    const res = await callBackend('payments:refund', { paymentId: props.payment.id, amount, note })
    setBusy(false)
    if (!res.ok) return setError(res.error)
    if (!res.data.ok) return setError(res.data.error)
    props.onDone()
  }

  return (
    <Modal>
      <h3 className="mb-3 text-lg font-semibold">Record refund</h3>
      <p className="mb-4 text-xs text-slate-400">
        This records money you have already returned. It does not change the user's access: use the Users tab for that.
      </p>
      <Field label={`Amount refunded (${props.payment.currency})`} type="text" autoComplete="off" value={amount} onChange={setAmount} />
      <Field label="Note (optional)" type="text" autoComplete="off" value={note} onChange={setNote} />
      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button className="btn-secondary" onClick={props.onClose} disabled={busy}>
          Cancel
        </button>
        <button className="btn-primary" onClick={() => void go()} disabled={busy}>
          {busy ? 'Saving…' : 'Record refund'}
        </button>
      </div>
    </Modal>
  )
}

function Modal({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 flex items-center justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'} rounded-xl border border-slate-600 bg-slate-800 p-6`}>{children}</div>
    </div>
  )
}

function Small({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700">
      {children}
    </button>
  )
}
