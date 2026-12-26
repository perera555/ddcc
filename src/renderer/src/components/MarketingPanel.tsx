import { useCallback, useEffect, useState } from 'react'
import { TRAFFIC_DAYS, TRAFFIC_KINDS, type TrafficKind, type TrafficReport, type TrafficSourceRow } from '../../../shared/marketing'
import { callBackend } from '../lib/backend'
import { CampaignsPanel, PromotionAdmin } from './CampaignsPanel'
import { MarketingCheck } from './MarketingCheck'
import { MarketingReports } from './MarketingReports'
import { PostsPanel } from './PostsPanel'
import { SocialAccounts } from './SocialAccounts'

/**
 * The Marketing part (Phase 18). Step 1: visitor numbers (access log, Plausible, Matomo). Step 2: social media accounts.
 * Everything else is listed as planned and has no buttons, so nothing pretends to work.
 */
const PLANNED: string[] = [
  'Content help: captions, hashtags, emails, video scripts, launch and offer texts, several languages; video posting for TikTok and YouTube',
  'Products to promote: name, description, features, logo and screenshots from your projects and websites',
  'Graphics: posters, banners and social images from templates, made with local tools',
  'Product launch workflow: project \u2192 selling points \u2192 content \u2192 graphics \u2192 campaigns \u2192 approve \u2192 monitor'
]

const RULES: string[] = [
  'No money is spent, no advert launched and no budget raised without your approval, with the cost shown first.',
  'Nothing is published and no bulk message sent without administrator approval.',
  'Social media passwords are never asked for or stored: official sign-in only, keys and tokens stored encrypted.',
  'Only real figures from connected platforms or your own tracking are shown.',
  'Paid services, subscriptions and API limits are clearly marked. No promise of free boosting.'
]

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
const fmt = (n: number | null): string => (n === null ? '\u2013' : n.toLocaleString())

function AddSource(props: { onAdded: () => void; onCancel: () => void }): React.JSX.Element {
  const [kind, setKind] = useState<TrafficKind>('ACCESS_LOG')
  const [f, setF] = useState({ label: '', baseUrl: '', siteRef: '', token: '', logPath: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [google, setGoogle] = useState<Array<{ id: string; name: string }>>([])
  const [gAcc, setGAcc] = useState('')
  const isGoogle = kind === 'GA4' || kind === 'SEARCH_CONSOLE'
  useEffect(() => {
    if (!isGoogle) return
    void callBackend('social:accounts').then((r) => {
      if (!r.ok) return
      const g = r.data.filter((a) => a.platform === 'GOOGLE').map((a) => ({ id: a.id, name: a.accountName }))
      setGoogle(g)
      setGAcc((v) => v || g[0]?.id || '')
    })
  }, [isGoogle])
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const pick = async (): Promise<void> => {
    const r = await callBackend('traffic:pickLog')
    if (r.ok && r.data) setF({ ...f, logPath: r.data })
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    const r = await callBackend('traffic:add', kind === 'ACCESS_LOG' ? { kind, label: f.label, logPath: f.logPath } : isGoogle ? { kind, label: f.label, siteRef: f.siteRef, googleAccountId: gAcc } : { kind, label: f.label, baseUrl: f.baseUrl || (kind === 'PLAUSIBLE' ? 'https://plausible.io' : ''), siteRef: f.siteRef, token: f.token })
    setBusy(false)
    if (!r.ok) return setErr(r.error)
    if (!r.data.ok) return setErr(r.data.error)
    setF({ label: '', baseUrl: '', siteRef: '', token: '', logPath: '' })
    props.onAdded()
  }
  const k = TRAFFIC_KINDS.find((x) => x.key === kind)!
  return (
    <div className="space-y-2 rounded-md border border-slate-600 bg-slate-900/60 p-3" data-testid="traffic-add-form">
      <div className="flex flex-wrap items-center gap-2">
        <select className={input} value={kind} onChange={(e) => setKind(e.target.value as TrafficKind)} data-testid="traffic-kind">
          {TRAFFIC_KINDS.map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </select>
        <input className={input} placeholder="Name (optional)" value={f.label} onChange={set('label')} data-testid="traffic-label" />
      </div>
      <p className="text-xs text-slate-400">{k.needs}</p>
      {isGoogle ? (
        <div className="flex flex-wrap items-center gap-2">
          {google.length === 0 ? (
            <span className="text-xs text-amber-300">No Google account yet: connect one in Social media accounts › Google (Analytics & Search Console).</span>
          ) : (
            <select className={input} value={gAcc} onChange={(e) => setGAcc(e.target.value)} data-testid="traffic-google-account">
              {google.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          <input className={`${input} min-w-64`} placeholder={kind === 'GA4' ? 'GA4 property ID, e.g. 123456789' : 'https://example.com/ or sc-domain:example.com'} value={f.siteRef} onChange={set('siteRef')} data-testid="traffic-siteref" />
        </div>
      ) : kind === 'ACCESS_LOG' ? (
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${input} min-w-80 flex-1`} placeholder="C:\\path\\to\\access.log" value={f.logPath} onChange={set('logPath')} data-testid="traffic-logpath" />
          <button className="btn-secondary text-xs" onClick={() => void pick()}>
            Browse…
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${input} min-w-64`} placeholder={kind === 'PLAUSIBLE' ? 'https://plausible.io' : 'https://matomo.example.com'} value={f.baseUrl} onChange={set('baseUrl')} data-testid="traffic-baseurl" />
          <input className={input} placeholder={kind === 'PLAUSIBLE' ? 'Site domain, e.g. example.com' : 'Site ID, e.g. 1'} value={f.siteRef} onChange={set('siteRef')} data-testid="traffic-siteref" />
          <input className={`${input} min-w-64`} type="password" autoComplete="off" placeholder={kind === 'PLAUSIBLE' ? 'Stats API key' : 'Auth token'} value={f.token} onChange={set('token')} data-testid="traffic-token" />
        </div>
      )}
      <p className="text-[11px] text-slate-500">DDCC checks the source first and saves nothing if it does not answer with real data. Keys are stored encrypted on this computer and never shown again.</p>
      {err && <p className="text-xs text-rose-300" data-testid="traffic-add-error">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-primary text-xs" disabled={busy} onClick={() => void save()} data-testid="traffic-add-save">
          {busy ? 'Checking…' : 'Check and save'}
        </button>
        <button className="btn-secondary text-xs" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Report(props: { r: TrafficReport }): React.JSX.Element {
  const { r } = props
  const [table, setTable] = useState(false)
  const max = Math.max(1, ...r.series.map((d) => d.visitors ?? 0))
  return (
    <div className="space-y-3" data-testid="traffic-report">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-md border border-slate-700 bg-slate-900/60 p-3">
          <div className="text-xs text-slate-400">Visitors</div>
          <div className="text-2xl font-semibold" data-testid="traffic-total-visitors">{fmt(r.totals.visitors)}</div>
        </div>
        <div className="rounded-md border border-slate-700 bg-slate-900/60 p-3">
          <div className="text-xs text-slate-400">Page views</div>
          <div className="text-2xl font-semibold" data-testid="traffic-total-pageviews">{fmt(r.totals.pageviews)}</div>
        </div>
        <div className="rounded-md border border-slate-700 bg-slate-900/60 p-3 text-xs text-slate-400">
          {r.from} to {r.to}
          <br />
          Read {new Date(r.fetchedAt).toLocaleString()} from {r.label}
        </div>
      </div>
      <p className="text-xs text-slate-400">{r.visitorsMeaning}</p>
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold">Visitors per day</h4>
        <button className="text-xs text-sky-300 underline" onClick={() => setTable(!table)}>
          {table ? 'Show chart' : 'Show as table'}
        </button>
      </div>
      {table ? (
        <table className="w-full text-xs" data-testid="traffic-table">
          <thead className="text-slate-400">
            <tr>
              <th className="text-left">Day</th>
              <th className="text-right">Visitors</th>
              <th className="text-right">Page views</th>
            </tr>
          </thead>
          <tbody>
            {r.series.map((d) => (
              <tr key={d.date} className="border-t border-slate-800">
                <td>{d.date}</td>
                <td className="text-right">{fmt(d.visitors)}</td>
                <td className="text-right">{fmt(d.pageviews)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="flex h-32 items-end gap-0.5 border-b border-slate-700" data-testid="traffic-chart" role="img" aria-label={`Visitors per day from ${r.from} to ${r.to}`}>
          {r.series.map((d) => (
            <div key={d.date} className="group relative flex h-full flex-1 items-end">
              <div className="w-full rounded-t bg-sky-500 group-hover:bg-sky-300" style={{ height: `${d.visitors === null ? 0 : Math.max(d.visitors > 0 ? 2 : 0, (d.visitors / max) * 100)}%` }} />
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded bg-slate-950 px-2 py-1 text-[11px] whitespace-nowrap text-slate-200 shadow group-hover:block">
                {d.date}: {fmt(d.visitors)} visitors, {fmt(d.pageviews)} views
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {(
          [
            ['Top pages', r.topPages, 'traffic-top-pages'],
            ['Where visitors came from', r.referrers, 'traffic-referrers']
          ] as const
        ).map(([title, list, id]) => (
          <div key={id} className="rounded-md border border-slate-700 p-3" data-testid={id}>
            <h4 className="mb-1 text-sm font-semibold">{title}</h4>
            {list.length === 0 ? (
              <p className="text-xs text-slate-500">Nothing recorded in this period.</p>
            ) : (
              <ul className="space-y-0.5 text-xs">
                {list.map((x) => (
                  <li key={x.name} className="flex justify-between gap-2">
                    <span className="truncate">{x.name || '(none)'}</span>
                    <span className="text-slate-300">{x.count.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {r.notes.map((n) => (
        <p key={n} className="text-[11px] text-slate-500">
          {n}
        </p>
      ))}
    </div>
  )
}

function Traffic(): React.JSX.Element {
  const [sources, setSources] = useState<TrafficSourceRow[]>([])
  const [adding, setAdding] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [days, setDays] = useState<number>(30)
  const [report, setReport] = useState<TrafficReport | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    const r = await callBackend('traffic:sources')
    if (r.ok) {
      setSources(r.data)
      setSel((s) => (s && r.data.some((x) => x.id === s) ? s : (r.data[0]?.id ?? null)))
    }
  }, [])
  useEffect(() => void load(), [load])

  useEffect(() => {
    if (!sel) return setReport(null)
    let live = true
    setLoading(true)
    setMsg(null)
    void callBackend('traffic:report', { id: sel, days }).then((r) => {
      if (!live) return
      setLoading(false)
      if (!r.ok) return setMsg({ ok: false, text: r.error })
      if (!r.data.ok) {
        setReport(null)
        return setMsg({ ok: false, text: r.data.error })
      }
      setReport(r.data.report)
    })
    return () => {
      live = false
    }
  }, [sel, days])

  const test = async (id: string): Promise<void> => {
    const r = await callBackend('traffic:test', { id })
    setMsg(!r.ok ? { ok: false, text: r.error } : r.data.ok ? { ok: true, text: 'The source answered correctly.' } : { ok: false, text: r.data.error })
    void load()
  }
  const remove = async (s: TrafficSourceRow): Promise<void> => {
    if (!window.confirm(`Remove "${s.label}" from DDCC? The log file or analytics account itself is not touched.`)) return
    const r = await callBackend('traffic:remove', { id: s.id, confirm: true })
    setMsg(!r.ok ? { ok: false, text: r.error } : r.data.ok ? { ok: true, text: 'Removed.' } : { ok: false, text: r.data.error })
    void load()
  }

  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4" data-testid="traffic-panel">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Website visitors</h3>
        {!adding && (
          <button className="btn-secondary text-xs" onClick={() => setAdding(true)} data-testid="traffic-add">
            Add visitor source
          </button>
        )}
      </div>
      {adding && (
        <AddSource
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false)
            setMsg({ ok: true, text: 'Source checked and saved.' })
            void load()
          }}
        />
      )}
      {sources.length === 0 && !adding && (
        <p className="text-sm text-slate-400" data-testid="traffic-empty">
          No visitor source yet, so there are no numbers to show. Add your web server&apos;s access log, Plausible or Matomo.
        </p>
      )}
      {sources.length > 0 && (
        <table className="w-full text-xs" data-testid="traffic-sources">
          <tbody>
            {sources.map((s) => (
              <tr key={s.id} className={`border-t border-slate-700 ${sel === s.id ? 'bg-slate-700/40' : ''}`} data-testid={`traffic-source-${s.label}`}>
                <td className="py-1">
                  <button className="text-left font-medium text-sky-300 hover:underline" onClick={() => setSel(s.id)}>
                    {s.label}
                  </button>
                  <div className="text-slate-500">
                    {TRAFFIC_KINDS.find((k) => k.key === s.kind)?.label}
                    {s.siteRef ? ` · ${s.siteRef}` : ''}
                    {s.tokenHint ? ` · key ${s.tokenHint}` : ''}
                  </div>
                </td>
                <td className="text-slate-400">
                  {!s.usableHere ? <span className="text-amber-300">Key saved on another computer</span> : s.lastError ? <span className="text-rose-300">{s.lastError}</span> : s.lastCheckedAt ? `Checked ${new Date(s.lastCheckedAt).toLocaleString()}` : ''}
                </td>
                <td className="space-x-2 text-right whitespace-nowrap">
                  <button className="btn-secondary text-xs" onClick={() => void test(s.id)}>
                    Check
                  </button>
                  <button className="btn-secondary text-xs" onClick={() => void remove(s)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {msg && (
        <p className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`} data-testid="traffic-msg">
          {msg.text}
        </p>
      )}
      {sel && (
        <div className="space-y-3 border-t border-slate-700 pt-3">
          <div className="flex gap-1" data-testid="traffic-days">
            {TRAFFIC_DAYS.map((d) => (
              <button key={d} className={`rounded px-2 py-1 text-xs ${days === d ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-300'}`} onClick={() => setDays(d)}>
                Last {d} days
              </button>
            ))}
          </div>
          {loading && <p className="text-xs text-slate-400">Reading…</p>}
          {!loading && report && <Report r={report} />}
        </div>
      )}
    </div>
  )
}

export default function MarketingPanel() {
  return (
    <section className="w-full max-w-6xl space-y-4" data-testid="marketing-panel">
      <div className="rounded-lg border border-sky-800/60 bg-sky-950/30 p-4">
        <h2 className="text-lg font-semibold">Marketing &amp; promotion centre</h2>
        <p className="mt-1 text-sm text-sky-200" data-testid="marketing-status">
          Steps 1 to 5 are ready: visitor numbers, social media accounts, posts published only after your approval, campaigns, free promotion for customers you choose, paid boosts you approve and run yourself, reports with real numbers, the website marketing check, and Google Analytics / Search Console as visitor sources. Graphics, products to promote and the launch checklist are not built yet.
        </p>
      </div>
      <Traffic />
      <SocialAccounts />
      <PostsPanel />
      <CampaignsPanel />
      <PromotionAdmin />
      <MarketingReports />
      <MarketingCheck />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
          <h3 className="mb-2 text-sm font-semibold">Coming next (not built yet)</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-300">
            {PLANNED.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ol>
        </div>
        <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
          <h3 className="mb-2 text-sm font-semibold">Rules it follows (from your plan)</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">
            {RULES.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
