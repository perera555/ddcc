import { useState, type FormEvent } from 'react'
import type { CurrentUser, LoginMode } from '../../../shared/ipc'
import { validateAccount, type AccountInput, type FieldErrors } from '../../../shared/validation'
import { callBackend } from '../lib/backend'
import Field from './Field'

type View = 'choose' | LoginMode | 'register' | 'registered'

export default function LoginScreen({ onSignedIn }: { onSignedIn: (u: CurrentUser) => void }) {
  const [view, setView] = useState<View>('choose')

  return (
    <div className="flex h-full items-center justify-center bg-slate-900 p-6 text-slate-100">
      <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-800 p-8 shadow-xl" data-testid="login-screen">
        <h1 className="mb-1 text-3xl font-bold">DDCC</h1>
        <p className="mb-6 text-sm text-slate-400">Dhanushka Digital Control Centre</p>

        {view === 'choose' && (
          <div className="flex flex-col gap-3">
            <button className="btn-primary py-3" onClick={() => setView('admin')}>
              ADMINISTRATOR LOGIN
            </button>
            <button className="btn-primary py-3" onClick={() => setView('user')}>
              USER LOGIN
            </button>
            <button className="btn-secondary py-3" onClick={() => setView('register')}>
              REGISTER NEW ACCOUNT
            </button>
          </div>
        )}

        {(view === 'admin' || view === 'user') && (
          <LoginForm key={view} mode={view} onBack={() => setView('choose')} onSignedIn={onSignedIn} />
        )}
        {view === 'register' && <RegisterForm onBack={() => setView('choose')} onDone={() => setView('registered')} />}
        {view === 'registered' && (
          <>
            <h2 className="mb-3 text-xl font-semibold">Registration received</h2>
            <p className="mb-6 text-sm text-slate-300">
              Your account is waiting for administrator approval. You can sign in with USER LOGIN once it is approved.
            </p>
            <button className="btn-secondary" onClick={() => setView('choose')}>
              Back
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function LoginForm(props: { mode: LoginMode; onBack: () => void; onSignedIn: (u: CurrentUser) => void }) {
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await callBackend('auth:login', { mode: props.mode, login, password })
    setBusy(false)
    setPassword('')
    if (!res.ok) return setError(res.error)
    if (!res.data.ok) return setError(res.data.error)
    props.onSignedIn(res.data.user)
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2 className="mb-4 text-xl font-semibold">{props.mode === 'admin' ? 'Administrator login' : 'User login'}</h2>
      <Field label="Username or email" type="text" autoComplete="username" value={login} onChange={setLogin} />
      <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={setPassword} />
      {error && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <button type="button" className="btn-secondary" onClick={props.onBack} disabled={busy}>
          Back
        </button>
        <button type="submit" className="btn-primary" disabled={busy || !login || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </div>
    </form>
  )
}

function RegisterForm(props: { onBack: () => void; onDone: () => void }) {
  const [form, setForm] = useState<AccountInput>({ fullName: '', email: '', username: '', password: '' })
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<FieldErrors & { confirm?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const found: FieldErrors & { confirm?: string } = validateAccount(form)
    if (confirm !== form.password) found.confirm = 'The passwords do not match.'
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return
    setBusy(true)
    const res = await callBackend('auth:register', form)
    setBusy(false)
    if (!res.ok) return setFormError(res.error)
    if (!res.data.ok) {
      setErrors(res.data.fieldErrors ?? {})
      return setFormError(res.data.error)
    }
    props.onDone()
  }

  const set = (key: keyof AccountInput) => (v: string) => setForm({ ...form, [key]: v })
  return (
    <form onSubmit={submit} noValidate>
      <h2 className="mb-4 text-xl font-semibold">Register new account</h2>
      <Field label="Full name" type="text" autoComplete="name" value={form.fullName} error={errors.fullName} onChange={set('fullName')} />
      <Field label="Email" type="email" autoComplete="email" value={form.email} error={errors.email} onChange={set('email')} />
      <Field label="Username" type="text" autoComplete="username" value={form.username} error={errors.username} onChange={set('username')} />
      <Field label="Password" type="password" autoComplete="new-password" value={form.password} error={errors.password} onChange={set('password')} />
      <Field label="Confirm password" type="password" autoComplete="new-password" value={confirm} error={errors.confirm} onChange={setConfirm} />
      <p className="mb-4 text-xs text-slate-400">New accounts are reviewed by the administrator before they can sign in.</p>
      {formError && (
        <p className="mb-3 text-sm text-red-400" role="alert">
          {formError}
        </p>
      )}
      <div className="flex gap-3">
        <button type="button" className="btn-secondary" onClick={props.onBack} disabled={busy}>
          Back
        </button>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Registering…' : 'Register'}
        </button>
      </div>
    </form>
  )
}
