import { useCallback, useEffect, useRef, useState } from 'react'
import { formatBytes } from '../../../shared/overview'
import { RESOURCE_LIMIT_RANGES, STORAGE_KIND_LABELS, type ResourceLimits, type ResourcePoint, type ResourcesView, type StorageKind, type StorageScanState } from '../../../shared/resources'
import { callBackend } from '../lib/backend'

/** Phase 11 step 1: CPU, memory, disks, network, databases and programs on this computer (read-only). */

// Checked for colour-blind separation and contrast on the dark card surface (#1e293b).
const BLUE = '#0ea5e9'
const AMBER = '#d97706'

const rate = (n: number | null): string => (n === null ? '–' : `${formatBytes(n)}/s`)
const time = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

interface Series {
  name: string
  color: string
  value: (p: ResourcePoint) => number | null
  format: (n: number | null) => string
}

/** A small line chart: one y-scale, recessive grid, 2px lines, crosshair and tooltip on hover. */
function LineChart(props: { points: ResourcePoint[]; series: Series[]; max?: number; label: string; testid: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<SVGSVGElement | null>(null)
  const W = 600
  const H = 120
  const pad = { l: 4, r: 4, t: 8, b: 4 }
  const pts = props.points
  const values = pts.flatMap((p) => props.series.map((s) => s.value(p))).filter((v): v is number => v !== null)
  const max = props.max ?? Math.max(1, ...values) * 1.15
  const x = (i: number): number => pad.l + (pts.length <= 1 ? 0 : (i / (pts.length - 1)) * (W - pad.l - pad.r))
  const y = (v: number): number => pad.t + (1 - v / max) * (H - pad.t - pad.b)
  const path = (s: Series): string => {
    let d = ''
    let pen = false
    pts.forEach((p, i) => {
      const v = s.value(p)
      if (v === null) {
        pen = false
        return
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
      pen = true
    })
    return d
  }
  const onMove = (e: React.MouseEvent<SVGSVGElement>): void => {
    const r = box.current?.getBoundingClientRect()
    if (!r || pts.length < 2) return
    const rel = ((e.clientX - r.left) / r.width) * W
    setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((rel - pad.l) / (W - pad.l - pad.r)) * (pts.length - 1)))))
  }
  const hp = hover !== null ? pts[hover] : null
  return (
    <div className="relative" data-testid={props.testid}>
      <svg
        ref={box}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-28 w-full"
        role="img"
        aria-label={`${props.label}, last ${pts.length} readings`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {[0.5, 1].map((f) => (
          <line key={f} x1={0} x2={W} y1={y(max * f)} y2={y(max * f)} stroke="rgb(148 163 184 / 0.15)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="rgb(148 163 184 / 0.3)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {props.series.map((s) => (
          <path key={s.name} d={path(s)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="rgb(226 232 240 / 0.4)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      </svg>
      {hp && (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-md border border-slate-600 bg-slate-900/95 px-2 py-1 text-[11px] whitespace-nowrap text-slate-200 shadow-lg"
          style={{ left: `${(x(hover!) / W) * 100}%`, transform: `translateX(${hover! > pts.length / 2 ? '-105%' : '5%'})` }}
        >
          <div className="text-slate-400">{time(hp.at)}</div>
          {props.series.map((s) => (
            <div key={s.name} className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
              {s.name}: <span className="font-mono">{s.format(s.value(hp))}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
        <span>{pts[0] ? time(pts[0].at) : ''}</span>
        <span>top line: {props.series[0]!.format(max)}</span>
        <span>{pts.at(-1) ? time(pts.at(-1)!.at) : ''}</span>
      </div>
    </div>
  )
}

/** A bar; neutral = a share (always blue), otherwise a fill level (amber from 75%, red from warnAt). */
function Meter(props: { used: number; total: number; warnAt?: number; neutral?: boolean }) {
  const f = props.total ? props.used / props.total : 0
  const cls = props.neutral ? 'bg-sky-500' : f >= (props.warnAt ?? 0.9) ? 'bg-red-500' : f >= 0.75 ? 'bg-amber-500' : 'bg-sky-500'
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900 shadow-inner">
      <div className={`h-full rounded-full ${cls}`} style={{ width: `${Math.min(100, f * 100).toFixed(1)}%` }} />
    </div>
  )
}

export default function ResourcesPanel() {
  const [v, setV] = useState<ResourcesView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await callBackend('resources:view')
    if (!r.ok) setError(r.error)
    else {
      setError(null)
      setV(r.data)
    }
  }, [])
  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 10000)
    return () => clearInterval(t)
  }, [load])

  const card = 'rounded-lg border border-slate-700 bg-slate-800/60 p-4'
  const memPct = v ? Math.round((v.now.memoryUsed / v.memoryTotal) * 1000) / 10 : null
  const dataDrive = v?.drives.find((d) => d.ddccData)
  return (
    <section className="w-full max-w-6xl space-y-4" data-testid="resources-panel">
      <div>
        <h2 className="text-lg font-semibold">Resources</h2>
        <p className="text-xs text-slate-400">This computer, read every 10 seconds while DDCC runs (the last 30 minutes are kept in memory only). Nothing here changes anything.</p>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={card} data-testid="res-cpu">
          <div className="text-xs text-slate-400">CPU ({v?.processors ?? '…'} processors)</div>
          <div className="text-2xl font-semibold">{v?.now.cpu !== null && v?.now.cpu !== undefined ? `${v.now.cpu}%` : '…'}</div>
        </div>
        <div className={card} data-testid="res-memory">
          <div className="text-xs text-slate-400">Memory in use</div>
          <div className="text-2xl font-semibold">{memPct !== null ? `${memPct}%` : '…'}</div>
          {v && <div className="text-xs text-slate-400">{formatBytes(v.now.memoryUsed)} of {formatBytes(v.memoryTotal)}</div>}
        </div>
        <div className={card} data-testid="res-network">
          <div className="text-xs text-slate-400">Network</div>
          <div className="text-sm font-semibold">
            <span style={{ color: BLUE }}>↓</span> {rate(v?.now.netIn ?? null)} <span className="ml-2" style={{ color: AMBER }}>↑</span> {rate(v?.now.netOut ?? null)}
          </div>
          <div className="text-xs text-slate-400">received / sent, all adapters</div>
        </div>
        <div className={card} data-testid="res-disk">
          <div className="text-xs text-slate-400">Free on the DDCC data drive{dataDrive ? ` (${dataDrive.drive})` : ''}</div>
          <div className="text-2xl font-semibold">{dataDrive ? formatBytes(dataDrive.free) : '…'}</div>
          {dataDrive && <Meter used={dataDrive.total - dataDrive.free} total={dataDrive.total} />}
        </div>
      </div>

      {v && v.history.length > 1 && (
        <div className="grid gap-3 lg:grid-cols-3">
          <div className={card}>
            <div className="mb-1 text-xs text-slate-400">CPU, % of all processors</div>
            <LineChart points={v.history} max={100} label="CPU use" testid="chart-cpu" series={[{ name: 'CPU', color: BLUE, value: (p) => p.cpu, format: (n) => (n === null ? '–' : `${Math.round(n)}%`) }]} />
          </div>
          <div className={card}>
            <div className="mb-1 text-xs text-slate-400">Memory in use</div>
            <LineChart
              points={v.history}
              max={v.memoryTotal}
              label="Memory use"
              testid="chart-memory"
              series={[{ name: 'Memory', color: BLUE, value: (p) => p.memoryUsed, format: (n) => (n === null ? '–' : formatBytes(n)) }]}
            />
          </div>
          <div className={card}>
            <div className="mb-1 flex items-center gap-3 text-xs text-slate-400">
              Network
              <span className="flex items-center gap-1">
                <span className="inline-block h-0.5 w-3" style={{ background: BLUE }} /> received
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-0.5 w-3" style={{ background: AMBER }} /> sent
              </span>
            </div>
            <LineChart
              points={v.history}
              label="Network received and sent"
              testid="chart-network"
              series={[
                { name: 'Received', color: BLUE, value: (p) => p.netIn, format: rate },
                { name: 'Sent', color: AMBER, value: (p) => p.netOut, format: rate }
              ]}
            />
          </div>
        </div>
      )}
      {v && v.history.length <= 1 && <p className="text-xs text-slate-500">The history charts appear after the next reading (10 seconds).</p>}

      <div className="grid gap-3 lg:grid-cols-2">
        <div className={card} data-testid="res-drives">
          <h3 className="mb-2 text-sm font-semibold">Drives</h3>
          <div className="space-y-2">
            {v?.drives.map((d) => (
              <div key={d.drive} className="text-xs" data-testid={`res-drive-${d.drive[0]}`}>
                <div className="mb-0.5 flex justify-between">
                  <span>
                    <span className="font-medium text-slate-200">{d.drive}</span>
                    {d.ddccData && <span className="ml-2 text-slate-400">DDCC data</span>}
                    {v.watchedDrives.includes(d.drive) && <span className="ml-2 text-sky-300" title="Low-space alerts are on for this drive">· watched</span>}
                  </span>
                  <span className="text-slate-400">
                    {formatBytes(d.free)} free of {formatBytes(d.total)}
                  </span>
                </div>
                <Meter used={d.total - d.free} total={d.total} />
              </div>
            ))}
          </div>
        </div>
        <div className={card} data-testid="res-databases">
          <h3 className="mb-2 text-sm font-semibold">Databases on the bundled PostgreSQL</h3>
          {v?.databasesError && <p className="text-xs text-amber-300">{v.databasesError}</p>}
          <table className="w-full text-xs">
            <tbody>
              {v?.databases.map((d) => (
                <tr key={d.name} className="border-t border-slate-700/60">
                  <td className="py-1 font-mono">{d.name}</td>
                  <td className="py-1 text-slate-400">
                    {d.system ? (d.name === 'postgres' ? 'PostgreSQL' : 'DDCC itself') : (d.project ?? (/_before_\d{14}$/.test(d.name) ? 'earlier copy kept by a restore' : 'not linked to a project'))}
                  </td>
                  <td className="py-1 text-right font-mono">{formatBytes(d.sizeBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {v && <LimitsCard limits={v.limits} onSaved={load} />}

      <StorageSection />

      <div className={card} data-testid="res-processes">
        <div className="mb-2 flex flex-wrap items-baseline gap-2">
          <h3 className="text-sm font-semibold">Busiest programs on this computer</h3>
          <span className="text-xs text-slate-400">
            Apps DDCC started: {v?.ddccApps.running ?? 0} running{v && v.ddccApps.running ? `, ${formatBytes(v.ddccApps.memory)}` : ''} (see Running apps). {v?.builds.note}
          </span>
        </div>
        {v?.processesError && <p className="text-xs text-amber-300">{v.processesError}</p>}
        <table className="w-full text-xs">
          <thead className="text-slate-400">
            <tr>
              <th className="py-1 text-left font-normal">Program</th>
              <th className="py-1 text-right font-normal">Copies</th>
              <th className="py-1 text-right font-normal">Memory</th>
              <th className="py-1 text-right font-normal">CPU</th>
            </tr>
          </thead>
          <tbody>
            {v?.processes.map((p) => (
              <tr key={p.name} className="border-t border-slate-700/60">
                <td className="py-1 font-mono">{p.name}</td>
                <td className="py-1 text-right">{p.count}</td>
                <td className="py-1 text-right font-mono">{formatBytes(p.memory)}</td>
                <td className="py-1 text-right font-mono">{p.cpu === null ? '–' : `${p.cpu}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-[11px] text-slate-500">Read-only. DDCC does not stop programs it did not start.</p>
      </div>
    </section>
  )
}

const LIMIT_FIELDS: Array<{ key: keyof ResourceLimits; label: string; unit: string }> = [
  { key: 'cpuPercent', label: 'CPU above', unit: '%' },
  { key: 'memoryPercent', label: 'Memory above', unit: '%' },
  { key: 'minutes', label: 'for', unit: 'minutes in a row' },
  { key: 'diskFreePercent', label: 'Disk free below', unit: '%' },
  { key: 'diskFreeGB', label: 'or below', unit: 'GB' }
]

/** Limits for resource alerts (Phase 11 step 2); the alerts themselves are switched on/off in Security → Alerts. */
function LimitsCard(props: { limits: ResourceLimits; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<Record<keyof ResourceLimits, string>>(() => Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, String(props.limits[f.key])])) as Record<keyof ResourceLimits, string>)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const dirty = LIMIT_FIELDS.some((f) => form[f.key] !== String(props.limits[f.key]))
  async function save(): Promise<void> {
    setBusy(true)
    const r = await callBackend('resources:saveLimits', Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, Number(form[f.key])])) as unknown as ResourceLimits)
    setBusy(false)
    const ok = r.ok && r.data.ok
    setMsg({ text: ok ? 'Limits saved.' : r.ok ? (r.data as { error: string }).error : r.error, error: !ok })
    if (ok) await props.onSaved()
  }
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-4" data-testid="res-limits">
      <h3 className="text-sm font-semibold">Resource alerts</h3>
      <p className="mb-2 text-xs text-slate-400">
        An alert is raised once when CPU or memory stays above its limit for the whole time, and once when it is back to normal; drives marked "watched" are checked every 10 minutes (one alert per drive per day). Switch these alerts on or off in Security → Alerts.
      </p>
      <div className="flex flex-wrap items-end gap-3 text-xs text-slate-300">
        {LIMIT_FIELDS.map((f) => (
          <label key={f.key} className="flex items-center gap-1">
            {f.label}
            <input
              className="w-16 rounded border border-slate-600 bg-slate-900 px-2 py-1 text-right font-mono text-slate-100"
              inputMode="numeric"
              value={form[f.key]}
              title={`${RESOURCE_LIMIT_RANGES[f.key][0]}–${RESOURCE_LIMIT_RANGES[f.key][1]}`}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
              data-testid={`limit-${f.key}`}
            />
            {f.unit}
          </label>
        ))}
        <button className="btn-secondary text-xs" onClick={() => void save()} disabled={!dirty || busy} data-testid="limits-save">
          Save limits
        </button>
        {msg && <span className={msg.error ? 'text-red-300' : 'text-emerald-300'}>{msg.text}</span>}
      </div>
    </div>
  )
}

/** Phase 11 step 3: what takes the space in a project (read-only). */
function StorageSection() {
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([])
  const [projectId, setProjectId] = useState('')
  const [st, setSt] = useState<StorageScanState | null>(null)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  useEffect(() => {
    setPicked([])
    setConfirming(false)
  }, [projectId])
  useEffect(() => {
    void callBackend('projects:brief').then((r) => {
      if (r.ok) {
        setProjects(r.data)
        if (r.data[0]) setProjectId((cur) => cur || r.data[0]!.id)
      }
    })
  }, [])
  const refresh = useCallback(async () => {
    if (!projectId) return
    const r = await callBackend('storage:state', { projectId })
    if (r.ok) setSt(r.data)
  }, [projectId])
  const scanning = st?.state === 'scanning'
  useEffect(() => {
    void refresh()
    if (!scanning) return
    const t = setInterval(() => void refresh(), 700)
    return () => clearInterval(t)
  }, [refresh, scanning])

  async function scan(): Promise<void> {
    setMsg(null)
    const r = await callBackend('storage:scan', { projectId })
    if (!r.ok || !r.data.ok) setMsg({ text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
    await refresh()
  }
  async function cleanup(): Promise<void> {
    setCleaning(true)
    setMsg(null)
    const r = await callBackend('storage:cleanup', { projectId, paths: picked, confirm: true })
    setCleaning(false)
    setConfirming(false)
    if (!r.ok) setMsg({ text: r.error, error: true })
    else {
      const d = r.data
      const parts = [`Moved ${d.moved.length} item(s), ${formatBytes(d.bytes)}, to the Recycle Bin.`]
      if (d.failed.length) parts.push(`Not moved: ${d.failed.map((f) => `${f.path.split(/[\\/]/).pop()} – ${f.error}`).join('; ')}`)
      if (d.error && !d.moved.length && !d.failed.length) parts.splice(0, 1, d.error)
      setMsg({ text: parts.join(' '), error: !d.ok })
      setPicked([])
    }
    await refresh()
  }
  async function exportAs(format: 'csv' | 'html'): Promise<void> {
    const r = await callBackend('storage:export', { projectId, format })
    if (r.ok && r.data.ok) setMsg({ text: `Saved: ${r.data.path}`, error: false })
    else if (!(r.ok && r.data.cancelled)) setMsg({ text: r.ok ? (r.data as { error: string }).error : r.error, error: true })
  }

  const rep = st?.report ?? null
  const kinds = rep ? (Object.keys(rep.byKind) as StorageKind[]).filter((k) => rep.byKind[k].files) : []
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-4" data-testid="storage">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Project storage</h3>
        <span className="text-xs text-slate-400">What takes the space, the largest and duplicate files, and what could be made again. Only items you tick and confirm are moved – to the Recycle Bin.</span>
        <span className="ml-auto flex items-center gap-2">
          <select className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs" value={projectId} onChange={(e) => setProjectId(e.target.value)} data-testid="storage-project">
            {projects.length === 0 && <option value="">No projects yet</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="btn-primary text-xs" onClick={() => void scan()} disabled={!projectId || scanning} data-testid="storage-scan">
            {scanning ? `Reading… ${st?.files.toLocaleString() ?? 0} files` : rep ? 'Scan again' : 'Scan'}
          </button>
        </span>
      </div>
      {msg && <p className={`mt-2 text-xs break-all ${msg.error ? 'text-red-300' : 'text-emerald-300'}`}>{msg.text}</p>}
      {st?.state === 'failed' && <p className="mt-2 text-xs text-red-300">The scan failed: {st.error}</p>}
      {rep && (
        <div className="mt-3 space-y-4 text-xs" data-testid="storage-report">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-300">
            <span>
              <span className="text-lg font-semibold text-slate-100" data-testid="storage-total">
                {formatBytes(rep.totalBytes)}
              </span>{' '}
              in {rep.files.toLocaleString()} files
            </span>
            <span className="text-slate-400">scanned {new Date(rep.scannedAt).toLocaleString()} in {(rep.durationMs / 1000).toFixed(1)} s</span>
            {rep.truncated && <span className="text-amber-300">stopped early (very large project): figures are partial</span>}
            {rep.unreadable > 0 && <span className="text-amber-300">{rep.unreadable} folder(s) could not be read</span>}
            <span className="ml-auto flex gap-2">
              <button className="btn-secondary text-xs" onClick={() => void exportAs('html')} data-testid="storage-export-html">
                Save report (HTML)
              </button>
              <button className="btn-secondary text-xs" onClick={() => void exportAs('csv')} data-testid="storage-export-csv">
                CSV
              </button>
            </span>
          </div>

          <table className="w-full">
            <tbody>
              {kinds.map((k) => (
                <tr key={k} className="border-t border-slate-700/60" data-testid={`storage-kind-${k}`}>
                  <td className="w-56 py-1.5 text-slate-200">{STORAGE_KIND_LABELS[k]}</td>
                  <td className="py-1.5">
                    <Meter used={rep.byKind[k].bytes} total={rep.totalBytes} neutral />
                  </td>
                  <td className="w-24 py-1.5 text-right font-mono">{formatBytes(rep.byKind[k].bytes)}</td>
                  <td className="w-24 py-1.5 text-right text-slate-400">{rep.byKind[k].files.toLocaleString()} files</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h4 className="mb-1 font-semibold text-slate-200">Largest files</h4>
              {rep.largest.length === 0 ? (
                <p className="text-slate-500">No file of 5 MB or more.</p>
              ) : (
                <ul className="space-y-0.5" data-testid="storage-largest">
                  {rep.largest.slice(0, 10).map((f) => (
                    <li key={f.path} className="flex gap-2">
                      <span className="truncate font-mono text-slate-300" title={f.path}>
                        {f.relative}
                      </span>
                      <span className="ml-auto shrink-0 font-mono">{formatBytes(f.bytes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className="mb-1 font-semibold text-slate-200">
                Duplicate files {rep.duplicateWaste > 0 && <span className="font-normal text-amber-300">({formatBytes(rep.duplicateWaste)} in extra copies)</span>}
              </h4>
              <p className="mb-1 text-[11px] text-slate-500">{rep.duplicatesNote}</p>
              {rep.duplicates.length === 0 ? (
                <p className="text-slate-500">None found.</p>
              ) : (
                <ul className="space-y-1" data-testid="storage-duplicates">
                  {rep.duplicates.slice(0, 8).map((d) => (
                    <li key={d.paths.join('|')}>
                      <span className="font-mono text-slate-300">{d.paths.join('  =  ')}</span> <span className="text-slate-400">({formatBytes(d.bytes)} each)</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h4 className="font-semibold text-slate-200">
                Can be made again <span className="font-normal text-slate-400">({formatBytes(rep.cleanupBytes)})</span>
              </h4>
              {picked.length > 0 && !confirming && (
                <button className="btn-secondary ml-auto text-xs" onClick={() => setConfirming(true)} disabled={scanning} data-testid="storage-clean">
                  Move {picked.length} to the Recycle Bin…
                </button>
              )}
            </div>
            {confirming && (() => {
              const chosen = rep.cleanup.filter((c) => picked.includes(c.path))
              const size = chosen.reduce((n, c) => n + c.bytes, 0)
              const reinstall = chosen.filter((c) => c.needsReinstall)
              return (
                <div className="mb-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3" data-testid="storage-clean-confirm">
                  <p className="font-medium text-amber-200">
                    Move {chosen.length} item(s), {formatBytes(size)}, to the Recycle Bin?
                  </p>
                  <p className="mt-1 text-slate-300">They can be restored from the Recycle Bin. Nothing else in the project is touched, and nothing is deleted permanently.</p>
                  {reinstall.length > 0 && <p className="mt-1 text-amber-300">! {reinstall.map((c) => c.relative).join(', ')}: the app will not run until you use "Install packages" again (needs the internet).</p>}
                  <div className="mt-2 flex gap-2">
                    <button className="btn-primary text-xs" onClick={() => void cleanup()} disabled={cleaning} data-testid="storage-clean-yes">
                      {cleaning ? 'Moving…' : 'Yes, move to the Recycle Bin'}
                    </button>
                    <button className="btn-secondary text-xs" onClick={() => setConfirming(false)} disabled={cleaning}>
                      Cancel
                    </button>
                  </div>
                </div>
              )
            })()}
            {rep.cleanup.length === 0 ? (
              <p className="text-slate-500">Nothing found.</p>
            ) : (
              <table className="w-full" data-testid="storage-cleanup">
                <tbody>
                  {rep.cleanup.slice(0, 30).map((c) => (
                    <tr key={c.path} className="border-t border-slate-700/60">
                      <td className="w-6 py-1">
                        <input
                          type="checkbox"
                          checked={picked.includes(c.path)}
                          onChange={(e) => setPicked(e.target.checked ? [...picked, c.path] : picked.filter((x) => x !== c.path))}
                          aria-label={`Choose ${c.relative}`}
                          data-testid="storage-pick"
                          data-path={c.relative}
                        />
                      </td>
                      <td className="py-1 font-mono text-slate-300">{c.relative}</td>
                      <td className="py-1 text-slate-400">{c.reason}</td>
                      <td className="py-1 text-right font-mono">{formatBytes(c.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
