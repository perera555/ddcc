import { useCallback, useEffect, useState } from 'react'
import { SCAN_KINDS, SEVERITIES } from '../../../shared/security'
import type { AuditRow, CheckStatus, FindingRow, ProjectScanRow, ScanInfo, ScanKind, SecurityReport } from '../../../shared/security'
import { FindingsTable, SEV_CLS } from './FindingsTable'
import { ALERT_RULES, PROJECT_INTERVALS, WEBSITE_INTERVALS, intervalLabel, type AlertCentre, type AlertSettings } from '../../../shared/alerts'
import { REPORT_FORMATS, type ReportFormat, type ReportScope } from '../../../shared/reports'
import { TOOLS, type ToolKey, type ToolRow, type ToolsReport } from '../../../shared/tools'
import type { InstallJob } from '../../../shared/runtimes'
import { FixDialog, JobList } from './SystemPanel'
import { callBackend } from '../lib/backend'

const STATUS: Record<CheckStatus, { icon: string; word: string; cls: string }> = {
  ok: { icon: '✓', word: 'OK', cls: 'text-emerald-300' },
  warning: { icon: '!', word: 'Check', cls: 'text-amber-300' },
  problem: { icon: '✕', word: 'Problem', cls: 'text-red-300' },
  info: { icon: 'i', word: 'Later', cls: 'text-slate-400' }
}

/** Security centre: checks, active sessions, sign-in locks and the audit log. */
export default function SecurityPanel() {
  const [report, setReport] = useState<SecurityReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await callBackend('security:report')
    if (r.ok) {
      setReport(r.data)
      setError(null)
    } else setError(r.error)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (p: Promise<{ ok: true; data: { ok: boolean; error?: string } } | { ok: false; error: string }>, done: string): Promise<void> => {
    const r = await p
    setMessage(!r.ok ? r.error : r.data.ok ? done : (r.data.error ?? 'Not done.'))
    void load()
  }

  const counts = report?.checks.reduce<Record<string, number>>((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {}) ?? {}
  return (
    <section className="w-full max-w-6xl space-y-5" data-testid="security-panel">
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">Security centre</h2>
        <button className="btn-secondary text-xs" onClick={() => void load()}>
          Check again
        </button>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {message && (
        <p className="text-sm text-slate-300" role="status" data-testid="security-message">
          {message}
        </p>
      )}

      {report && (
        <>
          <p className="text-sm text-slate-400">
            Checked {new Date(report.checkedAt).toLocaleTimeString()}: {counts['ok'] ?? 0} OK, {counts['warning'] ?? 0} to check, {counts['problem'] ?? 0}{' '}
            problem(s), {counts['info'] ?? 0} coming later.
          </p>
          <div className="grid gap-3 md:grid-cols-2" data-testid="security-checks">
            {report.checks.map((c) => (
              <div key={c.key} className="rounded-lg border border-slate-700 bg-slate-800/60 p-3" data-testid={`sec-check-${c.key}`}>
                <div className="flex items-baseline gap-2 text-sm">
                  <span className={`w-16 shrink-0 font-medium ${STATUS[c.status].cls}`}>
                    {STATUS[c.status].icon} {STATUS[c.status].word}
                  </span>
                  <span className="font-medium">{c.label}</span>
                </div>
                <p className="mt-1 pl-18 text-xs text-slate-400">{c.detail}</p>
              </div>
            ))}
          </div>

          <div>
            <h3 className="mb-2 font-semibold">Active sessions ({report.sessions.length})</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-700">
              <table className="w-full text-left text-sm" data-testid="security-sessions">
                <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
                  <tr>
                    <th className="px-3 py-2">Person</th>
                    <th className="px-3 py-2">Role</th>
                    <th className="px-3 py-2">Signed in</th>
                    <th className="px-3 py-2">Ends</th>
                    <th className="px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {report.sessions.map((s) => (
                    <tr key={s.id} className="border-t border-slate-700" data-testid={`session-${s.username}`}>
                      <td className="px-3 py-2">
                        {s.userName} <span className="text-xs text-slate-400">({s.username})</span>
                        {s.current && <span className="ml-2 text-xs text-sky-300">this window</span>}
                      </td>
                      <td className="px-3 py-2 text-slate-300">{s.role === 'OWNER' ? 'Owner' : s.role === 'ADMIN' ? 'Administrator' : 'User'}</td>
                      <td className="px-3 py-2 text-slate-300">{new Date(s.createdAt).toLocaleString()}</td>
                      <td className="px-3 py-2 text-slate-300">{new Date(s.expiresAt).toLocaleString()}</td>
                      <td className="px-3 py-2 text-right">
                        {s.canEnd && (
                          <button className="btn-secondary text-xs" onClick={() => void act(callBackend('security:endSession', { sessionId: s.id }), `${s.userName} was signed out.`)}>
                            End session
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {report.locked.length > 0 && (
            <div data-testid="security-locked">
              <h3 className="mb-2 font-semibold">Locked sign-in names</h3>
              {report.locked.map((l) => (
                <div key={l.login} className="mb-1 flex items-center gap-3 text-sm">
                  <span className="text-amber-300">! {l.login}</span>
                  <span className="text-xs text-slate-400">{l.minutesLeft} min left</span>
                  <button className="btn-secondary text-xs" onClick={() => void act(callBackend('security:unlock', { login: l.login }), `${l.login} can sign in again.`)}>
                    Unlock now
                  </button>
                </div>
              ))}
            </div>
          )}

          <ToolsSection />

          <AlertsSection />

          <ReportsSection />

          <ProjectScans onScanned={() => void load()} />

          <AuditLog />
        </>
      )}
    </section>
  )
}

const TOOL_STATUS: Record<ToolRow['status'], { text: string; cls: string }> = {
  verified: { text: '✓ Verified – in use', cls: 'text-emerald-300' },
  found: { text: 'Installed – not verified yet', cls: 'text-amber-300' },
  changed: { text: '! Changed since verified', cls: 'text-amber-300' },
  failed: { text: '✕ Verification failed', cls: 'text-red-400' },
  missing: { text: 'Not installed', cls: 'text-slate-400' }
}

/** Optional open-source tools: found, verified with a real test, then used by the checks. */
function ToolsSection() {
  const [report, setReport] = useState<ToolsReport | null>(null)
  const [busy, setBusy] = useState<ToolKey | null>(null)
  const [msg, setMsg] = useState<{ key: ToolKey; text: string; error?: boolean } | null>(null)
  const [fix, setFix] = useState<ToolKey | null>(null)
  const [jobs, setJobs] = useState<InstallJob[]>([])
  const [pathEdit, setPathEdit] = useState<{ key: ToolKey; value: string } | null>(null)
  const load = useCallback(async () => {
    const [r, j] = await Promise.all([callBackend('tools:list'), callBackend('runtimes:jobs')])
    if (r.ok) setReport(r.data)
    if (j.ok) setJobs(j.data.filter((x) => TOOLS.some((t) => t.key === x.key)))
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (!jobs.some((j) => j.state === 'running')) return
    const t = setInterval(() => void load(), 3000)
    return () => clearInterval(t)
  }, [jobs, load])

  const verify = async (key: ToolKey): Promise<void> => {
    setBusy(key)
    setMsg({ key, text: key === 'zap' ? 'Verifying… ZAP takes 1–3 minutes.' : key === 'trivy' ? 'Verifying… the first run downloads Trivy\'s rules (a minute or two).' : 'Verifying…' })
    const r = await callBackend('tools:verify', { key })
    setBusy(null)
    setMsg(!r.ok ? { key, text: r.error, error: true } : r.data.ok ? { key, text: `Verified: ${r.data.detail}` } : { key, text: r.data.error, error: true })
    void load()
  }
  const set = async (key: ToolKey, patch: { enabled?: boolean; path?: string | null }): Promise<void> => {
    const r = await callBackend('tools:set', { key, ...patch })
    if (!r.ok || !r.data.ok) setMsg({ key, text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
    else setPathEdit(null)
    void load()
  }
  if (!report) return null
  return (
    <div data-testid="tools-section">
      <h3 className="mb-1 font-semibold">Tools</h3>
      <p className="mb-2 text-xs text-slate-400">
        Free, open-source tools that make the checks stronger. DDCC finds them on this computer and runs each one on a small test of its own before using it; a tool
        that changes must be verified again. They only read project files, or visit your own website like a visitor (ZAP baseline, no attacks). Installing goes
        through winget only after you confirm.
      </p>
      {jobs.length > 0 && (
        <div className="mb-2">
          <JobList jobs={jobs} />
        </div>
      )}
      <div className="grid gap-2 md:grid-cols-2">
        {report.tools.map((t) => (
          <div key={t.key} className="rounded-lg border border-slate-700 bg-slate-800/60 p-3 text-sm" data-testid={`tool-${t.key}`}>
            <div className="flex items-center gap-2">
              <b>{t.label}</b>
              {t.version && <span className="text-xs text-slate-400">{t.version}</span>}
              <span className={`ml-auto text-xs ${TOOL_STATUS[t.status].cls}`} data-testid="tool-status">
                {TOOL_STATUS[t.status].text}
                {t.status === 'verified' && !t.enabled && ' (switched off)'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-300">{t.purpose}</p>
            <p className="text-xs text-slate-400">
              Used for: {t.usedFor} · Licence {t.licence}
            </p>
            {t.needs && <p className="text-xs text-slate-400">Needs: {t.needs}</p>}
            {t.path && <p className="truncate text-xs text-slate-500" title={t.path}>{t.path}</p>}
            {t.lastError && <p className="mt-1 text-xs text-red-300">{t.lastError}</p>}
            {t.notes.map((n) => (
              <p key={n} className="text-xs text-amber-300/90">
                {n}
              </p>
            ))}
            {msg?.key === t.key && <p className={`mt-1 text-xs ${msg.error ? 'text-red-400' : 'text-emerald-300'}`} data-testid="tool-message">{msg.text}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {t.status !== 'missing' && (
                <button className="btn-primary text-xs" disabled={busy !== null} onClick={() => void verify(t.key)} data-testid="tool-verify">
                  {busy === t.key ? 'Verifying…' : t.status === 'verified' ? 'Verify again' : 'Verify'}
                </button>
              )}
              {(t.status === 'missing' || t.status === 'failed') && (
                <button className="btn-secondary text-xs" onClick={() => setFix(t.key)} data-testid="tool-install">
                  {t.status === 'missing' ? 'Install…' : 'How to fix'}
                </button>
              )}
              <button className="btn-secondary text-xs" onClick={() => setPathEdit({ key: t.key, value: t.customPath ?? '' })}>
                Set location
              </button>
              {t.status === 'verified' && (
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={t.enabled} onChange={(e) => void set(t.key, { enabled: e.target.checked })} data-testid="tool-enabled" /> Use it
                </label>
              )}
            </div>
            {pathEdit?.key === t.key && (
              <div className="mt-2 flex gap-2">
                <input
                  className="flex-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs"
                  placeholder={t.key === 'zap' ? 'C:\\Program Files\\ZAP\\Zed Attack Proxy' : `C:\\Tools\\${t.key === 'clamav' ? 'clamscan' : t.key}.exe`}
                  value={pathEdit.value}
                  onChange={(e) => setPathEdit({ key: t.key, value: e.target.value })}
                />
                <button className="btn-primary text-xs" onClick={() => void set(t.key, { path: pathEdit.value.trim() || null })}>
                  Save
                </button>
                <button className="btn-secondary text-xs" onClick={() => setPathEdit(null)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-2 space-y-1">
        {report.serverSide.map((x) => (
          <p key={x.label} className="text-xs text-slate-400">
            <b className="text-slate-300">{x.label}:</b> {x.detail}
          </p>
        ))}
      </div>
      {fix && (
        <FixDialog
          runtimeKey={fix}
          installRunning={jobs.some((j) => j.state === 'running')}
          onClose={() => setFix(null)}
          onStarted={(job) => {
            setFix(null)
            setJobs([job, ...jobs])
          }}
        />
      )}
    </div>
  )
}

/** Save the latest results as a PDF, HTML or CSV report. */
function ReportsSection() {
  const [targets, setTargets] = useState<Array<{ value: string; label: string }>>([])
  const [target, setTarget] = useState('all')
  const [busy, setBusy] = useState<ReportFormat | null>(null)
  const [done, setDone] = useState<{ text: string; path?: string; error?: boolean } | null>(null)
  useEffect(() => {
    void (async () => {
      const [w, p] = await Promise.all([callBackend('websites:list', { archived: false }), callBackend('security:projectScans')])
      setTargets([
        ...(w.ok ? w.data.map((s) => ({ value: `website:${s.id}`, label: `Website: ${s.name}` })) : []),
        ...(p.ok ? p.data.map((x) => ({ value: `project:${x.projectId}`, label: `Project: ${x.projectName}` })) : [])
      ])
    })()
  }, [])
  const save = async (format: ReportFormat): Promise<void> => {
    setBusy(format)
    setDone(null)
    const [scope, id] = target === 'all' ? ['all', undefined] : (target.split(':') as [ReportScope, string])
    const r = await callBackend('reports:export', { scope: scope as ReportScope, id, format })
    setBusy(null)
    if (!r.ok) setDone({ text: r.error, error: true })
    else if (!r.data.ok) setDone(r.data.cancelled ? null : { text: r.data.error, error: true })
    else setDone({ text: `Saved ${r.data.path} (${r.data.findings} finding(s), ${Math.max(1, Math.round(r.data.bytes / 1024))} KB).`, path: r.data.path })
  }
  return (
    <div data-testid="reports-section">
      <h3 className="mb-1 font-semibold">Reports</h3>
      <p className="mb-2 text-xs text-slate-400">
        The latest saved results of website checks and project scans, with what to do for each finding. Secret values are never included (masked hints only).
        You choose where the file is saved.
      </p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="report-target">
          <option value="all">All websites and projects</option>
          {targets.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        {REPORT_FORMATS.map((f) => (
          <button key={f.key} className="btn-secondary text-sm" title={f.detail} disabled={busy !== null} onClick={() => void save(f.key)} data-testid={`report-save-${f.key}`}>
            {busy === f.key ? 'Saving…' : `Save ${f.label}`}
          </button>
        ))}
      </div>
      {done && (
        <p className={`mt-2 text-sm ${done.error ? 'text-red-400' : 'text-emerald-300'}`} data-testid="report-result">
          {done.text}
          {done.path && (
            <button className="btn-secondary ml-2 text-xs" onClick={() => void callBackend('reports:show', { path: done.path! })}>
              Show in folder
            </button>
          )}
        </p>
      )}
    </div>
  )
}

const LEVEL_CLS: Record<string, string> = { ERROR: 'text-red-400', WARNING: 'text-amber-300', INFO: 'text-sky-300' }

/** Alerts (stored as administrator notifications) and the automatic check schedule. */
function AlertsSection() {
  const [c, setC] = useState<AlertCentre | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await callBackend('alerts:centre')
    if (r.ok) setC(r.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  if (!c) return null

  const save = async (patch: Partial<AlertSettings>): Promise<void> => {
    const r = await callBackend('alerts:saveSettings', patch)
    setMsg(!r.ok ? r.error : r.data.ok ? 'Saved.' : r.data.error)
    void load()
  }
  const markRead = async (ids?: string[]): Promise<void> => {
    await callBackend('alerts:markRead', ids ? { ids } : {})
    void load()
  }
  const s = c.settings
  return (
    <div data-testid="alerts-section">
      <h3 className="mb-1 font-semibold">
        Alerts &amp; schedules {c.unread > 0 && <span className="ml-1 rounded bg-amber-500/20 px-2 text-xs text-amber-300">{c.unread} unread</span>}
      </h3>
      <p className="mb-2 text-xs text-slate-400">
        Automatic checks only read (the same checks as the buttons); nothing on your sites or projects is changed. Alerts appear here, in the Overview
        notifications and, if you allow it, as Windows pop-ups while DDCC is open. Email or SMS alerts would need an outside service and are not built.
      </p>
      <div className="mb-3 grid gap-3 rounded-lg border border-slate-700 bg-slate-800/60 p-3 text-sm md:grid-cols-2">
        <label className="flex items-center gap-2">
          <span className="w-40">Check websites</span>
          <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm" value={s.websiteInterval} onChange={(e) => void save({ websiteInterval: Number(e.target.value) as AlertSettings['websiteInterval'] })} data-testid="alerts-website-interval">
            {WEBSITE_INTERVALS.map((m) => (
              <option key={m} value={m}>
                {intervalLabel(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="w-40">Scan projects</span>
          <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm" value={s.projectInterval} onChange={(e) => void save({ projectInterval: Number(e.target.value) as AlertSettings['projectInterval'] })} data-testid="alerts-project-interval">
            {PROJECT_INTERVALS.map((m) => (
              <option key={m} value={m}>
                {intervalLabel(m)}
              </option>
            ))}
          </select>
        </label>
        {ALERT_RULES.map((r) => (
          <label key={r.key} className="flex items-start gap-2" title={r.detail}>
            <input type="checkbox" checked={s.rules[r.key]} onChange={(e) => void save({ rules: { ...s.rules, [r.key]: e.target.checked } })} data-testid={`alerts-rule-${r.key}`} />
            <span>
              {r.label}
              <span className="block text-xs text-slate-400">{r.detail}</span>
            </span>
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={s.desktop} onChange={(e) => void save({ desktop: e.target.checked })} data-testid="alerts-desktop" />
          Windows pop-ups for warnings and errors
        </label>
        <p className="text-xs text-slate-400 md:col-span-2">
          {c.scheduler.running
            ? 'Automatic checks are running now…'
            : c.scheduler.lastRunAt
              ? `Last automatic run ${new Date(c.scheduler.lastRunAt).toLocaleString()}.`
              : s.websiteInterval || s.projectInterval
                ? 'The first automatic run starts within a minute.'
                : 'Automatic checks are off.'}
          {c.scheduler.lastError && <span className="ml-1 text-red-400">Last error: {c.scheduler.lastError}</span>}
          {msg && <span className="ml-2 text-emerald-300">{msg}</span>}
        </p>
      </div>
      {c.alerts.length === 0 ? (
        <p className="text-sm text-slate-400">No alerts yet.</p>
      ) : (
        <div className="max-h-72 space-y-1 overflow-auto" data-testid="alerts-list">
          {c.unread > 0 && (
            <button className="btn-secondary mb-1 text-xs" onClick={() => void markRead()} data-testid="alerts-read-all">
              Mark all as read
            </button>
          )}
          {c.alerts.map((a) => (
            <div key={a.id} className={`flex items-start gap-2 rounded border border-slate-700 px-2 py-1 text-sm ${a.read ? 'opacity-60' : ''}`}>
              <span className={`w-16 shrink-0 text-xs font-semibold ${LEVEL_CLS[a.level]}`}>{a.level}</span>
              <span className="mr-auto">
                <b>{a.title}</b>
                <span className="block text-xs text-slate-400">{a.message}</span>
              </span>
              <span className="shrink-0 text-xs text-slate-500">{new Date(a.createdAt).toLocaleString()}</span>
              {!a.read && (
                <button className="btn-secondary shrink-0 text-xs" onClick={() => void markRead([a.id])}>
                  Read
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Per-project scans (secrets, packages): read-only, secret values always masked. */
function ProjectScans({ onScanned }: { onScanned: () => void }) {
  const [rows, setRows] = useState<ProjectScanRow[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<{ key: string; findings: FindingRow[] } | null>(null)

  const [ready, setReady] = useState<Partial<Record<ToolKey, boolean>>>({})
  const load = useCallback(async () => {
    const [r, t] = await Promise.all([callBackend('security:projectScans'), callBackend('tools:list')])
    if (r.ok) setRows(r.data)
    if (t.ok) setReady(Object.fromEntries(t.data.tools.map((x) => [x.key, x.status === 'verified' && x.enabled])))
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const scan = async (projectId: string, kind: ScanKind): Promise<void> => {
    const key = `${projectId}|${kind}`
    setBusy(key)
    setError(null)
    const r =
      kind === 'config' || kind === 'malware'
        ? await callBackend('security:scanTool', { projectId, kind })
        : kind === 'integrity'
          ? await callBackend('security:scanIntegrity', { projectId })
          : kind === 'backups'
            ? await callBackend('security:scanBackups', { projectId })
            : await callBackend(kind === 'secrets' ? 'security:scanSecrets' : 'security:scanPackages', { projectId })
    setBusy(null)
    if (!r.ok) setError(r.error)
    else if (!r.data.ok) setError(r.data.error)
    else setOpen({ key, findings: r.data.findings })
    void load()
    onScanned()
  }

  const [backupEdit, setBackupEdit] = useState<{ projectId: string; folder: string; hours: number } | null>(null)
  const accept = async (projectId: string): Promise<void> => {
    const r = await callBackend('security:acceptBaseline', { projectId })
    setError(!r.ok ? r.error : r.data.ok ? null : r.data.error)
    if (r.ok && r.data.ok) setOpen(null)
    void load()
  }
  const saveBackup = async (stop = false): Promise<void> => {
    if (!backupEdit) return
    const r = await callBackend('security:backupLocation', { projectId: backupEdit.projectId, folder: stop ? null : backupEdit.folder, maxAgeHours: backupEdit.hours })
    if (!r.ok) setError(r.error)
    else if (!r.data.ok) setError(r.data.error)
    else {
      setError(null)
      setBackupEdit(null)
    }
    void load()
  }

  const show = async (projectId: string, kind: ScanKind, info: ScanInfo): Promise<void> => {
    const key = `${projectId}|${kind}`
    if (open?.key === key) return setOpen(null)
    const r = await callBackend('security:findings', { scanId: info.id })
    if (r.ok) setOpen({ key, findings: r.data })
  }

  return (
    <div data-testid="project-scans">
      <h3 className="mb-1 font-semibold">Project checks</h3>
      <p className="mb-2 text-xs text-slate-400">
        <b>Secrets in files</b>: passwords, API keys and private keys written into project files, and whether .env files are kept out of Git. Offline; .env
        files are never opened; values always masked. <b>Package vulnerabilities</b>: the exact package versions in the lock files are checked against the free
        OSV.dev database (online; only package names and versions are sent). <b>File integrity</b>: fingerprints of every file (except .env files, never opened) compared with the known-good state you accepted, to spot unexpected changes such as injected code. <b>Backups</b>: is there a recent backup, can it be read to the end, did older backups change. All checks only read; nothing in the project or the backup folder is changed, moved, deleted or run.
      </p>
      {error && (
        <p className="mb-2 text-sm text-red-400" data-testid="scan-error">
          {error}
        </p>
      )}
      {rows.length === 0 && <p className="text-sm text-slate-400">No projects yet. Add one in Projects first.</p>}
      <div className="space-y-2">
        {rows.map((p) => (
          <div key={p.projectId} className="rounded-lg border border-slate-700 bg-slate-800/60 p-3" data-testid={`scan-project-${p.projectId}`}>
            <div className="mb-1 flex items-center gap-2 text-sm">
              <span className="font-medium">{p.projectName}</span>
              {!p.folderFound && <span className="text-xs text-amber-300">folder not found</span>}
            </div>
            {SCAN_KINDS.map(({ key: kind, label, button, tool }) => {
              const info = p.last[kind]
              const toolReady = (!tool || ready[tool]) && (kind !== 'backups' || !!p.backup)
              const s = info?.summary
              const total = s ? Object.values(s.counts).reduce((a, b) => a + b, 0) : 0
              const k = `${p.projectId}|${kind}`
              return (
                <div key={kind} className="border-t border-slate-700/60 py-1.5" data-testid={`scan-${kind}`}>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="w-44 shrink-0 text-slate-300">{label}</span>
                    <span className="mr-auto text-xs text-slate-400">
                      {info
                        ? `Last ${new Date(info.at).toLocaleString()} · ${
                            kind === 'packages'
                              ? `${s?.packages ?? 0} packages in ${s?.filesChecked ?? 0} lock file(s)`
                              : kind === 'malware'
                                ? 'folder scanned'
                                : kind === 'config'
                                  ? `${s?.filesChecked ?? 0} config file(s)`
                                  : kind === 'integrity' && s?.integrity
                                    ? `${s.filesChecked} files; ${s.integrity.created ? 'baseline recorded' : `${s.integrity.added} added, ${s.integrity.modified} changed, ${s.integrity.removed} removed since ${new Date(s.integrity.baselineAt).toLocaleDateString()}`}`
                                    : kind === 'backups'
                                      ? `${s?.filesChecked ?? 0} backup file(s)`
                                      : `${s?.filesChecked ?? 0} files`
                          }${s?.tools?.length ? ` · with ${s.tools.join(', ')}` : ''}`
                        : kind === 'backups' && !p.backup
                          ? 'Choose the folder where this project\'s backups are saved'
                          : kind === 'integrity' && !p.baseline
                            ? 'The first check records the current files as known-good'
                            : toolReady
                              ? 'Never checked'
                              : `Needs ${TOOLS.find((t) => t.key === tool)?.label} – install and verify it under Tools above`}
                    </span>
                    {s &&
                      SEVERITIES.filter((x) => s.counts[x.key] > 0).map((x) => (
                        <span key={x.key} className={`rounded border px-1.5 py-0.5 text-[11px] ${SEV_CLS[x.key]}`}>
                          {s.counts[x.key]} {x.label}
                        </span>
                      ))}
                    {s && total === 0 && <span className="text-xs text-emerald-300">✓ nothing found</span>}
                    {info && total > 0 && (
                      <button className="btn-secondary text-xs" onClick={() => void show(p.projectId, kind, info)} data-testid="scan-show">
                        {open?.key === k ? 'Hide' : 'Show findings'}
                      </button>
                    )}
                    {kind === 'integrity' && p.baseline && info && total > 0 && (
                      <button className="btn-secondary text-xs" disabled={busy !== null} onClick={() => void accept(p.projectId)} data-testid="integrity-accept" title="Approve all current files as the new known-good state">
                        Accept current files
                      </button>
                    )}
                    {kind === 'backups' && (
                      <button className="btn-secondary text-xs" onClick={() => setBackupEdit({ projectId: p.projectId, folder: p.backup?.folder ?? '', hours: p.backup?.maxAgeHours ?? 24 })} data-testid="backup-set">
                        {p.backup ? 'Change folder' : 'Set backup folder'}
                      </button>
                    )}
                    <button className="btn-primary text-xs" disabled={busy !== null || (!p.folderFound && kind !== 'backups') || !toolReady} onClick={() => void scan(p.projectId, kind)} data-testid="scan-run">
                      {busy === k ? 'Checking…' : info ? `${button} again` : button}
                    </button>
                  </div>
                  {s && (s.newCount > 0 || s.resolvedCount > 0) && (
                    <p className="mt-1 text-xs text-slate-400">
                      Since the check before: {s.newCount} new, {s.resolvedCount} fixed.
                    </p>
                  )}
                  {kind === 'backups' && p.backup && (
                    <p className="mt-1 text-xs text-slate-400">
                      Folder {p.backup.folder} · newest backup expected every {p.backup.maxAgeHours < 168 ? `${p.backup.maxAgeHours} hours` : `${p.backup.maxAgeHours / 24} days`}
                    </p>
                  )}
                  {backupEdit?.projectId === p.projectId && kind === 'backups' && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs" data-testid="backup-edit">
                      <input className="min-w-64 flex-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-1" placeholder="D:\Backups\my-project" value={backupEdit.folder} onChange={(e) => setBackupEdit({ ...backupEdit, folder: e.target.value })} />
                      <button className="btn-secondary text-xs" onClick={() => void callBackend('projects:pickFolder').then((r) => r.ok && r.data && setBackupEdit({ ...backupEdit, folder: r.data }))}>
                        Browse…
                      </button>
                      <select className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1" value={backupEdit.hours} onChange={(e) => setBackupEdit({ ...backupEdit, hours: Number(e.target.value) })}>
                        {[6, 12, 24, 48, 168, 720].map((h) => (
                          <option key={h} value={h}>
                            New backup at least every {h < 168 ? `${h} hours` : h === 168 ? 'week' : '30 days'}
                          </option>
                        ))}
                      </select>
                      <button className="btn-primary text-xs" onClick={() => void saveBackup()} data-testid="backup-save">
                        Save
                      </button>
                      {p.backup && (
                        <button className="btn-secondary text-xs" onClick={() => void saveBackup(true)}>
                          Stop checking
                        </button>
                      )}
                      <button className="btn-secondary text-xs" onClick={() => setBackupEdit(null)}>
                        Cancel
                      </button>
                    </div>
                  )}
                  {s?.truncated && <p className="mt-1 text-xs text-amber-300">The scan stopped at its file or time limit, so some files were not checked.</p>}
                  {s?.notes?.map((n) => (
                    <p key={n} className="mt-1 text-xs text-amber-300/90" data-testid="scan-note">
                      ! {n}
                    </p>
                  ))}
                  {open?.key === k && <FindingsTable findings={open.findings} />}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

function AuditLog() {
  const [rows, setRows] = useState<AuditRow[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async (before?: string) => {
    const r = await callBackend('security:audit', { search, from, before })
    if (!r.ok) return
    setRows((old) => (before ? [...old, ...r.data.rows] : r.data.rows))
    setNext(r.data.nextCursor)
  }, [search, from])

  useEffect(() => {
    const t = setTimeout(() => void load(), 250)
    return () => clearTimeout(t)
  }, [load])

  return (
    <div data-testid="audit-log">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">Audit log</h3>
        <input
          className="w-64 rounded-md border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm"
          placeholder="Search action or person"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-testid="audit-search"
        />
        <label className="text-xs text-slate-400">
          From{' '}
          <input type="date" className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-700">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-800 text-xs text-slate-400 uppercase">
            <tr>
              <th className="px-3 py-2">When</th>
              <th className="px-3 py-2">Who</th>
              <th className="px-3 py-2">What</th>
              <th className="px-3 py-2">Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-700 align-top" data-testid="audit-row">
                <td className="px-3 py-1.5 whitespace-nowrap text-slate-300">{new Date(r.at).toLocaleString()}</td>
                <td className="px-3 py-1.5 text-slate-300">{r.actorName ?? '—'}</td>
                <td className="px-3 py-1.5">{r.label}</td>
                <td className="px-3 py-1.5 text-xs text-slate-400">
                  {r.details ? (
                    <button className="underline" onClick={() => setOpen(open === r.id ? null : r.id)}>
                      {open === r.id ? 'hide' : 'show'}
                    </button>
                  ) : (
                    '—'
                  )}
                  {open === r.id && <pre className="mt-1 max-w-xl whitespace-pre-wrap">{JSON.stringify(r.details, null, 2)}</pre>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-3 text-slate-400">
                  Nothing found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {next && (
        <button className="btn-secondary mt-2 text-xs" onClick={() => void load(next)} data-testid="audit-more">
          Show older
        </button>
      )}
    </div>
  )
}
