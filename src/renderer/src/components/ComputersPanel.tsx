import { useCallback, useEffect, useState } from 'react'
import { COMPUTER_NAME_MAX, type ComputerRow, type ComputersView } from '../../../shared/computers'
import { callBackend } from '../lib/backend'

const STATUS_CLS: Record<ComputerRow['status'], string> = {
  APPROVED: 'border-emerald-500/40 text-emerald-300',
  PENDING: 'border-amber-500/40 text-amber-300',
  REVOKED: 'border-red-500/40 text-red-300'
}

/** Computers (Phase 7): this computer now; the other two once they are paired. */
export default function ComputersPanel() {
  const [view, setView] = useState<ComputersView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const r = await callBackend('computers:list')
    if (r.ok) {
      setView(r.data)
      setError(null)
    } else setError(r.error)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const act = async (p: ReturnType<typeof callBackend<'computers:rename'>>, done: string): Promise<boolean> => {
    setBusy(true)
    const r = await p
    setBusy(false)
    const ok = r.ok && r.data.ok
    setMsg(ok ? { text: done } : { text: !r.ok ? r.error : !r.data.ok ? r.data.error : 'Not done.', error: true })
    void load()
    return ok
  }

  const rows = view?.rows ?? []
  const main = rows.find((c) => c.isCentral)
  return (
    <section className="w-full max-w-6xl space-y-5" data-testid="computers-panel">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Computers</h2>
        {view && (
          <span className="text-sm text-slate-400">
            {rows.length} of {view.limit} computers
          </span>
        )}
      </div>
      <p className="text-sm text-slate-400">
        DDCC is planned for up to three computers that share users, settings and projects. Each computer has its own permanent identity, kept encrypted
        for this computer and Windows user; audit entries and sign-ins record which computer they came from. Pairing the other computers (on your
        own network, approved by you) is the next step; until then only this computer is listed and DDCC does not open any network port.
      </p>
      {error && (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      {view?.replacedCopy && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200" data-testid="computers-copied">
          ! The data folder came from another computer or Windows user, so this computer received a new identity. Its records were kept.
        </p>
      )}
      {view && !main && (
        <p className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3 text-sm" data-testid="computers-no-main">
          No main computer chosen yet. The main computer is the one the others will sync with; choose the computer that is switched on most often.
        </p>
      )}
      {msg && (
        <p className={`text-sm ${msg.error ? 'text-red-400' : 'text-emerald-300'}`} data-testid="computers-message">
          {msg.text}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        {rows.map((c) => (
          <div key={c.id} className="rounded-xl border border-slate-700 bg-slate-800/60 p-4 text-sm" data-testid={`computer-${c.id}`}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {editing?.id === c.id ? (
                <input
                  className="input min-w-0 flex-1 text-sm"
                  value={editing.name}
                  maxLength={COMPUTER_NAME_MAX}
                  autoFocus
                  aria-label="Computer name"
                  data-testid="computer-name-input"
                  onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                />
              ) : (
                <b className="text-base" data-testid="computer-name">
                  {c.name}
                </b>
              )}
              {c.isThisComputer && <span className="rounded border border-sky-500/40 px-1.5 text-xs text-sky-300">This computer</span>}
              {c.isCentral && <span className="rounded border border-violet-500/40 px-1.5 text-xs text-violet-300">Main computer</span>}
              <span className={`rounded border px-1.5 text-xs ${STATUS_CLS[c.status]}`}>{c.status.toLowerCase()}</span>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-slate-400">Windows name</dt>
              <dd>{c.hostname ?? '–'}</dd>
              <dt className="text-slate-400">System</dt>
              <dd>{c.os ?? '–'}</dd>
              <dt className="text-slate-400">Processor</dt>
              <dd>{c.cpu ?? '–'}</dd>
              <dt className="text-slate-400">Memory</dt>
              <dd>{c.ramMb ? `${(c.ramMb / 1024).toFixed(1)} GB` : '–'}</dd>
              <dt className="text-slate-400">Last seen</dt>
              <dd>{c.lastSeenAt ? new Date(c.lastSeenAt).toLocaleString() : 'never'}</dd>
              <dt className="text-slate-400">Activity</dt>
              <dd data-testid="computer-activity">
                {c.activity.signIns} sign-in(s), {c.activity.auditEntries} audit entries
              </dd>
              <dt className="text-slate-400">Identity</dt>
              <dd className="font-mono text-[11px] text-slate-500">{c.id.slice(0, 8)}…</dd>
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              {editing?.id === c.id ? (
                <>
                  <button
                    className="btn-primary text-xs"
                    disabled={busy}
                    data-testid="computer-name-save"
                    onClick={() => void act(callBackend('computers:rename', { id: c.id, name: editing.name }), 'Name saved.').then((ok) => ok && setEditing(null))}
                  >
                    Save
                  </button>
                  <button className="btn-secondary text-xs" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button className="btn-secondary text-xs" data-testid="computer-rename" onClick={() => setEditing({ id: c.id, name: c.name })}>
                  Rename
                </button>
              )}
              {!c.isCentral && c.status === 'APPROVED' && (
                <button
                  className="btn-secondary text-xs"
                  disabled={busy}
                  data-testid="computer-set-main"
                  onClick={() => void act(callBackend('computers:setMain', { id: c.id }), `${c.name} is now the main computer.`)}
                >
                  Make main computer
                </button>
              )}
            </div>
          </div>
        ))}
        {view &&
          Array.from({ length: Math.max(0, view.limit - rows.length) }, (_, i) => (
            <div key={i} className="rounded-xl border border-dashed border-slate-700 p-4 text-sm text-slate-500">
              Free place for computer {rows.length + i + 1}. Pairing comes in the next step.
            </div>
          ))}
      </div>
    </section>
  )
}
