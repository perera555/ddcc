import { useCallback, useEffect, useState } from 'react'
import { formatBytes } from '../../../shared/overview'
import type { ProjectAnalysis, ProjectRow } from '../../../shared/projects'
import { callBackend } from '../lib/backend'
import Field from './Field'

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Admin panel',
  USER: 'User app',
  BACKEND: 'Backend',
  API: 'API',
  WORKER: 'Worker',
  SHARED: 'Shared code',
  CUSTOM: 'Other'
}

/** Projects: add an existing folder (read-only scan, details filled in automatically) and list projects. */
export default function ProjectsPanel({ isAdmin }: { isAdmin: boolean }) {
  const [rows, setRows] = useState<ProjectRow[] | null>(null)
  const [denied, setDenied] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('projects:list')
    if (r.ok) {
      setRows(r.data)
      setDenied(null)
    } else setDenied(r.error)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Users without the Projects module see nothing here (the backend refuses the list anyway).
  if (denied && !isAdmin) return null

  return (
    <section className="w-full max-w-6xl space-y-4" data-testid="projects-panel">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Projects</h2>
        <button className="btn-primary text-xs" onClick={() => setAdding(true)} data-testid="add-project">
          Add project folder
        </button>
      </div>
      <p className="text-sm text-slate-400">
        DDCC reads a project folder and fills in its details automatically. It never changes files in the folder, never opens .env files, and never runs
        a project's scripts without your approval.
      </p>
      {denied && <p className="text-sm text-red-400">{denied}</p>}
      {notice && (
        <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm" role="status" data-testid="project-notice">
          {notice}
        </p>
      )}
      {rows && rows.length === 0 && <p className="text-sm text-slate-400">No projects yet. Use "Add project folder" to bring in an existing one.</p>}
      {rows?.map((p) => <ProjectCard key={p.id} p={p} />)}

      {adding && (
        <AddProjectDialog
          isAdmin={isAdmin}
          onClose={() => setAdding(false)}
          onAdded={(msg) => {
            setAdding(false)
            setNotice(msg)
            void load()
          }}
        />
      )}
    </section>
  )
}

function ProjectCard({ p }: { p: ProjectRow }) {
  const d = p.details
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-4" data-testid={`project-row-${p.slug}`}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-lg font-semibold">{p.name}</h3>
        {d?.version && <span className="text-xs text-slate-400">v{d.version}</span>}
        <span className="ml-auto text-xs text-slate-400">
          {p.ownerName} · added {new Date(p.createdAt).toLocaleDateString()}
        </span>
      </div>
      {p.description && <p className="mt-1 text-sm text-slate-300">{p.description}</p>}
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400">
        <span className="font-mono break-all">{p.rootPath}</span>
        {!p.folderFound && <span className="text-amber-300">! Folder not found (moved, renamed or drive removed)</span>}
        {d?.license && <span>Licence: {d.license}</span>}
        {d?.author && <span>Author: {d.author}</span>}
        {d?.repository && <span className="break-all">Repository: {d.repository}</span>}
        <span>
          {p.databases} database{p.databases === 1 ? '' : 's'}
        </span>
        {p.dataFiles.length > 0 && <span>{p.dataFiles.length} data file(s)</span>}
      </div>
      {p.apps.length > 0 && (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-xs text-slate-400 uppercase">
            <tr>
              <th className="py-1 pr-3">App</th>
              <th className="py-1 pr-3">Kind</th>
              <th className="py-1 pr-3">Framework</th>
              <th className="py-1 pr-3">Start command</th>
            </tr>
          </thead>
          <tbody>
            {p.apps.map((a) => (
              <tr key={a.id} className="border-t border-slate-700">
                <td className="py-1 pr-3 font-medium">{a.name}</td>
                <td className="py-1 pr-3 text-slate-300">{ROLE_LABELS[a.role] ?? a.role}</td>
                <td className="py-1 pr-3 text-slate-300">
                  {a.framework} <span className="text-xs text-slate-500">{a.language}</span>
                </td>
                <td className="py-1 pr-3 font-mono text-xs text-slate-300">
                  {a.startCommand ?? '—'}
                  {a.startCommand && !a.commandsApproved && <span className="ml-2 font-sans text-amber-300">not approved yet</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function AddProjectDialog(props: { isAdmin: boolean; onClose: () => void; onAdded: (message: string) => void }) {
  const [path, setPath] = useState('')
  const [analysis, setAnalysis] = useState<ProjectAnalysis | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [createDb, setCreateDb] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'pick' | 'scan' | 'add' | null>(null)

  const scan = async (folder: string): Promise<void> => {
    setBusy('scan')
    setError(null)
    setAnalysis(null)
    const r = await callBackend('projects:scan', { path: folder })
    setBusy(null)
    if (!r.ok) return setError(r.error)
    if (!r.data.ok) return setError(r.data.error)
    const a = r.data.analysis
    setAnalysis(a)
    setPath(a.path)
    setName(a.suggestedName)
    setDescription(a.details.description ?? '')
    setCreateDb(props.isAdmin && a.databasePlan.canCreate)
  }

  const pick = async (): Promise<void> => {
    setBusy('pick')
    const r = await callBackend('projects:pickFolder')
    setBusy(null)
    if (r.ok && r.data) {
      setPath(r.data)
      await scan(r.data)
    } else if (!r.ok) setError(r.error)
  }

  const add = async (): Promise<void> => {
    setBusy('add')
    setError(null)
    const r = await callBackend('projects:add', { path, name, description, createDatabase: createDb })
    setBusy(null)
    if (!r.ok) return setError(r.error)
    if (!r.data.ok) return setError(r.data.error)
    const parts = [`"${name}" added with ${r.data.apps} app${r.data.apps === 1 ? '' : 's'}.`]
    if (r.data.database) parts.push(`Database "${r.data.database}" created and linked (login stored encrypted).`)
    if (r.data.databaseNote) parts.push(r.data.databaseNote)
    props.onAdded(parts.join(' '))
  }

  const a = analysis
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="add-project-dialog">
        <h3 className="mb-1 text-lg font-semibold">Add an existing project folder</h3>
        <p className="mb-4 text-xs text-slate-400">DDCC only reads the folder. Nothing is changed, installed or run.</p>
        <div className="mb-3 flex gap-2">
          <input
            className="flex-1 rounded-md border border-slate-600 bg-slate-900 px-3 py-2 font-mono text-sm"
            placeholder="D:\Projects\my-shop"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            data-testid="project-path"
          />
          <button className="btn-secondary text-xs" onClick={() => void pick()} disabled={busy !== null}>
            {busy === 'pick' ? 'Choosing…' : 'Choose folder…'}
          </button>
          <button className="btn-secondary text-xs" onClick={() => void scan(path)} disabled={busy !== null || !path.trim()} data-testid="project-scan">
            {busy === 'scan' ? 'Reading…' : 'Read folder'}
          </button>
        </div>

        {a && (
          <div className="space-y-4" data-testid="project-analysis">
            <div className="grid gap-x-4 md:grid-cols-2">
              <Field label="Project name" type="text" autoComplete="off" value={name} onChange={setName} />
              <Field label="Description" type="text" autoComplete="off" value={description} onChange={setDescription} />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs md:grid-cols-4">
              {(
                [
                  ['Version', a.details.version],
                  ['Licence', a.details.license],
                  ['Author', a.details.author],
                  ['Website', a.details.homepage],
                  ['Repository', a.details.repository],
                  ['Git branch', a.git?.branch ?? (a.git ? 'unknown' : 'not a Git folder')],
                  ['Files', `${a.fileCount.toLocaleString()}${a.truncated ? '+' : ''} (${formatBytes(a.sizeBytes)})`],
                  ['Docker', a.hasDocker ? 'yes' : 'no']
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="break-all text-slate-200">{v ?? '—'}</dd>
                </div>
              ))}
            </dl>

            <div>
              <div className="mb-1 text-sm font-medium">
                Apps found: {a.apps.length}
                {a.apps.length > 1 && <span className="text-slate-400"> (multi-app project)</span>}
              </div>
              {a.apps.map((ap) => (
                <div key={ap.relPath || '.'} className="mb-2 rounded-md border border-slate-700 p-2 text-xs" data-testid={`scan-app-${ap.relPath || 'root'}`}>
                  <div className="text-sm">
                    <span className="font-medium">{ap.name}</span> · {ROLE_LABELS[ap.role]} · {ap.framework}{' '}
                    <span className="text-slate-400">
                      ({ap.language}
                      {ap.packageManager ? `, ${ap.packageManager}` : ''}
                      {ap.port ? `, port ${ap.port}` : ''})
                    </span>
                  </div>
                  <div className="font-mono text-slate-400">{ap.relPath || '(project folder)'}</div>
                  {ap.scripts.length > 0 && (
                    <div className="mt-1 text-slate-300">
                      Scripts: {ap.scripts.map((s) => s.name).join(', ')}
                      {ap.startScript && <span className="text-slate-400"> · start with "{ap.startScript}"</span>}
                    </div>
                  )}
                  {ap.databases.length > 0 && <div className="text-slate-300">Database: {ap.databases.join(', ')}</div>}
                  {ap.notes.map((n) => (
                    <div key={n} className="text-slate-400">
                      {n}
                    </div>
                  ))}
                </div>
              ))}
            </div>

            <div className="rounded-md border border-slate-700 p-3 text-sm" data-testid="project-db-plan">
              <div className="font-medium">Database</div>
              <p className="text-xs text-slate-300">{a.databasePlan.reason}</p>
              {a.databasePlan.canCreate && (
                <label className="mt-2 flex items-start gap-2 text-xs">
                  <input type="checkbox" checked={createDb} disabled={!props.isAdmin} onChange={(e) => setCreateDb(e.target.checked)} data-testid="project-create-db" />
                  <span>
                    Create database <span className="font-mono">{a.databasePlan.suggestedName}</span> with its own login and link it to this project
                    {!props.isAdmin && ' (administrators only)'}
                  </span>
                </label>
              )}
              {a.dataFiles.length > 0 && (
                <p className="mt-2 text-xs text-slate-400">
                  Data in the project: {a.dataFiles.slice(0, 8).join(', ')}
                  {a.dataFiles.length > 8 && ` and ${a.dataFiles.length - 8} more`}. Loading data runs the project's own files, so it comes in a later step
                  and always asks first.
                </p>
              )}
              {a.envExampleKeys.length > 0 && (
                <p className="mt-1 text-xs text-slate-400">Settings it expects (names only): {a.envExampleKeys.slice(0, 12).join(', ')}</p>
              )}
            </div>

            {a.warnings.length > 0 && (
              <ul className="space-y-1 text-xs text-amber-300" data-testid="project-warnings">
                {a.warnings.map((w) => (
                  <li key={w}>! {w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {error && (
          <p className="mt-3 text-sm text-red-400" role="alert" data-testid="project-error">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-3">
          <button className="btn-secondary" onClick={props.onClose} disabled={busy !== null}>
            Cancel
          </button>
          <button className="btn-primary" onClick={() => void add()} disabled={!a || busy !== null} data-testid="project-add-confirm">
            {busy === 'add' ? 'Adding…' : 'Add project'}
          </button>
        </div>
      </div>
    </div>
  )
}
