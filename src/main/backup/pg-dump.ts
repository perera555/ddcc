import pg from 'pg'
import type { BackupWriter } from './backup-file'

/**
 * DDCC's own backup of a PostgreSQL database (Phase 16 step 2). DDCC ships without pg_dump, so the structure
 * is rebuilt from PostgreSQL's catalog with PostgreSQL's own definition functions (pg_get_constraintdef,
 * pg_get_indexdef, pg_get_viewdef, pg_get_functiondef, pg_get_triggerdef, format_type), and rows are stored
 * with every value in PostgreSQL's own text form and read back through each column's type.
 *
 * Covered: schemas, extensions (by name), enum types, sequences (with their position), tables (column types,
 * collations, defaults, NOT NULL, identity, generated columns, unlogged), all rows, primary/unique/check/
 * exclusion/foreign-key constraints, indexes, views, materialized views, functions and procedures, triggers,
 * comments on tables and columns.
 * Not covered (listed in the backup and on screen when the database uses them, never silently dropped):
 * row-level security policies, rules, domains, composite and range types, aggregates, partitioned and
 * inherited tables, permissions (GRANTs) and object owners (a restore gives everything to the project's login).
 *
 * Records: {t:'pre', sql[]}, per table {t:'table', name, schema, table, columns, ddl} + {t:'row', d},
 * then {t:'post', sql[]} (sequence positions, constraints, indexes, views, triggers, comments).
 */

const ROW_PREFIX = '{"t":"row","d":'
const q = (s: string): string => pg.escapeIdentifier(s)
const qn = (schema: string, name: string): string => `${q(schema)}.${q(name)}`
const lit = (s: string): string => pg.escapeLiteral(s)

/** Schemas that belong to PostgreSQL itself. */
const USER_NS = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'`
/** Objects created by an extension are recreated by CREATE EXTENSION, not by the backup. */
const notExt = (classTable: string, oid: string): string =>
  `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${classTable}'::regclass AND d.objid = ${oid} AND d.deptype = 'e')`

export interface DumpSummary {
  tables: Record<string, number>
  notCovered: string[]
  objects: { schemas: number; types: number; sequences: number; functions: number; views: number; indexes: number; constraints: number; triggers: number }
}

/** Writes the whole database through `writer` from one consistent snapshot. `client` must be connected. */
export async function dumpDatabase(client: pg.Client, writer: Pick<BackupWriter, 'record' | 'raw'>): Promise<DumpSummary> {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const summary = await dumpInSnapshot(client, writer)
    await client.query('COMMIT')
    return summary
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  }
}

/**
 * Every value in PostgreSQL's own text form (as pg_dump's COPY does), with fixed output settings, so each one
 * reads back exactly through its column type: JSON null stays JSON null, NaN/Infinity, big numbers, bytea,
 * arrays, dates and enums all keep their value. SQL NULL is JSON null. Must run inside the dump transaction.
 */
export async function dumpRows(client: pg.Client, writer: Pick<BackupWriter, 'raw'>, qualified: string, columns: string[]): Promise<number> {
  await client.query(`SET LOCAL DateStyle = ISO; SET LOCAL IntervalStyle = postgres; SET LOCAL extra_float_digits = 3; SET LOCAL bytea_output = hex; SET LOCAL TimeZone = 'UTC'`)
  const select = columns.length ? columns.map((c) => `${q(c)}::text AS ${q(c)}`).join(', ') : 'NULL AS "-"'
  await client.query(`DECLARE ddcc_rows NO SCROLL CURSOR FOR SELECT row_to_json(ddcc_r.*)::text AS j FROM (SELECT ${select} FROM ONLY ${qualified}) ddcc_r`)
  let n = 0
  for (;;) {
    const batch = await client.query<{ j: string }>('FETCH 1000 FROM ddcc_rows')
    for (const r of batch.rows) await writer.raw(`${ROW_PREFIX}${r.j}}`)
    n += batch.rows.length
    if (batch.rows.length < 1000) break
  }
  await client.query('CLOSE ddcc_rows')
  return n
}

/** Inserts rows written by dumpRows (raw JSON objects of text values), converting each value by its column type. */
export async function insertRows(client: pg.Client, qualified: string, columns: string[], types: string[], rowsJson: string[]): Promise<void> {
  if (!rowsJson.length) return
  if (!columns.length) {
    await client.query(`INSERT INTO ${qualified} SELECT FROM generate_series(1, ${rowsJson.length})`)
    return
  }
  const values = columns.map((c, i) => `(e->>${lit(c)})::${types[i]}`).join(', ')
  await client.query(`INSERT INTO ${qualified} (${columns.map(q).join(', ')}) OVERRIDING SYSTEM VALUE SELECT ${values} FROM json_array_elements($1::json) e`, [`[${rowsJson.join(',')}]`])
}

/** Output and input settings that dumpRows/insertRows rely on. */
export const RESTORE_SETTINGS = `SET LOCAL DateStyle = ISO; SET LOCAL IntervalStyle = postgres; SET LOCAL TimeZone = 'UTC'`

async function dumpInSnapshot(client: pg.Client, writer: Pick<BackupWriter, 'record' | 'raw'>): Promise<DumpSummary> {
  const rows = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> => (await client.query<T>(sql, params)).rows
  const pre: string[] = []
  const post: string[] = []
  const notCovered: string[] = []
  const objects: DumpSummary['objects'] = { schemas: 0, types: 0, sequences: 0, functions: 0, views: 0, indexes: 0, constraints: 0, triggers: 0 }

  // ── Things DDCC does not rebuild: named, never silently dropped ──
  const count = async (label: string, sql: string): Promise<void> => {
    const n = Number((await rows<{ n: number }>(sql))[0]?.n ?? 0)
    if (n > 0) notCovered.push(`${n} ${label}`)
  }
  await count('row-level security policies', `SELECT count(*)::int AS n FROM pg_policy`)
  await count('rules', `SELECT count(*)::int AS n FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace WHERE r.rulename <> '_RETURN' AND ${USER_NS}`)
  await count('domains, composite or range types', `SELECT count(*)::int AS n FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE ${USER_NS} AND ${notExt('pg_type', 't.oid')} AND (t.typtype IN ('d', 'r', 'm') OR (t.typtype = 'c' AND EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind = 'c')))`)
  await count('aggregates or window functions', `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${USER_NS} AND p.prokind IN ('a', 'w') AND ${notExt('pg_proc', 'p.oid')}`)
  await count('partitioned or inherited tables', `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${USER_NS} AND (c.relkind = 'p' OR c.relispartition OR EXISTS (SELECT 1 FROM pg_inherits i WHERE i.inhrelid = c.oid))`)
  await count('foreign tables', `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${USER_NS} AND c.relkind = 'f'`)

  // ── Before the data ──
  for (const s of await rows<{ name: string }>(`SELECT n.nspname AS name FROM pg_namespace n WHERE ${USER_NS} AND n.nspname <> 'public' AND ${notExt('pg_namespace', 'n.oid')} ORDER BY 1`)) {
    pre.push(`CREATE SCHEMA IF NOT EXISTS ${q(s.name)}`)
    objects.schemas++
  }
  for (const e of await rows<{ name: string; schema: string }>(`SELECT e.extname AS name, n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname <> 'plpgsql' ORDER BY 1`)) {
    pre.push(`CREATE EXTENSION IF NOT EXISTS ${q(e.name)} WITH SCHEMA ${q(e.schema)}`)
  }
  for (const t of await rows<{ schema: string; name: string; labels: string[] }>(
    `SELECT n.nspname AS schema, t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
       FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE ${USER_NS} AND ${notExt('pg_type', 't.oid')} GROUP BY 1, 2 ORDER BY 1, 2`
  )) {
    pre.push(`CREATE TYPE ${qn(t.schema, t.name)} AS ENUM (${t.labels.map((l) => lit(l)).join(', ')})`)
    objects.types++
  }
  // Free-standing sequences (identity sequences come with their column).
  const seqs = await rows<{ oid: number; schema: string; name: string; type: string; start: string; inc: string; min: string; max: string; cache: string; cycle: boolean; owner_table: string | null; owner_schema: string | null; owner_col: string | null }>(
    `SELECT c.oid, n.nspname AS schema, c.relname AS name, format_type(s.seqtypid, NULL) AS type, s.seqstart::text AS start, s.seqincrement::text AS inc,
            s.seqmin::text AS min, s.seqmax::text AS max, s.seqcache::text AS cache, s.seqcycle AS cycle,
            tc.relname AS owner_table, tn.nspname AS owner_schema, a.attname AS owner_col
       FROM pg_sequence s JOIN pg_class c ON c.oid = s.seqrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
       LEFT JOIN pg_class tc ON tc.oid = d.refobjid LEFT JOIN pg_namespace tn ON tn.oid = tc.relnamespace
       LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
      WHERE ${USER_NS} AND ${notExt('pg_class', 'c.oid')} AND NOT EXISTS (SELECT 1 FROM pg_depend i WHERE i.classid = 'pg_class'::regclass AND i.objid = c.oid AND i.deptype = 'i')
      ORDER BY 2, 3`
  )
  for (const s of seqs) {
    pre.push(`CREATE SEQUENCE ${qn(s.schema, s.name)} AS ${s.type} INCREMENT BY ${s.inc} MINVALUE ${s.min} MAXVALUE ${s.max} START WITH ${s.start} CACHE ${s.cache}${s.cycle ? ' CYCLE' : ''}`)
    const pos = (await rows<{ last_value: string; is_called: boolean }>(`SELECT last_value::text, is_called FROM ${qn(s.schema, s.name)}`))[0]
    if (pos) post.push(`SELECT setval(${lit(qn(s.schema, s.name))}, ${pos.last_value}, ${pos.is_called})`)
    if (s.owner_table && s.owner_schema && s.owner_col) post.push(`ALTER SEQUENCE ${qn(s.schema, s.name)} OWNED BY ${qn(s.owner_schema, s.owner_table)}.${q(s.owner_col)}`)
    objects.sequences++
  }
  // Functions and procedures (bodies are not checked while restoring, so their order does not matter).
  for (const f of await rows<{ def: string }>(
    `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE ${USER_NS} AND p.prokind IN ('f', 'p') AND ${notExt('pg_proc', 'p.oid')} ORDER BY n.nspname, p.proname, p.oid`
  )) {
    pre.push(f.def)
    objects.functions++
  }
  await writer.record({ t: 'pre', sql: pre })

  // ── Tables and their rows ──
  const tables = await rows<{ oid: number; schema: string; name: string; unlogged: boolean }>(
    `SELECT c.oid, n.nspname AS schema, c.relname AS name, c.relpersistence = 'u' AS unlogged FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ${USER_NS} AND c.relkind = 'r' AND NOT c.relispartition AND NOT EXISTS (SELECT 1 FROM pg_inherits i WHERE i.inhrelid = c.oid) AND ${notExt('pg_class', 'c.oid')}
      ORDER BY 2, 3`
  )
  const counts: Record<string, number> = {}
  for (const t of tables) {
    const cols = await rows<{ name: string; type: string; notnull: boolean; def: string | null; identity: string; generated: string; collation: string | null; seq: string | null; comment: string | null }>(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull, pg_get_expr(ad.adbin, ad.adrelid) AS def,
              a.attidentity AS identity, a.attgenerated AS generated,
              CASE WHEN a.attcollation <> 0 AND a.attcollation <> ty.typcollation THEN (SELECT quote_ident(cn.nspname) || '.' || quote_ident(co.collname) FROM pg_collation co JOIN pg_namespace cn ON cn.oid = co.collnamespace WHERE co.oid = a.attcollation) END AS collation,
              CASE WHEN a.attidentity <> '' THEN pg_get_serial_sequence(${lit(qn(t.schema, t.name))}, a.attname) END AS seq,
              col_description(a.attrelid, a.attnum) AS comment
         FROM pg_attribute a JOIN pg_type ty ON ty.oid = a.atttypid LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
        WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
      [t.oid]
    )
    const lines = cols.map((c) => {
      let l = `${q(c.name)} ${c.type}`
      if (c.collation) l += ` COLLATE ${c.collation}`
      if (c.generated === 's') l += ` GENERATED ALWAYS AS (${c.def}) STORED`
      else if (c.identity) l += ` GENERATED ${c.identity === 'a' ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY`
      else if (c.def != null) l += ` DEFAULT ${c.def}`
      if (c.notnull) l += ' NOT NULL'
      return l
    })
    const name = `${t.schema}.${t.name}`
    const ddl = `CREATE ${t.unlogged ? 'UNLOGGED ' : ''}TABLE ${qn(t.schema, t.name)} (\n  ${lines.join(',\n  ')}\n)`
    const stored = cols.filter((c) => c.generated !== 's')
    await writer.record({ t: 'table', name, schema: t.schema, table: t.name, columns: stored.map((c) => c.name), types: stored.map((c) => c.type), ddl })
    counts[name] = await dumpRows(client, writer, qn(t.schema, t.name), stored.map((c) => c.name))
    // Identity columns continue where they were.
    for (const c of cols.filter((x) => x.seq)) {
      const pos = (await rows<{ last_value: string; is_called: boolean }>(`SELECT last_value::text, is_called FROM ${c.seq}`))[0]
      if (pos) post.push(`SELECT setval(${lit(c.seq!)}, ${pos.last_value}, ${pos.is_called})`)
    }
    const tc = (await rows<{ c: string | null }>(`SELECT obj_description($1, 'pg_class') AS c`, [t.oid]))[0]?.c
    if (tc != null) post.push(`COMMENT ON TABLE ${qn(t.schema, t.name)} IS ${lit(tc)}`)
    for (const c of cols) if (c.comment != null) post.push(`COMMENT ON COLUMN ${qn(t.schema, t.name)}.${q(c.name)} IS ${lit(c.comment)}`)
  }

  // ── After the data: constraints (foreign keys last), indexes, views, triggers ──
  const tableOids = tables.map((t) => t.oid)
  for (const c of await rows<{ schema: string; table: string; name: string; def: string }>(
    `SELECT n.nspname AS schema, cl.relname AS table, co.conname AS name, pg_get_constraintdef(co.oid) AS def
       FROM pg_constraint co JOIN pg_class cl ON cl.oid = co.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE co.conrelid = ANY($1::oid[]) AND co.contype IN ('p', 'u', 'c', 'x', 'f') AND co.conislocal
      ORDER BY CASE co.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'x' THEN 2 WHEN 'c' THEN 3 ELSE 4 END, 1, 2, 3`,
    [tableOids]
  )) {
    post.push(`ALTER TABLE ${qn(c.schema, c.table)} ADD CONSTRAINT ${q(c.name)} ${c.def}`)
    objects.constraints++
  }
  for (const i of await rows<{ def: string }>(
    `SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE i.indrelid = ANY($1::oid[]) AND NOT EXISTS (SELECT 1 FROM pg_constraint co WHERE co.conindid = i.indexrelid AND co.contype IN ('p', 'u', 'x'))
      ORDER BY c.relname`,
    [tableOids]
  )) {
    post.push(i.def)
    objects.indexes++
  }
  // Views in creation order (oid): a view normally depends only on older objects; a restore retries the rest.
  for (const v of await rows<{ schema: string; name: string; kind: string; def: string }>(
    `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, pg_get_viewdef(c.oid) AS def FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ${USER_NS} AND c.relkind IN ('v', 'm') AND ${notExt('pg_class', 'c.oid')} ORDER BY c.oid`
  )) {
    post.push(`CREATE ${v.kind === 'm' ? 'MATERIALIZED ' : ''}VIEW ${qn(v.schema, v.name)} AS ${v.def.replace(/;\s*$/, '')}`)
    objects.views++
  }
  for (const i of await rows<{ def: string }>(
    `SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'm' AND ${USER_NS}`
  )) {
    post.push(i.def)
    objects.indexes++
  }
  for (const tr of await rows<{ def: string; enabled: string; schema: string; table: string; name: string }>(
    `SELECT pg_get_triggerdef(tg.oid) AS def, tg.tgenabled AS enabled, n.nspname AS schema, c.relname AS table, tg.tgname AS name
       FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT tg.tgisinternal AND ${USER_NS} ORDER BY 3, 4, 5`
  )) {
    post.push(tr.def)
    if (tr.enabled === 'D') post.push(`ALTER TABLE ${qn(tr.schema, tr.table)} DISABLE TRIGGER ${q(tr.name)}`)
    objects.triggers++
  }
  await writer.record({ t: 'post', sql: post })
  return { tables: counts, notCovered, objects }
}

/**
 * Rebuilds a database backup into an EMPTY database, in one transaction: either everything is restored
 * or nothing changes. `records` yields the backup's records in order (see readRecords).
 */
export async function restoreDatabase(
  client: pg.Client,
  readAll: (each: (rec: Record<string, unknown>, line: string) => Promise<void>) => Promise<void>,
  opts: { role?: string } = {}
): Promise<{ tables: number; rows: number }> {
  const used = Number(
    (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${USER_NS} AND c.relkind IN ('r', 'v', 'm', 'S', 'p', 'f')`)).rows[0]?.n ?? 0
  )
  if (used > 0) throw new Error('The target database is not empty; DDCC restores only into an empty database.')
  let table: { name: string; columns: string[]; types: string[] } | null = null
  let batch: string[] = []
  let tables = 0
  let total = 0
  const flush = async (): Promise<void> => {
    if (!table || !batch.length) return
    await insertRows(client, table.name, table.columns, table.types, batch)
    total += batch.length
    batch = []
  }
  await client.query('BEGIN')
  try {
    await client.query('SET LOCAL check_function_bodies = off')
    await client.query('SET LOCAL search_path = public')
    await client.query(RESTORE_SETTINGS)
    await readAll(async (rec, line) => {
      if (rec['t'] === 'pre') {
        const pre = rec['sql'] as string[]
        // Extensions need the server's administrator; everything else is created as (and owned by) the project's login.
        for (const sql of pre.filter((x) => x.startsWith('CREATE EXTENSION'))) await client.query(sql)
        if (opts.role) await client.query(`SET LOCAL ROLE ${q(opts.role)}`)
        for (const sql of pre.filter((x) => !x.startsWith('CREATE EXTENSION'))) await client.query(sql)
      }
      else if (rec['t'] === 'table') {
        await flush()
        await client.query(String(rec['ddl']))
        table = { name: qn(String(rec['schema']), String(rec['table'])), columns: rec['columns'] as string[], types: rec['types'] as string[] }
        tables++
      } else if (rec['t'] === 'row') {
        batch.push(line.startsWith(ROW_PREFIX) ? line.slice(ROW_PREFIX.length, -1) : JSON.stringify(rec['d']))
        if (batch.length >= 1000) await flush()
      } else if (rec['t'] === 'post') {
        await flush()
        table = null
        // Views that depend on later views are retried until nothing more can be created.
        let waiting = rec['sql'] as string[]
        for (let pass = 0; waiting.length; pass++) {
          const failed: Array<{ sql: string; err: Error }> = []
          for (const sql of waiting) {
            await client.query('SAVEPOINT s')
            try {
              await client.query(sql)
              await client.query('RELEASE SAVEPOINT s')
            } catch (err) {
              await client.query('ROLLBACK TO SAVEPOINT s')
              failed.push({ sql, err: err as Error })
            }
          }
          if (failed.length === waiting.length || pass > 20) throw new Error(`Could not rebuild: ${failed[0].err.message} (${failed[0].sql.slice(0, 120)})`)
          waiting = failed.map((f) => f.sql)
        }
      }
    })
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  }
  return { tables, rows: total }
}
