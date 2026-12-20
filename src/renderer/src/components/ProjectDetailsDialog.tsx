import { useCallback, useEffect, useState } from 'react'
import { formatBytes } from '../../../shared/overview'
import { APP_ROLES, APP_ROLE_LABELS, type AppRoleKey, type ProjectAppDetail, type ProjectDetail } from '../../../shared/projects'
import { callBackend } from '../lib/backend'

const input = 'w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm outline-none focus:border-sky-500'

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
          <div className="space-y-5">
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

            <div>
              <h4 className="mb-1 text-sm font-semibold">Apps</h4>
              <p className="mb-2 text-xs text-slate-400">
                Start and build can only be set to the app's own scripts. DDCC runs nothing until an administrator approves the scripts, and a changed script
                needs approving again.
              </p>
              <div className="space-y-3">
                {d.apps.map((a) => (
                  <AppEditor key={`${a.id}-${a.startCommand}-${a.buildCommand}-${a.commandsApproved}-${a.needsIds.join()}-${a.port}-${a.name}-${a.role}-${a.startOrder}-${a.ownsMigrations}`} app={a} all={d.apps} canApprove={d.canApprove} busy={busy} act={act} />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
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
    </div>
  )
}
