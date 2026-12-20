/**
 * Reads a PostgreSQL script (a plain pg_dump file, a seed .sql, a migration) into statements WITHOUT
 * running anything, and sorts each statement into: runs, skipped (with why) or blocked (with why).
 *
 * Pure: no files, no database. Understands comments (nested), 'strings' (also E'…'), "identifiers",
 * $tag$ bodies $tag$, and COPY … FROM stdin data blocks ending in "\.". psql backslash commands are
 * never run: they could start programs or read files on this computer. Only pg_dump's harmless
 * \restrict / \unrestrict markers are skipped; any other one blocks the file.
 */

export type SqlKind = 'create' | 'alter' | 'insert' | 'copy' | 'update' | 'delete' | 'drop' | 'truncate' | 'set' | 'select' | 'other' | 'skip' | 'blocked'

export interface SqlItem {
  line: number
  /** Statement text (without the final ";"); for COPY the header only. */
  text: string
  kind: SqlKind
  /** Table (or other object) the statement works on, as written. */
  target: string | null
  /** Why it is skipped or blocked. */
  why: string | null
  /** COPY … FROM stdin: the rows, decoded (null = SQL NULL). */
  copy?: { table: string; columns: string | null; rows: Array<Array<string | null>> }
}

export interface SqlScript {
  items: SqlItem[]
  /** Problems with the file as a whole (e.g. a MySQL dump). */
  fileProblems: string[]
}

const IDENT = /[A-Za-z0-9_$]/

/** Splits and classifies a script. Never throws on odd input: unclosed parts become one last statement. */
export function readSqlScript(src: string): SqlScript {
  const s = src.replace(/^\uFEFF/, '')
  const n = s.length
  const items: SqlItem[] = []
  const fileProblems: string[] = []
  let i = 0
  let line = 1
  let start = -1
  let startLine = 1
  let backticks = false

  const push = (text: string, at: number): void => {
    const t = text.trim()
    if (!t) return
    items.push(classify(t, at))
  }

  while (i < n) {
    const c = s[i]!
    if (c === '\n') {
      line++
      i++
      continue
    }
    // Comments.
    if (c === '-' && s[i + 1] === '-') {
      while (i < n && s[i] !== '\n') i++
      continue
    }
    if (c === '/' && s[i + 1] === '*') {
      let depth = 0
      while (i < n) {
        if (s[i] === '/' && s[i + 1] === '*') {
          depth++
          i += 2
        } else if (s[i] === '*' && s[i + 1] === '/') {
          depth--
          i += 2
          if (depth === 0) break
        } else {
          if (s[i] === '\n') line++
          i++
        }
      }
      continue
    }
    if (start < 0 && /\s/.test(c)) {
      i++
      continue
    }
    // psql backslash command (at a statement start or in the middle of one).
    if (c === '\\') {
      let j = i
      while (j < n && s[j] !== '\n') j++
      const cmd = s.slice(i, j).trim()
      const name = /^\\([A-Za-z!?]+|.)/.exec(cmd)?.[1] ?? cmd
      const harmless = /^(restrict|unrestrict)$/.test(name)
      items.push({
        line,
        text: cmd.slice(0, 200),
        kind: harmless ? 'skip' : 'blocked',
        target: null,
        why: harmless ? 'pg_dump safety marker (only meaningful to psql)' : `psql command "\\${name}" – DDCC never runs psql commands (they can start programs or read files on this computer)`
      })
      i = j
      continue
    }
    if (start < 0) {
      start = i
      startLine = line
    }
    if (c === '`') backticks = true
    if (c === "'") {
      const escapes = (s[i - 1] === 'E' || s[i - 1] === 'e') && !IDENT.test(s[i - 2] ?? '')
      i++
      while (i < n) {
        const d = s[i]!
        if (d === '\n') line++
        if (escapes && d === '\\') {
          if (s[i + 1] === '\n') line++
          i += 2
          continue
        }
        if (d === "'") {
          if (s[i + 1] === "'") {
            i += 2
            continue
          }
          break
        }
        i++
      }
      i++
      continue
    }
    if (c === '"') {
      i++
      while (i < n) {
        if (s[i] === '\n') line++
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            i += 2
            continue
          }
          break
        }
        i++
      }
      i++
      continue
    }
    if (c === '$' && !IDENT.test(s[i - 1] ?? '')) {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(s.slice(i, i + 70))?.[0]
      if (tag) {
        const end = s.indexOf(tag, i + tag.length)
        const stop = end < 0 ? n : end + tag.length
        for (let k = i; k < stop; k++) if (s[k] === '\n') line++
        i = stop
        continue
      }
    }
    if (c === ';') {
      const text = s.slice(start, i).trim()
      start = -1
      i++
      const item = classify(text, startLine)
      items.push(item)
      if (item.kind === 'copy') {
        // Data starts on the next line and ends with a line "\.".
        while (i < n && s[i] !== '\n') i++
        if (i < n) {
          i++
          line++
        }
        const rows: Array<Array<string | null>> = []
        while (i < n) {
          let j = s.indexOf('\n', i)
          if (j < 0) j = n
          const row = s.slice(i, j).replace(/\r$/, '')
          i = Math.min(n, j + 1)
          line++
          if (row === '\\.') break
          rows.push(row.split('\t').map(decodeCopyField))
        }
        item.copy!.rows = rows
      }
      continue
    }
    i++
  }
  if (start >= 0) push(s.slice(start), startLine)

  const mysql = backticks || items.some((x) => /\bENGINE\s*=\s*\w+|^(LOCK|UNLOCK)\s+TABLES\b|^SET\s+NAMES\b|\bAUTO_INCREMENT\b/i.test(x.text))
  if (mysql) fileProblems.push('This looks like a MySQL / MariaDB dump. DDCC databases are PostgreSQL; convert it first (for example with pgloader).')
  return { items, fileProblems }
}

/** COPY text format: tab-separated, \N = NULL, backslash escapes. */
function decodeCopyField(f: string): string | null {
  if (f === '\\N') return null
  if (!f.includes('\\')) return f
  let out = ''
  for (let i = 0; i < f.length; i++) {
    const c = f[i]!
    if (c !== '\\') {
      out += c
      continue
    }
    const d = f[i + 1] ?? ''
    i++
    const simple: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }
    if (d in simple) out += simple[d]
    else if (/[0-7]/.test(d)) {
      const m = /^[0-7]{1,3}/.exec(f.slice(i))![0]
      out += String.fromCharCode(parseInt(m, 8))
      i += m.length - 1
    } else if (d === 'x' && /^[0-9A-Fa-f]{1,2}/.test(f.slice(i + 1))) {
      const m = /^[0-9A-Fa-f]{1,2}/.exec(f.slice(i + 1))![0]
      out += String.fromCharCode(parseInt(m, 16))
      i += m.length
    } else out += d
  }
  return out
}

const BLOCKED_FUNCTIONS = /\b(pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|dblink\w*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|set_config\s*\(\s*'(session_authorization|role)')\s*\(?/i

function name(re: RegExp, t: string): string | null {
  return re.exec(t)?.[1] ?? null
}

export function classify(text: string, line: number): SqlItem {
  const t = text.replace(/\s+/g, ' ').trim()
  const item = (kind: SqlKind, target: string | null = null, why: string | null = null): SqlItem => ({ line, text, kind, target, why })
  const copy = /^COPY\s+((?:"[^"]*"|[\w$]+)(?:\.(?:"[^"]*"|[\w$]+))?)\s*(\([^)]*\))?\s+FROM\s+stdin\b(.*)$/i.exec(t)
  if (copy) {
    if (/\b(csv|binary)\b/i.test(copy[3] ?? '')) return item('blocked', copy[1]!, 'COPY data in CSV or binary form is not supported; use a plain pg_dump file')
    return { ...item('copy', copy[1]!), copy: { table: copy[1]!, columns: copy[2] ?? null, rows: [] } }
  }
  if (/^COPY\b/i.test(t)) return item('blocked', null, 'COPY to or from a file or program on the server')
  if (/^(BEGIN|START TRANSACTION|COMMIT|END|ROLLBACK)\b\s*(WORK|TRANSACTION)?\s*$/i.test(t)) return item('skip', null, 'transaction control – DDCC loads the whole file in one transaction')
  if (/^(CREATE|ALTER|DROP)\s+(ROLE|USER|GROUP|DATABASE|TABLESPACE)\b/i.test(t) || /^ALTER\s+SYSTEM\b/i.test(t) || /^SET\s+(SESSION\s+)?(SESSION\s+AUTHORIZATION|ROLE)\b/i.test(t) || /^(LOAD|CHECKPOINT)\b/i.test(t)) {
    return item('blocked', null, 'changes logins, databases or the server itself – not allowed for a project')
  }
  if (BLOCKED_FUNCTIONS.test(t)) return item('blocked', null, 'uses a function that reads server files or affects other sessions')
  if (/^ALTER\s+.*\bOWNER\s+TO\b/i.test(t)) return item('skip', null, "ownership – the project's own login owns everything it creates")
  if (/^(GRANT|REVOKE)\b/i.test(t)) return item('skip', null, 'permissions for other logins')
  if (/^COMMENT\s+ON\s+EXTENSION\b/i.test(t)) return item('skip', null, 'comment on an extension (needs its owner)')
  if (/^(VACUUM|ANALYZE)\b/i.test(t)) return item('skip', null, 'maintenance – not needed after loading')
  const obj = /^(?:CREATE|ALTER|DROP)\s+(?:OR\s+REPLACE\s+)?(?:UNIQUE\s+|UNLOGGED\s+|TEMP(?:ORARY)?\s+|MATERIALIZED\s+)*(TABLE|INDEX|SEQUENCE|VIEW|FUNCTION|PROCEDURE|TYPE|SCHEMA|EXTENSION|TRIGGER|DOMAIN|AGGREGATE|POLICY|RULE)\s+(?:CONCURRENTLY\s+)?(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(?:ONLY\s+)?((?:"[^"]*"|[\w$]+)(?:\.(?:"[^"]*"|[\w$]+))?)/i.exec(t)
  if (/^CREATE\b/i.test(t)) return item('create', obj ? `${obj[1]!.toLowerCase()} ${obj[2]}` : null)
  if (/^ALTER\b/i.test(t)) return item('alter', obj ? `${obj[1]!.toLowerCase()} ${obj[2]}` : null)
  if (/^DROP\b/i.test(t)) return item('drop', obj ? `${obj[1]!.toLowerCase()} ${obj[2]}` : null)
  if (/^INSERT\s+INTO\b/i.test(t)) return item('insert', name(/^INSERT\s+INTO\s+((?:"[^"]*"|[\w$]+)(?:\.(?:"[^"]*"|[\w$]+))?)/i, t))
  if (/^UPDATE\b/i.test(t)) return item('update', name(/^UPDATE\s+(?:ONLY\s+)?((?:"[^"]*"|[\w$]+)(?:\.(?:"[^"]*"|[\w$]+))?)/i, t))
  if (/^DELETE\s+FROM\b/i.test(t)) return item('delete', name(/^DELETE\s+FROM\s+(?:ONLY\s+)?((?:"[^"]*"|[\w$]+)(?:\.(?:"[^"]*"|[\w$]+))?)/i, t))
  if (/^TRUNCATE\b/i.test(t)) return item('truncate', name(/^TRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?((?:"[^"]*"|[\w$]+)(?:\.(?:"[^"]*"|[\w$]+))?)/i, t))
  if (/^SET\b|^RESET\b/i.test(t)) return item('set')
  if (/^(SELECT|WITH)\b/i.test(t)) return item('select')
  if (/^COMMENT\b/i.test(t)) return item('other')
  return item('other')
}

/** Turns COPY rows into INSERT statements (200 rows each); values are text the column types read. */
export function copyAsInserts(c: NonNullable<SqlItem['copy']>, literal: (v: string) => string, batch = 200): string[] {
  const out: string[] = []
  for (let k = 0; k < c.rows.length; k += batch) {
    const values = c.rows
      .slice(k, k + batch)
      .map((r) => `(${r.map((v) => (v === null ? 'NULL' : literal(v))).join(', ')})`)
      .join(',\n')
    out.push(`INSERT INTO ${c.table} ${c.columns ?? ''} VALUES\n${values}`)
  }
  return out
}
