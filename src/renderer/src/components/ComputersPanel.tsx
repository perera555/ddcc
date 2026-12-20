import { useCallback, useEffect, useState } from 'react'
import { COMPUTER_NAME_MAX, type ComputerRow, type ComputersView } from '../../../shared/computers'
import { callBackend } from '../lib/backend'

const FIELD = 'rounded-md border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm'

const STATUS: Record<ComputerRow['status'], { word: string; chip: string }> = {
  APPROVED: { word: 'Paired', chip: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
  PENDING: { word: 'Waiting for approval', chip: 'border-amber-500/40 bg-amber-500/10 text-amber-300' },
  REVOKED: { word: 'Removed', chip: 'border-red-500/40 bg-red-500/10 text-red-300' }
}

function ago(iso: string | null): string {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 90) return 'just now'
  if (s < 5400) return `${Math.round(s / 60)} min ago`
  if (s < 172800) return `${Math.round(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString()
}

const left = (iso: string): string => {
  const s = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

type Reply = Awaited<ReturnType<typeof callBackend<'computers:rename'>>>

/** Computers (Phase 7): this computer and the ones paired with it (up to COMPUTER_LIMIT). */
export default function ComputersPanel() {
  const [view, setView] = useState<ComputersView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [joinForm, setJoinForm] = useState<{ address: string; code: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [, setTick] = useState(0)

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

  // While pairing is open or a request is waiting, refresh every 2 seconds (new requests, approval, countdown).
  const live = !!view?.pairing || view?.join?.state === 'waiting' || view?.sync.role === 'member' || view?.sync.role === 'main'
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => {
      setTick((x) => x + 1)
      void load()
    }, view?.pairing || view?.join?.state === 'waiting' ? 2000 : 10000)
    return () => clearInterval(t)
  }, [live, load, view?.pairing, view?.join?.state])

  const act = async (p: Promise<Reply>, done: string): Promise<boolean> => {
    setBusy(true)
    const r = await p
    setBusy(false)
    const ok = r.ok && r.data.ok
    setMsg(ok ? { text: done } : { text: !r.ok ? r.error : !r.data.ok ? r.data.error : 'Not done.', error: true })
    void load()
    return ok
  }

  const openPairing = async (): Promise<void> => {
    setBusy(true)
    const r = await callBackend('computers:openPairing')
    setBusy(false)
    setMsg(!r.ok ? { text: r.error, error: true } : r.data.ok ? null : { text: r.data.error, error: true })
    void load()
  }

  const rows = view?.rows ?? []
  const main = rows.find((c) => c.isCentral)
  const pairing = view?.pairing ?? null
  const join = view?.join ?? null
  const full = !!view && rows.filter((c) => c.status !== 'REVOKED').length >= view.limit
  const tiles = [
    { key: 'count', label: `Computers (of ${view?.limit ?? 5})`, value: String(rows.filter((r) => r.status !== 'REVOKED').length) },
    { key: 'paired', label: 'Paired', value: String(rows.filter((c) => c.status === 'APPROVED').length) },
    { key: 'waiting', label: 'Waiting for approval', value: String(rows.filter((c) => c.status === 'PENDING').length) },
    { key: 'main', label: 'Main computer', value: main?.name ?? 'Not chosen' },
    pairing
      ? { key: 'pairing', label: 'Pairing', value: `Open · ${left(pairing.expiresAt)}` }
      : { key: 'sync', label: 'Last sync', value: view?.sync.role === 'off' ? 'Off' : view?.sync.paused ? 'Paused' : view?.sync.lastSyncAt ? ago(view.sync.lastSyncAt) : 'Not yet' }
  ]

  return (
    <section className="w-full max-w-6xl space-y-5" data-testid="computers-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="text-xl font-semibold">Computers</h2>
          <p className="text-sm text-slate-400">Up to {view?.limit ?? 5} computers that share DDCC. Pair them on your own network; you approve every one.</p>
        </div>
        {!pairing && !full && (
          <button className="btn-primary" disabled={busy} onClick={() => void openPairing()} data-testid="pairing-open">
            + Allow a computer to join
          </button>
        )}
        {!join && !joinForm && !full && (
          <button className="btn-secondary" onClick={() => setJoinForm({ address: '', code: '' })} data-testid="join-open">
            Join another computer
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.key} className="rounded-lg border border-slate-700 bg-slate-800/60 p-3" data-testid={`computers-tile-${t.key}`}>
            <div className="truncate text-2xl font-semibold" title={t.value}>
              {t.value}
            </div>
            <div className="text-xs text-slate-400">{t.label}</div>
          </div>
        ))}
      </div>

      {error && (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      {view?.replacedCopy && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200" data-testid="computers-copied">
          ! The data folder came from another computer or Windows user, so this computer received a new identity and key. Pair it again with the
          others.
        </p>
      )}
      {msg && (
        <p className={`text-sm ${msg.error ? 'text-red-400' : 'text-emerald-300'}`} data-testid="computers-message" role={msg.error ? 'alert' : undefined}>
          {msg.text}
        </p>
      )}

      {pairing && (
        <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-5" data-testid="pairing-box">
          <div className="flex flex-wrap items-start gap-6">
            <div>
              <div className="text-xs uppercase tracking-wide text-sky-300">One-time code</div>
              <div className="font-mono text-4xl font-bold tracking-widest" data-testid="pairing-code">
                {pairing.codeUnused ? pairing.code : 'Used'}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                Closes in {left(pairing.expiresAt)} · {pairing.wrongAttempts} of {pairing.maxAttempts} wrong tries
              </div>
            </div>
            <div className="min-w-56 flex-1 text-sm">
              <div className="text-xs uppercase tracking-wide text-sky-300">Address to type on the other computer</div>
              {pairing.addresses.length ? (
                <ul className="mt-1 font-mono">
                  {pairing.addresses.map((a) => (
                    <li key={a}>
                      {a}
                      {pairing.port !== 54340 && `:${pairing.port}`}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-amber-300">This computer has no address on a private network. Connect it to your home or office network first.</p>
              )}
              <p className="mt-2 text-xs text-slate-400">
                On the other computer: Computers › Join another computer, then type the address and code. If Windows asks, allow DDCC on <b>private</b> networks
                only. The listener answers only computers on your own network and stops when this box closes.
              </p>
            </div>
            <button className="btn-secondary" disabled={busy} onClick={() => void act(callBackend('computers:closePairing'), 'Pairing closed.')} data-testid="pairing-close">
              Stop
            </button>
          </div>
        </div>
      )}

      {joinForm && !join && (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-700 bg-slate-800/60 p-4"
          data-testid="join-form"
          onSubmit={(e) => {
            e.preventDefault()
            void act(callBackend('computers:join', joinForm), 'Request sent.').then((ok) => ok && setJoinForm(null))
          }}
        >
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Address of the other computer
            <input className={`${FIELD} w-56 font-mono`} placeholder="192.168.1.20" value={joinForm.address} onChange={(e) => setJoinForm({ ...joinForm, address: e.target.value })} data-testid="join-address" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Code shown there
            <input className={`${FIELD} w-40 font-mono uppercase`} placeholder="K7MQX-3HTPA" value={joinForm.code} onChange={(e) => setJoinForm({ ...joinForm, code: e.target.value })} data-testid="join-code" />
          </label>
          <button className="btn-primary" disabled={busy || !joinForm.address || !joinForm.code} data-testid="join-send">
            {busy ? 'Connecting…' : 'Send request'}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setJoinForm(null)}>
            Cancel
          </button>
          <p className="w-full text-xs text-slate-400">The code is never sent: both computers prove they know it. You then approve this computer on the other one.</p>
        </form>
      )}

      {join && (
        <div
          className={`flex flex-wrap items-center gap-3 rounded-xl border p-4 text-sm ${join.state === 'approved' ? 'border-emerald-500/40 bg-emerald-500/10' : join.state === 'failed' ? 'border-red-500/40 bg-red-500/10' : 'border-amber-500/40 bg-amber-500/10'}`}
          data-testid="join-status"
        >
          <span className="text-lg">{join.state === 'approved' ? '✓' : join.state === 'failed' ? '✕' : '…'}</span>
          <div className="mr-auto">
            <b>{join.state === 'approved' ? 'Paired' : join.state === 'failed' ? 'Not paired' : `Waiting for ${join.targetName ?? 'the other computer'}`}</b>
            <div className="text-xs text-slate-300">{join.message}</div>
          </div>
          <button className="btn-secondary text-xs" onClick={() => void act(callBackend('computers:cancelJoin'), join.state === 'waiting' ? 'Request cancelled.' : 'Cleared.')} data-testid="join-cancel">
            {join.state === 'waiting' ? 'Cancel request' : 'Close'}
          </button>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {rows.map((c) => {
          const waitingForThem = join?.state === 'waiting' && join.targetId === c.id
          const online = c.isThisComputer || (!!c.lastSeenAt && Date.now() - new Date(c.lastSeenAt).getTime() < 120000)
          return (
            <div key={c.id} className="flex flex-col rounded-xl border border-slate-700 bg-slate-800/60 p-4 text-sm" data-testid={`computer-card-${c.id}`}>
              <div className="mb-3 flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-sky-600/30 text-lg font-bold text-sky-200">{c.name.slice(0, 1).toUpperCase()}</div>
                <div className="min-w-0 flex-1">
                  {editing?.id === c.id ? (
                    <input
                      className={`${FIELD} w-full`}
                      value={editing.name}
                      maxLength={COMPUTER_NAME_MAX}
                      autoFocus
                      aria-label="Computer name"
                      data-testid="computer-name-input"
                      onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                    />
                  ) : (
                    <b className="block truncate text-base" data-testid="computer-name">
                      {c.name}
                    </b>
                  )}
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <span className={`inline-block h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-slate-500'}`} aria-hidden />
                    {c.isThisComputer ? 'Online (this computer)' : `Last contact ${ago(c.lastSeenAt)}`}
                  </div>
                </div>
              </div>
              <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
                <span className={`rounded-full border px-2 py-0.5 ${STATUS[c.status].chip}`}>{STATUS[c.status].word}</span>
                {c.isThisComputer && <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-sky-300">This computer</span>}
                {c.isCentral && <span className="rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-violet-300">★ Main computer</span>}
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-slate-400">Windows name</dt>
                <dd className="truncate">{c.hostname ?? '–'}</dd>
                <dt className="text-slate-400">System</dt>
                <dd className="truncate" title={c.os ?? ''}>{c.os ?? '–'}</dd>
                <dt className="text-slate-400">Processor</dt>
                <dd className="truncate" title={c.cpu ?? ''}>{c.cpu ?? '–'}</dd>
                <dt className="text-slate-400">Memory</dt>
                <dd>{c.ramMb ? `${(c.ramMb / 1024).toFixed(1)} GB` : '–'}</dd>
                {!c.isThisComputer && (
                  <>
                    <dt className="text-slate-400">Address</dt>
                    <dd className="font-mono">{c.lastAddress ?? '–'}</dd>
                  </>
                )}
                {!c.isThisComputer && c.status === 'APPROVED' && (
                  <>
                    <dt className="text-slate-400">Last sync</dt>
                    <dd className={c.lastSyncError ? 'text-red-300' : ''}>{c.lastSyncError ?? ago(c.lastSyncAt)}</dd>
                  </>
                )}
                <dt className="text-slate-400">Activity</dt>
                <dd data-testid="computer-activity">
                  {c.activity.signIns} sign-in(s), {c.activity.auditEntries} audit entries
                </dd>
                <dt className="text-slate-400">Key fingerprint</dt>
                <dd className="font-mono text-[11px]" data-testid="computer-fingerprint">
                  {c.fingerprint ?? '–'}
                </dd>
              </dl>
              {c.status === 'PENDING' && !waitingForThem && (
                <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
                  Asked to join from {c.lastAddress}. Approve only if this is your computer and its Computers page shows the same key fingerprint.
                </p>
              )}
              <div className="mt-auto flex flex-wrap gap-2 pt-3">
                {c.status === 'PENDING' && !waitingForThem && (
                  <>
                    <button className="btn-primary text-xs" disabled={busy} data-testid="computer-approve" onClick={() => void act(callBackend('computers:approve', { id: c.id }), `${c.name} approved.`)}>
                      Approve
                    </button>
                    <button className="btn-secondary text-xs" disabled={busy} data-testid="computer-reject" onClick={() => void act(callBackend('computers:reject', { id: c.id }), `Request from ${c.name} rejected.`)}>
                      Reject
                    </button>
                  </>
                )}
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
                  c.status !== 'PENDING' && (
                    <button className="btn-secondary text-xs" data-testid="computer-rename" onClick={() => setEditing({ id: c.id, name: c.name })}>
                      Rename
                    </button>
                  )
                )}
                {!c.isThisComputer && c.status === 'APPROVED' && confirmRemove !== c.id && (
                  <button className="btn-secondary text-xs text-red-300" data-testid="computer-remove" onClick={() => setConfirmRemove(c.id)}>
                    Remove
                  </button>
                )}
                {confirmRemove === c.id && (
                  <span className="flex w-full flex-wrap items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs">
                    Remove {c.name}? It stops syncing with this computer; its data here stays.
                    <button
                      className="rounded-md bg-red-600 px-2 py-1 text-white"
                      data-testid="computer-remove-confirm"
                      onClick={() => void act(callBackend('computers:remove', { id: c.id, confirm: true }), `${c.name} removed.`).then(() => setConfirmRemove(null))}
                    >
                      Remove
                    </button>
                    <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setConfirmRemove(null)}>
                      Keep
                    </button>
                  </span>
                )}
                {!c.isCentral && c.status === 'APPROVED' && (
                  <button className="btn-secondary text-xs" disabled={busy} data-testid="computer-set-main" onClick={() => void act(callBackend('computers:setMain', { id: c.id }), `${c.name} is now the main computer.`)}>
                    ★ Make main
                  </button>
                )}
              </div>
            </div>
          )
        })}
        {view && !full && (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-slate-700 p-4 text-center text-sm text-slate-400" data-testid="computer-add-card">
            <div className="text-3xl text-slate-500">+</div>
            <div>
              Add a computer <span className="text-slate-500">({view.limit - rows.length} free)</span>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {!pairing && (
                <button className="btn-secondary text-xs" disabled={busy} onClick={() => void openPairing()}>
                  Show a code here
                </button>
              )}
              {!join && !joinForm && (
                <button className="btn-secondary text-xs" onClick={() => setJoinForm({ address: '', code: '' })}>
                  Type a code from another
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      {view && <SyncSection view={view} busy={busy} act={act} />}

      {view && !main && rows.length > 0 && (
        <p className="text-xs text-slate-400" data-testid="computers-no-main">
          No main computer chosen yet. The main computer is the one the others sync with: choose the one that is switched on most often.
        </p>
      )}
    </section>
  )
}

const TABLE_WORD: Record<string, string> = { User: 'User', Plan: 'Plan', Payment: 'Payment', UserDevice: 'Device', Website: 'Website' }

function SyncSection({ view, busy, act }: { view: ComputersView; busy: boolean; act: (p: Promise<Reply>, done: string) => Promise<boolean> }) {
  const s = view.sync
  const [msg, setMsg] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const now = async (): Promise<void> => {
    setSyncing(true)
    const r = await callBackend('computers:syncNow')
    setSyncing(false)
    setMsg(!r.ok ? r.error : r.data.ok ? `Synced: ${r.data.sent} change(s) sent, ${r.data.received} received${r.data.conflicts ? `, ${r.data.conflicts} conflict(s)` : ''}.` : r.data.error)
  }
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-800/60 p-4" data-testid="sync-section">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h3 className="mr-auto text-lg font-semibold">Sync</h3>
        <span className={`rounded-full border px-2 py-0.5 text-xs ${s.role === 'off' ? 'border-slate-600 text-slate-400' : s.paused ? 'border-amber-500/40 text-amber-300' : 'border-emerald-500/40 text-emerald-300'}`} data-testid="sync-state">
          {s.role === 'off' ? 'Off' : s.paused ? 'Paused' : s.role === 'main' ? (s.listening ? 'Main computer · listening' : 'Main computer') : s.running ? 'Syncing…' : 'On'}
        </span>
        {s.role === 'member' && !s.paused && (
          <button className="btn-primary text-xs" disabled={syncing || busy} onClick={() => void now()} data-testid="sync-now">
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
        )}
        {s.role !== 'off' && (
          <button className="btn-secondary text-xs" disabled={busy} onClick={() => void act(callBackend('computers:syncPause', { paused: !s.paused }), s.paused ? 'Sync resumed.' : 'Sync paused on this computer.')} data-testid="sync-pause">
            {s.paused ? 'Resume' : 'Pause'}
          </button>
        )}
      </div>
      <p className="text-sm text-slate-300" data-testid="sync-reason">
        {s.reason}
        {s.nextRunAt && ` Next: ${new Date(s.nextRunAt).toLocaleTimeString()}.`}
      </p>
      <p className="mt-1 text-xs text-slate-400">
        Shared: users (with their permissions and passwords), plans, payments, user devices and websites. Each computer keeps its own project folders,
        hosting tokens, bank-slip files, settings and history. Everything travels encrypted and signed, and only between paired computers on your own network.
      </p>
      {s.lastError && (
        <p className="mt-2 text-sm text-red-400" role="alert" data-testid="sync-error">
          {s.lastError}
        </p>
      )}
      {msg && (
        <p className="mt-2 text-sm text-emerald-300" data-testid="sync-message">
          {msg}
        </p>
      )}

      {s.conflicts.length > 0 && (
        <div className="mt-4" data-testid="sync-conflicts">
          <div className="mb-1 text-sm font-medium text-amber-300">! {s.conflicts.length} sync conflict(s) to check</div>
          <ul className="space-y-2">
            {s.conflicts.map((c) => (
              <li key={c.id} className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs" data-testid="sync-conflict">
                <div>
                  <b>{TABLE_WORD[c.table] ?? c.table}</b> {c.summary} · from {c.peerName} · {new Date(c.createdAt).toLocaleString()}
                </div>
                <div className="text-slate-300">{c.message}</div>
                <div className="mt-1 flex gap-2">
                  <button className="btn-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => void act(callBackend('computers:resolveConflict', { id: c.id, use: 'kept' }), 'Kept as it is.')} data-testid="conflict-keep">
                    {c.kind === 'rejected' ? 'Dismiss' : 'Keep this version'}
                  </button>
                  {c.kind === 'both-changed' && (
                    <button className="btn-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => void act(callBackend('computers:resolveConflict', { id: c.id, use: 'other' }), 'The other version is back and will sync everywhere.')} data-testid="conflict-other">
                      Use the other version
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {s.history.length > 0 && (
        <table className="mt-4 w-full text-left text-xs" data-testid="sync-history">
          <thead className="text-slate-400 uppercase">
            <tr>
              <th className="py-1 pr-3">When</th>
              <th className="py-1 pr-3">With</th>
              <th className="py-1 pr-3">Sent</th>
              <th className="py-1 pr-3">Received</th>
              <th className="py-1 pr-3">Result</th>
            </tr>
          </thead>
          <tbody>
            {s.history.map((r) => (
              <tr key={r.id} className="border-t border-slate-700">
                <td className="py-1 pr-3">{new Date(r.at).toLocaleString()}</td>
                <td className="py-1 pr-3">{r.peerName}</td>
                <td className="py-1 pr-3">{r.sent}</td>
                <td className="py-1 pr-3">{r.received}</td>
                <td className={`py-1 pr-3 ${r.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                  {r.ok ? `✓ OK${r.conflicts ? `, ${r.conflicts} conflict(s)` : ''}` : `✕ ${r.error}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
