import { useCallback, useEffect, useState } from 'react'
import { formatBytes } from '../../../shared/overview'
import { PART_LABELS, PART_ROLES, parseRepoUrl, validateFolderName, type CloneJob, type PartRole, type ProjectAnalysis, type ProjectRow } from '../../../shared/projects'
import { callBackend } from '../lib/backend'
import Field from './Field'
import ProjectDetailsDialog from './ProjectDetailsDialog'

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
  const [importing, setImporting] = useState(false)
  const [partsMode, setPartsMode] = useState<'folder' | 'github' | null>(null)
  const [downloaded, setDownloaded] = useState<ProjectAnalysis | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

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
        <button className="btn-secondary text-xs" onClick={() => setImporting(true)} data-testid="import-github" title="One repository that contains every part">
          One repository
        </button>
        <button className="btn-secondary text-xs" onClick={() => setAdding(true)} data-testid="add-project" title="One folder that contains every part">
          One folder
        </button>
        <button className="btn-primary text-xs" onClick={() => setPartsMode('github')} data-testid="import-parts-github">
          Import from GitHub
        </button>
        <button className="btn-primary text-xs" onClick={() => setPartsMode('folder')} data-testid="import-parts-folder">
          Import from folders
        </button>
      </div>
      <p className="text-sm text-slate-400">
        Import a project with its admin panel, backend and user app each from its own folder or GitHub repository ("One folder" / "One repository" when
        every part is in the same place). DDCC fills in the details automatically, never changes files, never opens .env files, and never runs a
        project's scripts without your approval.
      </p>
      {denied && <p className="text-sm text-red-400">{denied}</p>}
      {notice && (
        <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm" role="status" data-testid="project-notice">
          {notice}
        </p>
      )}
      {rows && rows.length === 0 && <p className="text-sm text-slate-400">No projects yet. Use "Import from folders" or "Import from GitHub" to bring in an existing one.</p>}
      {rows?.map((p) => <ProjectCard key={p.id} p={p} onOpen={() => setOpenId(p.id)} />)}
      {openId && <ProjectDetailsDialog id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} />}

      {(adding || downloaded) && (
        <AddProjectDialog
          isAdmin={isAdmin}
          initial={downloaded ?? undefined}
          onClose={() => {
            setAdding(false)
            if (downloaded) setNotice(`The download stays in ${downloaded.path}. You can add it later with "Add project folder".`)
            setDownloaded(null)
          }}
          onAdded={(msg) => {
            setAdding(false)
            setDownloaded(null)
            setNotice(msg)
            void load()
          }}
        />
      )}
      {partsMode && (
        <PartsDialog
          isAdmin={isAdmin}
          mode={partsMode}
          onClose={() => setPartsMode(null)}
          onAdded={(msg) => {
            setPartsMode(null)
            setNotice(msg)
            void load()
          }}
        />
      )}
      {importing && (
        <GitHubDialog
          onClose={() => setImporting(false)}
          onDownloaded={(a) => {
            setImporting(false)
            setDownloaded(a)
          }}
        />
      )}
    </section>
  )
}

function ProjectCard({ p, onOpen }: { p: ProjectRow; onOpen: () => void }) {
  const d = p.details
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-4" data-testid={`project-row-${p.slug}`}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-lg font-semibold">{p.name}</h3>
        {d?.version && <span className="text-xs text-slate-400">v{d.version}</span>}
        <span className="ml-auto text-xs text-slate-400">
          {p.ownerName} · added {new Date(p.createdAt).toLocaleDateString()}
        </span>
        <button className="btn-secondary self-center text-xs" onClick={onOpen} data-testid="project-open">
          Details
        </button>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {p.layout === 'parts' && <span className="rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-violet-300">Separate parts</span>}
        {p.source === 'GITHUB' && <span className="text-sky-300">Downloaded from a repository</span>}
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
                <td className="py-1 pr-3">
                  <div className="font-medium">{a.name}</div>
                  {p.layout === 'parts' && (
                    <div className="font-mono text-[11px] break-all text-slate-500" data-testid="project-app-path">
                      {a.repoUrl ?? a.path}
                    </div>
                  )}
                  {a.needs.length > 0 && <div className="text-[11px] text-slate-400">needs {a.needs.join(', ')} running</div>}
                </td>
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

function AddProjectDialog(props: { isAdmin: boolean; initial?: ProjectAnalysis; onClose: () => void; onAdded: (message: string) => void }) {
  const init = props.initial
  const [path, setPath] = useState(init?.path ?? '')
  const [analysis, setAnalysis] = useState<ProjectAnalysis | null>(init ?? null)
  const [name, setName] = useState(init?.suggestedName ?? '')
  const [description, setDescription] = useState(init?.details.description ?? '')
  const [createDb, setCreateDb] = useState(!!init && props.isAdmin && init.databasePlan.canCreate)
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
        <h3 className="mb-1 text-lg font-semibold">{init ? 'Downloaded: check the details and add the project' : 'Add an existing project folder'}</h3>
        <p className="mb-4 text-xs text-slate-400">DDCC only reads the folder. Nothing is changed, installed or run.</p>
        <div className={`mb-3 flex gap-2 ${init ? 'hidden' : ''}`}>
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

function GitHubDialog(props: { onClose: () => void; onDownloaded: (a: ProjectAnalysis) => void }) {
  const [url, setUrl] = useState('')
  const [branch, setBranch] = useState('')
  const [parent, setParent] = useState('')
  const [folderName, setFolderName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [job, setJob] = useState<CloneJob | null>(null)
  const [busy, setBusy] = useState(false)
  // Administrators: sign in with a saved GitHub connection and pick from its repositories.
  const [accounts, setAccounts] = useState<Array<{ id: string; label: string }>>([])
  const [account, setAccount] = useState('')
  const [repos, setRepos] = useState<Array<{ id: string; detail: string }> | null>(null)
  const [reposNote, setReposNote] = useState<string | null>(null)
  useEffect(() => {
    void callBackend('hosting:list').then((r) => {
      if (r.ok) setAccounts(r.data.filter((c) => c.provider === 'GITHUB' && c.usableHere).map((c) => ({ id: c.id, label: c.label })))
    })
  }, [])
  const showRepos = async (): Promise<void> => {
    setRepos(null)
    setReposNote('Reading…')
    const r = await callBackend('hosting:resources', { id: account })
    if (!r.ok) return setReposNote(r.error)
    if (!r.data.ok) return setReposNote(r.data.error)
    setRepos(r.data.resources.map((x) => ({ id: x.id, detail: x.detail })))
    setReposNote(r.data.note)
  }

  const ref = url.trim() ? parseRepoUrl(url) : null
  const refOk = ref && !('error' in ref) ? ref : null
  // Folder name follows the repository name until the user types their own.
  useEffect(() => {
    if (refOk && !nameTouched) setFolderName(refOk.repo)
  }, [refOk?.repo, nameTouched]) // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the download.
  useEffect(() => {
    if (!job || job.state !== 'running') return
    const t = setInterval(() => {
      void callBackend('projects:cloneJobs').then((r) => {
        const j = r.ok ? r.data.find((x) => x.id === job.id) : undefined
        if (!j) return
        setJob(j)
        if (j.state === 'done' && j.analysis) props.onDownloaded(j.analysis)
      })
    }, 700)
    return () => clearInterval(t)
  }, [job, props])

  const pickParent = async (): Promise<void> => {
    const r = await callBackend('projects:pickFolder')
    if (r.ok && r.data) setParent(r.data)
  }

  const start = async (): Promise<void> => {
    setError(null)
    setBusy(true)
    const r = await callBackend('projects:clone', { url, branch, parentFolder: parent, folderName, connectionId: account && refOk?.host === 'github.com' ? account : undefined })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    if (!r.data.ok) return setError(r.data.error)
    setJob(r.data.job)
  }

  const folderError = folderName ? validateFolderName(folderName) : null
  const dest = parent && folderName ? `${parent.replace(/[\\/]+$/, '')}\\${folderName}` : null
  const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm'
  const running = job?.state === 'running'
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="github-dialog">
        <h3 className="mb-1 text-lg font-semibold">Import from GitHub</h3>
        <p className="mb-4 text-xs text-slate-400">
          DDCC downloads the repository into a new folder with Git, then reads it and fills in the details. Nothing from the repository is run, and existing
          folders are never overwritten. GitLab and Bitbucket addresses work too. Private GitHub repositories: an administrator chooses a GitHub connection (Websites › Hosting
          accounts) to sign in with.
        </p>
        {accounts.length > 0 && (
          <div className="mb-3 rounded-md border border-slate-600 bg-slate-900/60 p-2 text-xs" data-testid="github-accounts">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-300">Sign in with</span>
              <select
                className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1"
                value={account}
                onChange={(e) => {
                  setAccount(e.target.value)
                  setRepos(null)
                  setReposNote(null)
                }}
                disabled={running}
                data-testid="github-account"
              >
                <option value="">no saved connection (public repositories)</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
              {account && (
                <button className="btn-secondary text-xs" onClick={() => void showRepos()} disabled={running} data-testid="github-show-repos">
                  Show my repositories
                </button>
              )}
            </div>
            {reposNote && <p className="mt-1 text-slate-400">{reposNote}</p>}
            {repos && (
              <ul className="mt-2 max-h-40 overflow-auto" data-testid="github-repos">
                {repos.length === 0 && <li className="text-slate-500">This token cannot see any repositories.</li>}
                {repos.map((x) => (
                  <li key={x.id}>
                    <button className="w-full rounded px-1 py-0.5 text-left hover:bg-slate-700" onClick={() => setUrl(`https://github.com/${x.id}`)} disabled={running} data-testid="github-repo-pick">
                      <span className="font-mono text-slate-100">{x.id}</span> <span className="text-slate-500">{x.detail}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <label className="mb-1 block text-sm text-slate-300">Repository address</label>
        <input className={`${input} mb-1 font-mono`} placeholder="https://github.com/owner/repository" value={url} onChange={(e) => setUrl(e.target.value)} disabled={running} data-testid="github-url" />
        <p className="mb-3 min-h-4 text-xs text-slate-400">{ref && 'error' in ref ? <span className="text-amber-300">! {ref.error}</span> : refOk ? `${refOk.owner}/${refOk.repo} on ${refOk.host}` : ''}</p>
        <div className="grid gap-x-3 md:grid-cols-2">
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">Branch (optional)</label>
            <input className={input} placeholder={refOk?.branch ?? 'default branch'} value={branch} onChange={(e) => setBranch(e.target.value)} disabled={running} />
          </div>
          <div className="mb-3">
            <label className="mb-1 block text-sm text-slate-300">New folder name</label>
            <input
              className={input}
              value={folderName}
              onChange={(e) => {
                setNameTouched(true)
                setFolderName(e.target.value)
              }}
              disabled={running}
              data-testid="github-folder-name"
            />
            {folderError && <p className="mt-1 text-xs text-red-400">{folderError}</p>}
          </div>
        </div>
        <label className="mb-1 block text-sm text-slate-300">Put it in</label>
        <div className="mb-3 flex gap-2">
          <input className={`${input} font-mono`} placeholder="D:\Projects" value={parent} onChange={(e) => setParent(e.target.value)} disabled={running} data-testid="github-parent" />
          <button className="btn-secondary text-xs whitespace-nowrap" onClick={() => void pickParent()} disabled={running}>
            Choose folder…
          </button>
        </div>
        {refOk && dest && !folderError && !job && (
          <p className="mb-3 rounded-md border border-slate-600 bg-slate-900/60 p-2 text-xs text-slate-300" data-testid="github-preview">
            DDCC will download <span className="font-mono">{refOk.owner}/{refOk.repo}</span> ({branch || refOk.branch || 'default branch'}) into a new folder{' '}
            <span className="font-mono break-all">{dest}</span>.
          </p>
        )}
        {job && (
          <div className="mb-3" data-testid="github-progress">
            <div className="mb-1 flex justify-between text-xs text-slate-300">
              <span>{job.state === 'failed' ? '✕ Not downloaded' : job.state === 'done' ? '✓ Downloaded' : `${job.stage}…`}</span>
              {job.percent !== null && <span>{job.percent}%</span>}
            </div>
            <div className="h-2 overflow-hidden rounded bg-slate-700">
              <div className={`h-full ${job.state === 'failed' ? 'bg-red-500' : 'bg-sky-500'}`} style={{ width: `${job.state === 'failed' ? 100 : (job.percent ?? 5)}%` }} />
            </div>
            <p className={`mt-1 text-xs ${job.state === 'failed' ? 'text-red-400' : 'text-slate-400'}`} data-testid="github-message">
              {job.message}
            </p>
          </div>
        )}
        {error && (
          <p className="mb-3 text-sm text-red-400" role="alert" data-testid="github-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button className="btn-secondary" onClick={props.onClose} disabled={busy}>
            {running ? 'Hide (keeps downloading)' : 'Cancel'}
          </button>
          <button
            className="btn-primary"
            onClick={() => {
              setJob(null)
              void start()
            }}
            disabled={busy || running || !refOk || !parent.trim() || !folderName || !!folderError}
            data-testid="github-start"
          >
            {busy ? 'Starting…' : job?.state === 'failed' ? 'Try again' : 'Download'}
          </button>
        </div>
      </div>
    </div>
  )
}

interface PartState {
  path: string
  url: string
  branch: string
  folderName: string
  analysis: ProjectAnalysis | null
  job: CloneJob | null
  error: string | null
  busy: boolean
}

const emptyPart = (): PartState => ({ path: '', url: '', branch: '', folderName: '', analysis: null, job: null, error: null, busy: false })

/**
 * Import a project from separate parts: an Admin, a Backend and a User section, each with its own
 * folder (folder import) or its own repository (GitHub import). Any part can be left empty.
 */
function PartsDialog(props: { isAdmin: boolean; mode: 'folder' | 'github'; onClose: () => void; onAdded: (message: string) => void }) {
  const github = props.mode === 'github'
  const [parts, setParts] = useState<Record<PartRole, PartState>>(() => ({ ADMIN: emptyPart(), BACKEND: emptyPart(), USER: emptyPart() }))
  const [parent, setParent] = useState('')
  const [name, setName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [description, setDescription] = useState('')
  const [createDb, setCreateDb] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [downloading, setDownloading] = useState<PartRole | null>(null)

  const patch = (role: PartRole, v: Partial<PartState>): void => setParts((all) => ({ ...all, [role]: { ...all[role], ...v } }))
  const ready = PART_ROLES.filter((r) => parts[r].analysis)
  const backend = parts.BACKEND.analysis
  const dbPlan = (backend?.databasePlan.engine ? backend : ready.map((r) => parts[r].analysis!).find((a) => a.databasePlan.canCreate) ?? backend ?? (ready[0] ? parts[ready[0]].analysis : null))?.databasePlan ?? null

  // Suggest the project name from the backend (or the first part read): "shop-backend" → "shop".
  useEffect(() => {
    const a = backend ?? (ready[0] ? parts[ready[0]].analysis : null)
    if (a && !nameTouched) setName(a.suggestedName.replace(/[\s_-]*(backend|api|server|admin|user|client|frontend|web)$/i, '') || a.suggestedName)
    if (a && !description) setDescription(a.details.description ?? '')
    if (dbPlan) setCreateDb(props.isAdmin && dbPlan.canCreate)
  }, [ready.join(), nameTouched]) // eslint-disable-line react-hooks/exhaustive-deps

  const read = async (role: PartRole, folder: string): Promise<void> => {
    patch(role, { busy: true, error: null, analysis: null })
    const r = await callBackend('projects:scan', { path: folder })
    if (!r.ok) return patch(role, { busy: false, error: r.error })
    if (!r.data.ok) return patch(role, { busy: false, error: r.data.error })
    patch(role, { busy: false, analysis: r.data.analysis, path: r.data.analysis.path })
  }

  const pick = async (role: PartRole): Promise<void> => {
    const r = await callBackend('projects:pickFolder')
    if (r.ok && r.data) {
      patch(role, { path: r.data })
      await read(role, r.data)
    }
  }

  const pickParent = async (): Promise<void> => {
    const r = await callBackend('projects:pickFolder')
    if (r.ok && r.data) setParent(r.data)
  }

  // One repository per part; one download at a time (DDCC's rule per user).
  const download = async (role: PartRole): Promise<void> => {
    const p = parts[role]
    setError(null)
    setDownloading(role)
    patch(role, { error: null, job: null, analysis: null })
    const r = await callBackend('projects:clone', { url: p.url, branch: p.branch, parentFolder: parent, folderName: p.folderName })
    if (!r.ok || !r.data.ok) {
      patch(role, { error: !r.ok ? r.error : !r.data.ok ? r.data.error : null })
      setDownloading(null)
      return
    }
    const jobId = r.data.job.id
    let job: CloneJob | undefined = r.data.job
    patch(role, { job })
    while (job && job.state === 'running') {
      await new Promise((res) => setTimeout(res, 700))
      const j = await callBackend('projects:cloneJobs')
      job = j.ok ? (j.data.find((x) => x.id === jobId) ?? job) : job
      patch(role, { job })
    }
    if (job?.state === 'done' && job.analysis) patch(role, { analysis: job.analysis, path: job.path })
    setDownloading(null)
  }

  const add = async (): Promise<void> => {
    setAdding(true)
    setError(null)
    const r = await callBackend('projects:addParts', { name, description, createDatabase: createDb, parts: ready.map((role) => ({ role, path: parts[role].path })) })
    setAdding(false)
    if (!r.ok) return setError(r.error)
    if (!r.data.ok) return setError(r.data.error)
    const msg = [`"${name}" added with ${r.data.apps} part${r.data.apps === 1 ? '' : 's'} (${ready.map((x) => PART_LABELS[x].toLowerCase()).join(', ')}).`]
    if (r.data.database) msg.push(`Database "${r.data.database}" created and linked (login stored encrypted).`)
    if (r.data.databaseNote) msg.push(r.data.databaseNote)
    props.onAdded(msg.join(' '))
  }

  const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm'
  const busyAny = downloading !== null || PART_ROLES.some((r) => parts[r].busy)
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="parts-dialog">
        <h3 className="mb-1 text-lg font-semibold">{github ? 'Import from GitHub: admin, backend and user repositories' : 'Import from folders: admin, backend and user folders'}</h3>
        <p className="mb-4 text-xs text-slate-400">
          {github
            ? 'Paste each part\u2019s repository in its own section and download it. Each one goes into its own new folder; existing folders are never overwritten. Public repositories work now; private ones need the GitHub connection (Phase 9).'
            : 'Choose each part\u2019s folder in its own section.'}{' '}
          Leave a section empty if the project has no such part. DDCC only reads the parts: nothing is changed, installed or run. The backend starts first
          and owns the database.
        </p>

        {github && (
          <div className="mb-4 flex items-center gap-2 text-sm">
            <span className="whitespace-nowrap text-slate-300">Download into</span>
            <input className={`${input} font-mono`} placeholder="D:\Projects" value={parent} onChange={(e) => setParent(e.target.value)} disabled={busyAny} data-testid="parts-parent" />
            <button type="button" className="btn-secondary px-3 py-2 text-xs whitespace-nowrap" onClick={() => void pickParent()} disabled={busyAny}>
              Choose folder…
            </button>
          </div>
        )}

        <div className="space-y-3">
          {PART_ROLES.map((role, idx) => {
            const p = parts[role]
            const ref = p.url.trim() ? parseRepoUrl(p.url) : null
            const refOk = ref && !('error' in ref) ? ref : null
            const folderError = p.folderName ? validateFolderName(p.folderName) : null
            const app = p.analysis?.apps.find((x) => x.relPath === '') ?? p.analysis?.apps[0]
            const what = github ? 'repository' : 'folder'
            return (
              <section
                key={role}
                className={`rounded-xl border p-4 ${p.analysis ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-slate-700 bg-slate-900/40'}`}
                data-testid={`part-${role}`}
              >
                <div className="mb-3 flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-600/30 font-bold text-sky-200">{idx + 1}</div>
                  <div className="mr-auto">
                    <b>
                      {PART_LABELS[role]} {what}
                    </b>
                    <div className="text-xs text-slate-400">{role === 'ADMIN' ? 'The administration panel' : role === 'BACKEND' ? 'The server / API and database' : 'The app or website your users see'}</div>
                  </div>
                  <span className={`rounded-full border px-2 py-0.5 text-xs ${p.analysis ? 'border-emerald-500/40 text-emerald-300' : 'border-slate-600 text-slate-400'}`}>
                    {p.analysis ? '✓ Ready' : 'Not added'}
                  </span>
                </div>

                {!github ? (
                  <div className="flex gap-2">
                    <input
                      className={`${input} font-mono`}
                      placeholder={`D:\\Projects\\shop-${role.toLowerCase()}`}
                      value={p.path}
                      onChange={(e) => patch(role, { path: e.target.value, analysis: null })}
                      data-testid={`part-${role}-path`}
                    />
                    <button type="button" className="btn-secondary px-3 text-xs whitespace-nowrap" onClick={() => void pick(role)} disabled={p.busy}>
                      Choose folder…
                    </button>
                    <button type="button" className="btn-secondary px-3 text-xs" onClick={() => void read(role, p.path)} disabled={p.busy || !p.path.trim()} data-testid={`part-${role}-read`}>
                      {p.busy ? 'Reading…' : 'Read'}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      className={`${input} font-mono`}
                      placeholder={`https://github.com/owner/shop-${role.toLowerCase()}`}
                      value={p.url}
                      disabled={busyAny}
                      onChange={(e) => {
                        const r = parseRepoUrl(e.target.value)
                        patch(role, { url: e.target.value, analysis: null, job: null, folderName: 'error' in r ? p.folderName : r.repo })
                      }}
                      data-testid={`part-${role}-url`}
                    />
                    {ref && 'error' in ref && <p className="text-xs text-amber-300">! {ref.error}</p>}
                    <div className="flex gap-2">
                      <input className={input} placeholder={refOk?.branch ?? 'branch (optional)'} value={p.branch} disabled={busyAny} onChange={(e) => patch(role, { branch: e.target.value })} />
                      <input className={input} placeholder="new folder name" value={p.folderName} disabled={busyAny} onChange={(e) => patch(role, { folderName: e.target.value })} data-testid={`part-${role}-folder`} />
                      <button
                        type="button"
                        className="btn-primary px-3 text-xs whitespace-nowrap"
                        onClick={() => void download(role)}
                        disabled={busyAny || !refOk || !parent.trim() || !p.folderName || !!folderError || !!p.analysis}
                        data-testid={`part-${role}-download`}
                      >
                        {downloading === role ? 'Downloading…' : 'Download'}
                      </button>
                    </div>
                    {folderError && <p className="text-xs text-red-400">{folderError}</p>}
                    {p.job && (
                      <div>
                        <div className="h-1.5 overflow-hidden rounded bg-slate-700">
                          <div className={`h-full ${p.job.state === 'failed' ? 'bg-red-500' : 'bg-sky-500'}`} style={{ width: `${p.job.state === 'failed' ? 100 : (p.job.percent ?? 5)}%` }} />
                        </div>
                        <p className={`mt-1 text-xs ${p.job.state === 'failed' ? 'text-red-400' : 'text-slate-400'}`}>{p.job.state === 'running' ? `${p.job.stage}…` : p.job.message}</p>
                      </div>
                    )}
                  </div>
                )}
                {p.error && (
                  <p className="mt-2 text-xs text-red-400" role="alert">
                    {p.error}
                  </p>
                )}
                {p.analysis && app && (
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs" data-testid={`part-${role}-found`}>
                    <span className="text-emerald-300">✓ {app.framework}</span>
                    <span className="text-slate-400">
                      {app.language}
                      {app.packageManager ? `, ${app.packageManager}` : ''}
                      {app.port ? `, port ${app.port}` : ''}
                    </span>
                    {app.startScript && <span className="text-slate-400">start with "{app.startScript}"</span>}
                    {app.databases.length > 0 && <span className="text-slate-400">Database: {app.databases.join(', ')}</span>}
                    {p.analysis.git?.remote && <span className="font-mono break-all text-slate-500">{p.analysis.git.remote}</span>}
                    {p.analysis.apps.length > 1 && <span className="text-amber-300">! {p.analysis.apps.length} apps in this {what}; the main one is used.</span>}
                  </div>
                )}
              </section>
            )
          })}
        </div>

        {ready.length >= 1 && (
          <div className="mt-4 space-y-3" data-testid="parts-details">
            <div className="grid gap-x-4 md:grid-cols-2">
              <Field
                label="Project name"
                type="text"
                autoComplete="off"
                value={name}
                onChange={(v) => {
                  setNameTouched(true)
                  setName(v)
                }}
              />
              <Field label="Description" type="text" autoComplete="off" value={description} onChange={setDescription} />
            </div>
            {dbPlan && (
              <div className="rounded-md border border-slate-700 p-3 text-sm" data-testid="parts-db-plan">
                <div className="font-medium">Database (from the {backend ? 'backend' : 'parts'})</div>
                <p className="text-xs text-slate-300">{dbPlan.reason}</p>
                {dbPlan.canCreate && (
                  <label className="mt-2 flex items-start gap-2 text-xs">
                    <input type="checkbox" checked={createDb} disabled={!props.isAdmin} onChange={(e) => setCreateDb(e.target.checked)} />
                    <span>
                      Create database <span className="font-mono">{dbPlan.suggestedName}</span> and link it to this project{!props.isAdmin && ' (administrators only)'}
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>
        )}

        {error && (
          <p className="mt-3 text-sm text-red-400" role="alert" data-testid="parts-error">
            {error}
          </p>
        )}
        <div className="mt-4 flex items-center justify-end gap-3">
          <span className="mr-auto text-xs text-slate-400">
            {ready.length} of 3 parts ready{ready.length === 0 && ' · add at least one'}
          </span>
          <button className="btn-secondary" onClick={props.onClose} disabled={adding || downloading !== null}>
            Cancel
          </button>
          <button className="btn-primary" onClick={() => void add()} disabled={ready.length < 1 || adding || busyAny || name.trim().length < 2} data-testid="parts-add">
            {adding ? 'Adding…' : 'Add project'}
          </button>
        </div>
      </div>
    </div>
  )
}
