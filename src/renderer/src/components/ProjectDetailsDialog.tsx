import { useCallback, useEffect, useRef, useState } from 'react'
import { formatBytes } from '../../../shared/overview'
import { APP_ROLES, APP_ROLE_LABELS, type AppRoleKey, type CodeCheckView, type CodeProblem, type DataPreview, type DataSourcesView, type ProjectAppDetail, type ProjectDetail } from '../../../shared/projects'
import type { GitCommitWarning, GitHubAccount, GitProjectView, GitRepoView } from '../../../shared/git'
import type { InstallPlan, ProjectRun, ProjectStepState, RunningApp } from '../../../shared/runner'
import type { ProjectReadiness, SettingSource } from '../../../shared/readiness'
import type { MariaInstallPlan } from '../../../shared/mariadb'
import { DEPLOY_FINAL, DEPLOY_TARGETS, type AppDeployPlan, type AppDeployView, type DeployPreparation, type DeployTargetKey, type GitDeployTarget, type ProjectDeployPlan, type UploadPreparation, type DeployServerRow } from '../../../shared/deploy'
import type { HostingConnectionRow } from '../../../shared/hosting'
import { callBackend } from '../lib/backend'
import { ServerDeployBox } from './ServerDeployBox'
import { BuildSection } from './BuildSection'
import { AddSourcesBox } from './AddSourcesBox'
import { MasterControls } from './MasterControls'
import { RelationMap } from './RelationMap'
import { FixDialog } from './SystemPanel'

const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm outline-none focus:border-sky-500'
const inputCompact = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs outline-none focus:border-sky-500'

type DetailTab = 'overview' | 'apps' | 'data' | 'git' | 'build' | 'publish'
const DETAIL_TABS: Array<{ key: DetailTab; label: string; adminOnly: boolean }> = [
  { key: 'overview', label: 'Overview & ready to run', adminOnly: false },
  { key: 'apps', label: 'Apps', adminOnly: false },
  { key: 'data', label: 'Data & code', adminOnly: false },
  { key: 'git', label: 'Version control', adminOnly: true },
  { key: 'build', label: 'Build', adminOnly: true },
  { key: 'publish', label: 'Publish online', adminOnly: true }
]

/** Apps under their part of the project (Admin panel, User app, Backend, …), in the usual order. */
function byRole<T extends { role: AppRoleKey }>(apps: T[]): Array<[AppRoleKey, T[]]> {
  return APP_ROLES.map((r) => [r, apps.filter((a) => a.role === r)] as [AppRoleKey, T[]]).filter(([, list]) => list.length > 0)
}

/**
 * Project details (Phase 4 step 3): rename the project, edit each app, read the folders again, and
 * approve exactly which scripts DDCC may run. Nothing here runs a script or changes a project file.
 */
export default function ProjectDetailsDialog(props: { id: string; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<ProjectDetail | null>(null)
  const [missing, setMissing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [changes, setChanges] = useState<string[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<DetailTab>('overview')

  const load = useCallback(async () => {
    const r = await callBackend('projects:detail', { id: props.id })
    if (!r.ok) return setMissing(r.error)
    if (!r.data) return setMissing('This project no longer exists or is not yours.')
    setD(r.data)
    setName(r.data.project.name)
    setDescription(r.data.project.description ?? '')
  }, [props.id])

  useEffect(() => {
    void load()
  }, [load])

  async function act(key: string, run: () => Promise<{ ok: boolean; error?: string }>, done: string): Promise<boolean> {
    setBusy(key)
    setMessage(null)
    const r = await run()
    setBusy(null)
    setMessage(r.ok ? { ok: true, text: done } : { ok: false, text: r.error ?? 'Failed.' })
    if (r.ok) {
      await load()
      props.onChanged()
    }
    return r.ok
  }

  const saveProject = (): Promise<boolean> =>
    act(
      'project',
      async () => {
        const r = await callBackend('projects:update', { id: props.id, name, description })
        return r.ok ? r.data : r
      },
      'Project details saved.'
    )

  async function rescan(): Promise<void> {
    setBusy('rescan')
    setMessage(null)
    const r = await callBackend('projects:rescan', { id: props.id })
    setBusy(null)
    const res = r.ok ? r.data : r
    if (!res.ok) return setMessage({ ok: false, text: res.error })
    setChanges(res.changes)
    setMessage({ ok: true, text: res.changes.length ? `Read again: ${res.changes.length} change(s).` : 'Read again: nothing changed.' })
    await load()
    props.onChanged()
  }

  const p = d?.project
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-4xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="project-details">
        <div className="mb-4 flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-sky-900/60 text-lg font-semibold text-sky-200">{(p?.name ?? '?').slice(0, 1).toUpperCase()}</div>
          <div className="mr-auto">
            <h3 className="text-lg font-semibold">{p?.name ?? 'Project'}</h3>
            <p className="text-xs text-slate-400">
              {p ? `${p.ownerName} · ${p.apps.length} app(s) · last read ${p.lastAnalyzedAt ? new Date(p.lastAnalyzedAt).toLocaleString() : 'never'}` : ''}
            </p>
          </div>
          <button className="btn-secondary text-xs" onClick={() => void rescan()} disabled={!d || busy !== null} data-testid="project-rescan">
            {busy === 'rescan' ? 'Reading…' : 'Read folders again'}
          </button>
          <button className="btn-secondary text-xs" onClick={props.onClose} data-testid="project-details-close">
            Close
          </button>
        </div>
        {missing && <p className="text-sm text-red-400">{missing}</p>}
        {message && (
          <p className={`mb-3 rounded-md border p-2 text-sm ${message.ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-red-500/40 bg-red-500/10 text-red-300'}`} role={message.ok ? 'status' : 'alert'} data-testid="project-details-message">
            {message.text}
          </p>
        )}
        {changes && changes.length > 0 && (
          <ul className="mb-3 list-disc space-y-0.5 pl-5 text-xs text-amber-200" data-testid="project-rescan-changes">
            {changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}

        {d && p && (
          <div>
            <nav className="mb-4 flex flex-wrap gap-1 border-b border-slate-700" data-testid="detail-tabs">
              {DETAIL_TABS.filter((t) => d.canApprove || !t.adminOnly).map((t) => (
                <button
                  key={t.key}
                  className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${detailTab === t.key ? 'border-sky-500 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
                  onClick={() => setDetailTab(t.key)}
                  data-testid={`detail-tab-${t.key}`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
            {/* Every tab stays loaded (work in progress is kept when switching); clicking inside a tab shows it. */}
            <div className={detailTab === 'overview' ? 'space-y-5' : 'hidden'} onClickCapture={() => setDetailTab('overview')} data-testid="detail-panel-overview">
            <section className="rounded-lg border border-slate-700 p-4">
              <div className="grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
                <label className="text-xs text-slate-400">
                  Project name
                  <input className={input} value={name} onChange={(e) => setName(e.target.value)} data-testid="detail-project-name" />
                </label>
                <label className="text-xs text-slate-400">
                  Description
                  <input className={input} value={description} onChange={(e) => setDescription(e.target.value)} data-testid="detail-project-description" />
                </label>
                <button className="btn-primary text-xs" onClick={() => void saveProject()} disabled={busy !== null} data-testid="detail-project-save">
                  Save
                </button>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs md:grid-cols-4">
                <Fact k="Folder" v={p.rootPath ?? 'Separate folders (one per part)'} />
                <Fact k="Files" v={`${d.fileCount.toLocaleString()} · ${formatBytes(d.sizeBytes)}`} />
                <Fact k="Databases" v={String(p.databases)} />
                <Fact k="Docker" v={d.hasDocker ? 'Yes' : 'No'} />
                <Fact k=".env files (not opened)" v={d.envFiles.join(', ') || 'None'} />
                <Fact k="Settings it expects" v={d.envExampleKeys.length ? `${d.envExampleKeys.length} names` : 'None listed'} />
                <Fact k="Data files" v={String(p.dataFiles.length)} />
                <Fact k="Repository" v={p.details?.repository ?? '—'} />
              </dl>
              {d.warnings.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-amber-300">
                  {d.warnings.map((w) => (
                    <li key={w}>! {w}</li>
                  ))}
                </ul>
              )}
            </section>

            {d.canApprove && <ReadinessSection projectId={props.id} projectName={d.project.name} stamp={d.apps.map((a) => `${a.commandsApproved}${a.startCommand}`).join()} />}
            </div>
            <div className={detailTab === 'apps' ? 'space-y-5' : 'hidden'} onClickCapture={() => setDetailTab('apps')} data-testid="detail-panel-apps">
            <AddSourcesBox projectId={props.id} isAdmin={d.canApprove} onAdded={() => void load()} />
            <RelationMap projectId={props.id} stamp={d.apps.map((a) => `${a.id}${a.port}${a.role}`).join()} />
            <div>
              <h4 className="mb-1 text-sm font-semibold">Apps</h4>
              <p className="mb-2 text-xs text-slate-400">
                Start and build can only be set to the app's own scripts. DDCC runs nothing until an administrator approves the scripts, and a changed script
                needs approving again.
              </p>
              {d.canApprove && <ProjectRunBar projectId={props.id} />}
              {d.canApprove && d.apps.length > 1 && <MasterControls projectId={props.id} apps={d.apps} />}
              <div className="space-y-3">
                {byRole(d.apps).map(([role, list]) => (
                  <div key={role} className="space-y-3" data-testid="apps-role-group" data-role={role}>
                    <h5 className="text-xs font-semibold tracking-wider text-sky-300 uppercase">{APP_ROLE_LABELS[role]}</h5>
                    {list.map((a) => (
                      <AppEditor key={`${a.id}-${a.startCommand}-${a.buildCommand}-${a.commandsApproved}-${a.needsIds.join()}-${a.port}-${a.name}-${a.role}-${a.startOrder}-${a.ownsMigrations}`} app={a} all={d.apps} canApprove={d.canApprove} busy={busy} act={act} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
            </div>
            <div className={detailTab === 'data' ? 'space-y-5' : 'hidden'} onClickCapture={() => setDetailTab('data')} data-testid="detail-panel-data">
              <DataSection projectId={props.id} />
              <CodeSection projectId={props.id} />
            </div>
            {d.canApprove && (
              <div className={detailTab === 'git' ? 'space-y-5' : 'hidden'} onClickCapture={() => setDetailTab('git')} data-testid="detail-panel-git">
                <GitSection projectId={props.id} />
              </div>
            )}
            {d.canApprove && (
              <div className={detailTab === 'build' ? 'space-y-5' : 'hidden'} onClickCapture={() => setDetailTab('build')} data-testid="detail-panel-build">
                <BuildSection projectId={props.id} />
              </div>
            )}
            {d.canApprove && (
              <div className={detailTab === 'publish' ? 'space-y-5' : 'hidden'} onClickCapture={() => setDetailTab('publish')} data-testid="detail-panel-publish">
                <DeploySection projectId={props.id} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

const SEVERITY: Record<string, string> = {
  error: 'border-red-500/40 bg-red-500/10 text-red-300',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-300'
}

/** Code problems with suggested fixes: preview the exact change, approve, apply (backup kept), undo. */
function CodeSection({ projectId }: { projectId: string }) {
  const [view, setView] = useState<CodeCheckView | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function check(): Promise<void> {
    setBusy('check')
    const r = await callBackend('projects:codeCheck', { projectId })
    setBusy(null)
    if (r.ok && r.data) setView(r.data)
    else setMessage({ ok: false, text: r.ok ? 'Project not found.' : r.error })
  }
  async function act(key: string, run: () => Promise<{ ok: boolean; error?: string }>, done: string): Promise<void> {
    setBusy(key)
    setMessage(null)
    const r = await run()
    setBusy(null)
    setMessage(r.ok ? { ok: true, text: done } : { ok: false, text: r.error ?? 'Failed.' })
    setOpen(null)
    await check()
  }

  return (
    <section className="rounded-lg border border-slate-700 p-4" data-testid="code-section">
      <div className="mb-2 flex items-center gap-3">
        <h4 className="mr-auto text-sm font-semibold">Code problems</h4>
        <button className="btn-secondary text-xs" onClick={() => void check()} disabled={busy !== null} data-testid="code-check">
          {busy === 'check' ? 'Checking…' : view ? 'Check again' : 'Check code'}
        </button>
      </div>
      <p className="mb-3 text-xs text-slate-400">
        Reads the project's files (nothing is run or changed): unfinished merges, broken settings files, scripts pointing at missing files, secrets not
        ignored by Git, database passwords in code, duplicate packages, port clashes. A fix shows the exact change first; an administrator approves it; the
        old version is kept so it can be undone. Secrets and package vulnerabilities are checked on the Security tab.
      </p>
      {message && (
        <p className={`mb-2 rounded-md border p-2 text-sm ${message.ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-red-500/40 bg-red-500/10 text-red-300'}`} role="status" data-testid="code-message">
          {message.text}
        </p>
      )}
      {view && (
        <>
          <p className="mb-2 text-xs text-slate-500" data-testid="code-summary">
            {view.problems.length} problem(s) in {view.filesRead} file(s) read · {new Date(view.checkedAt).toLocaleTimeString()}
          </p>
          {view.problems.length === 0 && <p className="text-sm text-emerald-300">No problems found.</p>}
          <ul className="space-y-2">
            {view.problems.map((x, i) => (
              <ProblemItem key={`${x.check}-${x.appId}-${x.file}-${i}`} p={x} canFix={view.canFix} open={open === `${i}`} onToggle={() => setOpen(open === `${i}` ? null : `${i}`)} busy={busy} act={act} projectId={projectId} />
            ))}
          </ul>
          {view.applied.length > 0 && (
            <div className="mt-4" data-testid="code-applied">
              <h5 className="mb-1 text-xs font-semibold text-slate-300">Fixes applied</h5>
              <ul className="space-y-1 text-xs text-slate-400">
                {view.applied.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2" data-testid="code-applied-item">
                    <span>
                      {new Date(f.appliedAt).toLocaleString()} · {f.appliedBy} · {f.appName}: {f.summary}
                    </span>
                    {f.undoneAt ? (
                      <span className="text-slate-500">undone {new Date(f.undoneAt).toLocaleString()}</span>
                    ) : f.canUndo && view.canFix ? (
                      <button
                        className="btn-secondary px-2 py-0.5 text-[11px]"
                        disabled={busy !== null}
                        onClick={() =>
                          void act(
                            `undo-${f.id}`,
                            async () => {
                              const r = await callBackend('projects:undoFix', { id: f.id })
                              return r.ok ? r.data : r
                            },
                            'Fix undone: the old version is back.'
                          )
                        }
                        data-testid="code-undo"
                      >
                        Undo
                      </button>
                    ) : (
                      <span className="text-slate-500">file changed since – undo by hand</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function ProblemItem(props: {
  p: CodeProblem
  canFix: boolean
  open: boolean
  onToggle: () => void
  busy: string | null
  projectId: string
  act: (key: string, run: () => Promise<{ ok: boolean; error?: string }>, done: string) => Promise<void>
}) {
  const { p } = props
  const [confirm, setConfirm] = useState(false)
  return (
    <li className="rounded-md border border-slate-700 bg-slate-900/40 p-3 text-xs" data-testid="code-problem">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full border px-2 py-0.5 text-[11px] ${SEVERITY[p.severity]}`}>{p.severity}</span>
        <span className="font-medium text-slate-100">{p.title}</span>
        <span className="text-slate-500">{p.appName}</span>
        {p.file && (
          <span className="font-mono text-slate-400">
            {p.file}
            {p.line ? `:${p.line}` : ''}
          </span>
        )}
        {p.fix && (
          <button className="btn-secondary ml-auto px-2 py-0.5 text-[11px]" onClick={props.onToggle} data-testid="code-fix-preview">
            {props.open ? 'Hide change' : 'Preview fix'}
          </button>
        )}
      </div>
      <p className="mt-1 text-slate-300">{p.detail}</p>
      {p.fix && props.open && (
        <div className="mt-2 space-y-2" data-testid="code-fix">
          <p className="text-slate-300">
            {p.fix.creates ? 'Creates' : 'Changes'} <code>{p.fix.file}</code>: {p.fix.summary}
          </p>
          <pre className="max-h-72 overflow-auto rounded-md border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] leading-5" data-testid="code-diff">
            {p.fix.hunks.map((h, hi) => (
              <div key={hi}>
                <div className="text-slate-500">
                  @@ line {h.oldStart} @@
                </div>
                {h.lines.map((l, li) => (
                  <div key={li} className={l.kind === '+' ? 'bg-emerald-500/15 text-emerald-200' : l.kind === '-' ? 'bg-red-500/15 text-red-200' : 'text-slate-400'}>
                    {l.kind} {l.text}
                  </div>
                ))}
              </div>
            ))}
          </pre>
          {props.canFix ? (
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-slate-200">
                <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="code-fix-confirm" />I approve this change
              </label>
              <button
                className="btn-primary text-xs"
                disabled={!confirm || props.busy !== null}
                onClick={() =>
                  void props.act(
                    `fix-${p.fix!.id}`,
                    async () => {
                      const r = await callBackend('projects:applyFix', { projectId: props.projectId, fixId: p.fix!.id, beforeSha: p.fix!.beforeSha, afterSha: p.fix!.afterSha, confirm })
                      return r.ok ? r.data : r
                    },
                    `Fixed: ${p.fix!.summary}. The old version is kept; you can undo it below.`
                  )
                }
                data-testid="code-fix-apply"
              >
                Apply fix
              </button>
            </div>
          ) : (
            <p className="text-slate-400">Ask an administrator to approve and apply this fix.</p>
          )}
        </div>
      )}
    </li>
  )
}

/** Loading the project's own data (SQL files, Prisma migrations) into its database: preview, then approve. */
function DataSection({ projectId }: { projectId: string }) {
  const [view, setView] = useState<DataSourcesView | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [databaseId, setDatabaseId] = useState('')
  const [preview, setPreview] = useState<DataPreview | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState<'preview' | 'load' | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('projects:dataSources', { projectId })
    if (r.ok && r.data) {
      setView(r.data)
      setSourceId((s) => s || r.data!.sources.find((x) => x.loadable)?.id || '')
      setDatabaseId((d) => d || r.data!.databases[0]?.id || '')
    }
  }, [projectId])
  useEffect(() => {
    void load()
  }, [load])

  async function doPreview(): Promise<void> {
    setBusy('preview')
    setResult(null)
    setConfirm(false)
    const r = await callBackend('projects:dataPreview', { projectId, sourceId, databaseId: databaseId || null })
    setBusy(null)
    setPreview(r.ok ? r.data : { ok: false, error: r.error })
  }
  async function doLoad(): Promise<void> {
    if (!preview?.ok) return
    setBusy('load')
    const r = await callBackend('projects:dataLoad', { projectId, sourceId, databaseId, sha256: preview.sha256, confirm })
    setBusy(null)
    const res = r.ok ? r.data : { ok: false as const, error: r.error }
    setResult(
      res.ok
        ? { ok: true, text: res.migrations ? `${res.migrations} migration(s) applied in ${(res.ms / 1000).toFixed(1)} s.` : `Loaded: ${res.statements} statement(s), ${res.rows} row(s), ${res.skipped} skipped, in ${(res.ms / 1000).toFixed(1)} s.` }
        : { ok: false, text: res.error }
    )
    setPreview(null)
    setConfirm(false)
    void load()
  }

  if (!view) return null
  const src = view.sources.find((x) => x.id === sourceId)
  const p = preview?.ok ? preview : null
  return (
    <section className="rounded-lg border border-slate-700 p-4" data-testid="data-section">
      <h4 className="text-sm font-semibold">Project data</h4>
      <p className="mb-3 text-xs text-slate-400">
        Load the project's own SQL files or Prisma migrations into its database. Preview first; an administrator approves. It runs with the project's own
        database login in one step: if anything fails, nothing is changed. Seed scripts (project code) are not run here.
      </p>
      {view.sources.length === 0 ? (
        <p className="text-xs text-slate-500">No data files or migrations were found in this project.</p>
      ) : (
        <ul className="mb-3 space-y-1 text-xs" data-testid="data-sources">
          {view.sources.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2">
              <label className={`flex items-center gap-2 ${x.loadable ? '' : 'text-slate-500'}`}>
                <input type="radio" name="data-source" disabled={!x.loadable} checked={sourceId === x.id} onChange={() => { setSourceId(x.id); setPreview(null) }} />
                <span className="font-mono">{x.label}</span>
              </label>
              {x.size !== null && <span className="text-slate-500">{formatBytes(x.size)}</span>}
              {x.reason && <span className="text-slate-500">– {x.reason}</span>}
            </li>
          ))}
        </ul>
      )}
      {view.sources.some((x) => x.loadable) && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-400">
            Into database
            <select className={input} value={databaseId} onChange={(e) => { setDatabaseId(e.target.value); setPreview(null) }} data-testid="data-database">
              {view.databases.length === 0 && <option value="">No database yet (create one on the Databases tab)</option>}
              {view.databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.database} ({d.label})
                </option>
              ))}
            </select>
          </label>
          <button className="btn-secondary text-xs" onClick={() => void doPreview()} disabled={!src?.loadable || busy !== null} data-testid="data-preview">
            {busy === 'preview' ? 'Reading…' : 'Preview'}
          </button>
        </div>
      )}
      {preview && !preview.ok && (
        <p className="mt-3 text-sm text-red-300" role="alert" data-testid="data-error">
          {preview.error}
        </p>
      )}
      {p && (
        <div className="mt-3 space-y-2 rounded-md border border-slate-700 bg-slate-900/50 p-3 text-xs" data-testid="data-preview-result">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-300">
            <span>{p.statements} statement(s)</span>
            {Object.entries(p.counts).map(([k, v]) => (
              <span key={k}>
                {k}: {v}
              </span>
            ))}
            <span className="text-slate-500">{formatBytes(p.size)}</span>
            {p.database && (
              <span>
                into {p.database.name} (now {p.database.tables} table(s))
              </span>
            )}
          </div>
          {p.migrations && (
            <ul className="flex flex-wrap gap-2" data-testid="data-migrations">
              {p.migrations.map((m) => (
                <li key={m.name} className={`rounded-full border px-2 py-0.5 ${m.state === 'pending' ? 'border-sky-500/40 text-sky-300' : m.state === 'applied' ? 'border-emerald-500/40 text-emerald-300' : 'border-amber-500/40 text-amber-300'}`}>
                  {m.name} · {m.state === 'pending' ? 'to apply' : m.state === 'applied' ? 'applied' : 'changed since applied'}
                </li>
              ))}
            </ul>
          )}
          {p.warnings.map((w) => (
            <p key={w} className="text-amber-300">
              ! {w}
            </p>
          ))}
          {p.blocked.length > 0 && (
            <div className="text-red-300" data-testid="data-blocked">
              <p className="font-medium">Cannot be loaded – not allowed:</p>
              <ul className="list-disc pl-5">
                {p.blocked.slice(0, 20).map((b) => (
                  <li key={`${b.line}-${b.text}`}>
                    line {b.line}: <code>{b.text}</code> – {b.why}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {p.tables.length > 0 && (
            <table className="w-full text-left" data-testid="data-tables">
              <thead className="text-slate-500 uppercase">
                <tr>
                  <th className="py-1 pr-3">Table</th>
                  <th className="py-1 pr-3">What happens</th>
                  <th className="py-1 pr-3">Rows</th>
                </tr>
              </thead>
              <tbody>
                {p.tables.map((t) => (
                  <tr key={t.name} className="border-t border-slate-800">
                    <td className="py-0.5 pr-3 font-mono">{t.name}</td>
                    <td className={`py-0.5 pr-3 ${t.actions.some((a) => /REMOVED|emptied|removed/.test(a)) ? 'text-red-300' : ''}`}>{t.actions.join(', ')}</td>
                    <td className="py-0.5 pr-3">{t.rows || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {p.skipped.length > 0 && (
            <details>
              <summary className="cursor-pointer text-slate-400">{p.skipped.length} statement(s) skipped</summary>
              <ul className="mt-1 list-disc pl-5 text-slate-400">
                {p.skipped.map((x) => (
                  <li key={`${x.line}-${x.text}`}>
                    line {x.line}: <code>{x.text}</code> – {x.why}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {p.canLoad ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-slate-700 pt-2">
              <label className="flex items-center gap-2 text-slate-200">
                <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="data-confirm" />I approve loading this into {p.database?.name}
              </label>
              <button className="btn-primary text-xs" disabled={!confirm || busy !== null} onClick={() => void doLoad()} data-testid="data-load">
                {busy === 'load' ? 'Loading…' : 'Load'}
              </button>
            </div>
          ) : (
            !view.canLoad && <p className="text-slate-400">Ask an administrator to approve and load it.</p>
          )}
        </div>
      )}
      {result && (
        <p className={`mt-3 rounded-md border p-2 text-sm ${result.ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-red-500/40 bg-red-500/10 text-red-300'}`} role="status" data-testid="data-result">
          {result.text}
        </p>
      )}
      {view.history.length > 0 && (
        <ul className="mt-3 space-y-0.5 text-xs text-slate-400" data-testid="data-history">
          {view.history.map((h) => (
            <li key={h.at}>
              <span className={h.ok ? 'text-emerald-300' : 'text-red-300'}>{h.ok ? '✓' : '✗'}</span> {new Date(h.at).toLocaleString()} · {h.by} · {h.source} → {h.database} · {h.summary}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-slate-500">{k}</dt>
      <dd className="truncate text-slate-200" title={v}>
        {v}
      </dd>
    </div>
  )
}

function AppEditor(props: {
  app: ProjectAppDetail
  all: ProjectAppDetail[]
  canApprove: boolean
  busy: string | null
  act: (key: string, run: () => Promise<{ ok: boolean; error?: string }>, done: string) => Promise<boolean>
}) {
  const a = props.app
  const [name, setName] = useState(a.name)
  const [role, setRole] = useState<AppRoleKey>(a.role)
  const [port, setPort] = useState(a.port === null ? '' : String(a.port))
  const [order, setOrder] = useState(String(a.startOrder))
  const [start, setStart] = useState(a.startScript ?? '')
  const [build, setBuild] = useState(a.buildScript ?? '')
  const [owns, setOwns] = useState(a.ownsMigrations)
  const [needs, setNeeds] = useState<string[]>(a.needsIds)
  const others = props.all.filter((x) => x.id !== a.id)
  const text = (s: string): string | null => a.scripts.find((x) => x.name === s)?.command ?? null
  const dirty =
    name !== a.name ||
    role !== a.role ||
    port !== (a.port === null ? '' : String(a.port)) ||
    order !== String(a.startOrder) ||
    start !== (a.startScript ?? '') ||
    build !== (a.buildScript ?? '') ||
    owns !== a.ownsMigrations ||
    [...needs].sort().join() !== [...a.needsIds].sort().join()

  const save = (): Promise<boolean> =>
    props.act(
      `app-${a.id}`,
      async () => {
        const r = await callBackend('projects:updateApp', {
          id: a.id,
          name,
          role,
          port: port.trim() === '' ? null : Number(port),
          startOrder: Number(order),
          startScript: start || null,
          buildScript: build || null,
          ownsMigrations: owns,
          needs
        })
        return r.ok ? r.data : r
      },
      `${name} saved.`
    )
  const approve = (yes: boolean): Promise<boolean> =>
    props.act(
      `approve-${a.id}`,
      async () => {
        const r = await callBackend('projects:approveCommands', { id: a.id, approve: yes })
        return r.ok ? r.data : r
      },
      yes ? `Scripts of ${a.name} approved.` : `Approval of ${a.name}'s scripts withdrawn.`
    )

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-4" data-testid={`detail-app-${a.id}`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="font-medium">{a.name}</span>
        <span className="rounded-full border border-slate-600 px-2 py-0.5 text-[11px] text-slate-300">{APP_ROLE_LABELS[a.role]}</span>
        {a.framework && <span className="text-xs text-slate-400">{a.framework}</span>}
        {a.commandsApproved ? (
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300" data-testid="app-approved">
            Scripts approved{a.approvedBy ? ` by ${a.approvedBy}` : ''}
          </span>
        ) : (
          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300" data-testid="app-not-approved">
            Scripts not approved
          </span>
        )}
        {!a.folderFound && <span className="text-xs text-red-300">! Folder not found</span>}
        <span className="ml-auto font-mono text-[11px] break-all text-slate-500">{a.path}</span>
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="text-xs text-slate-400">
          Name
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} data-testid="app-name" />
        </label>
        <label className="text-xs text-slate-400">
          Kind
          <select className={input} value={role} onChange={(e) => setRole(e.target.value as AppRoleKey)} data-testid="app-role">
            {APP_ROLES.map((r) => (
              <option key={r} value={r}>
                {APP_ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-400">
          Port
          <input className={input} inputMode="numeric" placeholder="none" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} data-testid="app-port" />
        </label>
        <label className="text-xs text-slate-400">
          Start order (0 = first)
          <input className={input} inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value.replace(/\D/g, '').slice(0, 2))} data-testid="app-order" />
        </label>
        <label className="text-xs text-slate-400 md:col-span-2">
          Start script
          <select className={input} value={start} onChange={(e) => setStart(e.target.value)} data-testid="app-start">
            <option value="">None</option>
            {a.scripts.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
          {start && <code className="mt-1 block text-[11px] break-all text-slate-400">runs: {text(start)}</code>}
        </label>
        <label className="text-xs text-slate-400 md:col-span-2">
          Build script
          <select className={input} value={build} onChange={(e) => setBuild(e.target.value)} data-testid="app-build">
            <option value="">None</option>
            {a.scripts.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
          {build && <code className="mt-1 block text-[11px] break-all text-slate-400">runs: {text(build)}</code>}
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-300">
        {others.length > 0 && (
          <span className="flex flex-wrap items-center gap-3" data-testid="app-needs">
            Needs running first:
            {others.map((o) => (
              <label key={o.id} className="flex items-center gap-1">
                <input type="checkbox" checked={needs.includes(o.id)} onChange={(e) => setNeeds(e.target.checked ? [...needs, o.id] : needs.filter((x) => x !== o.id))} />
                {o.name}
              </label>
            ))}
          </span>
        )}
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={owns} onChange={(e) => setOwns(e.target.checked)} data-testid="app-owns-migrations" />
          Runs the database migrations
        </label>
      </div>
      {a.scripts.length === 0 && <p className="mt-2 text-xs text-slate-500">No scripts were found in this app's package file, so DDCC has nothing it could run.</p>}
      {a.installScripts.length > 0 && (
        <p className="mt-2 text-xs text-amber-300">
          ! Runs scripts by itself when packages are installed: {a.installScripts.map((s) => `${s.name} (${s.command})`).join('; ')}
        </p>
      )}
      {a.notes.length > 0 && <p className="mt-1 text-xs text-slate-400">{a.notes.join(' ')}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn-primary text-xs" onClick={() => void save()} disabled={!dirty || props.busy !== null} data-testid="app-save">
          {props.busy === `app-${a.id}` ? 'Saving…' : 'Save app'}
        </button>
        {dirty && <span className="text-xs text-slate-400">Unsaved changes{a.commandsApproved && (start !== (a.startScript ?? '') || build !== (a.buildScript ?? '')) ? ' – changing a script withdraws the approval' : ''}</span>}
        {props.canApprove && !dirty && (a.startCommand || a.buildCommand) && (
          <span className="ml-auto flex items-center gap-2">
            {!a.commandsApproved ? (
              <button className="btn-secondary text-xs" onClick={() => void approve(true)} disabled={props.busy !== null || !a.folderFound} data-testid="app-approve" title="Allows DDCC to run exactly these scripts later">
                Approve: {[a.startCommand, a.buildCommand].filter(Boolean).join(' · ')}
              </button>
            ) : (
              <button className="btn-secondary text-xs" onClick={() => void approve(false)} disabled={props.busy !== null} data-testid="app-revoke">
                Withdraw approval
              </button>
            )}
          </span>
        )}
      </div>
      {props.canApprove && a.folderFound && <RunPanel app={a} />}
    </div>
  )
}

const RUN_CHIP: Record<RunningApp['status'], { text: string; cls: string }> = {
  starting: { text: 'Starting…', cls: 'border-sky-500/40 bg-sky-500/10 text-sky-300' },
  running: { text: 'Running', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
  stopping: { text: 'Stopping…', cls: 'border-slate-500/40 bg-slate-500/10 text-slate-300' },
  stopped: { text: 'Stopped', cls: 'border-slate-600 text-slate-400' },
  crashed: { text: 'Stopped by itself', cls: 'border-red-500/40 bg-red-500/10 text-red-300' }
}

function chipFor(run: RunningApp | null): { text: string; cls: string; key: string } {
  if (run?.task === 'install') {
    if (run.status === 'running' || run.status === 'starting') return { ...RUN_CHIP.starting, text: 'Installing packages…', key: 'installing' }
    if (run.status === 'stopping') return { ...RUN_CHIP.stopping, key: 'stopping' }
    if (run.status === 'crashed') return { ...RUN_CHIP.crashed, text: `Install failed${run.exitCode !== null ? ` (exit code ${run.exitCode})` : ''}`, key: 'install-failed' }
    return run.exitCode === 0 ? { ...RUN_CHIP.running, text: 'Packages installed', key: 'installed' } : { ...RUN_CHIP.stopped, text: 'Install stopped', key: 'install-stopped' }
  }
  const st = run?.status ?? 'stopped'
  const c = RUN_CHIP[st]
  return { ...c, text: c.text + (st === 'crashed' && run?.exitCode !== null && run?.exitCode !== undefined ? ` (exit code ${run.exitCode})` : ''), key: st }
}

/** Run / Stop (Phase 6 step 1) and Install packages (step 2) for one app, with live output. */
function RunPanel(props: { app: ProjectAppDetail }) {
  const a = props.app
  const [run, setRun] = useState<RunningApp | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [showOutput, setShowOutput] = useState(false)
  const [plan, setPlan] = useState<InstallPlan | null>(null)
  const [withScripts, setWithScripts] = useState(false)
  const count = useRef(0)
  const box = useRef<HTMLPreElement | null>(null)

  const refresh = useCallback(async () => {
    const st = await callBackend('runner:status', { appIds: [a.id] })
    const r = st.ok && st.data ? (st.data[0] ?? null) : null
    setRun(r)
    if (r && r.lineCount !== count.current) {
      const o = await callBackend('runner:output', { appId: a.id, after: count.current })
      if (o.ok && o.data) {
        // A new start begins again at line 0.
        const fresh = o.data.lineCount < count.current
        const got = o.data.lines
        count.current = o.data.lineCount
        setLines((prev) => (fresh ? got : [...prev, ...got]).slice(-1000))
      }
    }
  }, [a.id])

  const active = run?.status === 'starting' || run?.status === 'running' || run?.status === 'stopping'
  useEffect(() => {
    void refresh()
    const t = setInterval(() => void refresh(), active ? 1000 : 4000)
    return () => clearInterval(t)
  }, [refresh, active])
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines, showOutput])

  async function start(): Promise<void> {
    setBusy(true)
    setMsg(null)
    count.current = 0
    setLines([])
    const r = await callBackend('runner:start', { appId: a.id })
    setBusy(false)
    if (!r.ok || !r.data.ok) setMsg(r.ok ? (r.data as { error: string }).error : r.error)
    else setShowOutput(true)
    await refresh()
  }
  async function stop(): Promise<void> {
    setBusy(true)
    setMsg(null)
    const r = await callBackend('runner:stop', { appId: a.id })
    setBusy(false)
    if (!r.ok || !r.data.ok) setMsg(r.ok ? (r.data as { error: string }).error : r.error)
    await refresh()
  }
  async function askInstall(): Promise<void> {
    setMsg(null)
    setWithScripts(false)
    const r = await callBackend('runner:installPlan', { appId: a.id })
    if (!r.ok) return setMsg(r.error)
    if (!r.data.ok) return setMsg(r.data.error ?? 'Cannot install.')
    setPlan(r.data)
  }
  async function install(): Promise<void> {
    setBusy(true)
    setMsg(null)
    count.current = 0
    setLines([])
    const r = await callBackend('runner:install', { appId: a.id, allowScripts: withScripts, confirm: true })
    setBusy(false)
    if (!r.ok || !r.data.ok) setMsg(r.ok ? (r.data as { error: string }).error : r.error)
    else {
      setPlan(null)
      setShowOutput(true)
    }
    await refresh()
  }
  async function open(): Promise<void> {
    const r = await callBackend('runner:open', { appId: a.id })
    if (!r.ok || !r.data.ok) setMsg(r.ok ? (r.data as { error: string }).error : r.error)
  }

  const chip = chipFor(run)
  const canRun = a.commandsApproved && !!a.startCommand
  return (
    <div className="mt-3 rounded-md border border-slate-700/70 bg-slate-950/40 p-3" data-testid="app-run">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-400">On this computer:</span>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] ${chip.cls}`} data-testid="app-run-status" data-status={run?.status ?? 'stopped'} data-chip={chip.key}>
          {chip.text}
        </span>
        {run?.url && (
          <button className="font-mono text-sky-300 underline" onClick={() => void open()} data-testid="app-run-url">
            {run.url}
          </button>
        )}
        {run?.status === 'running' && run.exposure === 'local' && <span className="text-slate-500">only this computer can reach it</span>}
        {run?.task === 'run' && run.status === 'running' && run.health !== 'unknown' && (
          <span className={`rounded-full border px-2 py-0.5 text-[11px] ${run.health === 'ok' ? 'border-emerald-500/40 text-emerald-300' : 'border-red-500/40 bg-red-500/10 text-red-300'}`} data-testid="app-health" data-health={run.health} title={run.healthNote ?? ''}>
            {run.health === 'ok' ? 'Healthy' : 'Health check failing'}
          </span>
        )}
        {run && run.restarts > 0 && <span className="text-amber-300">restarted {run.restarts}× in 10 min</span>}
        <span className="ml-auto flex items-center gap-2">
          {lines.length > 0 && (
            <button className="btn-secondary text-xs" onClick={() => setShowOutput(!showOutput)} data-testid="app-run-toggle">
              {showOutput ? 'Hide output' : 'Show output'}
            </button>
          )}
          {active ? (
            <button className="btn-secondary text-xs" onClick={() => void stop()} disabled={busy || run?.status === 'stopping'} data-testid="app-stop">
              {busy ? 'Stopping…' : run?.task === 'install' ? 'Stop install' : 'Stop'}
            </button>
          ) : (
            <>
              <button className="btn-secondary text-xs" onClick={() => void askInstall()} disabled={busy || plan !== null} data-testid="app-install">
                Install packages…
              </button>
              {canRun && (
                <button className="btn-primary text-xs" onClick={() => void start()} disabled={busy} data-testid="app-run-start" title={`Runs ${a.startCommand} in ${a.path}`}>
                  {busy ? 'Starting…' : `Run (${a.startCommand})`}
                </button>
              )}
            </>
          )}
        </span>
      </div>
      {run?.status === 'running' && run.exposure === 'network' && (
        <p className="mt-2 text-xs text-amber-300" data-testid="app-run-exposed">
          ! This app listens on a network address, so other devices may reach it if Windows Firewall allows. Set it to listen on 127.0.0.1.
        </p>
      )}
      {!canRun && !active && <p className="mt-2 text-xs text-slate-500">To run this app, choose its start script and approve it above.</p>}
      {run && <RunSettings app={a} run={run} onSaved={refresh} />}
      {plan && !active && (
        <div className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-slate-300" data-testid="app-install-confirm">
          <p className="font-medium text-amber-200">Install the packages of {a.name}?</p>
          <p className="mt-1">
            Runs: <code className="font-mono text-slate-100" data-testid="app-install-command">{withScripts ? plan.commandWithScripts : plan.command}</code> in <span className="font-mono break-all">{a.path}</span>
          </p>
          {!plan.managerFound && <p className="mt-1 text-red-300">{plan.manager} is not installed on this computer (see the System tab).</p>}
          <ul className="mt-1 list-disc pl-5 text-slate-400">
            {plan.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {plan.projectCode.length > 0 && <p className="mt-1 text-amber-300">! {plan.manager} runs code from the project even without install scripts: {plan.projectCode.join('; ')}. This needs scripts allowed.</p>}
          <label className="mt-2 flex items-start gap-2">
            <input type="checkbox" checked={withScripts} onChange={(e) => setWithScripts(e.target.checked)} data-testid="app-install-scripts" />
            <span>
              Run install scripts (the packages' own setup programs{plan.ownScripts.length ? ` and this app's: ${plan.ownScripts.join('; ')}` : ''})
              {withScripts && plan.ownScripts.length > 0 && !plan.ownScriptsApproved && <span className="block text-red-300">This app's install scripts are not approved yet: approve its scripts above first.</span>}
            </span>
          </label>
          <div className="mt-2 flex gap-2">
            <button className="btn-primary text-xs" onClick={() => void install()} disabled={busy || !plan.managerFound || (withScripts && !plan.ownScriptsApproved) || (!withScripts && plan.projectCode.length > 0)} data-testid="app-install-go">
              {busy ? 'Starting…' : 'Install'}
            </button>
            <button className="btn-secondary text-xs" onClick={() => setPlan(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && (
        <p className="mt-2 text-xs text-red-300" data-testid="app-run-error">
          {msg}
        </p>
      )}
      {showOutput && (
        <pre ref={box} className="mt-2 max-h-64 overflow-auto rounded bg-black/50 p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap text-slate-300" data-testid="app-run-output">
          {lines.join('\n') || 'No output yet.'}
        </pre>
      )}
    </div>
  )
}

/** Health address and restart-after-crash for one app (Phase 6 step 3). */
function RunSettings(props: { app: ProjectAppDetail; run: RunningApp; onSaved: () => Promise<void> }) {
  const [path, setPath] = useState(props.run.healthPath ?? '')
  const [restart, setRestart] = useState(props.run.restartOnCrash)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const dirty = path !== (props.run.healthPath ?? '') || restart !== props.run.restartOnCrash
  async function save(): Promise<void> {
    setBusy(true)
    const r = await callBackend('runner:settings', { appId: props.app.id, healthPath: path, restartOnCrash: restart })
    setBusy(false)
    const ok = r.ok && r.data.ok
    setMsg({ text: ok ? 'Saved.' : r.ok ? (r.data as { error: string }).error : r.error, error: !ok })
    if (ok) await props.onSaved()
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400" data-testid="app-run-settings">
      <label className="flex items-center gap-1">
        Health address
        <input className="w-40 rounded border border-slate-600 bg-slate-900 px-2 py-0.5 font-mono text-slate-200" placeholder={props.app.port ? '/health (optional)' : 'needs a port'} value={path} onChange={(e) => setPath(e.target.value)} disabled={!props.app.port} data-testid="app-health-path" />
      </label>
      <label className="flex items-center gap-1" title="At most 3 times in 10 minutes">
        <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} data-testid="app-restart" />
        Start again if it stops by itself
      </label>
      {dirty && (
        <button className="btn-secondary text-xs" onClick={() => void save()} disabled={busy} data-testid="app-run-settings-save">
          Save
        </button>
      )}
      {msg && <span className={msg.error ? 'text-red-300' : 'text-emerald-300'}>{msg.text}</span>}
    </div>
  )
}

const STEP_LABEL: Record<ProjectStepState, string> = {
  waiting: 'Waiting',
  starting: 'Starting…',
  running: 'Running',
  already: 'Already running',
  failed: 'Did not start',
  skipped: 'Skipped',
  stopped: 'Stopped'
}
const STEP_CLS: Record<ProjectStepState, string> = {
  waiting: 'text-slate-400',
  starting: 'text-sky-300',
  running: 'text-emerald-300',
  already: 'text-emerald-300',
  failed: 'text-red-300',
  skipped: 'text-amber-300',
  stopped: 'text-slate-400'
}

/** Start / stop the whole project in order (Phase 6 step 3). */
function ProjectRunBar(props: { projectId: string }) {
  const [pr, setPr] = useState<ProjectRun | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => {
    const r = await callBackend('runner:projectStatus', { projectId: props.projectId })
    if (r.ok) setPr(r.data)
  }, [props.projectId])
  const moving = pr?.state === 'starting' || pr?.state === 'stopping'
  useEffect(() => {
    void refresh()
    const t = setInterval(() => void refresh(), moving ? 800 : 4000)
    return () => clearInterval(t)
  }, [refresh, moving])
  async function go(kind: 'runner:startProject' | 'runner:stopProject'): Promise<void> {
    setBusy(true)
    setMsg(null)
    const r = await callBackend(kind, { projectId: props.projectId })
    setBusy(false)
    if (!r.ok || !r.data.ok) setMsg(r.ok ? (r.data as { error: string }).error : r.error)
    await refresh()
  }
  return (
    <div className="mb-3 rounded-md border border-slate-700 bg-slate-900/40 p-3 text-xs" data-testid="project-run" data-state={pr?.state ?? 'idle'}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-slate-300">Whole project on this computer: apps it needs first, each checked before the next starts.</span>
        <span className="ml-auto flex gap-2">
          <button className="btn-primary text-xs" onClick={() => void go('runner:startProject')} disabled={busy || moving} data-testid="project-start">
            {pr?.state === 'starting' ? 'Starting…' : 'Start whole project'}
          </button>
          <button className="btn-secondary text-xs" onClick={() => void go('runner:stopProject')} disabled={busy || moving} data-testid="project-stop">
            {pr?.state === 'stopping' ? 'Stopping…' : 'Stop whole project'}
          </button>
        </span>
      </div>
      {pr && pr.steps.length > 0 && (
        <ol className="mt-2 space-y-0.5" data-testid="project-run-steps">
          {pr.steps.map((s, i) => (
            <li key={s.appId} data-state={s.state}>
              <span className="text-slate-500">{i + 1}.</span> <span className="text-slate-200">{s.name}</span> – <span className={STEP_CLS[s.state]}>{STEP_LABEL[s.state]}</span>
              {s.note && <span className="text-slate-500"> ({s.note})</span>}
            </li>
          ))}
        </ol>
      )}
      {pr?.message && (
        <p className={`mt-1 ${pr.state === 'failed' ? 'text-amber-300' : 'text-slate-400'}`} data-testid="project-run-message">
          {pr.message}
        </p>
      )}
      {msg && <p className="mt-1 text-red-300">{msg}</p>}
    </div>
  )
}

const SOURCE_TEXT: Record<SettingSource, [string, string]> = {
  database: ['from the project database', 'text-emerald-300'],
  ddcc: ['set by DDCC', 'text-emerald-300'],
  generated: ['random value made by DDCC', 'text-emerald-300'],
  entered: ['entered in DDCC', 'text-emerald-300'],
  projectFile: ["probably in the project's own .env (not opened)", 'text-slate-400'],
  missing: ['needs a value', 'text-amber-300']
}

/** Setup assistant step 3: what the project needs on this computer, and its settings filled in automatically. */
function ReadinessSection(props: { projectId: string; projectName: string; stamp: string }) {
  const [r, setR] = useState<ProjectReadiness | null>(null)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [fixing, setFixing] = useState<string | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [mariaPlan, setMariaPlan] = useState<MariaInstallPlan | null>(null)
  const [mariaBusy, setMariaBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const res = await callBackend('projects:readiness', { projectId: props.projectId })
    if (res.ok) setR(res.data)
    return res.ok ? res.data : null
  }, [props.projectId])
  useEffect(() => {
    void load()
  }, [load, props.stamp])
  // While a program installs, follow it and check again when it ends.
  useEffect(() => {
    if (!jobId) return
    const t = setInterval(() => {
      void callBackend('runtimes:jobs').then((j) => {
        const job = j.ok ? j.data.find((x) => x.id === jobId) : null
        if (job && job.state !== 'running') {
          setJobId(null)
          setMsg({ text: job.message, error: job.state === 'failed' })
          void load()
        }
      })
    }, 2000)
    return () => clearInterval(t)
  }, [jobId, load])

  const run = async (work: () => Promise<{ ok: boolean; error?: string; text?: string }>): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const out = await work()
    setBusy(false)
    setMsg(out.ok ? (out.text ? { text: out.text, error: false } : null) : { text: out.error ?? 'Failed.', error: true })
    await load()
  }
  const autoFill = (): Promise<void> =>
    run(async () => {
      const res = await callBackend('projects:autoFill', { projectId: props.projectId })
      if (!res.ok) return { ok: false, error: res.error }
      if (!res.data.ok) return { ok: false, error: res.data.error }
      const x = res.data.result
      return {
        ok: true,
        text: `${x.generated.length ? `Made random values for ${x.generated.join(', ')}. ` : ''}${x.useDatabase ? 'The apps get the database settings. ' : ''}${x.stillMissing.length ? `Still needed from you: ${x.stillMissing.join(', ')}.` : 'Nothing else is needed.'}`
      }
    })
  const save = (body: { useDatabase?: boolean; values?: Record<string, string | null>; generate?: string[] }, text: string): Promise<void> =>
    run(async () => {
      const res = await callBackend('projects:saveRunEnv', { projectId: props.projectId, ...body })
      if (!res.ok) return { ok: false, error: res.error }
      if (!res.data.ok) return { ok: false, error: res.data.error }
      setValues({})
      return { ok: true, text }
    })
  const createDb = (name: string, engine: 'postgresql' | 'mariadb'): Promise<void> =>
    run(async () => {
      const res = await callBackend('dbs:create', { label: props.projectName.slice(0, 80), name, projectId: props.projectId, engine })
      if (!res.ok) return { ok: false, error: res.error }
      if (!res.data.ok) return { ok: false, error: res.data.error ?? Object.values(res.data.fieldErrors ?? {}).join(' ') }
      await callBackend('projects:autoFill', { projectId: props.projectId })
      return { ok: true, text: `Database ${name} created; the apps get its settings when they start.` }
    })

  // MariaDB for MySQL projects: install (after confirming), then the project's database is created automatically.
  const openMaria = async (): Promise<void> => {
    setMsg(null)
    const res = await callBackend('mariadb:plan')
    if (!res.ok) return setMsg({ text: res.error, error: true })
    if (!res.data.ok) return setMsg({ text: res.data.error, error: true })
    setMariaPlan(res.data.plan)
  }
  const afterMaria = async (): Promise<void> => {
    const now = await load()
    const create = now?.checks.find((c) => c.action?.kind === 'createDatabase')?.action
    if (create?.kind === 'createDatabase') await createDb(create.name, create.engine)
  }
  const installMaria = async (): Promise<void> => {
    if (!mariaPlan) return
    const res = await callBackend('mariadb:install', { confirmToken: mariaPlan.confirmToken })
    setMariaPlan(null)
    if (!res.ok) return setMsg({ text: res.error, error: true })
    if (!res.data.ok) return setMsg({ text: res.data.error, error: true })
    setMariaBusy('Downloading MariaDB…')
    for (;;) {
      await new Promise((t) => setTimeout(t, 1500))
      const st = await callBackend('mariadb:status')
      if (!st.ok) break
      if (['downloading', 'installing', 'starting'].includes(st.data.state)) {
        setMariaBusy(st.data.state === 'downloading' ? `Downloading MariaDB ${st.data.percent ?? 0}%…` : st.data.message || 'Installing MariaDB…')
        continue
      }
      setMariaBusy(null)
      if (st.data.state !== 'running') return setMsg({ text: st.data.error ?? 'MariaDB did not start.', error: true })
      break
    }
    await afterMaria()
  }
  const startMaria = async (): Promise<void> => {
    setMariaBusy('Starting MariaDB…')
    const res = await callBackend('mariadb:startStop', { start: true })
    setMariaBusy(null)
    if (!res.ok) return setMsg({ text: res.error, error: true })
    if (!res.data.ok) return setMsg({ text: res.data.error, error: true })
    await afterMaria()
  }

  if (!r) return null
  const typed = Object.entries(values).filter(([, v]) => v.trim())
  return (
    <section className={`rounded-lg border p-4 ${r.ready ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-sky-500/40 bg-sky-500/5'}`} data-testid="readiness" data-ready={String(r.ready)}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="mr-auto text-sm font-semibold">{r.ready ? '✓ Ready to run on this computer' : 'Getting ready to run on this computer'}</h4>
        <button className="btn-secondary text-xs" onClick={() => void autoFill()} disabled={busy} data-testid="readiness-autofill">
          Fill in settings automatically
        </button>
        <button className="btn-secondary text-xs" onClick={() => void load()} disabled={busy}>
          Check again
        </button>
      </div>
      <ul className="mt-2 space-y-1 text-xs">
        {r.checks.map((c) => (
          <li key={c.key} className="flex flex-wrap items-center gap-2" data-testid={`readiness-${c.key}`} data-status={c.status}>
            <span className={`w-4 ${c.status === 'ok' ? 'text-emerald-300' : c.status === 'todo' ? 'text-amber-300' : 'text-slate-400'}`}>{c.status === 'ok' ? '✓' : c.status === 'todo' ? '!' : 'i'}</span>
            <span className="w-28 shrink-0 font-medium">{c.label}</span>
            <span className="text-slate-300">{c.detail}</span>
            {c.action?.kind === 'installRuntime' && (
              <button className="btn-primary ml-auto text-xs" disabled={busy || !!jobId} onClick={() => setFixing((c.action as { runtimeKey: string }).runtimeKey)} data-testid={`readiness-install-${c.action.runtimeKey}`}>
                {jobId ? 'Installing…' : 'Install'}
              </button>
            )}
            {c.action?.kind === 'createDatabase' && (
              <button
                className="btn-primary ml-auto text-xs"
                disabled={busy}
                onClick={() => {
                  const act = c.action as { name: string; engine: 'postgresql' | 'mariadb' }
                  void createDb(act.name, act.engine)
                }}
                data-testid="readiness-create-db"
              >
                Create database
              </button>
            )}
            {c.action?.kind === 'installMaria' && !mariaPlan && (
              <button className="btn-primary ml-auto text-xs" disabled={busy || !!mariaBusy} onClick={() => void openMaria()} data-testid="readiness-install-maria">
                {mariaBusy ?? 'Install MariaDB'}
              </button>
            )}
            {c.action?.kind === 'startMaria' && (
              <button className="btn-primary ml-auto text-xs" disabled={busy || !!mariaBusy} onClick={() => void startMaria()} data-testid="readiness-start-maria">
                {mariaBusy ?? 'Start MariaDB'}
              </button>
            )}
            {c.action?.kind === 'appPanel' && (
              <button
                className="btn-secondary ml-auto text-xs"
                onClick={() => document.querySelector(`[data-testid="detail-app-${(c.action as { appId: string }).appId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              >
                Show app
              </button>
            )}
          </li>
        ))}
      </ul>

      {mariaPlan && (
        <div className="mt-2 space-y-1 rounded-md border border-sky-500/40 bg-sky-500/10 p-3 text-xs" data-testid="readiness-maria-plan">
          <p>
            DDCC will download MariaDB {mariaPlan.version} (about {mariaPlan.sizeMB} MB, free and open-source) from the official MariaDB site, check its fingerprint, run it on this computer only, and then create this project's
            database and login.
          </p>
          <p className="break-all text-slate-400">{mariaPlan.url}</p>
          <div className="flex gap-2 pt-1">
            <button className="btn-primary text-xs" onClick={() => void installMaria()} data-testid="readiness-maria-confirm">
              Download and install
            </button>
            <button className="btn-secondary text-xs" onClick={() => setMariaPlan(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {mariaBusy && !mariaPlan && <p className="mt-1 text-xs text-sky-200">{mariaBusy}</p>}

      {(r.settings.length > 0 || r.database) && (
        <div className="mt-3 border-t border-slate-700/60 pt-2 text-xs" data-testid="readiness-settings">
          <div className="mb-1 font-medium">Settings the apps get when DDCC starts them</div>
          <p className="mb-2 text-slate-400">
            Given as environment variables: the project's files are not changed. Values are stored encrypted and never shown again.
            {r.envFiles.length > 0 && ` The project also has its own ${r.envFiles.join(', ')}; values set here take priority over it.`}
          </p>
          {r.database && (
            <label className="mb-2 flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={r.useDatabase}
                disabled={busy}
                onChange={(e) => void save({ useDatabase: e.target.checked }, e.target.checked ? 'The apps get the database settings.' : 'The apps no longer get the database settings.')}
                data-testid="readiness-use-db"
              />
              <span>
                Give the apps the settings of database <span className="font-mono">{r.database.name}</span> ({r.databaseKeys.slice(0, 6).join(', ')} …)
              </span>
            </label>
          )}
          {r.settings.length > 0 && (
            <table className="w-full">
              <tbody>
                {r.settings.map((st) => (
                  <tr key={st.key} className="border-t border-slate-700/40" data-testid={`setting-${st.key}`} data-source={st.source}>
                    <td className="py-1 pr-2 font-mono">{st.key}</td>
                    <td className={`py-1 pr-2 ${SOURCE_TEXT[st.source][1]}`}>{SOURCE_TEXT[st.source][0]}</td>
                    <td className="py-1">
                      {st.source !== 'database' && st.source !== 'ddcc' && (
                        <div className="flex items-center gap-1">
                          <input
                            type="password"
                            autoComplete="off"
                            className={`${input} py-0.5 text-xs`}
                            placeholder={st.source === 'missing' ? 'value' : 'new value (optional)'}
                            value={values[st.key] ?? ''}
                            onChange={(e) => setValues((v) => ({ ...v, [st.key]: e.target.value }))}
                            data-testid={`setting-input-${st.key}`}
                          />
                          {st.canGenerate && (
                            <button className="btn-secondary shrink-0 px-2 py-0.5 text-xs" disabled={busy} onClick={() => void save({ generate: [st.key] }, `New random value made for ${st.key}.`)}>
                              Random
                            </button>
                          )}
                          {(st.source === 'entered' || st.source === 'generated') && (
                            <button className="btn-secondary shrink-0 px-2 py-0.5 text-xs" disabled={busy} onClick={() => void save({ values: { [st.key]: null } }, `${st.key} removed.`)}>
                              Remove
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {typed.length > 0 && (
            <button className="btn-primary mt-2 text-xs" disabled={busy} onClick={() => void save({ values: Object.fromEntries(typed) }, `Saved ${typed.map(([k]) => k).join(', ')}.`)} data-testid="settings-save">
              Save {typed.length} value(s)
            </button>
          )}
        </div>
      )}
      {msg && (
        <p className={`mt-2 text-xs ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="readiness-message">
          {msg.text}
        </p>
      )}
      {fixing && (
        <FixDialog
          runtimeKey={fixing}
          installRunning={!!jobId}
          onClose={() => setFixing(null)}
          onStarted={(job) => {
            setFixing(null)
            setJobId(job.id)
            setMsg({ text: job.message, error: false })
          }}
        />
      )}
    </section>
  )
}

/** Phase 9 step 4: check for new commits, pull (fast-forward only) and push (never forced), signed in with a saved GitHub connection. */
function SyncBox(props: { projectId: string; repo: GitRepoView; accounts: GitHubAccount[]; account: string; setAccount: (id: string) => void; onDone: () => void }) {
  const r = props.repo
  const onGitHub = r.remotes.some((m) => /github\.com/i.test(m.url))
  const account = props.account
  const setAccount = props.setAccount
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const act = async (action: 'fetch' | 'pull' | 'push'): Promise<void> => {
    setBusy(action)
    setMsg(null)
    const res = await callBackend('git:remote', { projectId: props.projectId, repo: r.path, action, connectionId: account })
    setBusy(null)
    if (!res.ok) return setMsg({ text: res.error, error: true })
    if (!res.data.ok) return setMsg({ text: res.data.error, error: true })
    setMsg({ text: res.data.message, error: false })
    props.onDone()
  }
  const noBranch = r.detached || !r.branch
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="git-remote-box">
      <label className="flex items-center gap-1 text-slate-400">
        Sign in with
        <select className={`${inputCompact} w-48`} value={account} onChange={(e) => setAccount(e.target.value)} data-testid="git-account">
          <option value="">no saved connection</option>
          {props.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <button className="btn-secondary text-xs" disabled={!!busy || noBranch} onClick={() => void act('fetch')} data-testid="git-fetch">
        {busy === 'fetch' ? 'Checking…' : 'Check for new commits'}
      </button>
      <button className="btn-secondary text-xs" disabled={!!busy || noBranch || !r.upstream} onClick={() => void act('pull')} data-testid="git-pull" title="Brings in new commits only when nothing has to be merged; never overwrites your uncommitted work.">
        {busy === 'pull' ? 'Pulling…' : r.behind ? `Pull ${r.behind}` : 'Pull'}
      </button>
      <button className="btn-secondary text-xs" disabled={!!busy || noBranch} onClick={() => void act('push')} data-testid="git-push" title="Sends your commits; never forced.">
        {busy === 'push' ? 'Pushing…' : !r.upstream ? 'Push (new on remote)' : r.ahead ? `Push ${r.ahead}` : 'Push'}
      </button>
      {props.accounts.length === 0 && onGitHub && <span className="text-slate-500">Private repositories: add a GitHub connection in Websites › Hosting accounts.</span>}
      {msg && (
        <span className={`w-full ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="git-remote-message">
          {msg.text}
        </span>
      )}
    </div>
  )
}

/** Phase 9 step 5: release tags – an annotated tag on the current commit (never moved or replaced), sent to the remote if wanted. */
function TagBox(props: { projectId: string; repo: GitRepoView; connectionId: string; onDone: () => void }) {
  const r = props.repo
  const latest = r.tags.find((t) => /^v?\d+\.\d+\.\d+$/.test(t.name))
  const next = (part: 0 | 1 | 2): string => {
    if (!latest) return ['v1.0.0', 'v0.1.0', 'v0.0.1'][part]!
    const prefix = latest.name.startsWith('v') ? 'v' : ''
    const [a, b, c] = latest.name.replace(/^v/, '').split('.').map(Number) as [number, number, number]
    return prefix + (part === 0 ? `${a + 1}.0.0` : part === 1 ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`)
  }
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [send, setSend] = useState(r.remotes.length > 0)
  const [idName, setIdName] = useState('')
  const [idEmail, setIdEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const act = async (action: 'create' | 'push', tag: string): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const res = await callBackend('git:tag', {
      projectId: props.projectId,
      repo: r.path,
      action,
      name: tag,
      message: note,
      push: send,
      connectionId: props.connectionId,
      identity: r.identity ? undefined : { name: idName, email: idEmail }
    })
    setBusy(false)
    if (!res.ok) return setMsg({ text: res.error, error: true })
    if (!res.data.ok) return setMsg({ text: res.data.error, error: true })
    setMsg({ text: res.data.message, error: false })
    if (action === 'create') {
      setName('')
      setNote('')
    }
    props.onDone()
  }
  return (
    <div className="mt-3 border-t border-slate-700/70 pt-2" data-testid="git-tags">
      <div className="mb-1 text-slate-400">Release tags</div>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputCompact} w-32 font-mono`} placeholder={next(2)} value={name} onChange={(e) => setName(e.target.value)} data-testid="git-tag-name" />
        {(['major', 'minor', 'patch'] as const).map((k, i) => (
          <button key={k} className="rounded border border-slate-600 px-1.5 py-0.5 text-slate-300 hover:bg-slate-700" onClick={() => setName(next(i as 0 | 1 | 2))} title={`Next ${k} version`} data-testid={`git-tag-${k}`}>
            {next(i as 0 | 1 | 2)}
          </button>
        ))}
        <input className={`${inputCompact} min-w-48 flex-1`} placeholder="Release note: what is in this version" value={note} onChange={(e) => setNote(e.target.value)} data-testid="git-tag-note" />
        {!r.identity && (
          <>
            <input className={`${inputCompact} w-32`} placeholder="Your name" value={idName} onChange={(e) => setIdName(e.target.value)} />
            <input className={`${inputCompact} w-44`} placeholder="Email" value={idEmail} onChange={(e) => setIdEmail(e.target.value)} />
          </>
        )}
        {r.remotes.length > 0 && (
          <label className="flex items-center gap-1 text-slate-400">
            <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} data-testid="git-tag-send" />
            send to {r.remotes[0]!.name}
          </label>
        )}
        <button className="btn-secondary text-xs" disabled={busy || !name.trim() || !note.trim()} onClick={() => void act('create', name.trim())} data-testid="git-tag-create">
          {busy ? 'Working…' : 'Tag this version'}
        </button>
      </div>
      <p className="mt-1 text-slate-500">Marks the last commit ({r.commits[0]?.short ?? 'none yet'}). A tag is never moved or replaced.</p>
      {msg && (
        <p className={msg.error ? 'text-red-300' : 'text-emerald-300'} data-testid="git-tag-message">
          {msg.text}
        </p>
      )}
      {r.tags.length > 0 && (
        <ul className="mt-1 max-h-32 space-y-0.5 overflow-auto" data-testid="git-tag-list">
          {r.tags.map((t) => (
            <li key={t.name} className="flex items-center gap-2" data-tag={t.name}>
              <span className="font-mono text-amber-200">{t.name}</span>
              <span className="font-mono text-slate-500">{t.commit}</span>
              {t.atHead && <span className="text-emerald-400">current commit</span>}
              <span className="truncate text-slate-300">{t.message}</span>
              <span className="ml-auto shrink-0 text-slate-500">{t.date ? new Date(t.date).toLocaleDateString() : ''}</span>
              {r.remotes.length > 0 && (
                <button className="rounded border border-slate-600 px-1.5 text-slate-300 hover:bg-slate-700" disabled={busy} onClick={() => void act('push', t.name)} title="Send this tag to the remote (never replaces one there)" data-testid="git-tag-push">
                  Send
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Phase 9 step 3: switch to another branch (refused with uncommitted work) or create one. */
function BranchBox(props: { projectId: string; repo: GitRepoView; onDone: () => void }) {
  const r = props.repo
  const others = r.branches.filter((b) => !b.current)
  const remoteOnly = r.remoteBranches.filter((rb) => !r.branches.some((b) => b.name === rb.slice(rb.indexOf('/') + 1)))
  const [target, setTarget] = useState('')
  const [name, setName] = useState('')
  const [switchTo, setSwitchTo] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const act = async (action: 'create' | 'switch', branch: string): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const res = await callBackend('git:branch', { projectId: props.projectId, repo: r.path, action, name: branch, switchTo })
    setBusy(false)
    if (!res.ok) return setMsg({ text: res.error, error: true })
    if (!res.data.ok) return setMsg({ text: res.data.error, error: true })
    setMsg({ text: res.data.message, error: false })
    setName('')
    setTarget('')
    props.onDone()
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="git-branches">
      <select className={`${inputCompact} w-56`} value={target} onChange={(e) => setTarget(e.target.value)} data-testid="git-branch-select">
        <option value="">Switch to branch…</option>
        {others.length > 0 && (
          <optgroup label="On this computer">
            {others.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </optgroup>
        )}
        {remoteOnly.length > 0 && (
          <optgroup label="On the remote (as of the last fetch)">
            {remoteOnly.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <button className="btn-secondary text-xs" disabled={busy || !target} onClick={() => void act('switch', target)} data-testid="git-switch">
        Switch
      </button>
      <span className="mx-1 text-slate-600">|</span>
      <input className={`${inputCompact} w-44`} placeholder="new-branch-name" value={name} onChange={(e) => setName(e.target.value)} data-testid="git-new-branch" />
      <label className="flex items-center gap-1 text-slate-400">
        <input type="checkbox" checked={switchTo} onChange={(e) => setSwitchTo(e.target.checked)} />
        switch to it
      </label>
      <button className="btn-secondary text-xs" disabled={busy || !name.trim()} onClick={() => void act('create', name.trim())} data-testid="git-create-branch">
        Create branch
      </button>
      {msg && (
        <span className={`w-full ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="git-branch-message">
          {msg.text}
        </span>
      )}
    </div>
  )
}

/** Phase 9 step 2: tick the files, write a message, commit; warnings about secrets first. */
function CommitBox(props: { projectId: string; repo: GitRepoView; onDone: () => void }) {
  const r = props.repo
  const paths = [...new Set(r.changes.map((c) => c.path))]
  const [picked, setPicked] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [warnings, setWarnings] = useState<GitCommitWarning[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [needIdentity, setNeedIdentity] = useState(!r.identity)
  useEffect(() => {
    setPicked((p) => p.filter((x) => paths.includes(x)))
    setNeedIdentity(!r.identity)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r])
  const toggle = (p: string): void => {
    setWarnings(null)
    setPicked((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]))
  }
  const commit = async (acceptWarnings: boolean): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const res = await callBackend('git:commit', {
      projectId: props.projectId,
      repo: r.path,
      files: picked,
      message,
      acceptWarnings,
      ...(needIdentity ? { identity: { name, email } } : {})
    })
    setBusy(false)
    if (!res.ok) return setMsg({ text: res.error, error: true })
    const d = res.data
    if (!d.ok) {
      if (d.warnings) setWarnings(d.warnings)
      if (d.needIdentity) setNeedIdentity(true)
      return setMsg({ text: d.error, error: true })
    }
    setWarnings(null)
    setPicked([])
    setMessage('')
    setMsg({ text: `Committed ${d.short}.`, error: false })
    props.onDone()
  }
  const stateOf = (p: string): string =>
    r.changes
      .filter((c) => c.path === p)
      .map((c) => c.state + (c.staged ? ' (staged)' : ''))
      .join(', ')
  return (
    <div data-testid="git-commit">
      {paths.length > 0 && (
        <div className="mb-1 flex gap-2">
          <button className="text-sky-300 hover:underline" onClick={() => (setWarnings(null), setPicked(paths))} data-testid="git-tick-all">
            Tick all
          </button>
          <button className="text-sky-300 hover:underline" onClick={() => (setWarnings(null), setPicked([]))}>
            Untick all
          </button>
          {r.changesTotal > r.changes.length && <span className="text-slate-500">(first {r.changes.length} shown)</span>}
        </div>
      )}
      <ul className="max-h-40 space-y-0.5 overflow-auto">
        {paths.map((p) => {
          const st = stateOf(p)
          return (
            <li key={p}>
              <label className="flex cursor-pointer gap-2">
                <input type="checkbox" checked={picked.includes(p)} onChange={() => toggle(p)} disabled={st.includes('conflict')} data-testid="git-file" data-path={p} />
                <span className={`w-28 shrink-0 ${st.includes('conflict') ? 'text-red-300' : st.startsWith('untracked') ? 'text-slate-500' : 'text-amber-300'}`}>{st}</span>
                <span className="font-mono break-all text-slate-300">{p}</span>
              </label>
            </li>
          )
        })}
      </ul>
      {paths.length > 0 && (
        <div className="mt-2 space-y-2">
          <textarea
            className={`${input} h-16 text-xs`}
            placeholder="Commit message: what changed and why"
            value={message}
            maxLength={5000}
            onChange={(e) => setMessage(e.target.value)}
            data-testid="git-message"
          />
          {needIdentity && (
            <div className="grid gap-2 sm:grid-cols-2">
              <p className="text-slate-400 sm:col-span-2">Git does not know who is committing on this computer. This name and email are written into the commit (visible to anyone who sees the repository).</p>
              <input className={`${input} text-xs`} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} data-testid="git-name" />
              <input className={`${input} text-xs`} placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="git-email" />
            </div>
          )}
          {warnings && warnings.length > 0 && (
            <div className="rounded-md border border-red-500/50 bg-red-950/40 p-2" data-testid="git-warnings">
              <p className="font-semibold text-red-200">These look like secrets. Anyone who can see the repository can read them, also after a later deletion (it stays in the history).</p>
              <ul className="mt-1 space-y-0.5">
                {warnings.map((w, i) => (
                  <li key={i}>
                    <span className="font-mono text-slate-200">
                      {w.file}
                      {w.line ? `:${w.line}` : ''}
                    </span>{' '}
                    – <span className="text-slate-300">{w.why}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex gap-2">
                <button className="btn-secondary text-xs" onClick={() => setWarnings(null)}>
                  Go back and untick them
                </button>
                <button className="btn-secondary border-red-500/60 text-xs text-red-200" onClick={() => void commit(true)} disabled={busy} data-testid="git-commit-anyway">
                  Commit anyway
                </button>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button className="btn-primary text-xs" disabled={busy || picked.length === 0 || !message.trim()} onClick={() => void commit(false)} data-testid="git-commit-button">
              {busy ? 'Committing…' : `Commit ${picked.length} file(s)`}
            </button>
            <span className="text-slate-500">Only the ticked files are committed. Nothing is sent to GitHub.</span>
          </div>
        </div>
      )}
      {msg && (
        <p className={`mt-1 ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="git-commit-message">
          {msg.text}
        </p>
      )}
    </div>
  )
}

const FIT_STYLE = { good: 'border-emerald-700 bg-emerald-950/40 text-emerald-200', changes: 'border-amber-700 bg-amber-950/30 text-amber-200', no: 'border-slate-700 bg-slate-900/40 text-slate-500' } as const
const FIT_TEXT = { good: 'Suits it', changes: 'Possible with changes', no: 'Does not suit it' } as const

/** Phase 13 step 1: where each app could be published, and the provider facts – shown before anything is deployed. */
function DeploySection(props: { projectId: string }) {
  const [plan, setPlan] = useState<ProjectDeployPlan | null>(null)
  const [open, setOpen] = useState<{ appId: string; key: DeployTargetKey } | null>(null)
  const [views, setViews] = useState<AppDeployView[]>([])
  const [connections, setConnections] = useState<HostingConnectionRow[]>([])
  const [servers, setServers] = useState<DeployServerRow[]>([])
  const loadServers = useCallback(async () => {
    const r = await callBackend('server:list')
    if (r.ok && r.data) setServers(r.data)
  }, [])
  const loadViews = useCallback(async () => {
    const r = await callBackend('deploy:view', { projectId: props.projectId })
    if (r.ok && r.data) setViews(r.data)
  }, [props.projectId])
  useEffect(() => {
    void callBackend('deploy:plan', { projectId: props.projectId }).then((r) => {
      if (r.ok) setPlan(r.data)
    })
    void callBackend('hosting:list').then((r) => {
      if (r.ok) setConnections(r.data.filter((c) => c.usableHere))
    })
    void loadViews()
    void loadServers()
  }, [props.projectId, loadViews, loadServers])
  // Follow deployments in progress.
  const busyDeploy = views.some((v) => v.history.some((h) => !DEPLOY_FINAL.includes(h.state)))
  useEffect(() => {
    if (!busyDeploy) return
    const t = setInterval(() => void loadViews(), 2000)
    return () => clearInterval(t)
  }, [busyDeploy, loadViews])
  if (!plan) return null
  return (
    <section className="rounded-lg border border-slate-700 bg-slate-900/40 p-4" data-testid="deploy-section">
      <h4 className="mb-1 text-sm font-semibold">Publish online</h4>
      <p className="mb-3 text-xs text-slate-400">
        Optional. What each app needs from a public host and which hosts suit it. Nothing is pushed or published until you confirm a deployment, after seeing its costs and terms; DDCC never subscribes to a paid plan, changes nothing in your hosting account and never opens this computer to the internet. Facts are
        the providers&apos; published terms with the date they were read – confirm on the linked pages before relying on them.
      </p>
      {plan.apps.length === 0 && <p className="text-xs text-slate-500">This project has no apps.</p>}
      <div className="space-y-4">
        {byRole(plan.apps).map(([role, list]) => (
          <div key={role} className="space-y-3" data-testid="deploy-role-group" data-role={role}>
            <h5 className="text-xs font-semibold tracking-wider text-sky-300 uppercase">{APP_ROLE_LABELS[role]}</h5>
            {list.map((a) => {
          const shown = open?.appId === a.appId ? DEPLOY_TARGETS.find((t) => t.key === open.key) : null
          const fit = shown ? a.targets.find((t) => t.key === shown.key) : null
          return (
            <div key={a.appId} className="rounded-md border border-slate-700/70 bg-slate-950/40 p-3 text-xs" data-testid="deploy-app" data-app={a.name} data-kind={a.kind}>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-semibold text-slate-100">{a.name}</span>
                <span className="text-slate-400">{a.kindText}</span>
              </div>
              {(a.buildCommand || a.outputDir) && a.kind !== 'not-web' && (
                <p className="mt-1 text-slate-500">
                  {a.buildCommand && (
                    <>
                      Build: <span className="font-mono text-slate-300">{a.buildCommand}</span>
                    </>
                  )}
                  {a.outputDir && a.outputDir !== '.' && (
                    <>
                      {a.buildCommand ? ' → ' : 'Files: '}
                      <span className="font-mono text-slate-300">{a.outputDir}</span>
                    </>
                  )}
                </p>
              )}
              {a.notes.map((n) => (
                <p key={n} className="mt-1 text-amber-300" data-testid="deploy-note">
                  ! {n}
                </p>
              ))}
              {a.kind !== 'not-web' && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {a.targets.map((t) => {
                    const info = DEPLOY_TARGETS.find((x) => x.key === t.key)!
                    const active = open?.appId === a.appId && open.key === t.key
                    return (
                      <button
                        key={t.key}
                        className={`rounded-md border px-2 py-1 text-left ${FIT_STYLE[t.fit]} ${active ? 'ring-2 ring-sky-500' : ''}`}
                        onClick={() => setOpen(active ? null : { appId: a.appId, key: t.key })}
                        title={t.why}
                        data-testid="deploy-target"
                        data-target={t.key}
                        data-fit={t.fit}
                      >
                        <span className="block font-medium">{info.label}</span>
                        <span className="block text-[11px] opacity-80">
                          {FIT_TEXT[t.fit]}
                          {t.connected ? ' · account connected' : ''}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
              {shown && fit && (
                <dl className="mt-3 grid gap-x-3 gap-y-1.5 rounded-md border border-slate-600 bg-slate-900/70 p-3 md:grid-cols-[11rem_1fr]" data-testid="deploy-facts">
                  <dt className="text-slate-400">Provider</dt>
                  <dd className="text-slate-100">{shown.label}</dd>
                  <dt className="text-slate-400">For this app</dt>
                  <dd className={fit.fit === 'good' ? 'text-emerald-300' : fit.fit === 'changes' ? 'text-amber-300' : 'text-slate-400'}>
                    {FIT_TEXT[fit.fit]}: {fit.why}
                  </dd>
                  <dt className="text-slate-400">Deployment method</dt>
                  <dd>{shown.method}</dd>
                  <dt className="text-slate-400">Costs</dt>
                  <dd>
                    {shown.costs}{' '}
                    {shown.pricingUrl && <span className="font-mono text-sky-300">{shown.pricingUrl}</span>}
                  </dd>
                  <dt className="text-slate-400">Free tier</dt>
                  <dd>{shown.freeTier}</dd>
                  <dt className="text-slate-400">Storage and bandwidth</dt>
                  <dd>{shown.limits}</dd>
                  <dt className="text-slate-400">Commercial use</dt>
                  <dd>{shown.commercialUse}</dd>
                  <dt className="text-slate-400">Credentials needed</dt>
                  <dd>
                    {shown.credentials} {fit.connected ? <span className="text-emerald-300">(an account is connected)</span> : shown.hostingProvider ? <span className="text-slate-500">(no account connected yet)</span> : null}
                  </dd>
                  <dt className="text-slate-400">Not possible there</dt>
                  <dd>{shown.cannot}</dd>
                  <dt className="text-slate-400">Terms / limits page</dt>
                  <dd className="font-mono text-sky-300">{shown.termsUrl || '–'}</dd>
                  <dt className="text-slate-400">Facts read</dt>
                  <dd className="text-slate-500">{shown.checked}</dd>
                </dl>
              )}
              {a.kind !== 'not-web' && <DeployBox app={a} view={views.find((v) => v.appId === a.appId) ?? null} connections={connections} onChanged={() => void loadViews()} />}
              {a.kind !== 'not-web' && a.targets.some((t) => t.key === 'VPS' && t.fit !== 'no') && (
                <ServerDeployBox
                  app={a}
                  view={views.find((v) => v.appId === a.appId) ?? null}
                  servers={servers}
                  onServersChanged={() => void loadServers()}
                  onChanged={() => {
                    void loadViews()
                    void loadServers()
                  }}
                />
              )}
            </div>
          )
        })}
          </div>
        ))}
      </div>
    </section>
  )
}

const PROVIDER_OF: Record<GitDeployTarget, HostingConnectionRow['provider']> = { VERCEL: 'VERCEL', NETLIFY: 'NETLIFY', CLOUDFLARE_PAGES: 'CLOUDFLARE', GITHUB_PAGES: 'GITHUB' }
const STATE_STYLE: Record<string, string> = { ready: 'text-emerald-300', error: 'text-red-300', canceled: 'text-slate-400', timeout: 'text-amber-300', unknown: 'text-amber-300' }
const STATE_TEXT: Record<string, string> = { uploading: 'Uploading…', pushing: 'Pushing…', waiting: 'Waiting for the build…', building: 'Building…', ready: 'Ready', error: 'Failed', canceled: 'Canceled', timeout: 'No result in time', unknown: 'Not followed' }

/** Phase 13 step 2: link the app to its hosting project, deploy through Git after confirming the facts, history. */
function DeployBox(props: { app: AppDeployPlan; view: AppDeployView | null; connections: HostingConnectionRow[]; onChanged: () => void }) {
  const a = props.app
  const link = props.view?.link ?? null
  const choices = a.targets.filter((t) => t.key !== 'VPS' && t.fit !== 'no').map((t) => t.key as GitDeployTarget)
  const [target, setTarget] = useState<GitDeployTarget | ''>('')
  const [conn, setConn] = useState('')
  const [resources, setResources] = useState<Array<{ id: string; name: string; detail: string }> | null>(null)
  const [resource, setResource] = useState('')
  const [prep, setPrep] = useState<DeployPreparation | null>(null)
  const [upload, setUpload] = useState<UploadPreparation | null>(null)
  const [uploadProd, setUploadProd] = useState(true)
  const [github, setGithub] = useState('')
  const [accept, setAccept] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const conns = target ? props.connections.filter((c) => c.provider === PROVIDER_OF[target]) : []
  const githubConns = props.connections.filter((c) => c.provider === 'GITHUB')
  const run = async (f: () => Promise<{ ok: boolean; error?: string; text?: string }>): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const r = await f()
    setBusy(false)
    if (!r.ok) setMsg({ text: r.error ?? 'Failed.', error: true })
    else if (r.text) setMsg({ text: r.text, error: false })
  }
  const showProjects = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('deploy:resources', { connectionId: conn, target })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setResources(r.data.resources)
      return { ok: true, text: r.data.resources.length ? undefined : 'This token cannot see any projects.' }
    })
  const doLink = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('deploy:link', { appId: a.appId, target: target as GitDeployTarget, connectionId: conn, resourceId: resource })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setResources(null)
      props.onChanged()
      return { ok: true }
    })
  const unlink = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('deploy:link', { appId: a.appId, unlink: true })
      if (r.ok && r.data.ok) props.onChanged()
      return r.ok ? r.data : { ok: false, error: r.error }
    })
  const prepare = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('deploy:prepare', { appId: a.appId })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setPrep(r.data.prep)
      setAccept(false)
      setGithub(githubConns[0]?.id ?? '')
      return { ok: true }
    })
  const start = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('deploy:start', { token: prep!.token, githubConnectionId: github || undefined, acceptTerms: accept })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setPrep(null)
      props.onChanged()
      return { ok: true }
    })
  const prepareUpload = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('deploy:uploadPrepare', { appId: a.appId, production: uploadProd })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setUpload(r.data.prep)
      setAccept(false)
      return { ok: true }
    })
  const startUpload = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('deploy:uploadStart', { token: upload!.token, acceptTerms: accept })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setUpload(null)
      props.onChanged()
      return { ok: true }
    })
  const canUpload = !!link && (link.target === 'NETLIFY' || link.target === 'CLOUDFLARE_PAGES') && (a.kind === 'static' || a.kind === 'static-build')
  const facts = prep ? DEPLOY_TARGETS.find((t) => t.key === prep.target)! : upload ? DEPLOY_TARGETS.find((t) => t.key === upload.target)! : null
  return (
    <div className="mt-3 rounded-md border border-slate-700 bg-slate-900/50 p-3" data-testid="deploy-box" data-app={a.name}>
      <div className="mb-2 font-semibold text-slate-200">Deploy through Git</div>
      {!link ? (
        choices.length === 0 ? (
          <p className="text-slate-500">None of the Git-based hosts suits this app (see above); your own server is below.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <select className={inputCompact} value={target} onChange={(e) => { setTarget(e.target.value as GitDeployTarget); setConn(''); setResources(null) }} data-testid="deploy-link-target">
              <option value="">Host…</option>
              {choices.map((k) => (
                <option key={k} value={k}>
                  {DEPLOY_TARGETS.find((t) => t.key === k)!.label}
                </option>
              ))}
            </select>
            {target && (
              <select className={inputCompact} value={conn} onChange={(e) => { setConn(e.target.value); setResources(null) }} data-testid="deploy-link-connection">
                <option value="">{conns.length ? 'Account…' : 'No account connected (Websites › Hosting accounts)'}</option>
                {conns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            )}
            {conn && (
              <button className="btn-secondary text-xs" disabled={busy} onClick={() => void showProjects()} data-testid="deploy-show-projects">
                Show projects
              </button>
            )}
            {resources && resources.length > 0 && (
              <>
                <select className={`${inputCompact} w-56`} value={resource} onChange={(e) => setResource(e.target.value)} data-testid="deploy-link-resource">
                  <option value="">Project…</option>
                  {resources.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <button className="btn-secondary text-xs" disabled={busy || !resource} onClick={() => void doLink()} data-testid="deploy-link">
                  Link
                </button>
              </>
            )}
          </div>
        )
      ) : (
        <div className="flex flex-wrap items-center gap-2" data-testid="deploy-linked">
          <span>
            Linked to <span className="text-slate-100">{DEPLOY_TARGETS.find((t) => t.key === link.target)!.label}</span>: <span className="font-mono text-slate-100">{link.resourceName}</span>
            <span className="text-slate-500"> · production branch {link.productionBranch ?? 'not reported'} · account {link.connectionLabel}</span>
          </span>
          <button className="btn-primary ml-auto text-xs" disabled={busy || !!prep || !!upload} onClick={() => void prepare()} data-testid="deploy-prepare">
            Deploy…
          </button>
          {canUpload && (
            <>
              <select className={inputCompact} value={uploadProd ? 'prod' : 'preview'} onChange={(e) => setUploadProd(e.target.value === 'prod')} data-testid="upload-mode">
                <option value="prod">as the live site</option>
                <option value="preview">as a preview</option>
              </select>
              <button className="btn-secondary text-xs" disabled={busy || !!prep || !!upload} onClick={() => void prepareUpload()} data-testid="upload-prepare">
                Upload built folder…
              </button>
            </>
          )}
          <button className="btn-secondary text-xs" disabled={busy} onClick={() => void unlink()} data-testid="deploy-unlink">
            Unlink
          </button>
        </div>
      )}
      {prep && facts && (
        <div className="mt-3 space-y-2 rounded-md border border-sky-700 bg-sky-950/30 p-3" data-testid="deploy-confirm">
          <p className="font-semibold text-slate-100">Before deploying to {facts.label}</p>
          <p>
            DDCC pushes {prep.toPush === null ? <>the branch <b>{prep.branch}</b> (new on {prep.remote})</> : <>{prep.toPush} commit(s) of <b>{prep.branch}</b></>} to {prep.remote} (never forced). <span className="font-mono">{prep.resourceName}</span> then builds commit{' '}
            <span className="font-mono">{prep.commit}</span> as {prep.production ? <b className="text-emerald-300">production (the live site)</b> : <b className="text-amber-300">a preview</b>}.
          </p>
          {prep.warnings.map((w) => (
            <p key={w} className="text-amber-300" data-testid="deploy-warning">
              ! {w}
            </p>
          ))}
          <dl className="grid gap-x-3 gap-y-1 md:grid-cols-[9rem_1fr]">
            <dt className="text-slate-400">Costs</dt>
            <dd>
              {facts.costs} <span className="font-mono text-sky-300">{facts.pricingUrl}</span>
            </dd>
            <dt className="text-slate-400">Free tier</dt>
            <dd>{facts.freeTier}</dd>
            <dt className="text-slate-400">Commercial use</dt>
            <dd>{facts.commercialUse}</dd>
          </dl>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1 text-slate-300">
              Push with
              <select className={inputCompact} value={github} onChange={(e) => setGithub(e.target.value)} data-testid="deploy-github">
                <option value="">no saved GitHub connection</option>
                {githubConns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1 text-slate-300">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="deploy-accept" />I have read the costs, limits and terms
            </label>
            <button className="btn-primary text-xs" disabled={busy || !accept} onClick={() => void start()} data-testid="deploy-start">
              Deploy now
            </button>
            <button className="btn-secondary text-xs" disabled={busy} onClick={() => setPrep(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {upload && facts && (
        <div className="mt-3 space-y-2 rounded-md border border-sky-700 bg-sky-950/30 p-3" data-testid="upload-confirm">
          <p className="font-semibold text-slate-100">Before uploading to {facts.label}</p>
          <p>
            DDCC uploads <b>{upload.files}</b> file(s) ({(upload.bytes / 1024 / 1024).toFixed(1)} MB) from <span className="font-mono break-all">{upload.folder}</span> to{' '}
            <span className="font-mono">{upload.resourceName}</span> as {upload.production ? <b className="text-emerald-300">the live site</b> : <b className="text-amber-300">a preview</b>}. Only new or changed files are sent.
          </p>
          <p className="text-slate-400">
            Built {upload.builtAt ? new Date(upload.builtAt).toLocaleString() : '?'}
            {upload.lastCommitAt && ` · last commit ${new Date(upload.lastCommitAt).toLocaleString()}`} · e.g. <span className="font-mono">{upload.sample.join(', ')}</span>
          </p>
          {upload.skippedTotal > 0 && (
            <p className="text-slate-400" data-testid="upload-skipped">
              Left out ({upload.skippedTotal}): {upload.skipped.map((x) => `${x.path} (${x.why})`).join(', ')}
              {upload.skippedTotal > upload.skipped.length ? ' …' : ''}
            </p>
          )}
          {upload.warnings.map((w) => (
            <p key={w} className="text-amber-300" data-testid="upload-warning">
              ! {w}
            </p>
          ))}
          <dl className="grid gap-x-3 gap-y-1 md:grid-cols-[9rem_1fr]">
            <dt className="text-slate-400">Costs</dt>
            <dd>
              {facts.costs} <span className="font-mono text-sky-300">{facts.pricingUrl}</span>
            </dd>
            <dt className="text-slate-400">Free tier</dt>
            <dd>{facts.freeTier}</dd>
            <dt className="text-slate-400">Limits</dt>
            <dd>{facts.limits}</dd>
            <dt className="text-slate-400">Commercial use</dt>
            <dd>{facts.commercialUse}</dd>
          </dl>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1 text-slate-300">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="upload-accept" />I have read the costs, limits and terms
            </label>
            <button className="btn-primary text-xs" disabled={busy || !accept} onClick={() => void startUpload()} data-testid="upload-start">
              Upload now
            </button>
            <button className="btn-secondary text-xs" disabled={busy} onClick={() => setUpload(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && (
        <p className={`mt-2 ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="deploy-message">
          {msg.text}
        </p>
      )}
      {props.view && props.view.history.length > 0 && (
        <ul className="mt-3 space-y-1" data-testid="deploy-history">
          {props.view.history.map((h) => (
            <li key={h.id} className="rounded border border-slate-700/70 px-2 py-1" data-testid="deploy-row" data-state={h.state}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`font-semibold ${STATE_STYLE[h.state] ?? 'text-sky-300'}`}>{STATE_TEXT[h.state] ?? h.state}</span>
                <span className="font-mono text-slate-300">
                  {h.method === 'upload' ? `upload · ${h.branch}` : h.method === 'ssh' ? `server · ${h.resourceName} · ${h.branch}` : `${h.branch}@${h.commit.slice(0, 7)}`}
                </span>
                <span className={h.production ? 'text-emerald-400' : 'text-slate-500'}>{h.production ? 'production' : 'preview'}</span>
                {h.url && <span className="font-mono text-sky-300">{h.url}</span>}
                <span className="ml-auto text-slate-500">{new Date(h.createdAt).toLocaleString()}</span>
              </div>
              {h.message && <div className="text-slate-400">{h.message}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Phase 9 step 1: the project's Git repositories – branch, changes, history, remotes (read-only). */
function GitSection(props: { projectId: string }) {
  const [v, setV] = useState<GitProjectView | null>(null)
  const [busy, setBusy] = useState(false)
  // Per repository: the GitHub connection to sign in with (first one by default for GitHub remotes).
  const [signIn, setSignIn] = useState<Record<string, string>>({})
  const signInOf = (r: GitRepoView): string => signIn[r.path] ?? (r.remotes.some((m) => /github\.com/i.test(m.url)) ? (v?.githubAccounts[0]?.id ?? '') : '')
  const load = useCallback(async () => {
    setBusy(true)
    const r = await callBackend('git:project', { projectId: props.projectId })
    setBusy(false)
    if (r.ok) setV(r.data)
  }, [props.projectId])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <section className="rounded-lg border border-slate-700 bg-slate-900/40 p-4" data-testid="git-section">
      <div className="mb-2 flex items-center gap-2">
        <h4 className="text-sm font-semibold">Version control (Git)</h4>
        {v?.gitVersion && <span className="text-xs text-slate-500">{v.gitVersion}</span>}
        <button className="btn-secondary ml-auto text-xs" onClick={() => void load()} disabled={busy} data-testid="git-refresh">
          {busy ? 'Reading…' : 'Read again'}
        </button>
      </div>
      {v && !v.gitFound && <p className="text-xs text-amber-300">Git is not installed on this computer. Install it from the System tab.</p>}
      {v?.repos.length === 0 && v.gitFound && <p className="text-xs text-slate-400">This project is not in a Git repository yet.</p>}
      <div className="space-y-3">
        {v?.repos.map((r) => (
          <div key={r.path} className="rounded-md border border-slate-700/70 bg-slate-950/40 p-3 text-xs" data-testid="git-repo">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono break-all text-slate-300">{r.path}</span>
              {r.apps.length > 0 && <span className="text-slate-500">({r.apps.join(', ')})</span>}
            </div>
            {r.blocked.length > 0 ? (
              <p className="mt-2 text-amber-300" data-testid="git-blocked">
                ! DDCC does not run Git in this folder: its Git settings would make Git start programs ({r.blocked.join(', ')}). Check .git/config; remove those settings if you did not add them.
              </p>
            ) : r.error ? (
              <p className="mt-2 text-red-300">{r.error}</p>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span data-testid="git-branch">
                    Branch: <span className="font-mono text-slate-100">{r.detached ? '(no branch – a single commit is checked out)' : (r.branch ?? '?')}</span>
                  </span>
                  {r.upstream ? (
                    <span className="text-slate-400" data-testid="git-sync">
                      {r.upstream}: {r.ahead === 0 && r.behind === 0 ? 'up to date' : `${r.ahead} to push, ${r.behind} to pull`} <span className="text-slate-500">(as of the last fetch)</span>
                    </span>
                  ) : (
                    <span className="text-slate-500">not linked to a remote branch</span>
                  )}
                  {r.remotes.map((m) => (
                    <span key={m.name} className="font-mono text-slate-400">
                      {m.name}: {m.url}
                    </span>
                  ))}
                </div>
                <BranchBox projectId={props.projectId} repo={r} onDone={() => void load()} />
                {r.remotes.length > 0 && (
                  <SyncBox projectId={props.projectId} repo={r} accounts={v?.githubAccounts ?? []} account={signInOf(r)} setAccount={(id) => setSignIn((m) => ({ ...m, [r.path]: id }))} onDone={() => void load()} />
                )}
                <div className="mt-2 grid gap-3 lg:grid-cols-2">
                  <div>
                    <div className="mb-1 text-slate-400" data-testid="git-changes-count">
                      {r.changesTotal === 0 ? 'No changes since the last commit.' : `${r.changesTotal} change(s) not committed:`}
                    </div>
                    <CommitBox projectId={props.projectId} repo={r} onDone={() => void load()} />
                  </div>
                  <div>
                    <div className="mb-1 text-slate-400">Recent history</div>
                    {r.commits.length === 0 ? (
                      <p className="text-slate-500">No commits yet.</p>
                    ) : (
                      <ul className="max-h-40 space-y-0.5 overflow-auto" data-testid="git-history">
                        {r.commits.map((c) => (
                          <li key={c.hash} className="flex gap-2" title={c.hash}>
                            <span className="font-mono text-sky-300">{c.short}</span>
                            <span className="truncate text-slate-200">{c.subject}</span>
                            <span className="ml-auto shrink-0 text-slate-500">
                              {c.author} · {new Date(c.date).toLocaleDateString()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
                <TagBox projectId={props.projectId} repo={r} connectionId={signInOf(r)} onDone={() => void load()} />
              </>
            )}
          </div>
        ))}
      </div>
      {v && v.notInGit.length > 0 && <p className="mt-2 text-xs text-slate-500">Not in Git: {v.notInGit.join(', ')}</p>}
    </section>
  )
}
