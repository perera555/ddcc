import { useEffect, useState } from 'react'
import type { SeoCheckRow, SeoItem } from '../../../shared/seo'
import type { WebsiteRow } from '../../../shared/websites'
import { callBackend } from '../lib/backend'

const BADGE: Record<SeoItem['status'], { text: string; cls: string }> = {
  pass: { text: '✓ OK', cls: 'text-emerald-300' },
  warn: { text: '! Improve', cls: 'text-amber-300' },
  fail: { text: '✗ Problem', cls: 'text-rose-300' },
  info: { text: 'i Optional', cls: 'text-slate-400' }
}
const GROUPS: SeoItem['group'][] = ['Search engines', 'Sharing previews', 'Page basics']

export function MarketingCheck(): React.JSX.Element {
  const [sites, setSites] = useState<WebsiteRow[]>([])
  const [siteId, setSiteId] = useState('')
  const [check, setCheck] = useState<SeoCheckRow | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    void callBackend('websites:list', { archived: false }).then((r) => {
      if (r.ok) {
        setSites(r.data)
        if (r.data[0]) setSiteId((v) => v || r.data[0].id)
      }
    })
  }, [])
  useEffect(() => {
    setCheck(null)
    if (siteId) void callBackend('seo:history', { websiteId: siteId }).then((r) => r.ok && setCheck(r.data[0] ?? null))
  }, [siteId])

  const run = async (): Promise<void> => {
    setBusy(true)
    setErr('')
    const r = await callBackend('seo:check', { websiteId: siteId })
    setBusy(false)
    if (!r.ok) setErr(r.error)
    else if (!r.data.ok) setErr(r.data.error)
    else setCheck(r.data.check)
  }

  const p = check?.preview
  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4 text-xs" data-testid="mcheck-panel">
      <div>
        <h3 className="text-sm font-semibold">Website marketing check</h3>
        <p className="text-slate-400">How search engines and social media see your home page: title, description, robots.txt, sitemap and the preview shown when someone shares your link. DDCC only reads the website (like a visitor) and never changes it. Only websites you added and confirmed in Websites can be checked.</p>
      </div>
      {sites.length === 0 ? (
        <p className="text-slate-500">Add a website in Web manager › Websites first.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1" value={siteId} onChange={(e) => setSiteId(e.target.value)} data-testid="mcheck-site">
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} – {s.url}
              </option>
            ))}
          </select>
          <button className="btn-primary text-xs" disabled={busy || !siteId} onClick={() => void run()} data-testid="mcheck-run">
            {busy ? 'Checking…' : 'Check now'}
          </button>
        </div>
      )}
      {err && <p className="text-rose-300">{err}</p>}
      {check && (
        <div className="space-y-3" data-testid="mcheck-result">
          <p className="text-slate-400">
            Checked {new Date(check.createdAt).toLocaleString()} ({check.url}):{' '}
            <span data-testid="mcheck-summary">
              {check.problems} problem(s), {check.warnings} to improve, {check.passed} OK
            </span>
          </p>
          {check.error && <p className="text-rose-300">{check.error}</p>}
          {p && (
            <div className="max-w-md rounded-md border border-slate-600 bg-slate-900" data-testid="mcheck-preview">
              <div className="border-b border-slate-700 px-3 py-1 text-[11px] text-slate-500">When someone shares your link, platforms show roughly:</div>
              <div className="flex h-24 items-center justify-center bg-slate-950 text-[11px] text-slate-500">{p.image ? (p.imageOk ? `Picture: ${p.image}` : `Picture not loading: ${p.image}`) : 'No picture (og:image not set)'}</div>
              <div className="px-3 py-2">
                <div className="text-[11px] uppercase text-slate-500">{p.siteName}</div>
                <div className="font-semibold">{p.title ?? '(no title)'}</div>
                <div className="text-slate-400">{p.description ?? '(no description)'}</div>
              </div>
            </div>
          )}
          {GROUPS.map((g) => {
            const list = check.items.filter((i) => i.group === g)
            if (!list.length) return null
            return (
              <div key={g}>
                <h4 className="mb-1 font-semibold">{g}</h4>
                <ul className="space-y-1">
                  {list.map((i) => (
                    <li key={i.key} className="rounded border border-slate-800 px-2 py-1" data-testid={`mcheck-item-${i.key}`} data-status={i.status}>
                      <span className={`mr-2 font-semibold ${BADGE[i.status].cls}`}>{BADGE[i.status].text}</span>
                      <span className="font-medium">{i.label}:</span> <span className="break-all text-slate-300">{i.detail}</span>
                      {i.fix && i.status !== 'pass' && <div className="text-slate-400">What to do: {i.fix}</div>}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
