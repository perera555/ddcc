import { useEffect, useState } from 'react'
import { BUILD_TARGETS, type BuildFit, type ProjectBuildPlan } from '../../../shared/build'
import { callBackend } from '../lib/backend'

const FIT: Record<BuildFit, { text: string; cls: string }> = {
  ready: { text: 'Can build here', cls: 'border-emerald-700 bg-emerald-950/40 text-emerald-200' },
  setup: { text: 'Needs setup first', cls: 'border-sky-700 bg-sky-950/30 text-sky-200' },
  changes: { text: 'App needs changes', cls: 'border-amber-700 bg-amber-950/30 text-amber-200' },
  elsewhere: { text: 'Needs another computer', cls: 'border-violet-700 bg-violet-950/30 text-violet-200' },
  no: { text: 'Not for this app', cls: 'border-slate-700 bg-slate-900/40 text-slate-500' }
}
const TOOL_LABEL: Record<keyof ProjectBuildPlan['tools'], string> = { node: 'Node.js', java: 'Java JDK', androidSdk: 'Android SDK', rust: 'Rust', flutter: 'Flutter', wix: 'WiX Toolset' }

/** Phase 10: what each app can be packaged as on this computer, and what is missing (read-only). */
export function BuildSection(props: { projectId: string }) {
  const [plan, setPlan] = useState<ProjectBuildPlan | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => {
    void callBackend('build:plan', { projectId: props.projectId }).then((r) => r.ok && setPlan(r.data))
  }, [props.projectId])
  if (!plan) return null
  return (
    <section className="rounded-lg border border-slate-700 bg-slate-900/40 p-4 text-xs" data-testid="build-section">
      <h4 className="mb-1 text-sm font-semibold">Build centre</h4>
      <p className="mb-2 text-slate-400">
        What each app can be packaged as on this computer – checked before anything is built (nothing is run here). Apple packages (macOS, iOS) need a Mac; store and installer signing needs your own certificates or keys.
      </p>
      <p className="mb-3 text-slate-400" data-testid="build-tools">
        Tools on this computer:{' '}
        {(Object.keys(TOOL_LABEL) as Array<keyof ProjectBuildPlan['tools']>).map((k, i) => (
          <span key={k}>
            {i > 0 && ' · '}
            <span className={plan.tools[k] ? 'text-emerald-300' : 'text-slate-500'}>
              {plan.tools[k] ? '✓' : '–'} {TOOL_LABEL[k]}
            </span>
          </span>
        ))}
      </p>
      <div className="space-y-3">
        {plan.apps.map((a) => (
          <div key={a.appId} className="rounded-md border border-slate-700/70 bg-slate-950/40 p-3" data-testid="build-app" data-app={a.name}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-semibold text-slate-100">{a.name}</span>
              <span className="text-slate-400">{a.stack.join(' · ') || 'not recognised'}</span>
              {!a.scriptsApproved && <span className="text-amber-300">scripts not approved yet</span>}
            </div>
            {(['Web', 'Windows', 'macOS', 'Android', 'iOS'] as const).map((g) => (
              <div key={g} className="mt-2 flex flex-wrap items-center gap-2">
                <span className="w-16 text-slate-400">{g}</span>
                {BUILD_TARGETS.filter((t) => t.group === g).map((t) => {
                  const f = a.targets.find((x) => x.key === t.key)!
                  const id = `${a.appId}:${t.key}`
                  return (
                    <button key={t.key} className={`rounded-md border px-2 py-1 text-left ${FIT[f.fit].cls} ${open === id ? 'ring-2 ring-sky-500' : ''}`} onClick={() => setOpen(open === id ? null : id)} data-testid="build-target" data-target={t.key} data-fit={f.fit}>
                      <span className="block font-medium">{t.label}</span>
                      <span className="block text-[11px] opacity-80">{FIT[f.fit].text}</span>
                    </button>
                  )
                })}
              </div>
            ))}
            {a.targets
              .filter((t) => open === `${a.appId}:${t.key}`)
              .map((t) => (
                <div key={t.key} className="mt-2 rounded-md border border-slate-600 bg-slate-900/70 p-2" data-testid="build-detail">
                  <p>
                    <span className="text-slate-400">How: </span>
                    {t.how}
                  </p>
                  {t.needs.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-slate-300">
                      {t.needs.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
          </div>
        ))}
      </div>
    </section>
  )
}
