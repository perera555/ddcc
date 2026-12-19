import type { Issue } from '../../../shared/overview'

/** Status is shown with an icon AND a word, never colour alone. */
const LEVEL: Record<Issue['level'], { icon: string; word: string; style: string }> = {
  error: { icon: '✕', word: 'Error', style: 'border-red-500/50 bg-red-500/10 text-red-200' },
  warning: { icon: '!', word: 'Warning', style: 'border-amber-500/50 bg-amber-500/10 text-amber-200' },
  info: { icon: 'i', word: 'Info', style: 'border-sky-500/40 bg-sky-500/10 text-sky-200' }
}

export default function IssueList(props: {
  issues: Issue[]
  onFix?: (issue: Issue) => void
  busyId?: string | null
  emptyText: string
}) {
  if (props.issues.length === 0) {
    return (
      <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200" data-testid="no-issues">
        ✓ {props.emptyText}
      </p>
    )
  }
  return (
    <ul className="space-y-2" data-testid="issue-list">
      {props.issues.map((i) => {
        const l = LEVEL[i.level]
        return (
          <li key={i.id} className={`flex items-start gap-3 rounded-lg border px-4 py-3 ${l.style}`} data-testid={`issue-${i.id}`}>
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-xs font-bold" aria-hidden>
              {l.icon}
            </span>
            <div className="mr-auto">
              <p className="text-sm font-medium text-slate-100">
                <span className="sr-only">{l.word}: </span>
                {i.title}
              </p>
              <p className="text-xs text-slate-300">{i.detail}</p>
            </div>
            {i.fix && props.onFix && (
              <button className="btn-primary shrink-0 text-xs" disabled={props.busyId === i.id} onClick={() => props.onFix!(i)}>
                {props.busyId === i.id ? 'Working…' : i.fix.label}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
