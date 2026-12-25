import { useEffect, useRef, useState } from 'react'
import type { SetupPlan, SetupRun } from '../../../shared/runtimes'
import { callBackend } from '../lib/backend'

const PREF = 'ddcc.autoSetup'
export const autoSetupOn = (): boolean => localStorage.getItem(PREF) !== 'off'

/**
 * User request 2026-12-25: Setup comes first. When an administrator signs in, DDCC checks what this computer
 * already has. Everything needed present → straight on to the Web manager. Something missing → it is installed
 * automatically (only the programs DDCC needs, with the same winget commands as "One-click setup"; switch this
 * off below to be asked instead), then DDCC moves on to the Web manager.
 */
export function AutoSetup(props: { onReady: () => void; onNeedsSetup: () => void }): React.JSX.Element | null {
  const [phase, setPhase] = useState<'checking' | 'installing' | 'done' | 'failed' | 'manual' | 'ask' | 'hidden'>('checking')
  const [plan, setPlan] = useState<SetupPlan | null>(null)
  const [run, setRun] = useState<SetupRun | null>(null)
  const [auto, setAuto] = useState(autoSetupOn())
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  async function follow(): Promise<void> {
    for (;;) {
      const st = await callBackend('computerSetup:status')
      if (st.ok && st.data) {
        setRun(st.data)
        if (st.data.state === 'finished') {
          const failed = st.data.steps.some((s) => s.state === 'failed')
          setPhase(failed ? 'failed' : 'done')
          if (!failed) setTimeout(() => (setPhase('hidden'), props.onReady()), 2500)
          return
        }
      }
      await new Promise((r) => setTimeout(r, 1500))
    }
  }

  async function install(p: SetupPlan): Promise<void> {
    const keys = p.items.filter((i) => i.required).map((i) => i.key)
    if (!p.confirmToken || !keys.length) return
    setPhase('installing')
    const r = await callBackend('computerSetup:start', { confirmToken: p.confirmToken, keys, acceptLicence: true })
    if (!r.ok || !r.data.ok) {
      setError(!r.ok ? r.error : r.data.ok ? '' : r.data.error)
      setPhase('failed')
      return
    }
    setRun(r.data.run)
    await follow()
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      const st = await callBackend('computerSetup:status')
      if (st.ok && st.data?.state === 'running') {
        props.onNeedsSetup()
        setPhase('installing')
        setRun(st.data)
        return follow()
      }
      const r = await callBackend('computerSetup:plan')
      if (!r.ok) {
        setPhase('hidden')
        props.onReady()
        return
      }
      setPlan(r.data)
      // During DDCC's automated tests nothing is installed and nothing is switched.
      if (!r.data.autoAllowed) {
        setPhase('hidden')
        props.onReady()
        return
      }
      const needed = r.data.items.filter((i) => i.required)
      const manualNeeded = r.data.manual.length > 0
      if (!needed.length && !manualNeeded) {
        setPhase('hidden')
        props.onReady()
        return
      }
      props.onNeedsSetup()
      if (!needed.length) return setPhase('manual')
      if (autoSetupOn() && r.data.autoAllowed) return install(r.data)
      setPhase('ask')
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (phase === 'hidden' || phase === 'checking') return phase === 'checking' ? <p className="w-full max-w-6xl text-xs text-slate-400" data-testid="auto-setup" data-phase="checking">Checking what this computer already has…</p> : null
  const needed = plan?.items.filter((i) => i.required) ?? []
  return (
    <section className="w-full max-w-6xl space-y-2 rounded-lg border border-sky-700 bg-sky-950/30 p-4 text-sm" data-testid="auto-setup" data-phase={phase}>
      <h3 className="font-semibold">Step 1 – Setting up this computer</h3>
      {phase === 'ask' && (
        <>
          <p className="text-slate-300">Missing: {needed.map((i) => `${i.label} (${i.problem})`).join(', ')}.</p>
          <button className="btn-primary text-xs" onClick={() => plan && void install(plan)} data-testid="auto-setup-go">Set up now</button>
        </>
      )}
      {(phase === 'installing' || phase === 'done' || phase === 'failed') && (
        <>
          {phase === 'installing' && <p className="text-slate-300">Installing what DDCC needs, one program after another (Windows may ask for permission)…</p>}
          <ul className="space-y-0.5 text-xs">
            {run?.steps.map((s) => (
              <li key={s.key} className={s.state === 'succeeded' ? 'text-emerald-300' : s.state === 'failed' ? 'text-red-300' : s.state === 'running' ? 'text-sky-300' : 'text-slate-400'}>
                {s.label}: {s.state === 'waiting' ? 'waiting' : s.state === 'running' ? 'installing…' : s.state === 'succeeded' ? 'installed' : `failed – ${s.message}`}
              </li>
            ))}
          </ul>
          {phase === 'done' && <p className="text-emerald-300">This computer is ready. Going on to the Web manager…</p>}
          {phase === 'failed' && <p className="text-red-300">{error ?? run?.message ?? 'Something could not be installed.'} The System page below shows what to do; the Web manager works for everything that does not need it.</p>}
          {phase !== 'installing' && <button className="btn-secondary text-xs" onClick={() => (setPhase('hidden'), props.onReady())}>Go to the Web manager</button>}
        </>
      )}
      {phase === 'manual' && (
        <>
          <ul className="text-xs text-amber-300">{plan?.manual.map((m) => <li key={m.key}>{m.label}: {m.why}</li>)}</ul>
          <button className="btn-secondary text-xs" onClick={() => (setPhase('hidden'), props.onReady())}>Go to the Web manager</button>
        </>
      )}
      {needed.length > 0 && <p className="text-[11px] text-slate-500">Installed with Windows' own installer (winget) from the publishers' official packages: {needed.map((i) => i.packageId).join(', ')}. Automatic setup accepts their licence terms for you.</p>}
      <label className="flex items-center gap-1 text-xs text-slate-400">
        <input type="checkbox" checked={auto} onChange={(e) => {
          setAuto(e.target.checked)
          localStorage.setItem(PREF, e.target.checked ? 'on' : 'off')
        }} data-testid="auto-setup-toggle" />
        Install missing programs automatically when DDCC opens
      </label>
    </section>
  )
}
