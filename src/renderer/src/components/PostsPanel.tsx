import { useCallback, useEffect, useState } from 'react'
import type { CampaignRow } from '../../../shared/campaigns'
import { POST_LATE_LIMIT_HOURS, POST_SUPPORT, type PostRow, type PostTargetInput } from '../../../shared/posts'
import { platformInfo, type SocialAccountRow } from '../../../shared/social'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
type Msg = { ok: boolean; text: string; problems?: string[] } | null

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft – needs approval', cls: 'text-amber-300' },
  approved: { label: 'Approved', cls: 'text-sky-300' },
  publishing: { label: 'Publishing…', cls: 'text-sky-300' },
  done: { label: 'Published', cls: 'text-emerald-300' },
  partly: { label: 'Partly published', cls: 'text-amber-300' },
  failed: { label: 'Failed', cls: 'text-rose-300' },
  missed: { label: 'Missed its time – approve again', cls: 'text-amber-300' },
  cancelled: { label: 'Cancelled', cls: 'text-slate-500' }
}
const TARGET: Record<string, string> = { pending: 'waiting', published: 'published', failed: 'failed', copy: 'copy and post it yourself', 'posted-by-you': 'posted by you' }

const toLocalInput = (iso: string | null): string => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function Editor(props: { post: PostRow | null; accounts: SocialAccountRow[]; onDone: (m: Msg) => void; onCancel: () => void }): React.JSX.Element {
  const p = props.post
  const [text, setText] = useState(p?.text ?? '')
  const [link, setLink] = useState(p?.link ?? '')
  const [imageUrl, setImageUrl] = useState(p?.imageUrl ?? '')
  const [when, setWhen] = useState(toLocalInput(p?.scheduledAt ?? null))
  const [targets, setTargets] = useState<PostTargetInput[]>(p?.targets.filter((t) => t.accountId).map((t) => ({ accountId: t.accountId!, targetRef: t.targetRef ?? undefined, targetName: t.targetName ?? undefined })) ?? [])
  const [choices, setChoices] = useState<Record<string, Array<{ id: string; name: string }> | string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [campaignId, setCampaignId] = useState(p?.campaignId ?? '')
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([])
  useEffect(() => void callBackend('campaigns:list').then((r) => r.ok && setCampaigns(r.data.filter((c) => c.status !== 'cancelled' || c.id === p?.campaignId))), [p?.campaignId])

  const loadChoices = async (a: SocialAccountRow): Promise<void> => {
    if (choices[a.id]) return
    const r = a.platform === 'FACEBOOK' ? await callBackend('posts:fbPages', { accountId: a.id }) : a.platform === 'PINTEREST' ? await callBackend('posts:pinBoards', { accountId: a.id }) : null
    if (!r) return
    setChoices((c) => ({ ...c, [a.id]: !r.ok ? r.error : Array.isArray(r.data) ? r.data : r.data.error }))
  }
  useEffect(() => {
    for (const t of targets) {
      const a = props.accounts.find((x) => x.id === t.accountId)
      if (a) void loadChoices(a)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toggle = (a: SocialAccountRow): void => {
    if (targets.some((t) => t.accountId === a.id)) setTargets(targets.filter((t) => t.accountId !== a.id))
    else {
      setTargets([...targets, { accountId: a.id }])
      void loadChoices(a)
    }
  }
  const setRef = (accountId: string, ref: string, name: string): void => setTargets(targets.map((t) => (t.accountId === accountId ? { ...t, targetRef: ref || undefined, targetName: name || undefined } : t)))

  const save = async (): Promise<void> => {
    setErr(null)
    const r = await callBackend('posts:save', { id: p?.id, text, link, imageUrl, scheduledAt: when ? new Date(when).toISOString() : undefined, targets, campaignId: campaignId || undefined })
    if (!r.ok) return setErr(r.error)
    if (!r.data.ok) return setErr(r.data.error)
    props.onDone({ ok: true, text: p?.status === 'approved' ? 'Saved. Because it changed, it needs your approval again.' : 'Saved as a draft. Approve it when it is ready.' })
  }

  const chosen = props.accounts.filter((a) => targets.some((t) => t.accountId === a.id))
  return (
    <div className="space-y-2 rounded-md border border-slate-600 bg-slate-900/60 p-3 text-xs" data-testid="post-editor">
      <textarea className={`${input} h-28 w-full`} placeholder="What do you want to say?" value={text} onChange={(e) => setText(e.target.value)} data-testid="post-text" />
      <div className="flex flex-wrap gap-2 text-slate-400">
        <span>{text.length} characters</span>
        {chosen.map((a) => {
          const s = POST_SUPPORT[a.platform]
          if (s.mode === 'copy') return null
          const over = text.length + (link && a.platform !== 'FACEBOOK' && a.platform !== 'PINTEREST' ? (a.platform === 'X' ? 24 : link.length + 1) : 0) > s.maxChars
          return (
            <span key={a.id} className={over ? 'text-rose-300' : ''}>
              {platformInfo(a.platform).label}: max {s.maxChars}
            </span>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <input className={`${input} min-w-64 flex-1`} placeholder="Link (optional, https://…)" value={link} onChange={(e) => setLink(e.target.value)} data-testid="post-link" />
        <input className={`${input} min-w-64 flex-1`} placeholder="Picture address (https://…) – needed for Instagram and Pinterest" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} data-testid="post-image" />
      </div>
      <label className="flex items-center gap-2 text-slate-300">
        Publish at (optional):
        <input type="datetime-local" className={input} value={when} onChange={(e) => setWhen(e.target.value)} data-testid="post-when" />
        <span className="text-slate-500">Empty = when you click Publish now. DDCC must be running at that time.</span>
      </label>
      {campaigns.length > 0 && (
        <label className="flex items-center gap-2 text-slate-300">
          Campaign:
          <select className={input} value={campaignId} onChange={(e) => setCampaignId(e.target.value)} data-testid="post-campaign">
            <option value="">None</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div>
        <div className="mb-1 font-semibold text-slate-300">Post to</div>
        {props.accounts.length === 0 && <p className="text-slate-500">No social media accounts connected yet (see Social media accounts above).</p>}
        <div className="grid gap-1 md:grid-cols-2">
          {props.accounts.map((a) => {
            const on = targets.some((t) => t.accountId === a.id)
            const s = POST_SUPPORT[a.platform]
            const ch = choices[a.id]
            const cur = targets.find((t) => t.accountId === a.id)
            return (
              <div key={a.id} className="rounded border border-slate-700 p-1.5">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={on} onChange={() => toggle(a)} data-testid={`post-target-${a.accountName}`} />
                  <span>
                    {platformInfo(a.platform).label} – {a.accountName}
                  </span>
                </label>
                {on && s.mode === 'copy' && <p className="pl-5 text-[11px] text-slate-500">{s.why} DDCC prepares the text to copy.</p>}
                {on && s.needsTarget && (
                  <div className="pl-5">
                    {typeof ch === 'string' ? (
                      <span className="text-rose-300">{ch}</span>
                    ) : (
                      <select
                        className={input}
                        value={cur?.targetRef ?? ''}
                        onChange={(e) => setRef(a.id, e.target.value, e.target.selectedOptions[0]?.text ?? '')}
                        data-testid={`post-ref-${a.accountName}`}
                      >
                        <option value="">{s.needsTarget === 'page' ? 'This account itself (a Page token)' : 'Choose a board'}</option>
                        {(ch ?? []).map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {err && <p className="text-rose-300" data-testid="post-error">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-primary text-xs" onClick={() => void save()} data-testid="post-save">
          Save draft
        </button>
        <button className="btn-secondary text-xs" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

export function PostsPanel(): React.JSX.Element {
  const [posts, setPosts] = useState<PostRow[]>([])
  const [accounts, setAccounts] = useState<SocialAccountRow[]>([])
  const [editing, setEditing] = useState<PostRow | 'new' | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [p, a] = await Promise.all([callBackend('posts:list'), callBackend('social:accounts')])
    if (p.ok) setPosts(p.data)
    if (a.ok) setAccounts(a.data.filter((x) => x.platform !== 'GOOGLE'))
  }, [])
  useEffect(() => void load(), [load])

  const act = async (id: string, fn: () => Promise<{ ok: boolean; error?: string; data?: any }>, okText: string): Promise<void> => {
    setBusy(id)
    const r = await fn()
    setBusy(null)
    if (!r.ok) setMsg({ ok: false, text: r.error ?? 'Failed.' })
    else if (r.data && r.data.ok === false) setMsg({ ok: false, text: r.data.error, problems: r.data.problems })
    else setMsg({ ok: true, text: okText })
    void load()
  }

  const approve = (p: PostRow): void => {
    const where = p.targets.map((t) => `• ${platformInfo(t.platform).label} – ${t.targetName ?? t.accountName}${POST_SUPPORT[t.platform].mode === 'copy' ? ' (you post it yourself)' : ''}`).join('\n')
    const when = p.scheduledAt ? `It will be published automatically at ${new Date(p.scheduledAt).toLocaleString()} (if DDCC is running).` : 'It will be published when you click Publish now.'
    if (!window.confirm(`Approve this post?\n\n"${p.text.slice(0, 300)}${p.text.length > 300 ? '…' : ''}"${p.link ? `\n${p.link}` : ''}\n\nTo:\n${where}\n\n${when}`)) return
    void act(p.id, () => callBackend('posts:approve', { id: p.id, confirm: true }), 'Approved.')
  }
  const publish = (p: PostRow): void => {
    if (!window.confirm(`Publish now to ${p.targets.filter((t) => POST_SUPPORT[t.platform].mode === 'direct').length} account(s)? This cannot be undone from DDCC.`)) return
    void act(p.id, () => callBackend('posts:publish', { id: p.id, confirm: true }), 'Publishing finished – see the result per account.')
  }
  const retry = (p: PostRow): void => {
    if (!window.confirm('Try again only the accounts that failed? Accounts that already have the post are not posted to again.')) return
    void act(p.id, () => callBackend('posts:retry', { id: p.id, confirm: true }), 'Retried – see the result per account.')
  }
  const remove = (p: PostRow): void => {
    if (!window.confirm('Delete this post from DDCC?')) return
    void act(p.id, () => callBackend('posts:delete', { id: p.id, confirm: true }), 'Deleted.')
  }

  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4" data-testid="posts-panel">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">Posts</h3>
          <p className="text-xs text-slate-400">Write a post, choose accounts, approve it, then publish now or at a planned time. Nothing is published without your approval. A planned post more than {POST_LATE_LIMIT_HOURS} hours late (DDCC was closed) waits for you instead.</p>
        </div>
        {!editing && (
          <button className="btn-secondary shrink-0 text-xs" onClick={() => setEditing('new')} data-testid="post-new">
            New post
          </button>
        )}
      </div>
      {editing && (
        <Editor
          post={editing === 'new' ? null : editing}
          accounts={accounts}
          onCancel={() => setEditing(null)}
          onDone={(m) => {
            setEditing(null)
            setMsg(m)
            void load()
          }}
        />
      )}
      {msg && (
        <div className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`} data-testid="posts-msg">
          {msg.text}
          {msg.problems && (
            <ul className="list-disc pl-5">
              {msg.problems.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {posts.length === 0 && !editing && <p className="text-sm text-slate-400">No posts yet.</p>}
      {posts.map((p) => {
        const st = STATUS[p.status] ?? { label: p.status, cls: '' }
        return (
          <div key={p.id} className="space-y-1 rounded-md border border-slate-700 bg-slate-900/40 p-3 text-xs" data-testid={`post-${p.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`font-semibold ${st.cls}`} data-testid="post-status">
                {st.label}
              </span>
              <span className="text-slate-500">
                {p.scheduledAt ? `Planned ${new Date(p.scheduledAt).toLocaleString()} · ` : ''}
                {p.approvedBy ? `approved by ${p.approvedBy} · ` : ''}
                written {new Date(p.createdAt).toLocaleString()}
              </span>
            </div>
            <p className="whitespace-pre-wrap text-slate-200">{p.text}</p>
            {p.link && <p className="text-sky-300 select-all">{p.link}</p>}
            {p.imageUrl && <p className="text-slate-500 select-all">Picture: {p.imageUrl}</p>}
            {p.problems.length > 0 && (p.status === 'draft' || p.status === 'missed') && (
              <ul className="list-disc pl-5 text-amber-300">
                {p.problems.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            )}
            <ul className="space-y-0.5 border-t border-slate-800 pt-1">
              {p.targets.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2" data-testid={`post-result-${t.platform}`}>
                  <span>
                    {platformInfo(t.platform).label} – {t.targetName ?? t.accountName}:
                  </span>
                  <span className={t.status === 'published' || t.status === 'posted-by-you' ? 'text-emerald-300' : t.status === 'failed' ? 'text-rose-300' : 'text-slate-400'}>{TARGET[t.status] ?? t.status}</span>
                  {t.remoteUrl && <span className="text-sky-300 select-all">{t.remoteUrl}</span>}
                  {t.error && <span className="text-rose-300">{t.error}</span>}
                  {t.metrics && (
                    <span className="text-slate-300" data-testid="post-metrics">
                      {[['views', 'views'], ['likes', 'likes'], ['comments', 'comments'], ['shares', 'shares'], ['clicks', 'clicks']].filter(([k]) => t.metrics![k as 'views'] !== null).map(([k, l]) => `${t.metrics![k as 'views']} ${l}`).join(' · ')}
                      {t.metricsAt ? ` (read ${new Date(t.metricsAt).toLocaleDateString()})` : ''}
                    </span>
                  )}
                  {t.metricsError && <span className="text-amber-300">results: {t.metricsError}</span>}
                  {t.status === 'copy' && (
                    <>
                      <button className="btn-secondary text-[11px]" onClick={() => void navigator.clipboard.writeText(p.link ? `${p.text}\n${p.link}` : p.text).then(() => setMsg({ ok: true, text: 'Text copied. Paste it on the platform, then click Mark as posted.' }))}>
                        Copy text
                      </button>
                      <button className="btn-secondary text-[11px]" onClick={() => void act(p.id, () => callBackend('posts:markPosted', { targetId: t.id }), 'Marked as posted.')}>
                        Mark as posted
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-1 pt-1">
              {(p.status === 'draft' || p.status === 'missed') && (
                <button className="btn-primary text-[11px]" disabled={busy === p.id} onClick={() => approve(p)} data-testid="post-approve">
                  Approve
                </button>
              )}
              {p.status === 'approved' && (
                <button className="btn-primary text-[11px]" disabled={busy === p.id} onClick={() => publish(p)} data-testid="post-publish">
                  {busy === p.id ? 'Publishing…' : 'Publish now'}
                </button>
              )}
              {(p.status === 'partly' || p.status === 'failed') && (
                <button className="btn-primary text-[11px]" disabled={busy === p.id} onClick={() => retry(p)} data-testid="post-retry">
                  Retry failed
                </button>
              )}
              {['draft', 'approved', 'missed', 'cancelled'].includes(p.status) && (
                <button className="btn-secondary text-[11px]" onClick={() => setEditing(p)}>
                  Edit
                </button>
              )}
              {['draft', 'approved', 'missed'].includes(p.status) && (
                <button className="btn-secondary text-[11px]" onClick={() => void act(p.id, () => callBackend('posts:cancel', { id: p.id }), 'Cancelled.')}>
                  Cancel
                </button>
              )}
              {(p.status === 'draft' || p.status === 'cancelled') && (
                <button className="btn-secondary text-[11px]" onClick={() => remove(p)}>
                  Delete
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
