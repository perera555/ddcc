import { useCallback, useEffect, useState } from 'react'
import { SOCIAL_MAX_PER_PLATFORM, SOCIAL_PLATFORMS, SOCIAL_REDIRECT_URI, type SocialAccountRow, type SocialAppRow, type SocialPlatform } from '../../../shared/social'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
type Msg = { ok: boolean; text: string } | null
type Platform = (typeof SOCIAL_PLATFORMS)[number]

function AppSettings(props: { p: Platform; app: SocialAppRow | undefined; onSaved: (m: Msg) => void }): React.JSX.Element {
  const [clientId, setClientId] = useState(props.app?.clientId ?? '')
  const [secret, setSecret] = useState('')
  const save = async (): Promise<void> => {
    const r = await callBackend('social:saveApp', { platform: props.p.key, clientId, clientSecret: secret || undefined })
    setSecret('')
    props.onSaved(!r.ok ? { ok: false, text: r.error } : r.data.ok ? { ok: true, text: `${props.p.label} app saved.` } : { ok: false, text: r.data.error })
  }
  return (
    <div className="space-y-1 rounded border border-slate-700 bg-slate-900/50 p-2 text-xs" data-testid={`social-app-${props.p.key}`}>
      <p className="text-slate-400">
        Browser sign-in needs your own free developer app at <span className="text-slate-200 select-all">{props.p.developerUrl}</span>. Register this address in it as the redirect / callback URL:{' '}
        <span className="font-mono text-slate-200 select-all">{SOCIAL_REDIRECT_URI}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <input className={input} placeholder="Client ID / App ID" value={clientId} onChange={(e) => setClientId(e.target.value)} data-testid={`social-clientid-${props.p.key}`} />
        <input className={input} type="password" autoComplete="off" placeholder={props.app?.hasSecret ? 'Client secret (saved – type to replace)' : 'Client secret (if the app has one)'} value={secret} onChange={(e) => setSecret(e.target.value)} data-testid={`social-secret-${props.p.key}`} />
        <button className="btn-secondary text-xs" onClick={() => void save()} data-testid={`social-saveapp-${props.p.key}`}>
          Save app
        </button>
      </div>
    </div>
  )
}

function PlatformCard(props: { p: Platform; accounts: SocialAccountRow[]; app: SocialAppRow | undefined; onChange: () => void }): React.JSX.Element {
  const { p, accounts } = props
  const [mode, setMode] = useState<'none' | 'token' | 'app'>('none')
  const [token, setToken] = useState('')
  const [extra, setExtra] = useState('')
  const [labelText, setLabelText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)
  const full = accounts.length >= SOCIAL_MAX_PER_PLATFORM
  const extraRef = 'extraRef' in p ? p.extraRef : undefined

  const addToken = async (): Promise<void> => {
    setBusy(true)
    const r = await callBackend('social:addToken', { platform: p.key, token, label: labelText || undefined, extraRef: extra || undefined })
    setBusy(false)
    setToken('')
    if (!r.ok) return setMsg({ ok: false, text: r.error })
    if (!r.data.ok) return setMsg({ ok: false, text: r.data.error })
    setMsg({ ok: true, text: `Connected ${r.data.account.accountName}.` })
    setMode('none')
    setLabelText('')
    props.onChange()
  }

  const signIn = async (): Promise<void> => {
    setBusy(true)
    setMsg({ ok: true, text: 'Your browser opened the sign-in page. Finish signing in there…' })
    const r = await callBackend('social:signIn', { platform: p.key, label: labelText || undefined })
    if (!r.ok || !r.data.ok) {
      setBusy(false)
      return setMsg({ ok: false, text: !r.ok ? r.error : r.data.ok ? '' : r.data.error })
    }
    const jobId = r.data.jobId
    for (let i = 0; i < 220; i++) {
      await new Promise((res) => setTimeout(res, 1500))
      const s = await callBackend('social:signInStatus', { jobId })
      if (!s.ok || !s.data) continue
      if (s.data.state === 'done') {
        setBusy(false)
        setMsg({ ok: true, text: `Connected ${s.data.account?.accountName ?? ''}.` })
        return props.onChange()
      }
      if (s.data.state === 'failed') {
        setBusy(false)
        return setMsg({ ok: false, text: s.data.error ?? 'Sign-in failed.' })
      }
    }
    setBusy(false)
  }

  const test = async (a: SocialAccountRow): Promise<void> => {
    const r = await callBackend('social:test', { id: a.id })
    setMsg(!r.ok ? { ok: false, text: r.error } : r.data.ok ? { ok: true, text: `${a.accountName} is connected.` } : { ok: false, text: r.data.error })
    props.onChange()
  }
  const remove = async (a: SocialAccountRow): Promise<void> => {
    if (!window.confirm(`Remove ${a.accountName} (${p.label}) from DDCC? Nothing changes on ${p.label}; you can also remove DDCC's access in your ${p.label} settings.`)) return
    const r = await callBackend('social:remove', { id: a.id, confirm: true })
    setMsg(!r.ok ? { ok: false, text: r.error } : r.data.ok ? { ok: true, text: 'Removed.' } : { ok: false, text: r.data.error })
    props.onChange()
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-900/40 p-3" data-testid={`social-platform-${p.key}`}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{p.label}</h4>
        <span className="text-xs text-slate-400" data-testid={`social-count-${p.key}`}>
          {accounts.length}/{SOCIAL_MAX_PER_PLATFORM}
        </span>
      </div>
      {p.paidOrLimited && <span className="inline-block rounded bg-amber-900/50 px-1.5 py-0.5 text-[10px] text-amber-200">Paid or limited API</span>}
      <p className="text-[11px] text-slate-400">{p.note}</p>
      {accounts.map((a) => (
        <div key={a.id} className="flex items-center justify-between gap-2 border-t border-slate-800 pt-1 text-xs" data-testid={`social-account-${a.accountName}`}>
          <div className="min-w-0">
            <div className="truncate font-medium">{a.accountName}</div>
            <div className="truncate text-slate-500">
              {a.method === 'signin' ? 'signed in' : 'token'} · {a.tokenHint}
              {a.expiresAt ? ` · expires ${new Date(a.expiresAt).toLocaleDateString()}` : ''}
              {!a.usableHere ? ' · saved on another computer' : a.lastError ? ` · ${a.lastError}` : ''}
            </div>
          </div>
          <div className="flex shrink-0 gap-1">
            <button className="btn-secondary text-[11px]" onClick={() => void test(a)}>
              Check
            </button>
            <button className="btn-secondary text-[11px]" onClick={() => void remove(a)}>
              Remove
            </button>
          </div>
        </div>
      ))}
      {full ? (
        <p className="text-[11px] text-slate-500">The most DDCC allows ({SOCIAL_MAX_PER_PLATFORM}) are connected.</p>
      ) : (
        <div className="flex flex-wrap gap-1">
          {p.signIn && (
            <button className="btn-primary text-[11px]" disabled={busy || !props.app} title={props.app ? '' : 'Save your developer app first'} onClick={() => void signIn()} data-testid={`social-signin-${p.key}`}>
              Sign in
            </button>
          )}
          <button className="btn-secondary text-[11px]" onClick={() => setMode(mode === 'token' ? 'none' : 'token')} data-testid={`social-token-${p.key}`}>
            Paste token
          </button>
          {p.signIn && (
            <button className="btn-secondary text-[11px]" onClick={() => setMode(mode === 'app' ? 'none' : 'app')} data-testid={`social-appbtn-${p.key}`}>
              Developer app{props.app ? ' ✓' : ''}
            </button>
          )}
        </div>
      )}
      {mode === 'app' && (
        <AppSettings
          p={p}
          app={props.app}
          onSaved={(m) => {
            setMsg(m)
            if (m?.ok) setMode('none')
            props.onChange()
          }}
        />
      )}
      {mode === 'token' && !full && (
        <div className="space-y-1 rounded border border-slate-700 bg-slate-900/50 p-2 text-xs" data-testid={`social-tokenform-${p.key}`}>
          <p className="text-slate-400">
            Create an access token with {p.label}&apos;s official developer tools (<span className="select-all text-slate-200">{p.developerUrl}</span>) and paste it here. Never paste your password.
          </p>
          <div className="flex flex-wrap gap-2">
            {extraRef && <input className={input} placeholder={extraRef} value={extra} onChange={(e) => setExtra(e.target.value)} data-testid={`social-extra-${p.key}`} />}
            <input className={`${input} min-w-56 flex-1`} type="password" autoComplete="off" placeholder="Access token" value={token} onChange={(e) => setToken(e.target.value)} data-testid={`social-tokeninput-${p.key}`} />
            <input className={input} placeholder="Name (optional)" value={labelText} onChange={(e) => setLabelText(e.target.value)} />
            <button className="btn-primary text-xs" disabled={busy} onClick={() => void addToken()} data-testid={`social-tokensave-${p.key}`}>
              {busy ? 'Checking…' : 'Check and save'}
            </button>
          </div>
        </div>
      )}
      {msg && (
        <p className={`text-[11px] ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`} data-testid={`social-msg-${p.key}`}>
          {msg.text}
        </p>
      )}
    </div>
  )
}

export function SocialAccounts(): React.JSX.Element {
  const [accounts, setAccounts] = useState<SocialAccountRow[]>([])
  const [apps, setApps] = useState<SocialAppRow[]>([])
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([callBackend('social:accounts'), callBackend('social:apps')])
    if (a.ok) setAccounts(a.data)
    if (b.ok) setApps(b.data)
  }, [])
  useEffect(() => void load(), [load])
  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4" data-testid="social-panel">
      <div>
        <h3 className="text-sm font-semibold">Social media accounts</h3>
        <p className="text-xs text-slate-400">
          Up to {SOCIAL_MAX_PER_PLATFORM} accounts per platform, connected with the platform&apos;s official sign-in or an official access token. DDCC never asks for your passwords; tokens are stored encrypted on this computer. Each account is checked with the platform before it is saved. Nothing is posted from here yet.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {SOCIAL_PLATFORMS.map((p) => (
          <PlatformCard key={p.key} p={p} accounts={accounts.filter((a) => a.platform === (p.key as SocialPlatform))} app={apps.find((x) => x.platform === p.key)} onChange={() => void load()} />
        ))}
      </div>
    </div>
  )
}
