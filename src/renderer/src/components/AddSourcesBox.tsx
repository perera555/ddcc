import { useState } from 'react'
import { APP_ROLES, APP_ROLE_LABELS } from '../../../shared/projects'
import { callBackend } from '../lib/backend'

type Source = 'folder' | 'github' | 'zip'

/**
 * Phase 5 step 1: add apps from more places to an existing project.
 * Each source keeps its own folder and its own Git history; nothing is merged or moved.
 */
export function AddSourcesBox(props: { projectId: string; isAdmin: boolean; onAdded: () => void }): React.JSX.Element {
  const [open, setOpen] = useState<Source | null>(null)
  const [role, setRole] = useState('')
  const [path, setPath] = useState('')
  const [url, setUrl] = useState('')
  const [branch, setBranch] = useState('')
  const [zipPath, setZipPath] = useState('')
  const [parent, setParent] = useState('')
  const [folderName, setFolderName] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  function reset(src: Source | null): void {
    setOpen(src)
    setPath('')
    setUrl('')
    setBranch('')
    setZipPath('')
    setParent('')
    setFolderName('')
    setNote(null)
  }

  async function pick(set: (p: string) => void): Promise<void> {
    const r = await callBackend('projects:pickFolder')
    if (r.ok && r.data) set(r.data)
  }

  async function add(folder: string): Promise<boolean> {
    const r = await callBackend('projects:addApps', { projectId: props.projectId, path: folder, role: role || undefined })
    if (!r.ok) return setNote({ ok: false, text: r.error }), false
    if (!r.data.ok) return setNote({ ok: false, text: r.data.error }), false
    setNote({ ok: true, text: `Added: ${r.data.apps.join(', ')}. The files stay where they are; approve the scripts before starting.` })
    props.onAdded()
    return true
  }

  async function addFolder(): Promise<void> {
    setBusy(true)
    await add(path)
    setBusy(false)
  }

  async function addZip(): Promise<void> {
    setBusy(true)
    setNote({ ok: true, text: 'Checking and unpacking the ZIP…' })
    const r = await callBackend('projects:extractZip', { zipPath, destParent: parent, folderName })
    if (!r.ok) setNote({ ok: false, text: r.error })
    else if (!r.data.ok) setNote({ ok: false, text: r.data.error })
    else await add(r.data.path)
    setBusy(false)
  }

  async function addGitHub(): Promise<void> {
    setBusy(true)
    setNote({ ok: true, text: 'Downloading…' })
    const r = await callBackend('projects:clone', { url, branch: branch || undefined, parentFolder: parent, folderName })
    if (!r.ok || !r.data.ok) {
      setNote({ ok: false, text: !r.ok ? r.error : r.data.ok ? '' : r.data.error })
      return setBusy(false)
    }
    const id = r.data.job.id
    for (;;) {
      await new Promise((ok) => setTimeout(ok, 1000))
      const j = await callBackend('projects:cloneJobs')
      const job = j.ok ? j.data.find((x) => x.id === id) : undefined
      if (!job) {
        setNote({ ok: false, text: 'The download could not be followed. Check the folder, then add it with "Another folder".' })
        break
      }
      if (job.state === 'done') {
        await add(job.path)
        break
      }
      if (job.state === 'failed') {
        setNote({ ok: false, text: job.message || 'The download did not finish.' })
        break
      }
      setNote({ ok: true, text: `${job.stage}${job.percent !== null ? ` ${job.percent}%` : ''}` })
    }
    setBusy(false)
  }

  const btn = 'rounded-md border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-50'
  const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'

  return (
    <section className="rounded-lg border border-slate-700 p-3" data-testid="add-sources">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">Add more apps</h4>
        <button className={btn} data-testid="add-src-folder" onClick={() => reset(open === 'folder' ? null : 'folder')}>
          Another folder…
        </button>
        <button className={btn} data-testid="add-src-github" onClick={() => reset(open === 'github' ? null : 'github')}>
          A GitHub repository…
        </button>
        {props.isAdmin && (
          <button className={btn} data-testid="add-src-zip" onClick={() => reset(open === 'zip' ? null : 'zip')}>
            A ZIP file…
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-400">Each source keeps its own folder and Git history. Nothing is moved, merged or run.</p>

      {open && (
        <div className="mt-3 space-y-2">
          {open === 'folder' && (
            <div className="flex gap-2">
              <input className={input} value={path} readOnly placeholder="Choose a folder on any drive" data-testid="add-src-path" />
              <button className={btn} onClick={() => void pick(setPath)}>
                Choose…
              </button>
            </div>
          )}
          {open === 'github' && (
            <>
              <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repository" data-testid="add-src-url" />
              <input className={input} value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Branch (empty: the default branch)" />
            </>
          )}
          {open === 'zip' && (
            <div className="flex gap-2">
              <input className={input} value={zipPath} readOnly placeholder="Choose a .zip file" data-testid="add-src-zippath" />
              <button
                className={btn}
                onClick={async () => {
                  const r = await callBackend('projects:pickZip')
                  if (r.ok && r.data) setZipPath(r.data)
                }}
              >
                Choose…
              </button>
            </div>
          )}
          {open !== 'folder' && (
            <>
              <div className="flex gap-2">
                <input className={input} value={parent} readOnly placeholder="Put the new folder inside…" data-testid="add-src-parent" />
                <button className={btn} onClick={() => void pick(setParent)}>
                  Choose…
                </button>
              </div>
              <input className={input} value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder="New folder name (must not exist yet)" data-testid="add-src-name" />
            </>
          )}
          <div className="flex items-center gap-2">
            <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs" value={role} onChange={(e) => setRole(e.target.value)} data-testid="add-src-role">
              <option value="">Role: detect automatically</option>
              {APP_ROLES.map((r) => (
                <option key={r} value={r}>
                  {APP_ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <button
              className="rounded-md bg-sky-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
              data-testid="add-src-go"
              disabled={busy || (open === 'folder' ? !path : !parent || !folderName.trim() || (open === 'github' ? !url.trim() : !zipPath))}
              onClick={() => void (open === 'folder' ? addFolder() : open === 'zip' ? addZip() : addGitHub())}
            >
              {open === 'folder' ? 'Add apps' : open === 'zip' ? 'Unpack and add' : 'Download and add'}
            </button>
          </div>
        </div>
      )}
      {note && (
        <p className={`mt-2 text-xs ${note.ok ? 'text-emerald-300' : 'text-red-300'}`} data-testid="add-src-note">
          {note.text}
        </p>
      )}
    </section>
  )
}
