import { Notification as DesktopNotification } from 'electron'
import {
  ALERT_RULES,
  DEFAULT_ALERT_SETTINGS,
  PROJECT_INTERVALS,
  WEBSITE_INTERVALS,
  intervalLabel,
  type AlertCentre,
  type AlertLevel,
  type AlertRuleKey,
  type AlertSettings
} from '../../shared/alerts'
import type { ActionResult } from '../../shared/ipc'
import { PROTECTED_INTERVAL } from '../../shared/websites'
import type { FindingRow, ScanKind } from '../../shared/security'
import type { SiteCheckSummary } from '../../shared/websites'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Security alerts. They are stored as administrator notifications (the same list the Overview shows),
 * so nothing is duplicated. Each alert has a key; the same key is never alerted twice.
 * Optional Windows pop-ups for warnings and errors. Email/SMS would need an outside service: not built.
 */

const SETTINGS_KEY = 'security.alerts'

export async function getAlertSettings(): Promise<AlertSettings> {
  const row = await getPrisma().setting.findUnique({ where: { key: SETTINGS_KEY } })
  const v = (row?.value ?? {}) as Partial<AlertSettings>
  return {
    websiteInterval: (WEBSITE_INTERVALS as readonly number[]).includes(Number(v.websiteInterval)) ? (Number(v.websiteInterval) as AlertSettings['websiteInterval']) : DEFAULT_ALERT_SETTINGS.websiteInterval,
    projectInterval: (PROJECT_INTERVALS as readonly number[]).includes(Number(v.projectInterval)) ? (Number(v.projectInterval) as AlertSettings['projectInterval']) : DEFAULT_ALERT_SETTINGS.projectInterval,
    rules: Object.fromEntries(ALERT_RULES.map((r) => [r.key, typeof v.rules?.[r.key] === 'boolean' ? v.rules[r.key] : DEFAULT_ALERT_SETTINGS.rules[r.key]])) as AlertSettings['rules'],
    desktop: typeof v.desktop === 'boolean' ? v.desktop : DEFAULT_ALERT_SETTINGS.desktop
  }
}

export async function saveAlertSettings(actor: Actor, req: Partial<AlertSettings> | undefined): Promise<ActionResult> {
  const cur = await getAlertSettings()
  if (req?.websiteInterval !== undefined && !(WEBSITE_INTERVALS as readonly number[]).includes(Number(req.websiteInterval))) return { ok: false, error: 'Choose one of the listed website check intervals.' }
  if (req?.projectInterval !== undefined && !(PROJECT_INTERVALS as readonly number[]).includes(Number(req.projectInterval))) return { ok: false, error: 'Choose one of the listed project check intervals.' }
  const next: AlertSettings = {
    websiteInterval: req?.websiteInterval !== undefined ? (Number(req.websiteInterval) as AlertSettings['websiteInterval']) : cur.websiteInterval,
    projectInterval: req?.projectInterval !== undefined ? (Number(req.projectInterval) as AlertSettings['projectInterval']) : cur.projectInterval,
    rules: { ...cur.rules },
    desktop: typeof req?.desktop === 'boolean' ? req.desktop : cur.desktop
  }
  for (const r of ALERT_RULES) if (typeof req?.rules?.[r.key] === 'boolean') next.rules[r.key] = req.rules[r.key]
  const prisma = getPrisma()
  await prisma.$transaction([
    prisma.setting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: next as never }, update: { value: next as never } }),
    prisma.auditLog.create({
      data: { actorId: actor.id, action: 'security.alertSettings', targetType: 'Setting', targetId: SETTINGS_KEY, details: { websites: intervalLabel(next.websiteInterval), projects: intervalLabel(next.projectInterval), rules: next.rules, desktop: next.desktop } }
    })
  ])
  return { ok: true }
}

/** Creates an administrator alert unless one with the same key exists. Returns true when created. */
export async function raiseAlert(a: { level: AlertLevel; title: string; message: string; source: string; dedupeKey: string; rule: AlertRuleKey }, settings?: AlertSettings): Promise<boolean> {
  const s = settings ?? (await getAlertSettings())
  if (!s.rules[a.rule]) return false
  const prisma = getPrisma()
  if (await prisma.notification.findFirst({ where: { dedupeKey: a.dedupeKey }, select: { id: true } })) return false
  await prisma.notification.create({ data: { category: 'security', level: a.level, title: a.title.slice(0, 200), message: a.message.slice(0, 1000), source: a.source, dedupeKey: a.dedupeKey } })
  if (s.desktop && a.level !== 'INFO' && process.env['DDCC_SMOKE_TEST'] !== '1' && DesktopNotification.isSupported()) {
    try {
      new DesktopNotification({ title: `DDCC: ${a.title}`.slice(0, 120), body: a.message.slice(0, 250) }).show()
    } catch {
      // a pop-up is a convenience; the alert is saved either way
    }
  }
  return true
}

const tier = (days: number | null, tiers: number[]): number | null => (days === null ? null : (tiers.find((t) => days <= t) ?? null))

/** Alerts after a website check, comparing with the check before it. */
export async function alertAfterWebsiteCheck(site: { id: string; name: string; mode?: string }, scanId: string, prev: SiteCheckSummary | null, now: SiteCheckSummary, findings: FindingRow[]): Promise<number> {
  const s = await getAlertSettings()
  const src = `website:${site.id}`
  let n = 0
  const raise = async (a: Omit<Parameters<typeof raiseAlert>[0], 'source'>): Promise<void> => {
    if (await raiseAlert({ ...a, source: src }, s)) n++
  }
  // Down / back up: one alert per outage, keyed by the scan that first saw it.
  const wasDown = prev?.status === 'down'
  if (now.status === 'down' && !wasDown) {
    await raise({ rule: 'siteDown', level: 'ERROR', title: `${site.name} is down`, message: now.error ?? `It answered ${now.statusCode ?? 'with an error'}.`, dedupeKey: `down:${site.id}:${scanId}` })
  } else if (now.status !== 'down' && wasDown) {
    await raise({ rule: 'siteDown', level: 'INFO', title: `${site.name} is back up`, message: `It answers again${now.statusCode ? ` (${now.statusCode})` : ''}${now.responseMs !== null ? ` in ${now.responseMs} ms` : ''}.`, dedupeKey: `up:${site.id}:${scanId}` })
  }
  // Certificate: invalid, or 14 / 7 days left. One alert per certificate and level.
  if (now.ssl) {
    if (!now.ssl.valid && now.ssl.validTo) {
      await raise({ rule: 'sslExpiry', level: 'ERROR', title: `${site.name}: SSL certificate not valid`, message: now.ssl.error ?? 'Browsers will show a warning.', dedupeKey: `ssl-invalid:${site.id}:${now.ssl.validTo}:${now.ssl.error}` })
    } else {
      const t = tier(now.ssl.daysLeft, [7, 14])
      if (t !== null && now.ssl.validTo) {
        await raise({ rule: 'sslExpiry', level: t === 7 ? 'ERROR' : 'WARNING', title: `${site.name}: SSL certificate expires in ${now.ssl.daysLeft} day(s)`, message: `Valid until ${now.ssl.validTo.slice(0, 10)}. Check that automatic renewal works.`, dedupeKey: `ssl:${site.id}:${now.ssl.validTo}:${t}` })
      }
    }
  }
  // Domain: 30 / 14 days, expired.
  if (now.domain?.available && now.domain.expires) {
    const d = now.domain.daysLeft
    const t = d !== null && d < 0 ? 0 : tier(d, [14, 30])
    if (t !== null) {
      await raise({
        rule: 'domainExpiry',
        level: t === 30 ? 'WARNING' : 'ERROR',
        title: t === 0 ? `${site.name}: domain ${now.domain.domain} has expired` : `${site.name}: domain ${now.domain.domain} expires in ${d} days`,
        message: `Expiry ${now.domain.expires.slice(0, 10)}${now.domain.registrar ? ` at ${now.domain.registrar}` : ''}. Renew it and turn on auto-renew.`,
        dedupeKey: `domain:${site.id}:${now.domain.expires}:${t}`
      })
    }
  }
  // DNS changes: every change is alerted once.
  if (now.dns?.changes.length) {
    await raise({ rule: 'dnsChange', level: 'WARNING', title: `${site.name}: DNS records changed`, message: now.dns.changes.map((c) => `${c.type}: ${[...c.added.map((x) => `+${x}`), ...c.removed.map((x) => `-${x}`)].join(' ')}`).join('; '), dedupeKey: `dns:${site.id}:${scanId}` })
  }
  // New critical/high findings (also medium in Protection and Repair mode), not the down/SSL/domain ones already alerted above.
  const levels = site.mode && site.mode !== 'MONITOR' ? ['CRITICAL', 'HIGH', 'MEDIUM'] : ['CRITICAL', 'HIGH']
  const serious = findings.filter((f) => f.isNew && levels.includes(f.severity) && !/^(site-down|site-error|ssl-|domain-|dns-changed)/.test(f.rule))
  if (serious.length) {
    const word = serious.every((f) => f.severity === 'MEDIUM') ? 'medium' : 'serious'
    await raise({ rule: 'newSerious', level: serious.some((f) => f.severity === 'CRITICAL') ? 'ERROR' : 'WARNING', title: `${site.name}: ${serious.length} new ${word} finding(s)`, message: serious.slice(0, 5).map((f) => f.title).join('; '), dedupeKey: `findings:${site.id}:${scanId}` })
  }
  return n
}

/** Alerts after a project scan (secrets or packages): new critical/high findings. */
export async function alertAfterProjectScan(project: { id: string; name: string }, kind: ScanKind, scanId: string, findings: FindingRow[]): Promise<number> {
  const serious = findings.filter((f) => f.isNew && (f.severity === 'CRITICAL' || f.severity === 'HIGH'))
  if (!serious.length) return 0
  const what = { secrets: 'secret(s) in files', packages: 'package vulnerabilit(y/ies)', config: 'config file problem(s)', malware: 'malware finding(s)', integrity: 'file integrity problem(s)', backups: 'backup problem(s)' }[kind]
  const ok = await raiseAlert({
    rule: 'newSerious',
    level: serious.some((f) => f.severity === 'CRITICAL') ? 'ERROR' : 'WARNING',
    title: `${project.name}: ${serious.length} new serious ${what}`,
    message: serious.slice(0, 5).map((f) => f.title).join('; '),
    source: `project:${project.id}`,
    dedupeKey: `${kind}:${project.id}:${scanId}`
  })
  return ok ? 1 : 0
}

export async function alertCentre(): Promise<AlertCentre> {
  const prisma = getPrisma()
  const [settings, rows, unread] = await Promise.all([
    getAlertSettings(),
    prisma.notification.findMany({ where: { userId: null, category: 'security' }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.notification.count({ where: { userId: null, category: 'security', readAt: null } })
  ])
  return {
    settings,
    alerts: rows.map((r) => ({ id: r.id, level: r.level, title: r.title, message: r.message, source: r.source, createdAt: r.createdAt.toISOString(), read: !!r.readAt })),
    unread,
    scheduler: schedulerState()
  }
}

export async function markAlertsRead(req: { ids?: unknown } | undefined): Promise<ActionResult> {
  const ids = Array.isArray(req?.ids) ? req!.ids.map(String).slice(0, 500) : null
  await getPrisma().notification.updateMany({ where: { userId: null, category: 'security', readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } })
  return { ok: true }
}

// ---------- Scheduler ----------

type Runner = { checkWebsite: (id: string) => Promise<unknown>; scanProject: (id: string) => Promise<unknown> }
let runner: Runner | null = null
let timer: NodeJS.Timeout | null = null
let busy = false
let lastRunAt: Date | null = null
let lastError: string | null = null
let next: { website: Date | null; project: Date | null } = { website: null, project: null }

function schedulerState(): AlertCentre['scheduler'] {
  return { running: busy, lastRunAt: lastRunAt?.toISOString() ?? null, nextWebsiteRunAt: next.website?.toISOString() ?? null, nextProjectRunAt: next.project?.toISOString() ?? null, lastError }
}

/** Starts the once-a-minute scheduler (not in automated tests, which call runDueChecks themselves). */
export function startScheduler(r: Runner): void {
  runner = r
  if (timer || process.env['DDCC_SMOKE_TEST'] === '1') return
  timer = setInterval(() => void runDueChecks().catch(() => undefined), 60000)
  timer.unref()
  setTimeout(() => void runDueChecks().catch(() => undefined), 20000).unref()
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer)
  timer = null
}

/** Smoke tests only: use a runner without starting the timer. */
export function setSchedulerRunner(r: Runner): void {
  if (process.env['DDCC_SMOKE_TEST'] === '1') runner = r
}

/**
 * Runs the checks that are due: websites whose last check is older than the interval, then projects.
 * Read-only checks only. One run at a time; at most 20 websites and 5 projects per run.
 */
export async function runDueChecks(now = new Date()): Promise<{ websites: number; projects: number }> {
  if (busy || !runner) return { websites: 0, projects: 0 }
  busy = true
  const done = { websites: 0, projects: 0 }
  try {
    const s = await getAlertSettings()
    const prisma = getPrisma()
    next = { website: null, project: null }
    // Each site's interval: the general setting, or at most 15 minutes in Protection / Repair mode.
    const intervalOf = (mode: string): number => {
      const general = s.websiteInterval || Infinity
      return mode === 'MONITOR' ? general : Math.min(general, PROTECTED_INTERVAL)
    }
    const sites = (await prisma.website.findMany({ where: { archivedAt: null }, select: { id: true, mode: true }, orderBy: { createdAt: 'asc' } })).filter((x) => intervalOf(x.mode) !== Infinity)
    if (sites.length) {
      const last = await prisma.securityScan.findMany({ where: { kind: 'website', websiteId: { in: sites.map((x) => x.id) } }, orderBy: { startedAt: 'desc' }, distinct: ['websiteId'], select: { websiteId: true, startedAt: true } })
      const dueAt = (x: { id: string; mode: string }): number => {
        const l = last.find((y) => y.websiteId === x.id)
        return l ? l.startedAt.getTime() + intervalOf(x.mode) * 60000 : now.getTime()
      }
      const due = sites.filter((x) => dueAt(x) - 30000 <= now.getTime())
      for (const x of due.slice(0, 20)) {
        await runner.checkWebsite(x.id)
        done.websites++
      }
      const later = sites.filter((x) => !due.includes(x)).map(dueAt)
      next.website = new Date(Math.max(now.getTime() + 60000, Math.min(...(later.length ? later : [now.getTime() + Math.min(...sites.map((x) => intervalOf(x.mode))) * 60000]))))
    }
    if (s.projectInterval) {
      const projects = await prisma.project.findMany({ select: { id: true }, orderBy: { createdAt: 'asc' } })
      const last = await prisma.securityScan.findMany({ where: { kind: 'secrets', projectId: { in: projects.map((x) => x.id) } }, orderBy: { startedAt: 'desc' }, distinct: ['projectId'], select: { projectId: true, startedAt: true } })
      const ms = s.projectInterval * 60000
      const due = projects.filter((x) => {
        const l = last.find((y) => y.projectId === x.id)
        return !l || now.getTime() - l.startedAt.getTime() >= ms - 30000
      })
      for (const x of due.slice(0, 5)) {
        await runner.scanProject(x.id)
        done.projects++
      }
      next.project = new Date(now.getTime() + 60000 * 60)
    }
    lastRunAt = now
    lastError = null
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e)
  } finally {
    busy = false
  }
  return done
}
