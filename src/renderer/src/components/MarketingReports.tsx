import { useCallback, useEffect, useState } from 'react'
import { TRAFFIC_DAYS, type TrafficSourceRow } from '../../../shared/marketing'
import { METRIC_KEYS, type MarketingReport, type MetricTotals } from '../../../shared/marketing-reports'
import { platformInfo, SOCIAL_PLATFORMS, type SocialPlatform } from '../../../shared/social'
import { callBackend } from '../lib/backend'

const LABEL: Record<(typeof METRIC_KEYS)[number], string> = { views: 'Views / reach', likes: 'Likes', comments: 'Comments', shares: 'Shares', clicks: 'Clicks' }
const n = (v: number | null): string => (v === null ? '\u2013' : v.toLocaleString())
const pname = (k: string): string => (SOCIAL_PLATFORMS.some((p) => p.key === k) ? platformInfo(k as SocialPlatform).label : k)
const money = (list: Array<{ currency: string; amount: string }>): string => (list.length ? list.map((x) => `${x.amount} ${x.currency}`).join(' + ') : '\u2013')

function Tile(props: { label: string; value: string; testid?: string }): React.JSX.Element {
  return (
    <div className="rounded-md border border-slate-700 bg-slate-900/60 p-3">
      <div className="text-xs text-slate-400">{props.label}</div>
      <div className="text-xl font-semibold" data-testid={props.testid}>
        {props.value}
      </div>
    </div>
  )
}

const MetricCells = (props: { m: MetricTotals }): React.JSX.Element => (
  <>
    {METRIC_KEYS.map((k) => (
      <td key={k} className="text-right">
        {n(props.m[k])}
      </td>
    ))}
  </>
)

export function MarketingReports(): React.JSX.Element {
  const [days, setDays] = useState<number>(30)
  const [sources, setSources] = useState<TrafficSourceRow[]>([])
  const [sourceId, setSourceId] = useState('')
  const [r, setR] = useState<MarketingReport | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; list?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => void callBackend('traffic:sources').then((x) => x.ok && setSources(x.data)), [])
  const load = useCallback(async () => {
    const x = await callBackend('mreports:report', { days, sourceId: sourceId || undefined })
    if (!x.ok) return setMsg({ ok: false, text: x.error })
    if (!x.data.ok) return setMsg({ ok: false, text: x.data.error })
    setR(x.data.report)
  }, [days, sourceId])
  useEffect(() => void load(), [load])

  const refresh = async (): Promise<void> => {
    setBusy(true)
    setMsg({ ok: true, text: 'Asking each platform for the results…' })
    const x = await callBackend('mreports:refresh', { days })
    setBusy(false)
    if (!x.ok) setMsg({ ok: false, text: x.error })
    else if (!x.data.ok) setMsg({ ok: false, text: x.data.error })
    else setMsg({ ok: x.data.failed === 0, text: `Results read for ${x.data.updated} post(s)${x.data.failed ? `; ${x.data.failed} could not be read:` : '.'}`, list: x.data.errors })
    void load()
  }
  const exportCsv = async (): Promise<void> => {
    const x = await callBackend('mreports:export', { days })
    if (!x.ok) setMsg({ ok: false, text: x.error })
    else if (!x.data.ok) {
      if (!x.data.cancelled) setMsg({ ok: false, text: x.data.error })
    } else setMsg({ ok: true, text: `Saved ${x.data.rows} row(s) to ${x.data.path}` })
  }

  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4 text-xs" data-testid="mreports-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Reports</h3>
          <p className="text-slate-400">Only real numbers: what DDCC recorded, what the platforms reported when you last clicked Refresh, and your visitor source. Empty (–) means nobody reported it. Google Analytics and Search Console come in the next step.</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {TRAFFIC_DAYS.map((d) => (
          <button key={d} className={`rounded px-2 py-1 ${days === d ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-300'}`} onClick={() => setDays(d)}>
            Last {d} days
          </button>
        ))}
        <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1" value={sourceId} onChange={(e) => setSourceId(e.target.value)} data-testid="mreports-source">
          <option value="">Visitors: no source</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              Visitors from {s.label}
            </option>
          ))}
        </select>
        <button className="btn-primary text-xs" disabled={busy} onClick={() => void refresh()} data-testid="mreports-refresh">
          {busy ? 'Reading…' : 'Refresh results from platforms'}
        </button>
        <button className="btn-secondary text-xs" onClick={() => void exportCsv()} data-testid="mreports-export">
          Save post results (CSV)
        </button>
      </div>
      {msg && (
        <div className={msg.ok ? 'text-emerald-300' : 'text-amber-300'} data-testid="mreports-msg">
          {msg.text}
          {msg.list && msg.list.length > 0 && (
            <ul className="list-disc pl-5">
              {msg.list.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {r && (
        <div className="space-y-3" data-testid="mreports-report">
          <p className="text-slate-500">
            {r.from} to {r.to}. {r.oldestResults ? `Platform results read ${new Date(r.oldestResults).toLocaleString()} or later.` : r.totals.published ? 'Some published posts have no results yet: click Refresh.' : ''}
          </p>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label="Posts published" value={String(r.totals.published)} testid="mreports-published" />
            <Tile label="Failed" value={String(r.totals.failed)} />
            <Tile label="Posted by you" value={String(r.totals.byHand)} />
            <Tile label="Likes" value={n(r.totals.likes)} testid="mreports-likes" />
            <Tile label="Comments" value={n(r.totals.comments)} />
            <Tile label="Views / reach" value={n(r.totals.views)} />
          </div>
          {r.platforms.length > 0 && (
            <table className="w-full" data-testid="mreports-platforms">
              <thead className="text-slate-400">
                <tr>
                  <th className="text-left">Platform</th>
                  <th className="text-right">Published</th>
                  <th className="text-right">Failed</th>
                  <th className="text-right">With results</th>
                  {METRIC_KEYS.map((k) => (
                    <th key={k} className="text-right">
                      {LABEL[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.platforms.map((p) => (
                  <tr key={p.platform} className="border-t border-slate-800">
                    <td>{pname(p.platform)}</td>
                    <td className="text-right">{p.published}</td>
                    <td className="text-right">{p.failed}</td>
                    <td className="text-right">{p.withResults}</td>
                    <MetricCells m={p} />
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {r.campaigns.length > 0 && (
            <table className="w-full" data-testid="mreports-campaigns">
              <thead className="text-slate-400">
                <tr>
                  <th className="text-left">Campaign</th>
                  <th className="text-left">Status</th>
                  <th className="text-right">Published</th>
                  <th className="text-right">Planned budget</th>
                  <th className="text-right">Spent (recorded)</th>
                  {METRIC_KEYS.map((k) => (
                    <th key={k} className="text-right">
                      {LABEL[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.campaigns.map((c) => (
                  <tr key={c.id} className="border-t border-slate-800">
                    <td>{c.name}</td>
                    <td>{c.status}</td>
                    <td className="text-right">{c.published}</td>
                    <td className="text-right">{c.budgetPlanned ? `${c.budgetPlanned} ${c.currency}` : '\u2013'}</td>
                    <td className="text-right">{money(c.spent)}</td>
                    <MetricCells m={c} />
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-md border border-slate-700 p-3">
              <h4 className="mb-1 font-semibold">Paid boosts</h4>
              <p>
                Spent (recorded, finished in period): <span data-testid="mreports-spent">{money(r.boosts.spent)}</span>
              </p>
              <p className="text-slate-400">Approved, not finished yet: {money(r.boosts.approvedNotFinished)}</p>
            </div>
            <div className="rounded-md border border-slate-700 p-3">
              <h4 className="mb-1 font-semibold">Free promotion</h4>
              <p>{r.promotion.activeGrants} customer(s) with free promotion</p>
              <p className="text-slate-400" data-testid="mreports-promo">
                Requests: {r.promotion.requests.pending} waiting, {r.promotion.requests.approved} approved, {r.promotion.requests.rejected} rejected
              </p>
            </div>
            <div className="rounded-md border border-slate-700 p-3" data-testid="mreports-visitors">
              <h4 className="mb-1 font-semibold">Website visitors</h4>
              {!r.visitors ? (
                <p className="text-slate-500">Choose a visitor source above.</p>
              ) : r.visitors.error ? (
                <p className="text-amber-300">{r.visitors.error}</p>
              ) : (
                <>
                  <p>
                    {n(r.visitors.total)} visitors, {n(r.visitors.pageviews)} page views ({r.visitors.source})
                  </p>
                  <p className="text-slate-400">From social media: {r.visitors.fromSocial.length ? r.visitors.fromSocial.map((x) => `${x.name} ${x.count}`).join(', ') : 'none recorded'}</p>
                  <p className="text-[11px] text-slate-500">{r.visitors.meaning}</p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
