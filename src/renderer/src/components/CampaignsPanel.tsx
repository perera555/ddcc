import { useCallback, useEffect, useState } from 'react'
import { ADS_MANAGERS, type BoostRow, type CampaignRow, type LaunchChecklistResult, type PromotionGrantRow, type PromotionRequestRow, type PromotionSettings } from '../../../shared/campaigns'
import type { UserRow } from '../../../shared/ipc'
import { platformInfo, SOCIAL_PLATFORMS, type SocialPlatform } from '../../../shared/social'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'
type Msg = { ok: boolean; text: string } | null
const show = (setMsg: (m: Msg) => void, okText: string) => (r: { ok: boolean; error?: string; data?: any }): boolean => {
  if (!r.ok) setMsg({ ok: false, text: r.error ?? 'Failed.' })
  else if (r.data && r.data.ok === false) setMsg({ ok: false, text: r.data.error })
  else {
    setMsg({ ok: true, text: okText })
    return true
  }
  return false
}
const pname = (k: string): string => (SOCIAL_PLATFORMS.some((p) => p.key === k) ? platformInfo(k as SocialPlatform).label : k)

// ---------- campaigns ----------

function CampaignForm(props: { c: CampaignRow | null; onDone: () => void; onCancel: () => void; setMsg: (m: Msg) => void }): React.JSX.Element {
  const c = props.c
  const [f, setF] = useState({ name: c?.name ?? '', goal: c?.goal ?? '', websiteUrl: c?.websiteUrl ?? '', startsOn: c?.startsOn ?? '', endsOn: c?.endsOn ?? '', budgetPlanned: c?.budgetPlanned ?? '', currency: c?.currency ?? '' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const save = async (): Promise<void> => {
    if (show(props.setMsg, 'Campaign saved.')(await callBackend('campaigns:save', { id: c?.id, ...f }))) props.onDone()
  }
  return (
    <div className="space-y-2 rounded-md border border-slate-600 bg-slate-900/60 p-3 text-xs" data-testid="campaign-form">
      <div className="flex flex-wrap gap-2">
        <input className={`${input} min-w-56`} placeholder="Campaign name" value={f.name} onChange={set('name')} data-testid="campaign-name" />
        <input className={`${input} min-w-56 flex-1`} placeholder="Website to promote (optional)" value={f.websiteUrl} onChange={set('websiteUrl')} />
      </div>
      <textarea className={`${input} h-16 w-full`} placeholder="Goal and audience (optional)" value={f.goal} onChange={set('goal')} />
      <div className="flex flex-wrap items-center gap-2 text-slate-300">
        From <input type="date" className={input} value={f.startsOn} onChange={set('startsOn')} />
        to <input type="date" className={input} value={f.endsOn} onChange={set('endsOn')} />
        Planned budget <input className={`${input} w-24`} placeholder="e.g. 50" value={f.budgetPlanned} onChange={set('budgetPlanned')} />
        <input className={`${input} w-16`} placeholder="LKR" value={f.currency} onChange={set('currency')} />
        <span className="text-slate-500">Your plan only – DDCC never spends money.</span>
      </div>
      <div className="flex gap-2">
        <button className="btn-primary text-xs" onClick={() => void save()} data-testid="campaign-save">
          Save campaign
        </button>
        <button className="btn-secondary text-xs" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Calendar(props: { c: CampaignRow }): React.JSX.Element {
  const byDay = new Map<string, CampaignRow['posts']>()
  for (const p of props.c.posts) {
    const k = p.scheduledAt ? new Date(p.scheduledAt).toLocaleDateString() : 'No date yet'
    byDay.set(k, [...(byDay.get(k) ?? []), p])
  }
  if (!props.c.posts.length) return <p className="text-slate-500">No posts in this campaign yet. When you write a post, choose this campaign.</p>
  return (
    <div className="space-y-1" data-testid={`campaign-calendar-${props.c.name}`}>
      {[...byDay].map(([day, posts]) => (
        <div key={day}>
          <div className="font-semibold text-slate-300">{day}</div>
          {posts.map((p) => (
            <div key={p.id} className="pl-3 text-slate-400">
              {p.scheduledAt ? new Date(p.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''} [{p.status}] {p.platforms.map(pname).join(', ')} – {p.text}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function Boosts(props: { campaigns: CampaignRow[]; setMsg: (m: Msg) => void }): React.JSX.Element {
  const [boosts, setBoosts] = useState<BoostRow[]>([])
  const [f, setF] = useState<{ campaignId: string; platform: string; what: string; budget: string; currency: string; days: string; audience: string } | null>(null)
  const [spent, setSpent] = useState<Record<string, string>>({})
  const load = useCallback(async () => {
    const r = await callBackend('boosts:list')
    if (r.ok) setBoosts(r.data)
  }, [])
  useEffect(() => void load(), [load])
  const save = async (): Promise<void> => {
    if (!f) return
    if (show(props.setMsg, 'Boost planned. Approve it when you agree with the cost.')(await callBackend('boosts:save', { ...f, days: Number(f.days) }))) {
      setF(null)
      void load()
    }
  }
  const approve = async (b: BoostRow): Promise<void> => {
    if (!window.confirm(`Approve this cost?\n\n${pname(b.platform)}: ${b.what}\nBudget: ${b.budget} ${b.currency} over ${b.days} day(s)\n\nDDCC will NOT pay or start anything. You start the boost yourself in ${ADS_MANAGERS[b.platform] ?? 'the platform\u2019s ads manager'}, where the platform charges your own payment method.`)) return
    show(props.setMsg, 'Approved. Start it in the ads manager, then click "I started it".')(await callBackend('boosts:approve', { id: b.id, confirm: true }))
    void load()
  }
  const step = async (b: BoostRow, status: string): Promise<void> => {
    show(props.setMsg, 'Saved.')(await callBackend('boosts:setStatus', { id: b.id, status, spent: spent[b.id] }))
    void load()
  }
  return (
    <div className="space-y-2" data-testid="boosts-panel">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold">Paid boosts</h4>
        {!f && (
          <button className="btn-secondary text-xs" onClick={() => setF({ campaignId: '', platform: 'FACEBOOK', what: '', budget: '', currency: '', days: '7', audience: '' })} data-testid="boost-new">
            Plan a boost
          </button>
        )}
      </div>
      <p className="text-xs text-amber-200">DDCC never pays for or launches adverts. Plan and approve the cost here, start it yourself in the platform&apos;s ads manager, and record what it really cost.</p>
      {f && (
        <div className="flex flex-wrap gap-2 rounded-md border border-slate-600 bg-slate-900/60 p-2 text-xs" data-testid="boost-form">
          <select className={input} value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })}>
            {SOCIAL_PLATFORMS.filter((p) => p.key !== 'GOOGLE').map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
          <input className={`${input} min-w-56 flex-1`} placeholder="What to boost (post or page)" value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })} data-testid="boost-what" />
          <input className={`${input} w-20`} placeholder="Budget" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} data-testid="boost-budget" />
          <input className={`${input} w-16`} placeholder="LKR" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} data-testid="boost-currency" />
          <input className={`${input} w-16`} placeholder="Days" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} />
          <input className={`${input} min-w-48`} placeholder="Audience (optional)" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} />
          <select className={input} value={f.campaignId} onChange={(e) => setF({ ...f, campaignId: e.target.value })}>
            <option value="">No campaign</option>
            {props.campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className="btn-primary text-xs" onClick={() => void save()} data-testid="boost-save">
            Save plan
          </button>
          <button className="btn-secondary text-xs" onClick={() => setF(null)}>
            Cancel
          </button>
        </div>
      )}
      {boosts.map((b) => (
        <div key={b.id} className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-1 text-xs" data-testid={`boost-${b.id}`}>
          <span className="font-medium">
            {pname(b.platform)}: {b.what}
          </span>
          <span>
            {b.budget} {b.currency} · {b.days} day(s)
          </span>
          {b.campaignName && <span className="text-slate-500">({b.campaignName})</span>}
          <span className="text-sky-300" data-testid="boost-status">
            {b.status}
          </span>
          {b.approvedBy && <span className="text-slate-500">approved by {b.approvedBy}</span>}
          {b.spent && (
            <span className="text-emerald-300">
              spent {b.spent} {b.currency}
            </span>
          )}
          {b.status === 'planned' && (
            <button className="btn-primary text-[11px]" onClick={() => void approve(b)} data-testid="boost-approve">
              Approve cost
            </button>
          )}
          {b.status === 'approved' && (
            <>
              <span className="text-slate-400 select-all">{ADS_MANAGERS[b.platform]}</span>
              <button className="btn-secondary text-[11px]" onClick={() => void step(b, 'launched')}>
                I started it
              </button>
            </>
          )}
          {b.status === 'launched' && (
            <>
              <input className={`${input} w-24`} placeholder="Spent" value={spent[b.id] ?? ''} onChange={(e) => setSpent({ ...spent, [b.id]: e.target.value })} />
              <button className="btn-secondary text-[11px]" onClick={() => void step(b, 'finished')}>
                Finished
              </button>
            </>
          )}
          {(b.status === 'planned' || b.status === 'approved') && (
            <button className="btn-secondary text-[11px]" onClick={() => void step(b, 'cancelled')}>
              Cancel
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function Checklist(props: { id: string }): React.JSX.Element {
  const [r, setR] = useState<LaunchChecklistResult | null>(null)
  useEffect(() => void callBackend('campaigns:checklist', { id: props.id }).then((x) => x.ok && setR(x.data)), [props.id])
  if (!r) return <p className="text-slate-500">Loading the launch checklist…</p>
  if (!r.ok) return <p className="text-rose-300">{r.error}</p>
  return (
    <div className="rounded-md border border-slate-700 p-2" data-testid="launch-checklist">
      <div className="mb-1 font-semibold">
        Launch checklist: <span data-testid="launch-done">{r.done} of {r.steps.length}</span> done
      </div>
      <ul className="space-y-0.5">
        {r.steps.map((s) => (
          <li key={s.key} data-testid={`launch-${s.key}`} data-done={s.done ? '1' : '0'}>
            <span className={s.done ? 'text-emerald-300' : 'text-slate-500'}>{s.done ? '\u2713' : '\u25cb'}</span> <span className="font-medium">{s.label}</span> <span className="text-slate-400">– {s.detail}</span>
            {!s.done && <span className="text-slate-500"> ({s.where})</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function CampaignsPanel(): React.JSX.Element {
  const [list, setList] = useState<CampaignRow[]>([])
  const [editing, setEditing] = useState<CampaignRow | 'new' | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const load = useCallback(async () => {
    const r = await callBackend('campaigns:list')
    if (r.ok) setList(r.data)
  }, [])
  useEffect(() => void load(), [load])
  const setStatus = async (c: CampaignRow, status: string): Promise<void> => {
    show(setMsg, 'Saved.')(await callBackend('campaigns:setStatus', { id: c.id, status }))
    void load()
  }
  const del = async (c: CampaignRow): Promise<void> => {
    if (!window.confirm(`Delete the campaign "${c.name}"?`)) return
    show(setMsg, 'Deleted.')(await callBackend('campaigns:delete', { id: c.id, confirm: true }))
    void load()
  }
  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4" data-testid="campaigns-panel">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Campaigns</h3>
        {!editing && (
          <button className="btn-secondary text-xs" onClick={() => setEditing('new')} data-testid="campaign-new">
            New campaign
          </button>
        )}
      </div>
      {editing && <CampaignForm c={editing === 'new' ? null : editing} setMsg={setMsg} onCancel={() => setEditing(null)} onDone={() => (setEditing(null), void load())} />}
      {msg && <p className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {list.length === 0 && !editing && <p className="text-sm text-slate-400">No campaigns yet.</p>}
      {list.map((c) => (
        <div key={c.id} className="space-y-1 rounded-md border border-slate-700 bg-slate-900/40 p-3 text-xs" data-testid={`campaign-${c.name}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button className="text-left text-sm font-semibold text-sky-300 hover:underline" onClick={() => setOpen(open === c.id ? null : c.id)}>
              {c.name}
            </button>
            <span className="text-slate-400">
              {c.status} · {c.posts.length} post(s) · {c.boosts} boost(s)
              {c.startsOn ? ` · ${c.startsOn}${c.endsOn ? ` to ${c.endsOn}` : ''}` : ''}
              {c.budgetPlanned ? ` · planned ${c.budgetPlanned} ${c.currency}` : ''}
              {c.spentRecorded ? ` · spent ${c.spentRecorded}` : ''}
            </span>
          </div>
          {c.goal && <p className="text-slate-300">{c.goal}</p>}
          {open === c.id && (
            <>
              <Calendar c={c} />
              <Checklist id={c.id} />
              <div className="flex flex-wrap gap-1 pt-1">
                <button className="btn-secondary text-[11px]" onClick={() => setEditing(c)}>
                  Edit
                </button>
                {(['planned', 'active', 'finished', 'cancelled'] as const)
                  .filter((s) => s !== c.status)
                  .map((s) => (
                    <button key={s} className="btn-secondary text-[11px]" onClick={() => void setStatus(c, s)}>
                      Set {s}
                    </button>
                  ))}
                {c.posts.length === 0 && c.boosts === 0 && (
                  <button className="btn-secondary text-[11px]" onClick={() => void del(c)}>
                    Delete
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ))}
      <Boosts campaigns={list} setMsg={setMsg} />
    </div>
  )
}

// ---------- free promotion (administrator) ----------

export function PromotionAdmin(): React.JSX.Element {
  const [settings, setSettings] = useState<PromotionSettings | null>(null)
  const [max, setMax] = useState('')
  const [grants, setGrants] = useState<PromotionGrantRow[]>([])
  const [requests, setRequests] = useState<PromotionRequestRow[]>([])
  const [users, setUsers] = useState<UserRow[]>([])
  const [pick, setPick] = useState({ userId: '', perMonth: '2', note: '' })
  const [msg, setMsg] = useState<Msg>(null)
  const load = useCallback(async () => {
    const [s, g, r, u] = await Promise.all([callBackend('promo:settings'), callBackend('promo:grants'), callBackend('promo:requests'), callBackend('users:list')])
    if (s.ok) {
      setSettings(s.data)
      setMax(String(s.data.maxFreeCustomers))
    }
    if (g.ok) setGrants(g.data)
    if (r.ok) setRequests(r.data)
    if (u.ok) setUsers(u.data.filter((x) => x.role === 'USER' && x.status === 'ACTIVE'))
  }, [])
  useEffect(() => void load(), [load])
  const run = async (p: Promise<any>, okText: string): Promise<void> => {
    show(setMsg, okText)(await p)
    void load()
  }
  const decide = (r: PromotionRequestRow, approve: boolean): void => {
    const reason = approve ? '' : (window.prompt('Reason for the customer (optional):') ?? null)
    if (reason === null) return
    if (approve && !window.confirm(`Approve ${r.username}'s request? DDCC makes a draft post from it in Posts. Choose the accounts there and approve the post before anything is published.`)) return
    void run(callBackend('promo:decide', { id: r.id, approve, reason: reason || undefined, confirm: true }), approve ? 'Approved: a draft post is waiting in Posts.' : 'Rejected.')
  }
  return (
    <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-800/50 p-4 text-xs" data-testid="promo-admin">
      <div>
        <h3 className="text-sm font-semibold">Free promotion for customers</h3>
        <p className="text-slate-400">You decide which customers get free promotion and how many times a month. They ask from their own DDCC page; you approve each request, and the post still needs your normal approval. Customers are never charged.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        Maximum customers with free promotion:
        <input className={`${input} w-20`} value={max} onChange={(e) => setMax(e.target.value)} data-testid="promo-max" />
        <button className="btn-secondary text-xs" onClick={() => void run(callBackend('promo:saveSettings', { maxFreeCustomers: Number(max) }), 'Saved.')} data-testid="promo-max-save">
          Save
        </button>
        {settings && (
          <span className="text-slate-400" data-testid="promo-usage">
            {settings.activeGrants} of {settings.maxFreeCustomers} in use
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select className={input} value={pick.userId} onChange={(e) => setPick({ ...pick, userId: e.target.value })} data-testid="promo-user">
          <option value="">Choose a customer</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName} ({u.username})
            </option>
          ))}
        </select>
        <input className={`${input} w-16`} value={pick.perMonth} onChange={(e) => setPick({ ...pick, perMonth: e.target.value })} title="Free promotions per month" />
        per month
        <input className={input} placeholder="Note (optional)" value={pick.note} onChange={(e) => setPick({ ...pick, note: e.target.value })} />
        <button className="btn-primary text-xs" disabled={!pick.userId} onClick={() => void run(callBackend('promo:grant', { userId: pick.userId, perMonth: Number(pick.perMonth), note: pick.note }), 'Free promotion given.')} data-testid="promo-grant">
          Give free promotion
        </button>
      </div>
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-rose-300'} data-testid="promo-msg">{msg.text}</p>}
      {grants.map((g) => (
        <div key={g.userId} className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-1" data-testid={`promo-grant-${g.username}`}>
          <span className="font-medium">
            {g.fullName} ({g.username})
          </span>
          <span className={g.active ? 'text-emerald-300' : 'text-slate-500'}>{g.active ? `${g.usedThisMonth} of ${g.perMonth} used this month` : 'ended'}</span>
          {g.note && <span className="text-slate-500">{g.note}</span>}
          {g.active && (
            <button className="btn-secondary text-[11px]" onClick={() => void run(callBackend('promo:end', { userId: g.userId }), 'Ended.')}>
              End
            </button>
          )}
        </div>
      ))}
      <h4 className="pt-2 text-sm font-semibold">Requests</h4>
      {requests.length === 0 && <p className="text-slate-500">No requests yet.</p>}
      {requests.map((r) => (
        <div key={r.id} className="space-y-0.5 border-t border-slate-800 pt-1" data-testid={`promo-request-${r.id}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{r.username}</span>
            <span className="text-sky-300 select-all">{r.url}</span>
            <span className={r.status === 'approved' ? 'text-emerald-300' : r.status === 'rejected' ? 'text-rose-300' : 'text-amber-300'}>
              {r.status}
              {r.postStatus ? ` (post: ${r.postStatus})` : ''}
            </span>
            {r.status === 'pending' && (
              <>
                <button className="btn-primary text-[11px]" onClick={() => decide(r, true)} data-testid="promo-approve">
                  Approve
                </button>
                <button className="btn-secondary text-[11px]" onClick={() => decide(r, false)}>
                  Reject
                </button>
              </>
            )}
          </div>
          <p className="whitespace-pre-wrap text-slate-400">{r.text}</p>
          {r.reason && <p className="text-slate-500">Reason: {r.reason}</p>}
        </div>
      ))}
    </div>
  )
}
