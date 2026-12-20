/** Line diff for showing a proposed change (pure). Small files only: callers limit the size. */

export interface DiffLine {
  kind: ' ' | '-' | '+'
  text: string
  /** Line number in the old file (for ' ' and '-') or the new file (for '+'). */
  line: number
}

export interface DiffHunk {
  oldStart: number
  newStart: number
  lines: DiffLine[]
}

function splitLines(s: string): string[] {
  if (s === '') return []
  const parts = s.split(/\r?\n/)
  if (parts[parts.length - 1] === '') parts.pop()
  return parts
}

/** Hunks with `context` unchanged lines around each change. */
export function diffLines(before: string, after: string, context = 3): DiffHunk[] {
  const a = splitLines(before)
  const b = splitLines(after)
  // Trim the common start and end, then LCS on the middle (fixes change little, so this stays small).
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const am = a.slice(pre, a.length - suf)
  const bm = b.slice(pre, b.length - suf)
  if (am.length * bm.length > 4_000_000) throw new Error('The change is too large to show.')
  const dp: number[][] = Array.from({ length: am.length + 1 }, () => new Array<number>(bm.length + 1).fill(0))
  for (let i = am.length - 1; i >= 0; i--) for (let j = bm.length - 1; j >= 0; j--) dp[i]![j] = am[i] === bm[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
  const all: DiffLine[] = []
  for (let k = 0; k < pre; k++) all.push({ kind: ' ', text: a[k]!, line: k + 1 })
  let i = 0
  let j = 0
  while (i < am.length || j < bm.length) {
    if (i < am.length && j < bm.length && am[i] === bm[j]) {
      all.push({ kind: ' ', text: am[i]!, line: pre + i + 1 })
      i++
      j++
    } else if (i < am.length && (j >= bm.length || dp[i + 1]![j]! >= dp[i]![j + 1]!)) {
      all.push({ kind: '-', text: am[i]!, line: pre + i + 1 })
      i++
    } else {
      all.push({ kind: '+', text: bm[j]!, line: pre + j + 1 })
      j++
    }
  }
  for (let k = a.length - suf; k < a.length; k++) all.push({ kind: ' ', text: a[k]!, line: k + 1 })

  // Group into hunks.
  const hunks: DiffHunk[] = []
  let oldNo = 1
  let newNo = 1
  const pos = all.map((l) => {
    const p = { old: oldNo, new: newNo }
    if (l.kind !== '+') oldNo++
    if (l.kind !== '-') newNo++
    return p
  })
  let k = 0
  while (k < all.length) {
    if (all[k]!.kind === ' ') {
      k++
      continue
    }
    const from = Math.max(0, k - context)
    let end = k
    // Extend while further changes are within 2*context lines.
    while (end < all.length) {
      let next = end
      while (next < all.length && all[next]!.kind !== ' ') next++
      let gap = next
      while (gap < all.length && all[gap]!.kind === ' ') gap++
      if (gap < all.length && gap - next <= context * 2) end = gap
      else {
        end = Math.min(all.length, next + context)
        break
      }
    }
    hunks.push({ oldStart: pos[from]!.old, newStart: pos[from]!.new, lines: all.slice(from, end) })
    k = end
  }
  return hunks
}
