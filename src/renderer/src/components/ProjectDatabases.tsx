import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { formatBytes } from '../../../shared/overview'
import {
  suggestDbName,
  validateDatabase,
  type CreateDatabaseInput,
  type DatabaseErrors,
  type ProjectDatabaseRow
} from '../../../shared/project-databases'
import { callBackend } from '../lib/backend'
import Field from './Field'

/** Databases for projects: create on DDCC's server, each with its own login; test the login. */
export default function ProjectDatabases(props: { onChanged: () => void }) {
  const [rows, setRows] = useState<ProjectDatabaseRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [testing, setTesting] = useState<string | null>(null)
  const [result, setResult] = useState<{ id: string; ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('dbs:list')
    if (r.ok) setRows(r.data)
    else setError(r.error)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function test(id: string): Promise<void> {
    setTesting(id)
    const r = await callBackend('dbs:test', { id })
    setTesting(null)
    if (!r.ok) setResult({ id, ok: false, text: r.error })
    else setResult({ id, ok: r.data.ok, text: r.data.ok ? r.data.message : r.data.error })
    await load()
  }

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-4" data-testid="project-databases">
      <div className="mb-2 flex items-center">
        <h3 className="mr-auto font-semibold">Project databases</h3>
        <button className="btn-primary text-xs" onClick={() => setCreating(true)}>
          New database
        </button>
      </div>
      <p className="mb-3 text-xs text-slate-400">
        Each project gets its own database and its own login. The login can only open its own database, never DDCC's data or
        other projects. Passwords are created by DDCC, stored encrypted, and never shown. DDCC never deletes a database by itself.
      </p>
      {error && <p className="mb-2 text-sm text-red-400">{error}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-slate-400">No project databases yet.</p>}
      {rows && rows.length > 0 && (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-400 uppercase">
            <tr>
              <th className="px-2 py-1">Name</th>
              <th className="px-2 py-1">Database / login</th>
              <th className="px-2 py-1">Project</th>
              <th className="px-2 py-1">Size</th>
              <th className="px-2 py-1">Last check</th>
              <th className="px-2 py-1"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id} className="border-t border-slate-700 align-top" data-testid={`pdb-row-${d.database}`}>
                <td className="px-2 py-1.5 font-medium">{d.label}</td>
                <td className="px-2 py-1.5 font-mono text-xs">
                  {d.database}
                  <div className="text-slate-400">{d.username}</div>
                </td>
                <td className="px-2 py-1.5 text-xs">{d.projectName ?? <span className="text-slate-500">not linked yet</span>}</td>
                <td className="px-2 py-1.5">{formatBytes(d.sizeBytes)}</td>
                <td className="px-2 py-1.5 text-xs">
                  {d.lastCheckedAt === null ? (
                    <span className="text-slate-500">never</span>
                  ) : d.lastCheckOk ? (
                    <span className="text-emerald-300">✓ OK</span>
                  ) : (
                    <span className="text-red-300">✕ Problem</span>
                  )}
                  {result?.id === d.id && <div className={result.ok ? 'text-slate-300' : 'text-red-300'}>{result.text}</div>}
                </td>
                <td className="px-2 py-1.5 text-right">
                  <button className="btn-secondary text-xs" disabled={testing === d.id} onClick={() => void test(d.id)}>
                    {testing === d.id ? 'Testing…' : 'Test login'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false)
            void load()
            props.onChanged()
          }}
        />
      )}
    </div>
  )
}

function CreateDialog(props: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState<CreateDatabaseInput>({ label: '', name: '', projectId: null })
  const [nameTouched, setNameTouched] = useState(false)
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([])
  const [errors, setErrors] = useState<DatabaseErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void callBackend('projects:brief').then((r) => r.ok && setProjects(r.data))
  }, [])

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    const found = validateDatabase(form)
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length) return
    setBusy(true)
    const r = await callBackend('dbs:create', form)
    setBusy(false)
    if (!r.ok) return setFormError(r.error)
    if (!r.data.ok) {
      setErrors(r.data.fieldErrors ?? {})
      return setFormError(r.data.error)
    }
    props.onCreated()
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black/60 p-6" role="dialog" aria-modal="true">
      <form onSubmit={save} noValidate className="w-full max-w-md rounded-xl border border-slate-600 bg-slate-800 p-6" data-testid="create-database">
        <h3 className="mb-4 text-lg font-semibold">New project database</h3>
        <Field
          label="Name (for people)"
          type="text"
          autoComplete="off"
          value={form.label}
          error={errors.label}
          onChange={(v) => setForm({ ...form, label: v, name: nameTouched ? form.name : suggestDbName(v) })}
        />
        <Field
          label="Database name"
          type="text"
          autoComplete="off"
          value={form.name}
          error={errors.name}
          onChange={(v) => {
            setNameTouched(true)
            setForm({ ...form, name: v.toLowerCase() })
          }}
        />
        <p className="-mt-2 mb-3 text-xs text-slate-400">The login will be {form.name ? <span className="font-mono">{form.name}_user</span> : '<name>_user'}.</p>
        <div className="mb-4">
          <label className="mb-1 block text-sm text-slate-300">Project</label>
          <select
            className="w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm"
            value={form.projectId ?? ''}
            onChange={(e) => setForm({ ...form, projectId: e.target.value || null })}
          >
            <option value="">{projects.length ? 'Not linked yet' : 'No projects yet (import comes in Phase 4)'}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        {formError && (
          <p className="mb-3 text-sm text-red-400" role="alert">
            {formError}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create database'}
          </button>
        </div>
      </form>
    </div>
  )
}
