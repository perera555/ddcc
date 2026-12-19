import { useState, type FormEvent } from 'react'
import { validateAccount, type AccountInput, type FieldErrors } from '../../../shared/validation'
import { callBackend } from '../lib/backend'
import Field from './Field'

const FIELDS: { key: keyof AccountInput; label: string; type: string; autoComplete: string }[] = [
  { key: 'fullName', label: 'Full name', type: 'text', autoComplete: 'name' },
  { key: 'email', label: 'Email', type: 'email', autoComplete: 'email' },
  { key: 'username', label: 'Username', type: 'text', autoComplete: 'username' },
  { key: 'password', label: 'Password', type: 'password', autoComplete: 'new-password' }
]

export default function SetupWizard({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<'welcome' | 'account' | 'done'>('welcome')
  const [form, setForm] = useState<AccountInput>({ fullName: '', email: '', username: '', password: '' })
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<FieldErrors & { confirm?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const found: FieldErrors & { confirm?: string } = validateAccount(form)
    if (confirm !== form.password) found.confirm = 'The passwords do not match.'
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return

    setSaving(true)
    const res = await callBackend('setup:createOwner', form)
    setSaving(false)
    if (!res.ok) return setFormError(res.error)
    if (!res.data.ok) {
      setErrors(res.data.fieldErrors ?? {})
      return setFormError(res.data.error)
    }
    setForm((f) => ({ ...f, password: '' }))
    setConfirm('')
    setStep('done')
  }

  return (
    <div className="flex h-full items-center justify-center bg-slate-900 p-6 text-slate-100">
      <div className="w-full max-w-lg rounded-xl border border-slate-700 bg-slate-800 p-8 shadow-xl" data-testid="setup-wizard">
        <p className="mb-1 text-xs font-semibold tracking-widest text-sky-400 uppercase">
          First-time setup Â· step {step === 'welcome' ? 1 : step === 'account' ? 2 : 3} of 3
        </p>

        {step === 'welcome' && (
          <>
            <h1 className="mb-4 text-2xl font-bold">Welcome to DDCC</h1>
            <ul className="mb-6 list-disc space-y-2 pl-5 text-sm text-slate-300">
              <li>DDCC runs on this computer. Your projects and data stay here.</li>
              <li>Its database is private to this computer and is not reachable from the internet.</li>
              <li>
                Next, you will create the <strong>Owner</strong> account: the main administrator. The Owner is never
                charged and never expires.
              </li>
            </ul>
            <button className="btn-primary" onClick={() => setStep('account')}>
              Create the Owner account
            </button>
          </>
        )}

        {step === 'account' && (
          <form onSubmit={submit} noValidate>
            <h1 className="mb-4 text-2xl font-bold">Create the Owner account</h1>
            {FIELDS.map((f) => (
              <Field
                key={f.key}
                label={f.label}
                type={f.type}
                autoComplete={f.autoComplete}
                value={form[f.key]}
                error={errors[f.key]}
                onChange={(v) => setForm({ ...form, [f.key]: v })}
              />
            ))}
            <Field
              label="Confirm password"
              type="password"
              autoComplete="new-password"
              value={confirm}
              error={errors.confirm}
              onChange={setConfirm}
            />
            <p className="mb-4 text-xs text-slate-400">
              At least 10 characters, mixing 3 of: lowercase, uppercase, numbers, symbols. There is no password
              recovery by email, so keep it safe.
            </p>
            {formError && <p className="mb-3 text-sm text-red-400" role="alert">{formError}</p>}
            <div className="flex gap-3">
              <button type="button" className="btn-secondary" onClick={() => setStep('welcome')} disabled={saving}>
                Back
              </button>
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? 'Creatingâ€¦' : 'Create account'}
              </button>
            </div>
          </form>
        )}

        {step === 'done' && (
          <>
            <h1 className="mb-4 text-2xl font-bold">Setup complete</h1>
            <p className="mb-6 text-sm text-slate-300">
              The Owner account <strong>{form.username}</strong> has been created.
            </p>
            <button className="btn-primary" onClick={onDone}>
              Continue
            </button>
          </>
        )}
      </div>
    </div>
  )
}
