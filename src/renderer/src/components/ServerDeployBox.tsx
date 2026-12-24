import { useState } from 'react'
import { DEPLOY_TARGETS, type AppDeployPlan, type AppDeployView, type DeployServerRow, type ServerPreparation } from '../../../shared/deploy'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs outline-none focus:border-sky-500'
const vps = DEPLOY_TARGETS.find((t) => t.key === 'VPS')!

type Probe = { token: string; host: string; port: number; hostKeyType: string; hostKeyFingerprint: string }

/** Phase 13 step 4: link the app to a folder on your own server and deploy to it over SSH after confirming. */
export function ServerDeployBox(props: { app: AppDeployPlan; view: AppDeployView | null; servers: DeployServerRow[]; onServersChanged: () => void; onChanged: () => void }) {
  const a = props.app
  const link = props.view?.server ?? null
  const usable = props.servers.filter((s) => s.usableHere)
  const [serverId, setServerId] = useState('')
  const [path, setPath] = useState('')
  const [command, setCommand] = useState('')
  const [adding, setAdding] = useState(false)
  const [prep, setPrep] = useState<ServerPreparation | null>(null)
  const [accept, setAccept] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const run = async (f: () => Promise<{ ok: boolean; error?: string; text?: string }>): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const r = await f()
    setBusy(false)
    if (!r.ok) setMsg({ text: r.error ?? 'Failed.', error: true })
    else if (r.text) setMsg({ text: r.text, error: false })
  }
  const doLink = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:link', { appId: a.appId, serverId, remotePath: path, afterCommand: command })
      if (!r.ok) return { ok: false, error: r.error }
      if (r.data.ok) props.onChanged()
      return r.data
    })
  const unlink = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:link', { appId: a.appId, unlink: true })
      if (r.ok && r.data.ok) props.onChanged()
      return r.ok ? r.data : { ok: false, error: r.error }
    })
  const prepare = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:prepare', { appId: a.appId })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setPrep(r.data.prep)
      setAccept(false)
      return { ok: true }
    })
  const start = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:start', { token: prep!.token, acceptTerms: accept })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setPrep(null)
      props.onChanged()
      return { ok: true }
    })
  return (
    <div className="mt-3 rounded-md border border-slate-700 bg-slate-900/50 p-3" data-testid="server-box" data-app={a.name}>
      <div className="mb-2 font-semibold text-slate-200">Your own server (SSH)</div>
      {!link ? (
        <div className="space-y-2">
          <p className="text-slate-500">
            DDCC copies the app into a new folder <span className="font-mono">releases/&lt;time&gt;</span> inside the folder you choose and points <span className="font-mono">current</span> at it – point your web server (or process manager) at{' '}
            <span className="font-mono">…/current</span>. Nothing already on the server is overwritten or deleted.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select className={input} value={serverId} onChange={(e) => setServerId(e.target.value)} data-testid="server-select">
              <option value="">{usable.length ? 'Server…' : 'No server added yet'}</option>
              {usable.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.username}@{s.host})
                </option>
              ))}
            </select>
            <input className={`${input} w-56`} placeholder="Folder, e.g. /var/www/shop" value={path} onChange={(e) => setPath(e.target.value)} data-testid="server-path" />
            <input className={`${input} w-72`} placeholder="Command after upload (optional), e.g. npm ci && pm2 restart shop" value={command} onChange={(e) => setCommand(e.target.value)} data-testid="server-command" />
            <button className="btn-secondary text-xs" disabled={busy || !serverId || !path} onClick={() => void doLink()} data-testid="server-link">
              Link
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2" data-testid="server-linked">
          <span>
            Linked to <span className="text-slate-100">{link.serverLabel}</span>:{' '}
            <span className="font-mono text-slate-100">
              {link.username}@{link.host}:{link.remotePath}
            </span>
            <span className="text-slate-500">
              {' '}
              · after upload: {link.afterCommand ? <span className="font-mono text-slate-300">{link.afterCommand}</span> : 'nothing is run'}
            </span>
          </span>
          <button className="btn-primary ml-auto text-xs" disabled={busy || !!prep} onClick={() => void prepare()} data-testid="server-prepare">
            Deploy to server…
          </button>
          <button className="btn-secondary text-xs" disabled={busy} onClick={() => void unlink()} data-testid="server-unlink">
            Unlink
          </button>
        </div>
      )}
      {prep && (
        <div className="mt-3 space-y-2 rounded-md border border-sky-700 bg-sky-950/30 p-3" data-testid="server-confirm">
          <p className="font-semibold text-slate-100">Before deploying to {prep.serverLabel}</p>
          <p>
            DDCC logs in as <span className="font-mono">{prep.address}</span> (server identity <span className="font-mono">{prep.hostKeyFingerprint}</span>, checked on every connection) and copies <b>{prep.files}</b> file(s) ({(prep.bytes / 1024 / 1024).toFixed(1)} MB) of the{' '}
            {prep.sends === 'built' ? 'built site' : 'app\u2019s own files'} from <span className="font-mono break-all">{prep.folder}</span> into the new folder{' '}
            <span className="font-mono">
              {prep.remotePath}/releases/{prep.release}
            </span>
            , then points <span className="font-mono">{prep.remotePath}/current</span> at it{prep.hasCurrent ? ' (it now points to the previous release)' : ''}.
            {prep.releases > 0 && ` ${prep.releases} earlier release(s) stay on the server.`}
          </p>
          <p data-testid="server-command-shown">
            Then runs on the server:{' '}
            {prep.afterCommand ? <span className="font-mono text-amber-200">{prep.afterCommand}</span> : <span className="text-slate-400">nothing (no command set)</span>}
          </p>
          <p className="text-slate-400">
            {prep.commit && `Commit ${prep.commit} · `}e.g. <span className="font-mono">{prep.sample.join(', ')}</span>
          </p>
          {prep.skippedTotal > 0 && (
            <p className="text-slate-400" data-testid="server-skipped">
              Not sent ({prep.skippedTotal}): {prep.skipped.map((x) => `${x.path} (${x.why})`).join(', ')}
              {prep.skippedTotal > prep.skipped.length ? ' …' : ''}
            </p>
          )}
          {prep.warnings.map((w) => (
            <p key={w} className="text-amber-300" data-testid="server-warning">
              ! {w}
            </p>
          ))}
          <dl className="grid gap-x-3 gap-y-1 md:grid-cols-[9rem_1fr]">
            <dt className="text-slate-400">Costs</dt>
            <dd>{vps.costs}</dd>
            <dt className="text-slate-400">Limits</dt>
            <dd>{vps.limits}</dd>
            <dt className="text-slate-400">Not done by DDCC</dt>
            <dd>{vps.cannot}</dd>
          </dl>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1 text-slate-300">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="server-accept" />I checked what is sent and run
            </label>
            <button className="btn-primary text-xs" disabled={busy || !accept} onClick={() => void start()} data-testid="server-start">
              Deploy now
            </button>
            <button className="btn-secondary text-xs" disabled={busy} onClick={() => setPrep(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {msg && (
        <p className={`mt-2 ${msg.error ? 'text-red-300' : 'text-emerald-300'}`} data-testid="server-message">
          {msg.text}
        </p>
      )}
      <div className="mt-2">
        <button className="text-xs text-sky-300 hover:underline" onClick={() => setAdding(!adding)} data-testid="server-manage">
          {adding ? 'Hide servers' : `Servers (${props.servers.length})…`}
        </button>
      </div>
      {adding && <ServerManager servers={props.servers} onChanged={props.onServersChanged} />}
    </div>
  )
}

/** Add (identity first), test and remove servers. */
function ServerManager(props: { servers: DeployServerRow[]; onChanged: () => void }) {
  const [host, setHost] = useState('')
  const [port, setPort] = useState('22')
  const [probe, setProbe] = useState<Probe | null>(null)
  const [label, setLabel] = useState('')
  const [user, setUser] = useState('')
  const [keyMode, setKeyMode] = useState<'generate' | 'paste'>('generate')
  const [key, setKey] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [confirmId, setConfirmId] = useState(false)
  const [added, setAdded] = useState<DeployServerRow | null>(null)
  const [removing, setRemoving] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const run = async (f: () => Promise<{ ok: boolean; error?: string; text?: string }>): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const r = await f()
    setBusy(false)
    if (!r.ok) setMsg({ text: r.error ?? 'Failed.', error: true })
    else if (r.text) setMsg({ text: r.text, error: false })
  }
  const check = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:probe', { host, port: Number(port) || 22 })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setProbe(r.data)
      setConfirmId(false)
      setAdded(null)
      return { ok: true }
    })
  const save = (): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:add', { probeToken: probe!.token, label, username: user, keyMode, privateKey: keyMode === 'paste' ? key : undefined, passphrase: keyMode === 'paste' && passphrase ? passphrase : undefined, confirmHostKey: confirmId })
      if (!r.ok) return { ok: false, error: r.error }
      if (!r.data.ok) return { ok: false, error: r.data.error }
      setAdded(r.data.server)
      setProbe(null)
      setKey('')
      setPassphrase('')
      props.onChanged()
      return { ok: true }
    })
  const test = (id: string): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:test', { id })
      props.onChanged()
      if (!r.ok) return { ok: false, error: r.error }
      return r.data.ok ? { ok: true, text: `Logged in; home folder ${r.data.home}. Nothing was changed.` } : r.data
    })
  const remove = (id: string): Promise<void> =>
    run(async () => {
      const r = await callBackend('server:remove', { id, confirm: true })
      setRemoving('')
      props.onChanged()
      return r.ok ? r.data : { ok: false, error: r.error }
    })
  return (
    <div className="mt-2 space-y-3 rounded-md border border-slate-700 bg-slate-950/50 p-3" data-testid="server-manager">
      {props.servers.length > 0 && (
        <ul className="space-y-1">
          {props.servers.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-700/70 px-2 py-1" data-testid="server-row" data-label={s.label}>
              <span className="text-slate-100">{s.label}</span>
              <span className="font-mono text-slate-400">
                {s.username}@{s.host}:{s.port}
              </span>
              <span className="text-slate-500">
                identity {s.hostKeyFingerprint} · {s.links} app(s)
              </span>
              {!s.usableHere && <span className="text-amber-300">key saved on another computer</span>}
              {s.lastError && <span className="text-red-300">last test: {s.lastError}</span>}
              <span className="ml-auto flex gap-2">
                <button className="btn-secondary text-xs" disabled={busy || !s.usableHere} onClick={() => void test(s.id)} data-testid="server-test">
                  Test login
                </button>
                {removing === s.id ? (
                  <button className="btn-secondary text-xs text-red-300" disabled={busy} onClick={() => void remove(s.id)} data-testid="server-remove-confirm">
                    Remove{s.links ? ` and its ${s.links} link(s)` : ''}? (nothing on the server changes)
                  </button>
                ) : (
                  <button className="btn-secondary text-xs" disabled={busy} onClick={() => setRemoving(s.id)} data-testid="server-remove">
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-2">
        <div className="font-medium text-slate-200">Add a server</div>
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${input} w-56`} placeholder="Address, e.g. server.example.com" value={host} onChange={(e) => setHost(e.target.value)} data-testid="server-host" />
          <input className={`${input} w-16`} placeholder="22" value={port} onChange={(e) => setPort(e.target.value)} data-testid="server-port" />
          <button className="btn-secondary text-xs" disabled={busy || !host} onClick={() => void check()} data-testid="server-probe">
            Check server identity
          </button>
        </div>
        {probe && (
          <div className="space-y-2 rounded-md border border-amber-700 bg-amber-950/20 p-2" data-testid="server-identity">
            <p>
              {probe.host}:{probe.port} says it is <span className="font-mono">{probe.hostKeyType}</span> <span className="font-mono text-amber-200">{probe.hostKeyFingerprint}</span>
            </p>
            <p className="text-slate-400">
              Compare it with the server before saving – e.g. run <span className="font-mono">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</span> on it (your provider&apos;s web console works), or check the fingerprint your provider shows. DDCC will only ever log in to a server showing exactly this identity.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${input} w-40`} placeholder="Name, e.g. My VPS" value={label} onChange={(e) => setLabel(e.target.value)} data-testid="server-label" />
              <input className={`${input} w-32`} placeholder="SSH user" value={user} onChange={(e) => setUser(e.target.value)} data-testid="server-user" />
              <select className={input} value={keyMode} onChange={(e) => setKeyMode(e.target.value as 'generate' | 'paste')} data-testid="server-key-mode">
                <option value="generate">Make a new key for DDCC (recommended)</option>
                <option value="paste">Use my own private key</option>
              </select>
            </div>
            {keyMode === 'paste' && (
              <div className="flex flex-wrap items-start gap-2">
                <textarea className={`${input} h-20 w-96 font-mono`} placeholder="-----BEGIN OPENSSH PRIVATE KEY----- …" value={key} onChange={(e) => setKey(e.target.value)} data-testid="server-key" />
                <input className={`${input} w-40`} type="password" placeholder="Passphrase (if any)" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} data-testid="server-passphrase" />
              </div>
            )}
            <p className="text-slate-500">The private key is stored encrypted by Windows for this computer and user, and is never shown again. Only key login is used – no passwords.</p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1 text-slate-300">
                <input type="checkbox" checked={confirmId} onChange={(e) => setConfirmId(e.target.checked)} data-testid="server-confirm-identity" />
                This is my server&apos;s identity
              </label>
              <button className="btn-primary text-xs" disabled={busy || !confirmId || !label || !user} onClick={() => void save()} data-testid="server-save">
                Save server
              </button>
            </div>
          </div>
        )}
        {added && (
          <div className="space-y-1 rounded-md border border-emerald-700 bg-emerald-950/20 p-2" data-testid="server-added">
            <p>
              Saved <b>{added.label}</b>. Add this line to <span className="font-mono">~/.ssh/authorized_keys</span> of <span className="font-mono">{added.username}</span> on the server, then press Test login:
            </p>
            <p className="font-mono break-all text-emerald-200 select-all" data-testid="server-pubkey">
              {added.publicKey}
            </p>
          </div>
        )}
      </div>
      {msg && (
        <p className={msg.error ? 'text-red-300' : 'text-emerald-300'} data-testid="server-manager-message">
          {msg.text}
        </p>
      )}
    </div>
  )
}
