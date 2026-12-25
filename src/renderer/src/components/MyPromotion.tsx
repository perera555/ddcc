import { useCallback, useEffect, useState } from 'react'
import type { MyPromotion as Mine } from '../../../shared/campaigns'
import { callBackend } from '../lib/backend'

const input = 'rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs'

/** A customer's free promotion: shown only when the administrator gave it to this account. */
export function MyPromotion(): React.JSX.Element | null {
  const [mine, setMine] = useState<Mine | null>(null)
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const load = useCallback(async () => {
    const r = await callBackend('me:promotion')
    if (r.ok) setMine(r.data)
  }, [])
  useEffect(() => void load(), [load])
  if (!mine || (!mine.grant && mine.requests.length === 0)) return null

  const send = async (): Promise<void> => {
    const r = await callBackend('me:requestPromotion', { url, text })
    if (!r.ok) setMsg({ ok: false, text: r.error })
    else if (!r.data.ok) setMsg({ ok: false, text: r.data.error })
    else {
      setMsg({ ok: true, text: 'Sent. The administrator will review it.' })
      setUrl('')
      setText('')
    }
    void load()
  }

  return (
    <div className="w-full max-w-4xl space-y-2 rounded-lg border border-slate-700 bg-slate-800/60 p-4 text-xs" data-testid="my-promotion">
      <h3 className="text-sm font-semibold">Free promotion</h3>
      {mine.grant ? (
        <p className="text-slate-300" data-testid="my-promotion-left">
          You can ask for {mine.grant.left} more free promotion(s) this month ({mine.grant.usedThisMonth} of {mine.grant.perMonth} used). It is free: you are never charged.
        </p>
      ) : (
        <p className="text-slate-400">Free promotion is no longer active for your account.</p>
      )}
      {mine.grant && mine.grant.left > 0 && (
        <div className="space-y-1">
          <input className={`${input} w-full`} placeholder="Your website address (https://…)" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="my-promotion-url" />
          <textarea className={`${input} h-20 w-full`} placeholder="What should be promoted? (offer, product, short text for the post)" value={text} onChange={(e) => setText(e.target.value)} data-testid="my-promotion-text" />
          <button className="btn-primary text-xs" onClick={() => void send()} data-testid="my-promotion-send">
            Ask for free promotion
          </button>
        </div>
      )}
      {msg && <p className={msg.ok ? 'text-emerald-300' : 'text-rose-300'}>{msg.text}</p>}
      {mine.requests.map((r) => (
        <div key={r.id} className="border-t border-slate-700 pt-1 text-slate-400">
          {new Date(r.createdAt).toLocaleDateString()} · {r.url} ·{' '}
          <span className={r.status === 'approved' ? 'text-emerald-300' : r.status === 'rejected' ? 'text-rose-300' : 'text-amber-300'}>
            {r.status === 'pending' ? 'waiting for the administrator' : r.status === 'approved' ? (r.postStatus === 'done' ? 'published' : 'approved – being prepared') : 'not accepted'}
          </span>
          {r.reason && ` · ${r.reason}`}
        </div>
      ))}
    </div>
  )
}
