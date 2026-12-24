import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ProjectRow } from '../../../shared/projects'
import { SEVERITIES, type FindingRow } from '../../../shared/security'
import {
  HOSTING_OPTIONS,
  normaliseSiteUrl,
  SITE_ENVIRONMENTS,
  suggestSiteName,
  REACH_TEXT,
  type PublishedSite,
  type SiteEnvironmentKey,
  type SiteStatus,
  type WebsiteHistoryRow,
  type WebsiteInput,
  type WebsiteRow
} from '../../../shared/websites'
import { intervalLabel, type AlertCentre } from '../../../shared/alerts'
import { PROTECTION_MODES, type ProtectionModeKey, type RepairPlan } from '../../../shared/websites'
import { HOSTING_PROVIDERS, type HostingConnectionRow, type HostingProviderKey, type HostingResource } from '../../../shared/hosting'
import { DEPLOY_TARGETS } from '../../../shared/deploy'
import { callBackend } from '../lib/backend'
import { FindingsTable, SeverityBadge, SeverityCounts } from './FindingsTable'

const STATUS: Record<SiteStatus, { icon: string; word: string; cls: string }> = {
  up: { icon: '●', word: 'Up', cls: 'text-emerald-300' },
  warning: { icon: '▲', word: 'Warning', cls: 'text-amber-300' },
  down: { icon: '✕', word: 'Down', cls: 'text-red-300' }
}

function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString()
}

function StatusLine({ s }: { s: WebsiteRow }) {
  const c = s.lastCheck
  if (!c) return <span className="text-slate-400">○ Not checked yet</span>
  const st = STATUS[c.site.status]
  return (
    <span className={st.cls} data-testid="website-status" title={c.site.error ?? c.site.finalUrl ?? ''}>
      {st.icon} {st.word}
      <span className="text-slate-400">
        {c.site.statusCode ? ` · ${c.site.statusCode}` : ''}
        {c.site.responseMs !== null ? ` · ${c.site.responseMs} ms` : ''} · checked {ago(c.at)}
      </span>
    </span>
  )
}

const REACH_CLS = { public: 'border-emerald-500/60 text-emerald-200', local: 'border-slate-500 text-slate-300', unreachable: 'border-red-500/60 text-red-200', unchecked: 'border-slate-600 text-slate-400' } as const
const REACH_ICON = { public: '●', local: '⌂', unreachable: '✕', unchecked: '○' } as const
const targetLabel = (k: string): string => DEPLOY_TARGETS.find((t) => t.key === k)?.label.replace(' (existing project)', '') ?? k
const DEPLOY_WORD: Record<string, string> = { ready: 'live', error: 'failed', canceled: 'canceled', timeout: 'no result in time', unknown: 'not followed' }

/** Honest online status: public only after a real check reached the public address; local addresses never. */
function ReachBadge({ s }: { s: WebsiteRow }) {
  return (
    <span className={`rounded border px-1.5 py-0.5 ${REACH_CLS[s.reach.state]}`} title={s.reach.why} data-testid="website-reach" data-state={s.reach.state}>
      {REACH_ICON[s.reach.state]} {REACH_TEXT[s.reach.state]}
    </span>
  )
}

/** The latest deployment DDCC made for the linked project (real records only). */
function LastDeploy({ s }: { s: WebsiteRow }) {
  const d = s.deployments[0]
  if (!d) return null
  return (
    <div className="text-slate-300" data-testid="website-deployed">
      Published from DDCC: {targetLabel(d.target)} ·{' '}
      <span className={d.state === 'ready' ? 'text-emerald-300' : d.state === 'error' ? 'text-red-300' : 'text-amber-300'}>{DEPLOY_WORD[d.state] ?? 'in progress'}</span>
      {d.production ? '' : ' (preview)'} · {ago(d.at)}
      {d.state === 'ready' && d.production && !d.sameDomain && s.reach.state !== 'public' && <span className="text-slate-500"> – this address is not confirmed online yet</span>}
    </div>
  )
}

const ENV_CLS: Record<SiteEnvironmentKey, string> = {
  PRODUCTION: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200',
  STAGING: 'border-amber-500/50 bg-amber-500/10 text-amber-200',
  DEVELOPMENT: 'border-sky-500/50 bg-sky-500/10 text-sky-200',
  OTHER: 'border-slate-500/50 bg-slate-500/10 text-slate-300'
}
const envLabel = (k: SiteEnvironmentKey): string => SITE_ENVIRONMENTS.find((e) => e.key === k)!.label
const serious = (s: WebsiteRow): number =>
  (s.projectFindings ? s.projectFindings.counts.CRITICAL + s.projectFindings.counts.HIGH : 0) + (s.lastCheck ? s.lastCheck.counts.CRITICAL + s.lastCheck.counts.HIGH : 0)

/** Websites dashboard: every managed site as a card, with real data only. */
export default function WebsitesPanel({ onOpenSecurity }: { onOpenSecurity: () => void }) {
  const [sites, setSites] = useState<WebsiteRow[]>([])
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [search, setSearch] = useState('')
  const [env, setEnv] = useState<'' | SiteEnvironmentKey>('')
  const [sort, setSort] = useState<'name' | 'newest' | 'issues'>('name')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [showArchived, setShowArchived] = useState(false)
  const [dialog, setDialog] = useState<{ site: WebsiteRow | null; prefill?: { url: string; projectId: string } } | null>(null)
  const [accounts, setAccounts] = useState(false)
  const [details, setDetails] = useState<{ id: string; findings: FindingRow[] | null } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [auto, setAuto] = useState<AlertCentre | null>(null)
  const [published, setPublished] = useState<PublishedSite[]>([])
  const load = useCallback(async () => {
    const [s, p, a, pub] = await Promise.all([callBackend('websites:list', { archived: showArchived }), callBackend('projects:list'), callBackend('alerts:centre'), callBackend('websites:published')])
    if (pub.ok) setPublished(pub.data)
    if (s.ok) setSites(s.data)
    if (p.ok) setProjects(p.data)
    if (a.ok) setAuto(a.data)
  }, [showArchived])
  useEffect(() => {
    void load()
  }, [load])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = sites.filter(
      (s) => (!env || s.environment === env) && (!q || [s.name, s.domain, s.hosting ?? '', s.projectName ?? ''].some((v) => v.toLowerCase().includes(q)))
    )
    return list.sort((a, b) =>
      sort === 'newest' ? b.createdAt.localeCompare(a.createdAt) : sort === 'issues' ? serious(b) - serious(a) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name)
    )
  }, [sites, search, env, sort])

  const active = sites.filter((s) => !s.archived)
  const tiles = [
    { key: 'sites', label: 'Websites', value: active.length },
    { key: 'production', label: 'Production', value: active.filter((s) => s.environment === 'PRODUCTION').length },
    { key: 'public', label: 'Publicly online (checked)', value: active.filter((s) => s.reach.state === 'public').length },
    { key: 'up', label: 'Up at last check', value: active.filter((s) => s.lastCheck && s.lastCheck.site.status !== 'down').length },
    { key: 'down', label: 'Down at last check', value: active.filter((s) => s.lastCheck?.site.status === 'down').length },
    {
      key: 'expiring',
      label: 'SSL or domain problem / ≤ 30 days',
      value: active.filter((s) => {
        const c = s.lastCheck?.site
        return !!c && ((c.ssl && (!c.ssl.valid || (c.ssl.daysLeft ?? 99) <= 30)) || (c.domain?.daysLeft ?? 99) <= 30)
      }).length
    },
    { key: 'linked', label: 'Linked to a project', value: active.filter((s) => s.projectId).length },
    { key: 'issues', label: 'Critical / high (sites + projects)', value: active.reduce((n, s) => n + serious(s), 0) }
  ]

  const check = async (s: WebsiteRow): Promise<void> => {
    setBusy(s.id)
    setMessage(null)
    const r = await callBackend('websites:check', { id: s.id })
    setBusy(null)
    if (!r.ok) setMessage(r.error)
    else if (!r.data.ok) setMessage(r.data.error)
    else {
      const c = r.data.website.lastCheck!
      setMessage(`${s.name}: ${STATUS[c.site.status].word}${c.site.statusCode ? ` (${c.site.statusCode})` : ''}${c.site.responseMs !== null ? `, ${c.site.responseMs} ms` : ''}. ${c.newCount} new, ${c.resolvedCount} fixed since the last check.`)
    }
    void load()
  }
  const checkAll = async (): Promise<void> => {
    setBusy('all')
    setMessage('Checking all websites…')
    const r = await callBackend('websites:checkAll')
    setBusy(null)
    setMessage(r.ok ? `Checked ${r.data.checked}: ${r.data.up} up, ${r.data.warning} with a warning, ${r.data.down} down.${r.data.errors.length ? ' ' + r.data.errors.join(' ') : ''}` : r.error)
    void load()
  }
  const openDetails = async (s: WebsiteRow): Promise<void> => {
    setDetails({ id: s.id, findings: null })
    if (!s.lastCheck) return
    const r = await callBackend('security:findings', { scanId: s.lastCheck.scanId })
    setDetails({ id: s.id, findings: r.ok ? r.data : [] })
  }

  const archive = async (s: WebsiteRow): Promise<void> => {
    const r = await callBackend('websites:archive', { id: s.id, archived: !s.archived })
    setMessage(!r.ok ? r.error : r.data.ok ? (s.archived ? `${s.name} restored.` : `${s.name} archived. Nothing was deleted; tick "Show archived" to see it.`) : r.data.error)
    void load()
  }
  const setMode = async (s: WebsiteRow, mode: ProtectionModeKey): Promise<void> => {
    const r = await callBackend('websites:setMode', { id: s.id, mode })
    const m = PROTECTION_MODES.find((x) => x.key === mode)!
    setMessage(!r.ok ? r.error : r.data.ok ? `${s.name}: ${m.label} mode. ${m.detail}` : r.data.error)
    void load()
  }
  const open = async (s: WebsiteRow): Promise<void> => {
    const r = await callBackend('websites:open', { id: s.id })
    if (!r.ok || !r.data.ok) setMessage(r.ok ? (r.data as { error: string }).error : r.error)
  }

  return (
    <section className="w-full max-w-6xl space-y-5" data-testid="websites-panel">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Websites</h2>
        {active.length > 0 && (
          <button className="btn-secondary text-sm" disabled={busy !== null} onClick={() => void checkAll()} data-testid="website-check-all">
            {busy === 'all' ? 'Checking…' : 'Check all now'}
          </button>
        )}
        <button className="btn-secondary text-sm" onClick={() => setAccounts(true)} data-testid="hosting-open">
          Hosting accounts
        </button>
        <button className="btn-primary text-sm" onClick={() => setDialog({ site: null })} data-testid="website-add">
          Add website
        </button>
      </div>
      <p className="text-xs text-slate-400">
        The sites you manage and protect. Only add sites you own or have permission to test. "Check now" visits the site like a browser: is it up, how fast
        it answers, does http:// move to https://, which security headers it sends, the SSL certificate, DNS records (with change detection) and the
        domain's expiry from the public registry (no attack tests, nothing is changed).
      </p>
      {auto && (
        <p className="text-sm text-slate-300" data-testid="website-auto-status">
          Automatic checks: <b>{intervalLabel(auto.settings.websiteInterval)}</b>
          {auto.settings.websiteInterval > 0 && auto.scheduler.nextWebsiteRunAt && <> · next around {new Date(auto.scheduler.nextWebsiteRunAt).toLocaleTimeString()}</>}
          {auto.unread > 0 && <span className="ml-2 text-amber-300">· {auto.unread} unread alert(s)</span>}
          <span className="ml-2 text-xs text-slate-400">(change in Security › Alerts &amp; schedules)</span>
        </p>
      )}
      {message && (
        <p className="text-sm text-slate-300" role="status" data-testid="websites-message">
          {message}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8" data-testid="website-tiles">
        {tiles.map((t) => (
          <div key={t.key} className="rounded-lg border border-slate-700 bg-slate-800/60 p-3" data-testid={`website-tile-${t.key}`}>
            <div className="text-2xl font-semibold">{t.value}</div>
            <div className="text-xs text-slate-400">{t.label}</div>
          </div>
        ))}
      </div>

      {published.length > 0 && (
        <div className="rounded-lg border border-sky-700/60 bg-sky-950/20 p-3 text-sm" data-testid="website-published">
          <div className="font-medium text-slate-100">Published from DDCC – not in this list yet</div>
          <p className="mb-2 text-xs text-slate-400">Live deployments whose address the host reported. Add them to watch and protect them; DDCC calls a site publicly online only after a check reaches it.</p>
          <ul className="space-y-1">
            {published.map((p) => (
              <li key={p.url} className="flex flex-wrap items-center gap-2 text-xs" data-testid="website-published-row">
                <span className="font-mono text-sky-300">{p.url}</span>
                <span className="text-slate-400">
                  {p.projectName} › {p.app} · {targetLabel(p.target)} · {ago(p.at)}
                </span>
                <button className="btn-secondary ml-auto text-xs" onClick={() => setDialog({ site: null, prefill: { url: p.url, projectId: p.projectId } })} data-testid="website-published-add">
                  Add as website
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="w-64 rounded-md border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm"
          placeholder="Search name, domain, hosting, project"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-testid="website-search"
        />
        <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm" value={env} onChange={(e) => setEnv(e.target.value as '' | SiteEnvironmentKey)} data-testid="website-env-filter">
          <option value="">All environments</option>
          {SITE_ENVIRONMENTS.map((e) => (
            <option key={e.key} value={e.key}>
              {e.label}
            </option>
          ))}
        </select>
        <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="name">Sort: name</option>
          <option value="newest">Sort: newest</option>
          <option value="issues">Sort: most issues</option>
        </select>
        <label className="flex items-center gap-1 text-sm text-slate-300">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} data-testid="website-show-archived" /> Show archived
        </label>
        <div className="ml-auto flex overflow-hidden rounded-md border border-slate-600 text-xs">
          {(['grid', 'list'] as const).map((v) => (
            <button key={v} className={`px-3 py-1.5 ${view === v ? 'bg-slate-600 text-white' : 'text-slate-300'}`} onClick={() => setView(v)} data-testid={`website-view-${v}`}>
              {v === 'grid' ? 'Cards' : 'List'}
            </button>
          ))}
        </div>
      </div>

      {view === 'grid' ? (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3" data-testid="website-grid">
          {shown.map((s) => (
            <SiteCard
              key={s.id}
              s={s}
              busy={busy === s.id}
              disabled={busy !== null}
              onCheck={() => void check(s)}
              onDetails={() => void openDetails(s)}
              onEdit={() => setDialog({ site: s })}
              onArchive={() => void archive(s)}
              onOpen={() => void open(s)}
              onChecks={onOpenSecurity}
              onMode={(mode) => void setMode(s, mode)}
            />
          ))}
          {!showArchived && (
            <button
              className="flex min-h-40 flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-600 text-slate-400 hover:border-sky-500 hover:text-sky-300"
              onClick={() => setDialog({ site: null })}
            >
              <span className="text-3xl">+</span>
              <span className="text-sm">Add website</span>
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-700">
          <table className="w-full text-left text-sm" data-testid="website-list">
            <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
              <tr>
                <th className="px-3 py-2">Website</th>
                <th className="px-3 py-2">Environment</th>
                <th className="px-3 py-2">Hosting</th>
                <th className="px-3 py-2">Project</th>
                <th className="px-3 py-2">Online</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.id} className="border-t border-slate-700" data-testid="website-row">
                  <td className="px-3 py-2">
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-slate-400">{s.url}</div>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded border px-1.5 py-0.5 text-[11px] ${ENV_CLS[s.environment]}`}>{envLabel(s.environment)}</span>
                  </td>
                  <td className="px-3 py-2 text-slate-300">{s.hosting ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-300">
                    {s.projectName ?? '—'} <Findings s={s} />
                  </td>
                  <td className="px-3 py-2 text-[11px]">
                    <ReachBadge s={s} />
                  </td>
                  <td className="px-3 py-2 text-xs">{s.archived ? <span className="text-slate-400">Archived</span> : <StatusLine s={s} />}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {!s.archived && (
                      <button className="btn-secondary mr-1 text-xs" disabled={busy !== null} onClick={() => void check(s)}>
                        {busy === s.id ? 'Checking…' : 'Check now'}
                      </button>
                    )}
                    <button className="btn-secondary mr-1 text-xs" onClick={() => setDialog({ site: s })}>
                      Edit
                    </button>
                    <button className="btn-secondary text-xs" onClick={() => void archive(s)}>
                      {s.archived ? 'Restore' : 'Archive'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length === 0 && sites.length > 0 && <p className="text-sm text-slate-400">No website matches the search or filter.</p>}

      {details && sites.find((s) => s.id === details.id) && (
        <SiteDetails
          s={sites.find((s) => s.id === details.id)!}
          findings={details.findings}
          busy={busy !== null}
          onCheckAgain={async () => {
            const site = sites.find((x) => x.id === details.id)!
            await check(site)
            const fresh = await callBackend('websites:list', { archived: showArchived })
            const row = fresh.ok ? fresh.data.find((x) => x.id === site.id) : null
            if (row) void openDetails(row)
          }}
          onClose={() => setDetails(null)}
        />
      )}

      {accounts && (
        <HostingDialog
          onClose={() => {
            setAccounts(false)
            void load()
          }}
        />
      )}

      {dialog && (
        <WebsiteDialog
          site={dialog.site}
          prefill={dialog.prefill}
          projects={projects}
          onClose={() => setDialog(null)}
          onSaved={(text) => {
            setDialog(null)
            setMessage(text)
            void load()
          }}
        />
      )}
    </section>
  )
}

function Findings({ s }: { s: WebsiteRow }) {
  if (!s.projectId) return null
  const f = s.projectFindings
  if (!f) return <span className="text-xs text-slate-500">(project not checked yet)</span>
  if (!SEVERITIES.some((x) => f.counts[x.key] > 0)) return <span className="text-xs text-emerald-300">✓ no findings</span>
  return (
    <span className="inline-flex flex-wrap gap-1">
      <SeverityCounts counts={f.counts} />
    </span>
  )
}

function SiteDetails({ s, findings, busy, onCheckAgain, onClose }: { s: WebsiteRow; findings: FindingRow[] | null; busy: boolean; onCheckAgain: () => void; onClose: () => void }) {
  const [history, setHistory] = useState<WebsiteHistoryRow[]>([])
  useEffect(() => {
    void callBackend('websites:history', { id: s.id }).then((r) => r.ok && setHistory(r.data))
  }, [s.id, s.lastCheck?.scanId])
  const c = s.lastCheck
  const pct = s.uptime ? Math.round((s.uptime.up / s.uptime.checks) * 1000) / 10 : null
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-4xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="website-details">
        <div className="mb-3 flex items-start gap-3">
          <div>
            <h3 className="text-lg font-semibold">{s.name}</h3>
            <div className="text-xs text-slate-400">
              {s.url} · {PROTECTION_MODES.find((m) => m.key === s.mode)?.label} mode
            </div>
          </div>
          <button className="btn-secondary ml-auto" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="mb-3 text-sm" data-testid="website-reach-why">
          <ReachBadge s={s} /> <span className="text-slate-300">{s.reach.why}</span>
        </p>
        {s.deployments.length > 0 && (
          <div className="mb-4 rounded-lg border border-slate-700 p-3 text-xs" data-testid="website-deployments">
            <div className="mb-1 font-medium text-slate-200">Deployments from DDCC ({s.projectName})</div>
            <table className="w-full text-left">
              <tbody>
                {s.deployments.map((d) => (
                  <tr key={d.at + d.app} className="border-t border-slate-700/60">
                    <td className="py-1 pr-2 text-slate-400">{new Date(d.at).toLocaleString()}</td>
                    <td className="pr-2">{d.app}</td>
                    <td className="pr-2">
                      {targetLabel(d.target)} <span className="text-slate-500">({d.method === 'upload' ? 'upload' : d.method === 'ssh' ? 'SSH' : 'Git'} · {d.resourceName})</span>
                    </td>
                    <td className={`pr-2 ${d.state === 'ready' ? 'text-emerald-300' : d.state === 'error' ? 'text-red-300' : 'text-amber-300'}`}>
                      {DEPLOY_WORD[d.state] ?? 'in progress'}
                      {d.production ? '' : ' (preview)'}
                    </td>
                    <td className="font-mono text-sky-300">{d.url ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-slate-500">A finished deployment means the host accepted it; whether this address is online is shown above, from the last check.</p>
          </div>
        )}
        {!c ? (
          <p className="text-sm text-slate-400">Not checked yet. Use "Check now" on the card.</p>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-4">
              <Tile label="Status" value={<StatusLine s={s} />} />
              <Tile label="First answer" value={c.site.responseMs !== null ? `${c.site.responseMs} ms` : '—'} sub={c.site.totalMs !== null ? `${c.site.totalMs} ms with redirects` : undefined} />
              <Tile label="Uptime, last 30 days" value={pct !== null ? `${pct}%` : '—'} sub={s.uptime ? `${s.uptime.up} of ${s.uptime.checks} checks up · average ${s.uptime.avgMs ?? '—'} ms` : undefined} />
              <Tile
                label="http → https"
                value={{ ok: '✓ Redirects', 'not-served': '✓ https only', missing: '✕ No redirect', 'http-site': '✕ Site uses http', skipped: 'Skipped', error: '! Not checked' }[c.site.https]}
                sub={c.site.httpsDetail}
              />
            </div>
            {c.site.error && <p className="mt-3 text-sm text-red-300">{c.site.error}</p>}
            <SslDnsDomain c={c.site} />
            {c.site.hosting && (
              <div className="mt-3 rounded-lg border border-slate-700 p-3 text-xs" data-testid="website-hosting-facts">
                <b className="text-slate-200">
                  {HOSTING_PROVIDERS.find((p) => p.key === c.site.hosting!.provider)?.label}: {c.site.hosting.resourceName}
                </b>
                {c.site.hosting.error ? (
                  <p className="text-red-300">{c.site.hosting.error}</p>
                ) : (
                  <ul className="mt-1 list-disc pl-5 text-slate-300">
                    {c.site.hosting.facts.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {c.site.redirects.length > 0 && (
              <p className="mt-3 text-xs break-all text-slate-400" data-testid="website-redirects">
                Redirects: {c.site.redirects.map((h) => `${h.url} (${h.status})`).join(' → ')} → {c.site.finalUrl}
              </p>
            )}
            {c.site.headers.length > 0 && (
              <div className="mt-4">
                <h4 className="mb-1 text-sm font-semibold">Security headers</h4>
                <div className="grid gap-1 md:grid-cols-2" data-testid="website-headers">
                  {c.site.headers.map((h) => (
                    <div key={h.name} className="flex gap-2 text-xs">
                      <span className={`w-20 shrink-0 ${h.ok ? 'text-emerald-300' : h.present ? 'text-amber-300' : 'text-red-300'}`}>
                        {h.ok ? '✓ OK' : h.present ? '! Weak' : '✕ Missing'}
                      </span>
                      <span className="text-slate-300">{h.name}</span>
                    </div>
                  ))}
                </div>
                {c.site.cookies > 0 && <p className="mt-1 text-xs text-slate-400">{c.site.cookies} cookie(s) set; only their names and flags were looked at.</p>}
              </div>
            )}
            <h4 className="mt-4 text-sm font-semibold">
              Findings{' '}
              <span className="font-normal text-slate-400">
                ({c.newCount} new, {c.resolvedCount} fixed since the check before)
              </span>
            </h4>
            {findings === null ? <p className="text-sm text-slate-400">Loading…</p> : <FindingsTable findings={findings} whereLabel="" />}
          </>
        )}
        {s.mode === 'REPAIR' && c && <RepairPlanView s={s} busy={busy} onCheckAgain={onCheckAgain} />}
        {!s.archived && <HostingLink s={s} />}
        {!s.archived && <ZapSection s={s} />}
        {history.length > 0 && (
          <div className="mt-4">
            <h4 className="mb-1 text-sm font-semibold">History (last {history.length} checks)</h4>
            <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-700">
              <table className="w-full text-left text-xs" data-testid="website-history">
                <tbody>
                  {history.map((h) => (
                    <tr key={h.scanId} className="border-t border-slate-700 first:border-t-0">
                      <td className="px-3 py-1.5 text-slate-300">{new Date(h.at).toLocaleString()}</td>
                      <td className={`px-3 py-1.5 ${STATUS[h.status].cls}`}>
                        {STATUS[h.status].icon} {STATUS[h.status].word}
                      </td>
                      <td className="px-3 py-1.5 text-slate-300">{h.statusCode ?? '—'}</td>
                      <td className="px-3 py-1.5 text-slate-300">{h.responseMs !== null ? `${h.responseMs} ms` : '—'}</td>
                      <td className="px-3 py-1.5">
                        <SeverityCounts counts={h.counts} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Connected hosting accounts. Tokens go in once, are stored encrypted and never shown again. */
function HostingDialog({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<HostingConnectionRow[]>([])
  const [provider, setProvider] = useState<HostingProviderKey>('VERCEL')
  const [token, setToken] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await callBackend('hosting:list')
    if (r.ok) setRows(r.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const meta = HOSTING_PROVIDERS.find((p) => p.key === provider)!
  const add = async (): Promise<void> => {
    setBusy('add')
    setMsg(null)
    const r = await callBackend('hosting:add', { provider, token, label })
    setBusy(null)
    setToken('')
    if (!r.ok) setMsg({ text: r.error, error: true })
    else if (!r.data.ok) setMsg({ text: r.data.error, error: true })
    else {
      setLabel('')
      setMsg({ text: `Connected: ${r.data.connection.label}. The token is stored encrypted on this computer.` })
    }
    void load()
  }
  const test = async (id: string): Promise<void> => {
    setBusy(id)
    const r = await callBackend('hosting:test', { id })
    setBusy(null)
    setMsg(!r.ok ? { text: r.error, error: true } : r.data.ok ? { text: `${r.data.connection.label}: the token works.` } : { text: r.data.error, error: true })
    void load()
  }
  const remove = async (id: string): Promise<void> => {
    const r = await callBackend('hosting:remove', { id, confirm: true })
    setConfirmRemove(null)
    setMsg(!r.ok ? { text: r.error, error: true } : r.data.ok ? { text: 'Removed from DDCC. Also revoke the token at the provider if you no longer use it.' } : { text: r.data.error, error: true })
    void load()
  }
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="hosting-dialog">
        <div className="mb-2 flex items-center">
          <h3 className="text-lg font-semibold">Hosting accounts</h3>
          <button className="btn-secondary ml-auto" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="mb-3 text-xs text-slate-400">
          DDCC only <b>reads</b> from these accounts (GET requests to the official APIs) and adds what it finds to the website checks. It never changes your projects, DNS or
          settings there. Tokens are checked with the provider, then stored encrypted with Windows (DPAPI) for this computer and user; they are never shown again. On
          another computer, add the account again.
        </p>
        {msg && <p className={`mb-2 text-sm ${msg.error ? 'text-red-400' : 'text-emerald-300'}`} data-testid="hosting-message">{msg.text}</p>}
        <div className="space-y-2">
          {rows.length === 0 && <p className="text-sm text-slate-400">No accounts connected yet.</p>}
          {rows.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/40 p-3 text-sm" data-testid={`hosting-row-${c.provider}`}>
              <span className="rounded border border-slate-600 px-1.5 text-xs">{HOSTING_PROVIDERS.find((p) => p.key === c.provider)?.label}</span>
              <b>{c.label}</b>
              <span className="text-xs text-slate-400">
                {c.accountName} · token {c.tokenHint} · {c.websites} website(s)
                {c.lastCheckedAt && ` · checked ${new Date(c.lastCheckedAt).toLocaleString()}`}
              </span>
              {!c.usableHere && <span className="text-xs text-amber-300">Token saved on another computer: add it again here</span>}
              {c.lastError && <span className="w-full text-xs text-red-300">{c.lastError}</span>}
              <span className="ml-auto flex gap-2">
                <button className="btn-secondary text-xs" disabled={busy !== null || !c.usableHere} onClick={() => void test(c.id)}>
                  {busy === c.id ? 'Testing…' : 'Test'}
                </button>
                {confirmRemove === c.id ? (
                  <>
                    <button className="btn-primary text-xs" onClick={() => void remove(c.id)} data-testid="hosting-remove-confirm">
                      Yes, remove
                    </button>
                    <button className="btn-secondary text-xs" onClick={() => setConfirmRemove(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <button className="btn-secondary text-xs" onClick={() => setConfirmRemove(c.id)}>
                    Remove
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-lg border border-slate-700 p-3">
          <h4 className="mb-2 text-sm font-semibold">Connect an account</h4>
          <div className="flex flex-wrap gap-2">
            {HOSTING_PROVIDERS.map((p) => (
              <button key={p.key} className={provider === p.key ? 'btn-primary text-xs' : 'btn-secondary text-xs'} onClick={() => setProvider(p.key)} data-testid={`hosting-provider-${p.key}`}>
                {p.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-300">DDCC reads: {meta.reads}</p>
          <p className="mt-1 text-xs text-slate-400">
            Create a token at <span className="select-all font-mono text-sky-300">{meta.tokenUrl}</span> – {meta.tokenHelp}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              type="password"
              autoComplete="off"
              className="min-w-64 flex-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm"
              placeholder={`${meta.label} token`}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              data-testid="hosting-token"
            />
            <input className="w-48 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm" placeholder="Name (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
            <button className="btn-primary text-sm" disabled={busy !== null || token.trim().length < 20} onClick={() => void add()} data-testid="hosting-connect">
              {busy === 'add' ? 'Checking token…' : 'Connect'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Links a website to its project / site / zone in a connected account. */
function HostingLink({ s }: { s: WebsiteRow }) {
  const [conns, setConns] = useState<HostingConnectionRow[]>([])
  const [conn, setConn] = useState<string>(s.hostingLink?.connectionId ?? '')
  const [resources, setResources] = useState<HostingResource[] | null>(null)
  const [resource, setResource] = useState<string>(s.hostingLink?.resourceId ?? '')
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    void callBackend('hosting:list').then((r) => r.ok && setConns(r.data.filter((c) => c.usableHere)))
  }, [])
  useEffect(() => {
    setResources(null)
    if (!conn || !editing) return
    void callBackend('hosting:resources', { id: conn }).then((r) => {
      if (!r.ok) setMsg({ text: r.error, error: true })
      else if (!r.data.ok) setMsg({ text: r.data.error, error: true })
      else setResources(r.data.resources)
    })
  }, [conn, editing])
  const save = async (unlink = false): Promise<void> => {
    const r = await callBackend('websites:linkHosting', unlink ? { id: s.id, connectionId: null } : { id: s.id, connectionId: conn, resourceId: resource })
    setMsg(!r.ok ? { text: r.error, error: true } : r.data.ok ? { text: unlink ? 'Unlinked.' : 'Linked. The next check includes what the account says.' } : { text: r.data.error, error: true })
    if (r.ok && r.data.ok) setEditing(false)
  }
  return (
    <div className="mt-4" data-testid="website-hosting-link">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">Hosting account</h4>
        <span className="text-xs text-slate-400">{s.hostingLink ? s.hostingLink.resourceName : 'Not linked'}</span>
        {!editing && (
          <button className="btn-secondary ml-auto text-xs" disabled={!conns.length} onClick={() => setEditing(true)} data-testid="website-hosting-edit">
            {s.hostingLink ? 'Change' : 'Link'}
          </button>
        )}
      </div>
      {!conns.length && <p className="text-xs text-slate-400">Connect Vercel, Netlify, Cloudflare or GitHub with "Hosting accounts" (top of this tab) to add their checks.</p>}
      {editing && (
        <div className="mt-1 flex flex-wrap gap-2">
          <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs" value={conn} onChange={(e) => setConn(e.target.value)} data-testid="website-hosting-conn">
            <option value="">Choose account…</option>
            {conns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <select className="min-w-48 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs" value={resource} disabled={!resources} onChange={(e) => setResource(e.target.value)} data-testid="website-hosting-resource">
            <option value="">{resources ? 'Choose…' : conn ? 'Loading…' : '—'}</option>
            {resources?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.detail})
              </option>
            ))}
          </select>
          <button className="btn-primary text-xs" disabled={!conn || !resource} onClick={() => void save()} data-testid="website-hosting-save">
            Link
          </button>
          {s.hostingLink && (
            <button className="btn-secondary text-xs" onClick={() => void save(true)}>
              Unlink
            </button>
          )}
          <button className="btn-secondary text-xs" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      )}
      {msg && <p className={`mt-1 text-xs ${msg.error ? 'text-red-400' : 'text-emerald-300'}`}>{msg.text}</p>}
    </div>
  )
}

/** OWASP ZAP baseline (passive) scan, when ZAP is installed and verified. */
function ZapSection({ s }: { s: WebsiteRow }) {
  const [ready, setReady] = useState<boolean | null>(null)
  const [running, setRunning] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [last, setLast] = useState<WebsiteRow['lastZap']>(s.lastZap)
  const [findings, setFindings] = useState<FindingRow[] | null>(null)
  useEffect(() => {
    void callBackend('tools:list').then((r) => r.ok && setReady(r.data.tools.some((t) => t.key === 'zap' && t.status === 'verified' && t.enabled)))
  }, [])
  useEffect(() => {
    if (!last) return
    void callBackend('security:findings', { scanId: last.scanId }).then((r) => r.ok && setFindings(r.data))
  }, [last])
  const runScan = async (): Promise<void> => {
    setRunning(true)
    setMsg('ZAP is looking at the site (up to about 3 minutes)…')
    const r = await callBackend('websites:zapScan', { id: s.id })
    setRunning(false)
    if (!r.ok) setMsg(r.error)
    else if (!r.data.ok) setMsg(r.data.error)
    else {
      setMsg(null)
      setLast(r.data.website.lastZap)
      setFindings(r.data.findings)
    }
  }
  return (
    <div className="mt-4" data-testid="website-zap">
      <div className="mb-1 flex items-center gap-2">
        <h4 className="text-sm font-semibold">OWASP ZAP baseline</h4>
        {last && (
          <span className="text-xs text-slate-400">
            Last {new Date(last.at).toLocaleString()} · {last.urls} page(s)
          </span>
        )}
        <button className="btn-secondary ml-auto text-xs" disabled={!ready || running} onClick={() => void runScan()} data-testid="website-zap-run">
          {running ? 'Scanning…' : last ? 'Scan again' : 'Run ZAP baseline scan'}
        </button>
      </div>
      <p className="text-xs text-slate-400">
        {ready === false
          ? 'Needs OWASP ZAP: install and verify it in Security › Tools.'
          : 'ZAP browses the site like a visitor for up to 2 minutes and reports what it sees. It sends no attacks.'}
      </p>
      {msg && <p className="mt-1 text-xs text-amber-300">{msg}</p>}
      {last && findings && <FindingsTable findings={findings} whereLabel="" />}
    </div>
  )
}

/** Repair mode: prepared fixes. Nothing is applied by DDCC; "Check again" verifies after you apply them. */
function RepairPlanView({ s, busy, onCheckAgain }: { s: WebsiteRow; busy: boolean; onCheckAgain: () => void }) {
  const [plan, setPlan] = useState<RepairPlan | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => {
    void callBackend('websites:repairPlan', { id: s.id }).then((r) => {
      if (!r.ok) setError(r.error)
      else if (!r.data.ok) setError(r.data.error)
      else setPlan(r.data.plan)
    })
  }, [s.id, s.lastCheck?.scanId])
  const copy = (key: string, code: string): void => {
    void navigator.clipboard.writeText(code)
    setCopied(key)
    setTimeout(() => setCopied(null), 1500)
  }
  return (
    <div className="mt-4 rounded-lg border border-sky-700/60 bg-sky-950/30 p-3" data-testid="website-repair">
      <div className="mb-1 flex items-center gap-2">
        <h4 className="text-sm font-semibold">Repair plan</h4>
        <button className="btn-primary ml-auto text-xs" disabled={busy} onClick={onCheckAgain} data-testid="website-repair-verify">
          {busy ? 'Checking…' : 'Check again to verify'}
        </button>
      </div>
      <p className="mb-2 text-xs text-slate-400">
        Prepared from the latest check{s.hosting ? ` for ${s.hosting}` : ''}. DDCC does not change your site, DNS or hosting: review each step, apply it yourself, then check again. Keep a copy of any file before you change it.
      </p>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {plan && plan.steps.length === 0 && <p className="text-sm text-emerald-300">✓ Nothing to repair at the last check.</p>}
      <ol className="space-y-3">
        {plan?.steps.map((st, i) => (
          <li key={st.key} className="rounded border border-slate-700 bg-slate-900/50 p-3 text-sm" data-testid={`repair-step-${st.key}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400">{i + 1}.</span>
              <SeverityBadge s={st.severity} />
              <b>{st.title}</b>
              <span className="ml-auto text-xs text-slate-400">Where: {st.where}</span>
            </div>
            {st.why && <p className="mt-1 text-xs text-slate-400">{st.why}</p>}
            <ul className="mt-1 list-disc pl-5 text-xs text-slate-300">
              {st.steps.map((x, j) => (
                <li key={j}>{x}</li>
              ))}
            </ul>
            {st.snippet && (
              <div className="mt-2">
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-400">
                  <span>
                    <b className="text-slate-300">{st.snippet.file}</b> – {st.snippet.label}
                  </span>
                  <button className="btn-secondary ml-auto shrink-0 text-xs" onClick={() => copy(st.key, st.snippet!.code)}>
                    {copied === st.key ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded bg-black/50 p-2 text-xs text-emerald-200" data-testid="repair-snippet">
                  {st.snippet.code}
                </pre>
              </div>
            )}
            {st.fixes.length > 1 && <p className="mt-1 text-xs text-slate-500">Fixes: {st.fixes.join('; ')}</p>}
          </li>
        ))}
      </ol>
    </div>
  )
}

function ExpiryText({ label, valid, days }: { label: string; valid: boolean; days: number | null }) {
  const cls = !valid || (days !== null && days < 0) ? 'text-red-300' : days !== null && days <= 14 ? 'text-orange-300' : days !== null && days <= 30 ? 'text-amber-300' : 'text-slate-300'
  const text = !valid ? 'not valid' : days === null ? 'no date' : days < 0 ? `expired ${-days} d ago` : `${days} days left`
  return (
    <span className={cls}>
      {label}: {text}
    </span>
  )
}

function SslDnsDomain({ c }: { c: NonNullable<WebsiteRow['lastCheck']>['site'] }) {
  if (!c.ssl && !c.dns && !c.domain) return null
  const row = (k: string, v: React.ReactNode): React.ReactNode => (
    <div className="flex gap-2 text-xs">
      <span className="w-24 shrink-0 text-slate-400">{k}</span>
      <span className="min-w-0 break-all text-slate-200">{v}</span>
    </div>
  )
  return (
    <div className="mt-4 grid gap-3 md:grid-cols-3">
      <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-3" data-testid="website-ssl">
        <h4 className="mb-1 text-sm font-semibold">SSL certificate</h4>
        {!c.ssl ? (
          <p className="text-xs text-slate-400">Not checked (http or local address).</p>
        ) : (
          <>
            {row('Status', c.ssl.valid ? <span className="text-emerald-300">✓ Valid</span> : <span className="text-red-300">✕ {c.ssl.error ?? 'Not valid'}</span>)}
            {row('Expires', c.ssl.validTo ? <ExpiryText label={c.ssl.validTo.slice(0, 10)} valid={c.ssl.valid} days={c.ssl.daysLeft} /> : '—')}
            {row('Issuer', c.ssl.issuer ?? '—')}
            {row('Protocol', c.ssl.protocol ?? '—')}
            {row('Names', c.ssl.altNames.slice(0, 6).join(', ') || c.ssl.subject || '—')}
          </>
        )}
      </div>
      <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-3" data-testid="website-domain">
        <h4 className="mb-1 text-sm font-semibold">Domain</h4>
        {!c.domain ? (
          <p className="text-xs text-slate-400">Not checked (local address).</p>
        ) : (
          <>
            {row('Domain', c.domain.domain)}
            {c.domain.available ? (
              <>
                {row('Expires', c.domain.expires ? <ExpiryText label={c.domain.expires.slice(0, 10)} valid days={c.domain.daysLeft} /> : '—')}
                {row('Registrar', c.domain.registrar ?? '—')}
                {row('Lock', c.domain.status.some((x) => /transfer prohibited/.test(x)) ? <span className="text-emerald-300">✓ Transfer lock on</span> : <span className="text-amber-300">! Off or unknown</span>)}
              </>
            ) : null}
            {c.domain.note && <p className="mt-1 text-xs text-slate-400">{c.domain.note}</p>}
          </>
        )}
      </div>
      <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-3" data-testid="website-dns">
        <h4 className="mb-1 text-sm font-semibold">DNS</h4>
        {!c.dns ? (
          <p className="text-xs text-slate-400">Not checked (local address).</p>
        ) : c.dns.error ? (
          <p className="text-xs text-amber-300">{c.dns.error}</p>
        ) : (
          <>
            {(['A', 'AAAA', 'CNAME', 'NS', 'MX'] as const).map((t) => c.dns!.records[t].length > 0 && <div key={t}>{row(t, c.dns!.records[t].slice(0, 4).join(', '))}</div>)}
            {row('SPF', c.dns.spf ? <span className="text-emerald-300">✓</span> : <span className="text-amber-300">none</span>)}
            {row('DMARC', c.dns.dmarc ? <span className="text-emerald-300">✓ {/p=(\w+)/.exec(c.dns.dmarc)?.[1] ?? ''}</span> : <span className="text-amber-300">none</span>)}
            {row('CAA', c.dns.records.CAA.length ? '✓' : 'none')}
            {c.dns.changes.length > 0 && (
              <p className="mt-1 text-xs text-amber-300" data-testid="website-dns-changes">
                ! Changed since the check before: {c.dns.changes.map((x) => x.type).join(', ')}
              </p>
            )}
            {c.dns.via && <p className="mt-1 text-[11px] text-slate-500">Read through {c.dns.via}.</p>}
          </>
        )}
      </div>
    </div>
  )
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/50 p-3">
      <div className="text-xs text-slate-400">{label}</div>
      <div className="mt-1 text-sm font-medium">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-slate-400">{sub}</div>}
    </div>
  )
}

function SiteCard(props: {
  s: WebsiteRow
  busy: boolean
  disabled: boolean
  onCheck: () => void
  onDetails: () => void
  onEdit: () => void
  onArchive: () => void
  onOpen: () => void
  onChecks: () => void
  onMode: (mode: ProtectionModeKey) => void
}) {
  const { s } = props
  return (
    <div className={`flex flex-col rounded-lg border border-slate-700 bg-slate-800/60 p-4 ${s.archived ? 'opacity-60' : ''}`} data-testid={`website-card-${s.domain}`}>
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-slate-700 text-lg font-semibold text-sky-200">{s.name.charAt(0).toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{s.name}</div>
          <div className="truncate text-xs text-slate-400" title={s.url}>
            {s.url.replace(/^https?:\/\//, '')}
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1 text-[11px]">
        <span className={`rounded border px-1.5 py-0.5 ${ENV_CLS[s.environment]}`}>{envLabel(s.environment)}</span>
        {!s.archived && <ReachBadge s={s} />}
        {s.hosting && <span className="rounded border border-slate-600 px-1.5 py-0.5 text-slate-300">{s.hosting}</span>}
        {s.url.startsWith('http://') && <span className="rounded border border-amber-500/50 px-1.5 py-0.5 text-amber-200">! http only</span>}
        {s.archived && <span className="rounded border border-slate-500 px-1.5 py-0.5 text-slate-300">Archived</span>}
        {!s.archived && (
          <select
            className={`rounded border bg-slate-900 px-1 py-0.5 ${s.mode === 'MONITOR' ? 'border-slate-600 text-slate-300' : s.mode === 'PROTECTION' ? 'border-emerald-600 text-emerald-200' : 'border-sky-500 text-sky-200'}`}
            value={s.mode}
            title={PROTECTION_MODES.find((m) => m.key === s.mode)?.detail}
            onChange={(e) => props.onMode(e.target.value as ProtectionModeKey)}
            data-testid="website-mode"
          >
            {PROTECTION_MODES.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="mt-3 space-y-1 text-xs">
        <div>
          <StatusLine s={s} />
        </div>
        {s.lastCheck && (s.lastCheck.site.ssl || s.lastCheck.site.domain) && (
          <div className="text-slate-300" data-testid="website-expiry">
            {s.lastCheck.site.ssl && <ExpiryText label="SSL" valid={s.lastCheck.site.ssl.valid} days={s.lastCheck.site.ssl.daysLeft} />}
            {s.lastCheck.site.ssl && s.lastCheck.site.domain && ' · '}
            {s.lastCheck.site.domain && (s.lastCheck.site.domain.available ? <ExpiryText label="Domain" valid days={s.lastCheck.site.domain.daysLeft} /> : <span className="text-slate-500">Domain: expiry not public</span>)}
          </div>
        )}
        {s.lastCheck && (
          <div className="flex flex-wrap items-center gap-1 text-slate-300" data-testid="website-check-counts">
            Site check:{' '}
            {SEVERITIES.some((x) => s.lastCheck!.counts[x.key] > 0) ? <SeverityCounts counts={s.lastCheck.counts} /> : <span className="text-emerald-300">✓ no findings</span>}
          </div>
        )}
        <div className="text-slate-300">
          Project: {s.projectName ?? <span className="text-slate-500">not linked</span>} <Findings s={s} />
        </div>
        <LastDeploy s={s} />
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-3">
        {!s.archived && (
          <button className="btn-primary text-xs" disabled={props.disabled} onClick={props.onCheck} data-testid="website-check">
            {props.busy ? 'Checking…' : 'Check now'}
          </button>
        )}
        {(s.lastCheck || s.deployments.length > 0) && (
          <button className="btn-secondary text-xs" onClick={props.onDetails} data-testid="website-details-open">
            Details
          </button>
        )}
        <button className="btn-secondary text-xs" onClick={props.onOpen} data-testid="website-open">
          Open site
        </button>
        <button className="btn-secondary text-xs" onClick={props.onEdit} data-testid="website-edit">
          Edit
        </button>
        {s.projectId && (
          <button className="btn-secondary text-xs" onClick={props.onChecks}>
            Project checks
          </button>
        )}
        <button className="btn-secondary ml-auto text-xs" onClick={props.onArchive} data-testid="website-archive">
          {s.archived ? 'Restore' : 'Archive'}
        </button>
      </div>
    </div>
  )
}

function homepageOf(p: ProjectRow): string | null {
  const h = p.details?.homepage
  if (!h || /github\.com|gitlab\.com|bitbucket\.org/i.test(h)) return null
  const u = normaliseSiteUrl(h)
  return u.ok ? u.url : null
}

function WebsiteDialog(props: { site: WebsiteRow | null; prefill?: { url: string; projectId: string }; projects: ProjectRow[]; onClose: () => void; onSaved: (message: string) => void }) {
  const editing = props.site
  const pre = props.prefill ? normaliseSiteUrl(props.prefill.url) : null
  const [form, setForm] = useState<WebsiteInput>({
    url: editing?.url ?? props.prefill?.url ?? '',
    name: editing?.name ?? (pre?.ok ? suggestSiteName(pre.domain) : ''),
    environment: editing?.environment ?? 'PRODUCTION',
    hosting: editing?.hosting ?? '',
    projectId: editing?.projectId ?? props.prefill?.projectId ?? '',
    notes: editing?.notes ?? '',
    ownershipConfirmed: false
  })
  const [nameTouched, setNameTouched] = useState(!!editing)
  const [projectTouched, setProjectTouched] = useState(!!editing)
  const [error, setError] = useState<{ text: string; field?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<WebsiteInput>): void => setForm((f) => ({ ...f, ...patch }))
  const checked = form.url ? normaliseSiteUrl(form.url) : null

  // Filled in automatically: name from the address, project from a matching homepage, address from the project.
  const onUrl = (url: string): void => {
    const n = normaliseSiteUrl(url)
    const patch: Partial<WebsiteInput> = { url }
    if (n.ok && !nameTouched) patch.name = suggestSiteName(n.domain)
    if (n.ok && !projectTouched) {
      const match = props.projects.find((p) => {
        const h = homepageOf(p)
        return h && normaliseSiteUrl(h).ok && (normaliseSiteUrl(h) as { domain: string }).domain === n.domain
      })
      if (match) patch.projectId = match.id
    }
    set(patch)
  }
  const onProject = (projectId: string): void => {
    setProjectTouched(true)
    const p = props.projects.find((x) => x.id === projectId)
    const h = p ? homepageOf(p) : null
    if (h && !form.url && !editing) onUrl(h)
    set({ projectId })
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const r = editing
      ? await callBackend('websites:update', { id: editing.id, name: form.name, environment: form.environment, hosting: form.hosting, projectId: form.projectId || null, notes: form.notes })
      : await callBackend('websites:add', { ...form, projectId: form.projectId || null })
    setBusy(false)
    if (!r.ok) return setError({ text: r.error })
    if (!r.data.ok) return setError({ text: r.data.error, field: r.data.field })
    props.onSaved(editing ? `${r.data.website.name} saved.` : `${r.data.website.name} added.`)
  }

  const field = 'w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm'
  const bad = (f: string): string => (error?.field === f ? ' border-red-500' : '')
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="website-dialog">
        <h3 className="mb-1 text-lg font-semibold">{editing ? `Edit ${editing.name}` : 'Add a website'}</h3>
        <p className="mb-4 text-xs text-slate-400">Only the details are saved. DDCC does not contact the site or change anything on it.</p>
        <div className="space-y-3">
          <label className="block text-sm">
            Address
            <input
              className={field + bad('url')}
              value={form.url}
              disabled={!!editing}
              placeholder="https://example.com"
              onChange={(e) => onUrl(e.target.value)}
              data-testid="website-url"
            />
            {!editing && checked && (
              <span className={`text-xs ${checked.ok ? 'text-slate-400' : 'text-amber-300'}`} data-testid="website-url-hint">
                {checked.ok ? `Will be saved as ${checked.url}` : checked.error}
              </span>
            )}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              Name
              <input
                className={field + bad('name')}
                value={form.name}
                onChange={(e) => {
                  setNameTouched(true)
                  set({ name: e.target.value })
                }}
                data-testid="website-name"
              />
            </label>
            <label className="block text-sm">
              Environment
              <select className={field} value={form.environment} onChange={(e) => set({ environment: e.target.value as SiteEnvironmentKey })} data-testid="website-env">
                {SITE_ENVIRONMENTS.map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Hosting
              <input className={field + bad('hosting')} list="ddcc-hosting" value={form.hosting} onChange={(e) => set({ hosting: e.target.value })} data-testid="website-hosting" />
              <datalist id="ddcc-hosting">
                {HOSTING_OPTIONS.map((h) => (
                  <option key={h} value={h} />
                ))}
              </datalist>
            </label>
            <label className="block text-sm">
              Project
              <select className={field + bad('projectId')} value={form.projectId ?? ''} onChange={(e) => onProject(e.target.value)} data-testid="website-project">
                <option value="">Not linked</option>
                {props.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-sm">
            Notes
            <textarea className={field + bad('notes')} rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </label>
          {!editing && (
            <label className={`flex items-start gap-2 rounded-md border p-3 text-sm ${error?.field === 'ownershipConfirmed' ? 'border-red-500' : 'border-slate-600'}`}>
              <input type="checkbox" className="mt-1" checked={!!form.ownershipConfirmed} onChange={(e) => set({ ownershipConfirmed: e.target.checked })} data-testid="website-owner" />
              <span>
                I own this website or have written permission to test it.
                <span className="block text-xs text-slate-400">DDCC's checks (uptime, HTTPS, SSL, security tests) only run on sites you are allowed to check.</span>
              </span>
            </label>
          )}
          {error && (
            <p className="text-sm text-red-400" data-testid="website-error">
              {error.text}
            </p>
          )}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-secondary" onClick={props.onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy || (!editing && (!checked?.ok || !form.ownershipConfirmed))} onClick={() => void save()} data-testid="website-save">
            {editing ? 'Save' : 'Add website'}
          </button>
        </div>
      </div>
    </div>
  )
}
