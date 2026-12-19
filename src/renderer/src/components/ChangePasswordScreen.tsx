import { useState, type FormEvent } from 'react'
import type { CurrentUser } from '../../../shared/ipc'
import { callBackend } from '../lib/backend'
import Field from './Field'

/** Shown after an administrator reset: the user must choose a new password before anything else. */
export default function ChangePasswordScreen(props: { user: CurrentUser; onDone: () => void; onSignOut: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<{ current?: string; next?: string; confirm?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setFormError(null)
    if (next !== confirm) return setErrors({ confirm: 'The passwords do not match.' })
    setErrors({})
    setBusy(true)
    const res = await callBackend('auth:changePassword', { currentPassword: current, newPassword: next })
    setBusy(false)
    if (!res.ok) return setFormError(res.error)
    if (!res.data.ok) {
      const msg = res.data.fieldErrors?.password
      if (msg && /current/i.test(msg)) setErrors({ current: msg })
      else if (msg) setErrors({ next: msg })
      return setFormError(res.data.error)
    }
    props.onDone()
  }

  return (
    <div className="flex h-full items-center justify-center bg-slate-900 p-6 text-slate-100">
      <form
        onSubmit={submit}
        noValidate
        className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-800 p-8"
        data-testid="change-password"
      >
        <h1 className="mb-2 text-2xl font-bold">Choose a new password</h1>
        <p className="mb-5 text-sm text-slate-300">
          Hello {props.user.fullName}. Your password was reset by an administrator. Enter the temporary password you
          were given, then choose your own.
        </p>
        <Field label="Temporary password" type="password" autoComplete="current-password" value={current} error={errors.current} onChange={setCurrent} />
        <Field label="New password" type="password" autoComplete="new-password" value={next} error={errors.next} onChange={setNext} />
        <Field label="Confirm new password" type="password" autoComplete="new-password" value={confirm} error={errors.confirm} onChange={setConfirm} />
        <p className="mb-4 text-xs text-slate-400">At least 10 characters, mixing 3 of: lowercase, uppercase, numbers, symbols.</p>
        {formError && (
          <p className="mb-3 text-sm text-red-400" role="alert">
            {formError}
          </p>
        )}
        <div className="flex gap-3">
          <button type="button" className="btn-secondary" onClick={props.onSignOut} disabled={busy}>
            Sign out
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !current || !next}>
            {busy ? 'Saving…' : 'Save new password'}
          </button>
        </div>
      </form>
    </div>
  )
}
