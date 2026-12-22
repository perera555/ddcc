import { useCallback, useEffect, useState } from 'react'
import type { BackupFileRow, BackupInspect, BackupSchedule, BackupsView, RestoreTarget } from '../../../shared/backups'
import { callBackend } from '../lib/backend'

const FIELD = 'rounded-md border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm'

const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const when = (iso: string): string => new Date(iso).toLocaleString()
const REASON: Record<BackupFileRow['reason'], string> = { manual: 'Made by hand', scheduled: 'Scheduled', 'before-update': 'Before a database update', 'before-restore': 'Before a restore' }

/** Backups (Phase 16): backups of DDCC's own data, encrypted and checked after writing. */
export default function BackupsPanel() {
  const [view, setView] = useState<BackupsView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [form, setForm] = useState<{ folder: string; mode: 'password' | 'windows'; password: string; confirmPassword: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [restoreFile, setRestoreFile] = useState<BackupFileRow | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('backups:view')
    if (r.ok) {
      setView(r.data)
      setError(null)
    } else setError(r.error)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function save(): Promise<void> {
    if (!form) return
    setBusy(true)
    const r = await callBackend('backups:settings', { folder: form.folder, mode: form.mode, password: form.password || undefined, confirmPassword: form.confirmPassword || undefined })
    setBusy(false)
    const ok = r.ok && r.data.ok
    setMsg({ text: ok ? 'Backup settings saved.' : r.ok ? (r.data as { error: string }).error : r.error, error: !ok })
    if (ok) {
      setForm(null)
      await load()
    }
  }

  async function backupNow(): Promise<void> {
    setBusy(true)
    setMsg({ text: 'Making the backup and checking it…' })
    const r = await callBackend('backups:run')
    setBusy(false)
    if (r.ok && r.data.ok) setMsg({ text: `Backup made and checked: ${r.data.rows} rows, ${r.data.files} files, ${size(r.data.size)} (${(r.data.ms / 1000).toFixed(1)} s).` })
    else setMsg({ text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
    await load()
  }

  async function backupProject(id: string, name: string): Promise<void> {
    setBusy(true)
    setMsg({ text: `Backing up ${name} and checking it…` })
    const r = await callBackend('backups:runProject', { databaseId: id })
    setBusy(false)
    if (r.ok && r.data.ok) {
      const missing = r.data.notCovered?.length ? ` Not included: ${r.data.notCovered.join(', ')}.` : ''
      setMsg({ text: `Backup of ${name} made and checked: ${r.data.rows} rows, ${size(r.data.size)} (${(r.data.ms / 1000).toFixed(1)} s).${missing}` })
    } else setMsg({ text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
    await load()
  }

  async function backupFiles(id: string, name: string): Promise<void> {
    setBusy(true)
    setMsg({ text: `Backing up the files of ${name} and checking them…` })
    const r = await callBackend('backups:runFiles', { projectId: id })
    setBusy(false)
    if (r.ok && r.data.ok) {
      const d = r.data
      const parts = [`Backup of ${name} made and checked: ${d.files} files, ${size(d.bytes ?? 0)} (file ${size(d.size)}, ${(d.ms / 1000).toFixed(1)} s).`]
      if (d.skippedDirCount) parts.push(`Left out (re-created by installing or building): ${d.skippedDirs!.slice(0, 5).join(', ')}${d.skippedDirCount > 5 ? ` and ${d.skippedDirCount - 5} more` : ''}.`)
      if (d.links?.length) parts.push(`Links not followed: ${d.links.slice(0, 5).join(', ')}.`)
      if (d.unreadable?.length) parts.push(`Could not be read (in use?): ${d.unreadable.slice(0, 5).join(', ')}.`)
      setMsg({ text: parts.join(' '), error: !!d.unreadable?.length })
    } else setMsg({ text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
    await load()
  }

  async function verify(f: BackupFileRow): Promise<void> {
    setBusy(true)
    const r = await callBackend('backups:verify', { name: f.name, folder: f.folder })
    setBusy(false)
    if (r.ok && r.data.ok) setMsg({ text: `${f.name} is complete and readable: ${r.data.tables} tables, ${r.data.rows} rows.` })
    else setMsg({ text: `${f.name}: ${r.ok ? (r.data as { error: string }).error : r.error}`, error: true })
    await load()
  }

  if (error) return <p className="text-red-400">{error}</p>
  if (!view) return <p className="text-slate-400">Loading backups…</p>

  const configured = !!view.folder && (view.mode === 'windows' || view.hasPassword)
  return (
    <section className="w-full max-w-6xl space-y-4 text-sm text-slate-100" data-testid="backups-panel">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-700 bg-slate-800 p-4">
          <div className="text-slate-400">Last backup</div>
          <div className="mt-1 text-lg font-semibold" data-testid="backups-last">
            {view.lastBackupAt ? when(view.lastBackupAt) : 'None yet'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-700 bg-slate-800 p-4">
          <div className="text-slate-400">Backup folder</div>
          <div className={`mt-1 break-all font-semibold ${view.folder && !view.folderFound ? 'text-red-300' : ''}`} data-testid="backups-folder">
            {view.folder ?? 'Not chosen'}
            {view.folder && !view.folderFound && ' (cannot be found)'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-700 bg-slate-800 p-4">
          <div className="text-slate-400">Encryption</div>
          <div className="mt-1 font-semibold" data-testid="backups-mode">
            {view.mode === 'password' ? (view.hasPassword ? 'Backup password (opens on any computer)' : 'Backup password not set') : 'Windows protection (this computer only)'}
          </div>
        </div>
      </div>

      {view.sameDrive && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-amber-200" data-testid="backups-same-drive">
          The backup folder is on the same drive as DDCC's data. If that drive fails, both are lost — an external drive or another disk is safer.
        </p>
      )}
      {view.failures.length > 0 && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-red-200" data-testid="backups-failures">
          <div className="font-semibold">Recent backups that failed</div>
          {view.failures.map((f) => (
            <div key={f.at}>
              {when(f.at)}: {f.error}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={busy || !configured} onClick={() => void backupNow()} data-testid="backups-run">
          Back up now
        </button>
        <button
          className="btn-secondary"
          disabled={busy}
          onClick={() => setForm({ folder: view.folder ?? '', mode: view.mode, password: '', confirmPassword: '' })}
          data-testid="backups-settings-open"
        >
          {view.folder ? 'Change settings' : 'Set up backups'}
        </button>
      </div>
      {msg && (
        <p className={msg.error ? 'text-red-400' : 'text-emerald-300'} data-testid="backups-msg">
          {msg.text}
        </p>
      )}

      {form && (
        <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800 p-4" data-testid="backups-settings">
          <label className="block">
            <span className="text-slate-400">Folder for backups (best on another drive)</span>
            <div className="mt-1 flex gap-2">
              <input className={`${FIELD} flex-1`} value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })} data-testid="backups-folder-input" />
              <button
                className="btn-secondary"
                onClick={async () => {
                  const r = await callBackend('backups:pickFolder')
                  if (r.ok && r.data) setForm((f) => (f ? { ...f, folder: r.data! } : f))
                }}
              >
                Choose…
              </button>
            </div>
          </label>
          <fieldset className="space-y-1">
            <label className="flex items-start gap-2">
              <input type="radio" checked={form.mode === 'password'} onChange={() => setForm({ ...form, mode: 'password' })} data-testid="backups-mode-password" />
              <span>
                <b>Backup password</b> — the backup can be restored on any computer with this password. Keep it somewhere safe: without it the backup cannot be opened.
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" checked={form.mode === 'windows'} onChange={() => setForm({ ...form, mode: 'windows' })} data-testid="backups-mode-windows" />
              <span>
                <b>Windows protection</b> — no password, but only this Windows account on this computer can open the backup. Not enough if this computer is lost.
              </span>
            </label>
          </fieldset>
          {form.mode === 'password' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="password"
                className={FIELD}
                placeholder={view.hasPassword ? 'New backup password (empty keeps the current one)' : 'Backup password (12+ characters)'}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                data-testid="backups-password"
              />
              <input type="password" className={FIELD} placeholder="Type it again" value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} data-testid="backups-password2" />
            </div>
          )}
          <div className="flex gap-2">
            <button className="btn-primary" disabled={busy} onClick={() => void save()} data-testid="backups-save">
              Save
            </button>
            <button className="btn-secondary" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {configured && <ScheduleCard view={view} onSaved={load} />}

      <div className="rounded-lg border border-slate-700 bg-slate-800" data-testid="backups-projects">
        <div className="border-b border-slate-700 px-4 py-2 font-semibold">Project databases</div>
        {view.projectDatabases.length === 0 ? (
          <p className="p-4 text-slate-400">No project databases yet (Databases tab › Project databases).</p>
        ) : (
          <table className="w-full text-left">
            <thead className="text-slate-400">
              <tr>
                <th className="px-4 py-2 font-normal">Database</th>
                <th className="px-4 py-2 font-normal">Project</th>
                <th className="px-4 py-2 font-normal">Last backup</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {view.projectDatabases.map((d) => (
                <tr key={d.id} className="border-t border-slate-700" data-testid="backups-project-row" data-db={d.database}>
                  <td className="px-4 py-2">
                    {d.label}
                    <div className="text-xs text-slate-500">{d.database}</div>
                  </td>
                  <td className="px-4 py-2">{d.project ?? <span className="text-slate-500">—</span>}</td>
                  <td className="px-4 py-2" data-testid="backups-project-last">
                    {d.lastFailed ? <span className="text-red-300">Failed: {d.lastFailed}</span> : d.lastBackupAt ? when(d.lastBackupAt) : <span className="text-slate-400">None yet</span>}
                    {d.notCovered.length > 0 && <div className="text-xs text-amber-300">Not included: {d.notCovered.join(', ')}</div>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {d.canBackup ? (
                      <button className="btn-secondary" disabled={busy || !configured} onClick={() => void backupProject(d.id, d.database)} data-testid="backups-project-run">
                        Back up
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">{d.why}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded-lg border border-slate-700 bg-slate-800" data-testid="backups-files-section">
        <div className="border-b border-slate-700 px-4 py-2 font-semibold">Project files</div>
        {view.projectFiles.length === 0 ? (
          <p className="p-4 text-slate-400">No projects yet.</p>
        ) : (
          <table className="w-full text-left">
            <thead className="text-slate-400">
              <tr>
                <th className="px-4 py-2 font-normal">Project</th>
                <th className="px-4 py-2 font-normal">Last backup</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {view.projectFiles.map((p) => (
                <tr key={p.id} className="border-t border-slate-700" data-testid="backups-files-row" data-project={p.name}>
                  <td className="px-4 py-2">
                    {p.name}
                    <div className="break-all text-xs text-slate-500">{p.found ? p.folders.join(' · ') : 'Folders not found'}</div>
                  </td>
                  <td className="px-4 py-2" data-testid="backups-files-last">
                    {p.lastFailed ? (
                      <span className="text-red-300">Failed: {p.lastFailed}</span>
                    ) : p.lastBackupAt ? (
                      <>
                        {when(p.lastBackupAt)}
                        <div className="text-xs text-slate-400">
                          {p.lastFiles} files, {size(p.lastBytes ?? 0)}
                          {p.lastUnreadable > 0 && <span className="text-amber-300"> · {p.lastUnreadable} could not be read</span>}
                        </div>
                      </>
                    ) : (
                      <span className="text-slate-400">None yet</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <button className="btn-secondary" disabled={busy || !configured || !p.found} onClick={() => void backupFiles(p.id, p.name)} data-testid="backups-files-run">
                      Back up files
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded-lg border border-slate-700 bg-slate-800">
        <div className="border-b border-slate-700 px-4 py-2 font-semibold">Backup files</div>
        {view.files.length === 0 ? (
          <p className="p-4 text-slate-400">No backup files yet.</p>
        ) : (
          <table className="w-full text-left" data-testid="backups-files">
            <thead className="text-slate-400">
              <tr>
                <th className="px-4 py-2 font-normal">Made</th>
                <th className="px-4 py-2 font-normal">What</th>
                <th className="px-4 py-2 font-normal">Why</th>
                <th className="px-4 py-2 font-normal">Size</th>
                <th className="px-4 py-2 font-normal">Opens with</th>
                <th className="px-4 py-2 font-normal">Last check</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {view.files.map((f) => (
                <tr key={`${f.folder}/${f.name}`} className="border-t border-slate-700" data-testid="backups-file">
                  <td className="px-4 py-2" title={f.name}>
                    {when(f.createdAt)}
                    <div className="text-xs text-slate-500">{f.computer}</div>
                  </td>
                  <td className="px-4 py-2" data-testid="backups-file-what">{f.kind === 'project-db' ? `Database ${f.database}` : f.kind === 'project-files' ? `Files of ${f.database}` : 'DDCC data'}</td>
                  <td className="px-4 py-2">{REASON[f.reason]}</td>
                  <td className="px-4 py-2">{size(f.size)}</td>
                  <td className="px-4 py-2">{f.encryption === 'password' ? 'Backup password' : 'This computer'}</td>
                  <td className="px-4 py-2" data-testid="backups-file-check">
                    {f.verifiedAt == null ? <span className="text-slate-400">Not checked here</span> : f.verifyOk ? <span className="text-emerald-300">OK {when(f.verifiedAt)}</span> : <span className="text-red-300">Failed: {f.verifyError}</span>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <div className="flex justify-end gap-2">
                      <button className="btn-secondary" disabled={busy} onClick={() => void verify(f)} data-testid="backups-verify">
                        Check
                      </button>
                      <button className="btn-secondary" disabled={busy} onClick={() => setRestoreFile(f)} data-testid="backups-restore">
                        Restore…
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {restoreFile && (
        <RestoreDialog
          file={restoreFile}
          view={view}
          onClose={(changed) => {
            setRestoreFile(null)
            if (changed) void load()
          }}
        />
      )}
      <p className="text-xs text-slate-500">
        A DDCC data backup holds every DDCC record (users, plans, payments, projects, settings, the activity log) and the bank-slip files; sign-in sessions are left out. Saved logins inside it stay protected by Windows, so after restoring on
        another computer they must be entered again. A project database backup holds its structure (tables, types, constraints, indexes, views, functions, triggers) and every row; anything DDCC cannot include is named above. A project files backup holds the project's folders including .env files and Git history (encrypted), without folders that installing or building re-creates (node_modules, dist, build, .next …). Restore… checks the whole backup again, makes a safety backup before replacing a database, and restores files only into a new or empty folder. Restoring DDCC's own data signs everyone out and keeps the previous data as a renamed database.
      </p>
    </section>
  )
}

/** Restore one backup file: shows what it holds (fully checked), then where to restore it. */
function RestoreDialog({ file, view, onClose }: { file: BackupFileRow; view: BackupsView; onClose: (changed: boolean) => void }) {
  const [info, setInfo] = useState<BackupInspect | null>(null)
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'replace' | 'new'>('replace')
  const [dbId, setDbId] = useState('')
  const [confirm, setConfirm] = useState('')
  const [newName, setNewName] = useState('')
  const [newLabel, setNewLabel] = useState('')
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ text: string; error?: boolean } | null>(null)
  const [changed, setChanged] = useState(false)

  const inspect = useCallback(
    async (pw?: string) => {
      setInfo(null)
      const r = await callBackend('backups:inspect', { name: file.name, folder: file.folder, password: pw || undefined })
      const data: BackupInspect = r.ok ? r.data : { ok: false, error: r.error }
      setInfo(data)
      if (data.ok && data.kind === 'project-db') {
        const own = data.database?.existsHere ? data.database.id : ''
        setDbId(own)
        setMode(own ? 'replace' : 'new')
        setNewName(`${data.database?.name ?? 'restored'}_restored`.slice(0, 40))
        setNewLabel(`${data.database?.label ?? 'Restored'} (restored)`.slice(0, 60))
      }
    },
    [file.name, file.folder]
  )
  useEffect(() => {
    void inspect()
  }, [inspect])

  const targetDb = view.projectDatabases.find((d) => d.id === dbId)
  async function go(): Promise<void> {
    if (!info?.ok) return
    const target: RestoreTarget =
      info.kind === 'ddcc'
        ? { kind: 'ddcc', confirm }
        : info.kind === 'project-files'
        ? { kind: 'folder', path: folder }
        : mode === 'replace'
          ? { kind: 'replace', databaseId: dbId, confirmName: confirm }
          : { kind: 'newDatabase', name: newName, label: newLabel }
    setBusy(true)
    setResult({ text: 'Restoring… (the backup is checked again first)' })
    const r = await callBackend('backups:restore', { name: file.name, folder: file.folder, password: password || undefined, target })
    setBusy(false)
    if (r.ok && r.data.ok) {
      setResult({ text: r.data.message })
      setChanged(true)
    } else setResult({ text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="max-h-full w-full max-w-2xl space-y-3 overflow-y-auto rounded-lg border border-slate-600 bg-slate-800 p-5 text-sm" data-testid="restore-dialog">
        <h2 className="text-lg font-semibold">Restore from backup</h2>
        <div className="text-xs text-slate-400">{file.name}</div>
        {!info && <p className="text-slate-400">Reading and checking the whole backup…</p>}
        {info && !info.ok && (
          <div className="space-y-2">
            <p className="text-red-300" data-testid="restore-error">
              {info.error}
            </p>
            {info.needsPassword && (
              <div className="flex gap-2">
                <input type="password" className={`${FIELD} flex-1`} placeholder="Password this backup was made with" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="restore-password" />
                <button className="btn-secondary" onClick={() => void inspect(password)} data-testid="restore-open">
                  Open
                </button>
              </div>
            )}
          </div>
        )}
        {info?.ok && (
          <>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-1 rounded-md border border-slate-700 p-3" data-testid="restore-summary">
              <dt className="text-slate-400">Holds</dt>
              <dd>{info.kind === 'ddcc' ? "DDCC's own data" : info.kind === 'project-db' ? `Database ${info.database?.name} (${info.database?.label})` : `Files of ${info.project?.name}`}</dd>
              <dt className="text-slate-400">Made</dt>
              <dd>
                {when(info.createdAt)} on {info.computer}
                {!info.sameComputer && <span className="text-amber-300"> (another computer)</span>}
              </dd>
              <dt className="text-slate-400">Content</dt>
              <dd>{info.kind === 'project-files' ? `${info.files} files` : `${info.tables} tables, ${info.rows} rows`} · checked, complete</dd>
              {info.notCovered.length > 0 && (
                <>
                  <dt className="text-slate-400">Not included</dt>
                  <dd className="text-amber-300">{info.notCovered.join(', ')}</dd>
                </>
              )}
            </dl>

            {info.kind === 'ddcc' && info.ddcc && (
              <div className="space-y-2" data-testid="restore-ddcc">
                {info.ddcc.fromNewerVersion ? (
                  <p className="text-red-300">This backup was made by a newer version of DDCC. Update DDCC first.</p>
                ) : !info.ddcc.readable ? (
                  <p className="text-red-300">This backup was made by an early test version of DDCC and cannot be restored.</p>
                ) : info.ddcc.admins === 0 ? (
                  <p className="text-red-300">This backup has no active administrator: nobody could sign in after restoring it.</p>
                ) : (
                  <>
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-amber-100">
                      All of DDCC's current data (users, plans, payments, projects, settings, activity log) is replaced by the backup. <b>Everyone will be signed out</b>, you too: sign in with an account
                      from the backup ({info.ddcc.admins} active administrator{info.ddcc.admins === 1 ? '' : 's'} in it). A safety backup is made first and the current data is kept as a renamed
                      database, never deleted.
                      {info.ddcc.updatesToApply > 0 && ` The backup is from an older DDCC version; ${info.ddcc.updatesToApply} database update(s) are applied after restoring.`}
                      {!info.sameComputer && ' It was made on another computer: saved logins (database passwords, hosting tokens) must be entered again.'} If other computers are paired, sync is paused afterwards.
                    </div>
                    <input className={`${FIELD} w-full`} placeholder="Type RESTORE DDCC to confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="restore-ddcc-confirm" />
                  </>
                )}
              </div>
            )}

            {info.kind === 'project-db' && (
              <div className="space-y-2">
                <label className="flex items-start gap-2">
                  <input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} data-testid="restore-mode-replace" />
                  <span>
                    <b>Replace an existing database.</b> A safety backup of it is made first; its current contents are kept as a renamed database (never deleted). Apps using it are disconnected for a moment.
                  </span>
                </label>
                {mode === 'replace' && (
                  <div className="ml-6 space-y-2">
                    <select className={`${FIELD} w-full`} value={dbId} onChange={(e) => { setDbId(e.target.value); setConfirm('') }} data-testid="restore-db-select">
                      <option value="">Choose the database…</option>
                      {view.projectDatabases.filter((d) => d.canBackup).map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label} ({d.database})
                        </option>
                      ))}
                    </select>
                    {targetDb && (
                      <input className={`${FIELD} w-full`} placeholder={`Type ${targetDb.database} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="restore-confirm" />
                    )}
                  </div>
                )}
                <label className="flex items-start gap-2">
                  <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} data-testid="restore-mode-new" />
                  <span>
                    <b>Restore into a new database</b> (with its own login), leaving every existing database as it is.
                  </span>
                </label>
                {mode === 'new' && (
                  <div className="ml-6 grid gap-2 sm:grid-cols-2">
                    <input className={FIELD} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="database_name" data-testid="restore-new-name" />
                    <input className={FIELD} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Label" data-testid="restore-new-label" />
                  </div>
                )}
              </div>
            )}

            {info.kind === 'project-files' && (
              <div className="space-y-1">
                <span className="text-slate-400">Restore into a new or empty folder (the project's own folders are never touched):</span>
                <div className="flex gap-2">
                  <input className={`${FIELD} flex-1`} value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="D:\Restored\project" data-testid="restore-folder" />
                  <button
                    className="btn-secondary"
                    onClick={async () => {
                      const r = await callBackend('backups:pickFolder')
                      if (r.ok && r.data) setFolder(r.data)
                    }}
                  >
                    Choose…
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {result && (
          <p className={result.error ? 'text-red-300' : 'text-emerald-300'} data-testid="restore-result">
            {result.text}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            className="btn-secondary"
            onClick={() => {
              // After DDCC's own data was replaced everyone is signed out: start again at the sign-in screen.
              if (changed && info?.ok && info.kind === 'ddcc') window.location.reload()
              else onClose(changed)
            }}
            data-testid="restore-close"
          >
            Close
          </button>
          {info?.ok && (info.kind !== 'ddcc' || (info.ddcc && !info.ddcc.fromNewerVersion && info.ddcc.readable && info.ddcc.admins > 0)) && !changed && (
            <button
              className="btn-primary"
              disabled={busy || (info.kind === 'ddcc' ? confirm !== 'RESTORE DDCC' : info.kind === 'project-files' ? !folder : mode === 'replace' ? !targetDb || confirm !== targetDb.database : !newName || !newLabel)}
              onClick={() => void go()}
              data-testid="restore-go"
            >
              Restore
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Automatic backups: how often, from which hour, what is included, and how many scheduled ones to keep. */
function ScheduleCard({ view, onSaved }: { view: BackupsView; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<BackupSchedule>(view.schedule)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setForm(view.schedule), [view.schedule])
  const dirty = JSON.stringify(form) !== JSON.stringify(view.schedule)
  async function save(): Promise<void> {
    setBusy(true)
    const r = await callBackend('backups:schedule', form)
    setBusy(false)
    const ok = r.ok && r.data.ok
    setMsg({ text: ok ? 'Schedule saved.' : r.ok ? (r.data as { error: string }).error : r.error, error: !ok })
    if (ok) await onSaved()
  }
  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800 p-4" data-testid="backups-schedule">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">Automatic backups</span>
        <span className="text-slate-400" data-testid="backups-next">
          {view.nextRunAt ? `Next: ${new Date(view.nextRunAt).getTime() <= Date.now() + 60000 ? 'within a few minutes' : new Date(view.nextRunAt).toLocaleString()} (while DDCC is open)` : 'Off – backups are made by hand'}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select className={FIELD} value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value as BackupSchedule['frequency'] })} data-testid="backups-frequency">
          <option value="off">Off</option>
          <option value="daily">Every day</option>
          <option value="weekly">Every week</option>
        </select>
        <label className="flex items-center gap-2">
          from
          <select className={FIELD} value={form.hour} onChange={(e) => setForm({ ...form, hour: Number(e.target.value) })} data-testid="backups-hour">
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.projectDbs} onChange={(e) => setForm({ ...form, projectDbs: e.target.checked })} data-testid="backups-include-dbs" />
          project databases
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.projectFiles} onChange={(e) => setForm({ ...form, projectFiles: e.target.checked })} data-testid="backups-include-files" />
          project files
        </label>
        <label className="flex items-center gap-2">
          keep the newest
          <input type="number" min={0} max={365} className={`${FIELD} w-20`} value={form.keep} onChange={(e) => setForm({ ...form, keep: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} data-testid="backups-keep" />
          {form.keep === 0 ? '(0 = keep all)' : 'scheduled backups of each'}
        </label>
        <button className="btn-primary" disabled={busy || !dirty} onClick={() => void save()} data-testid="backups-schedule-save">
          Save
        </button>
      </div>
      {form.keep > 0 && (
        <p className="text-xs text-amber-300">
          Older scheduled backups beyond the newest {form.keep} of each are deleted from the backup folder. Backups made by hand and safety backups are never deleted.
        </p>
      )}
      <p className="text-xs text-slate-500">DDCC must be open for a scheduled backup; if the computer was off at that hour, it runs as soon as DDCC is open again. A failed backup raises an alert (Security › Alerts).</p>
      {msg && (
        <p className={msg.error ? 'text-red-400' : 'text-emerald-300'} data-testid="backups-schedule-msg">
          {msg.text}
        </p>
      )}
    </div>
  )
}
