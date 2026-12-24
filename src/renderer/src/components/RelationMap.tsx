import { useEffect, useState } from 'react'
import { APP_ROLE_LABELS, type AppRoleKey } from '../../../shared/projects'
import { RELATION_TEXT, type ProjectRelations, type RelationKind } from '../../../shared/relations'
import { callBackend } from '../lib/backend'

const KIND_COLOR: Record<RelationKind, string> = { configured: '#94a3b8', calls: '#38bdf8', package: '#a78bfa' }
const W = 168
const H = 46
const GAP_X = 70
const GAP_Y = 14

/** Phase 5 step 3: which app needs which – only connections with evidence. Apps needed by others sit on the left. */
export function RelationMap(props: { projectId: string; stamp: string }): React.JSX.Element | null {
  const [rel, setRel] = useState<ProjectRelations | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  async function load(): Promise<void> {
    setLoading(true)
    const r = await callBackend('projects:relations', { projectId: props.projectId })
    if (r.ok) setRel(r.data)
    setLoading(false)
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.projectId, props.stamp])

  if (!rel || rel.apps.length < 2) return null
  // Column = longest chain of apps this one needs (cycles stop after as many rounds as there are apps).
  const col = new Map(rel.apps.map((a) => [a.id, 0]))
  for (let i = 0; i < rel.apps.length; i++)
    for (const l of rel.links) col.set(l.fromId, Math.max(col.get(l.fromId)!, Math.min(col.get(l.toId)! + 1, rel.apps.length - 1)))
  const cols = Math.max(...col.values()) + 1
  const rows: Record<number, string[]> = {}
  for (const a of rel.apps) (rows[col.get(a.id)!] ??= []).push(a.id)
  const pos = new Map<string, { x: number; y: number }>()
  for (const [c, ids] of Object.entries(rows)) ids.forEach((id, r) => pos.set(id, { x: Number(c) * (W + GAP_X) + 4, y: r * (H + GAP_Y) + 4 }))
  const width = cols * (W + GAP_X) - GAP_X + 8
  const height = Math.max(...Object.values(rows).map((r) => r.length)) * (H + GAP_Y) - GAP_Y + 8
  const name = (id: string): string => rel.apps.find((a) => a.id === id)?.name ?? '?'

  return (
    <section className="rounded-lg border border-slate-700 p-3" data-testid="relation-map">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold">How the apps connect</h4>
        <button className="ml-auto rounded-md border border-slate-600 px-2 py-0.5 text-xs hover:bg-slate-700" onClick={() => void load()} disabled={loading}>
          {loading ? 'Reading…' : 'Read again'}
        </button>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Only connections DDCC can show a reason for: your "Needs running first" settings, local addresses of another app found in the files, and code packages one app takes from another. .env files are not opened.
      </p>
      <div className="mt-2 overflow-x-auto">
        <svg width={width} height={height} role="img" aria-label="Map of the apps and their connections">
          <defs>
            {(Object.keys(KIND_COLOR) as RelationKind[]).map((k) => (
              <marker key={k} id={`arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill={KIND_COLOR[k]} />
              </marker>
            ))}
          </defs>
          {rel.links.map((l, i) => {
            const a = pos.get(l.fromId)!
            const b = pos.get(l.toId)!
            const off = (['configured', 'calls', 'package'].indexOf(l.kind) - 1) * 6
            const sameCol = a.x === b.x
            const x1 = sameCol ? a.x + W : a.x
            const x2 = sameCol ? b.x + W : b.x + W
            const y1 = a.y + H / 2 + off
            const y2 = b.y + H / 2 + off
            const d = sameCol ? `M${x1},${y1} C${x1 + 40},${y1} ${x2 + 40},${y2} ${x2 + 2},${y2}` : `M${x1},${y1} L${x2 + 2},${y2}`
            return (
              <path key={i} d={d} fill="none" stroke={KIND_COLOR[l.kind]} strokeWidth={2} strokeDasharray={l.kind === 'package' ? '5 4' : undefined} markerEnd={`url(#arrow-${l.kind})`}>
                <title>{`${name(l.fromId)} → ${name(l.toId)}: ${RELATION_TEXT[l.kind]}`}</title>
              </path>
            )
          })}
          {rel.apps.map((a) => {
            const p = pos.get(a.id)!
            return (
              <g key={a.id} data-testid="relation-node">
                <rect x={p.x} y={p.y} width={W} height={H} rx={6} fill="#0f172a" stroke={a.missing ? '#f59e0b' : '#475569'} />
                <text x={p.x + 10} y={p.y + 19} fill="#e2e8f0" fontSize={12} fontWeight={600}>
                  {a.name.length > 22 ? `${a.name.slice(0, 21)}…` : a.name}
                </text>
                <text x={p.x + 10} y={p.y + 35} fill="#94a3b8" fontSize={10.5}>
                  {APP_ROLE_LABELS[a.role as AppRoleKey] ?? a.role}
                  {a.port ? ` · port ${a.port}` : ''}
                  {a.missing ? ' · folder missing' : ''}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-300">
        {(Object.keys(KIND_COLOR) as RelationKind[]).map((k) => (
          <span key={k} className="flex items-center gap-1.5">
            <svg width="22" height="6">
              <line x1="0" y1="3" x2="22" y2="3" stroke={KIND_COLOR[k]} strokeWidth="2" strokeDasharray={k === 'package' ? '5 4' : undefined} />
            </svg>
            {RELATION_TEXT[k]}
          </span>
        ))}
      </div>
      {rel.links.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs" data-testid="relation-list">
          {rel.links.map((l) => {
            const key = `${l.fromId}>${l.toId}>${l.kind}`
            return (
              <li key={key} data-kind={l.kind}>
                <button className="text-left hover:underline" onClick={() => setOpen(open === key ? null : key)} disabled={!l.evidence.length}>
                  <span className="text-slate-200">{name(l.fromId)}</span> → <span className="text-slate-200">{name(l.toId)}</span>: <span className="text-slate-400">{RELATION_TEXT[l.kind]}</span>
                  {l.evidence.length > 0 && <span className="text-slate-500"> ({l.evidence.length === 5 ? '5+' : l.evidence.length} place{l.evidence.length === 1 ? '' : 's'})</span>}
                </button>
                {open === key && (
                  <ul className="mt-1 ml-4 space-y-0.5 font-mono text-[11px] text-slate-400">
                    {l.evidence.map((e) => (
                      <li key={`${e.file}:${e.line}`}>
                        {e.file}:{e.line} – {e.text}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {rel.apps.some((a) => a.migrations.length || a.databases.length) && (
        <ul className="mt-2 space-y-0.5 text-xs text-slate-400">
          {rel.apps
            .filter((a) => a.migrations.length || a.databases.length)
            .map((a) => (
              <li key={a.id}>
                <span className="text-slate-300">{a.name}</span>: {a.databases.join(', ') || 'database not recognised'}
                {a.migrations.length > 0 && ` · migrations in ${a.migrations.join(', ')}`}
                {a.ownsMigrations && ' · owns the migrations'}
              </li>
            ))}
        </ul>
      )}
      {rel.notes.map((n) => (
        <p key={n} className="mt-1 text-xs text-amber-300" data-testid="relation-note">
          ! {n}
        </p>
      ))}
      <p className="mt-1 text-[11px] text-slate-500">
        {rel.scanned} files read{rel.truncated ? ' (stopped at the file limit in at least one app)' : ''}.
      </p>
    </section>
  )
}
