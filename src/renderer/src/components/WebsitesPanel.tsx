import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ProjectRow } from '../../../shared/projects'
import { SEVERITIES, type SeverityKey } from '../../../shared/security'
import {
  HOSTING_OPTIONS,
  normaliseSiteUrl,
  SITE_ENVIRONMENTS,
  suggestSiteName,
  type SiteEnvironmentKey,
  type WebsiteInput,
  type WebsiteRow
} from '../../../shared/websites'
import { callBackend } from '../lib/backend'

const ENV_CLS: Record<SiteEnvironmentKey, string> = {
  PRODUCTION: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200',
  STAGING: 'border-amber-500/50 bg-amber-500/10 text-amber-200',
  DEVELOPMENT: 'border-sky-500/50 bg-sky-500/10 text-sky-200',
  OTHER: 'border-slate-500/50 bg-slate-500/10 text-slate-300'
}
const SEV_CLS: Record<SeverityKey, string> = {
  CRITICAL: 'border-red-500/60 bg-red-500/15 text-red-200',
  HIGH: 'border-orange-500/60 bg-orange-500/15 text-orange-200',
  MEDIUM: 'border-amber-500/60 bg-amber-500/15 text-amber-200',
  LOW: 'border-sky-500/60 bg-sky-500/15 text-sky-200',
  INFO: 'border-slate-500/60 bg-slate-500/15 text-slate-300'
}
const envLabel = (k: SiteEnvironmentKey): string => SITE_ENVIRONMENTS.find((e) => e.key === k)!.label
const serious = (s: WebsiteRow): number => (s.projectFindings ? s.projectFindings.counts.CRITICAL + s.projectFindings.counts.HIGH : 0)

/** Websites dashboard: every managed site as a card, with real data only. */
export default function WebsitesPanel({ onOpenSecurity }: { onOpenSecurity: () => void }) {
  const [sites, setSites] = useState<WebsiteRow[]>([])
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [search, setSearch] = useState('')
  const [env, setEnv] = useState<'' | SiteEnvironmentKey>('')
  const [sort, setSort] = useState<'name' | 'newest' | 'issues'>('name')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [showArchived, setShowArchived] = useState(false)
  const [dialog, setDialog] = useState<{ site: WebsiteRow | null } | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [s, p] = await Promise.all([callBackend('websites:list', { archived: showArchived }), callBackend('projects:list')])
    if (s.ok) setSites(s.data)
    if (p.ok) setProjects(p.data)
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
    { key: 'linked', label: 'Linked to a project', value: active.filter((s) => s.projectId).length },
    { key: 'issues', label: 'Critical / high in linked projects', value: active.reduce((n, s) => n + serious(s), 0) }
  ]

  const archive = async (s: WebsiteRow): Promise<void> => {
    const r = await callBackend('websites:archive', { id: s.id, archived: !s.archived })
    setMessage(!r.ok ? r.error : r.data.ok ? (s.archived ? `${s.name} restored.` : `${s.name} archived. Nothing was deleted; tick "Show archived" to see it.`) : r.data.error)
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
        <button className="btn-primary text-sm" onClick={() => setDialog({ site: null })} data-testid="website-add">
          Add website
        </button>
      </div>
      <p className="text-xs text-slate-400">
        The sites you manage and protect. Only add sites you own or have permission to test. Uptime, HTTPS, security-header, SSL, DNS and domain checks are
        added in the next steps; until then a site shows "Not checked yet". Nothing on a site is ever changed without your approval.
      </p>
      {message && (
        <p className="text-sm text-slate-300" role="status" data-testid="websites-message">
          {message}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="website-tiles">
        {tiles.map((t) => (
          <div key={t.key} className="rounded-lg border border-slate-700 bg-slate-800/60 p-3" data-testid={`website-tile-${t.key}`}>
            <div className="text-2xl font-semibold">{t.value}</div>
            <div className="text-xs text-slate-400">{t.label}</div>
          </div>
        ))}
      </div>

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
            <SiteCard key={s.id} s={s} onEdit={() => setDialog({ site: s })} onArchive={() => void archive(s)} onOpen={() => void open(s)} onChecks={onOpenSecurity} />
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
                  <td className="px-3 py-2 text-xs text-slate-400">{s.archived ? 'Archived' : '○ Not checked yet'}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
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

      {dialog && (
        <WebsiteDialog
          site={dialog.site}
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
  const list = SEVERITIES.filter((x) => f.counts[x.key] > 0)
  if (!list.length) return <span className="text-xs text-emerald-300">✓ no findings</span>
  return (
    <span className="inline-flex flex-wrap gap-1">
      {list.map((x) => (
        <span key={x.key} className={`rounded border px-1.5 py-0.5 text-[11px] ${SEV_CLS[x.key]}`}>
          {f.counts[x.key]} {x.label}
        </span>
      ))}
    </span>
  )
}

function SiteCard(props: { s: WebsiteRow; onEdit: () => void; onArchive: () => void; onOpen: () => void; onChecks: () => void }) {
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
        {s.hosting && <span className="rounded border border-slate-600 px-1.5 py-0.5 text-slate-300">{s.hosting}</span>}
        {s.url.startsWith('http://') && <span className="rounded border border-amber-500/50 px-1.5 py-0.5 text-amber-200">! http only</span>}
        {s.archived && <span className="rounded border border-slate-500 px-1.5 py-0.5 text-slate-300">Archived</span>}
      </div>
      <div className="mt-3 space-y-1 text-xs">
        <div className="text-slate-400" title="Uptime, HTTPS and SSL checks are added in the next steps.">
          ○ Not checked yet
        </div>
        <div className="text-slate-300">
          Project: {s.projectName ?? <span className="text-slate-500">not linked</span>} <Findings s={s} />
        </div>
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-3">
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

function WebsiteDialog(props: { site: WebsiteRow | null; projects: ProjectRow[]; onClose: () => void; onSaved: (message: string) => void }) {
  const editing = props.site
  const [form, setForm] = useState<WebsiteInput>({
    url: editing?.url ?? '',
    name: editing?.name ?? '',
    environment: editing?.environment ?? 'PRODUCTION',
    hosting: editing?.hosting ?? '',
    projectId: editing?.projectId ?? '',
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
