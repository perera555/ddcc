import { dialog, BrowserWindow, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import { LICENCE_TYPES, type LicenceType } from '../../shared/licences'
import { AMOUNT_RE, CURRENCY_RE, PAYMENT_METHODS, type MarketSummary, type OrderInput, type OrderRow, type OrderStatus, type PaymentMethodKey, type ReleaseRow, type TicketMessage, type TicketRow } from '../../shared/marketplace'
import { PRODUCT_VERSION_RE } from '../../shared/products'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { issueLicence, revokeLicence } from './licences'
import { productsRoot } from './branding'

/**
 * Phase 15 step 2: optional marketplace administration – orders, manual payment approval (bank transfer and
 * others; payment gateways are optional and not built in), refunds, delivery of packages, support, releases and
 * the user guide. DDCC records what happened; it never takes, sends or refunds money itself.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const EVIDENCE_MAX = 10 * 1024 * 1024
const evidenceDir = (): string => join(paths.paymentEvidence, 'marketplace')
const money = (v: unknown): string => Number(v ?? 0).toFixed(2)
const slug = (s: string): string => s.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)

const include = { product: { select: { name: true } }, customer: { select: { name: true } }, deliveries: { orderBy: { createdAt: 'desc' as const } } }
type OrderRec = Awaited<ReturnType<ReturnType<typeof getPrisma>['productOrder']['findFirstOrThrow']>> & { product: { name: string }; customer: { name: string }; deliveries: { id: string; packageFile: string; sha256: string | null; destination: string; createdAt: Date }[] }

function rowOf(o: OrderRec): OrderRow {
  return {
    id: o.id,
    number: o.number,
    productId: o.productId,
    productName: o.product.name,
    customerId: o.customerId,
    customerName: o.customer.name,
    licenceType: o.licenceType as LicenceType,
    devices: o.devices,
    expiresOn: o.expiresOn,
    amount: money(o.amount),
    currency: o.currency,
    status: o.status as OrderStatus,
    method: o.method as PaymentMethodKey,
    reference: o.reference,
    hasEvidence: !!o.evidenceFile,
    approvedAt: o.approvedAt?.toISOString() ?? null,
    licenceId: o.licenceId,
    refundAmount: o.refundAmount === null ? null : money(o.refundAmount),
    refundReason: o.refundReason,
    refundedAt: o.refundedAt?.toISOString() ?? null,
    notes: o.notes,
    createdAt: o.createdAt.toISOString(),
    deliveries: o.deliveries.map((d) => ({ id: d.id, packageFile: d.packageFile, sha256: d.sha256, destination: d.destination, createdAt: d.createdAt.toISOString() }))
  }
}

export async function marketSummary(actor: Actor): Promise<MarketSummary | null> {
  if (!isAdmin(actor)) return null
  const prisma = getPrisma()
  const [products, customers, orders, openTickets] = await Promise.all([prisma.product.count(), prisma.productCustomer.count(), prisma.productOrder.findMany({ select: { status: true, amount: true, currency: true, refundAmount: true } }), prisma.supportTicket.count({ where: { status: { not: 'closed' } } })])
  const counts: Record<OrderStatus, number> = { pending: 0, paid: 0, refunded: 0, cancelled: 0 }
  const rev = new Map<string, { paid: number; refunded: number }>()
  for (const o of orders) {
    counts[o.status as OrderStatus]++
    if (o.status === 'paid' || o.status === 'refunded') {
      const r = rev.get(o.currency) ?? { paid: 0, refunded: 0 }
      r.paid += Number(o.amount)
      r.refunded += Number(o.refundAmount ?? 0)
      rev.set(o.currency, r)
    }
  }
  return { products, customers, orders: counts, revenue: [...rev].map(([currency, r]) => ({ currency, paid: r.paid.toFixed(2), refunded: r.refunded.toFixed(2) })), openTickets }
}

export async function listOrders(actor: Actor, req: { productId?: unknown; status?: unknown } | undefined): Promise<OrderRow[] | null> {
  if (!isAdmin(actor)) return null
  const rows = await getPrisma().productOrder.findMany({ where: { ...(req?.productId ? { productId: String(req.productId) } : {}), ...(req?.status ? { status: String(req.status) } : {}) }, include, orderBy: { createdAt: 'desc' }, take: 500 })
  return rows.map((o) => rowOf(o as OrderRec))
}

export async function createOrder(actor: Actor, req: Partial<OrderInput> | undefined): Promise<{ ok: true; id: string; number: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage orders.' }
  const prisma = getPrisma()
  const product = await prisma.product.findUnique({ where: { id: String(req?.productId ?? '') } })
  if (!product) return { ok: false, error: 'Product not found.' }
  const customer = await prisma.productCustomer.findFirst({ where: { id: String(req?.customerId ?? ''), productId: product.id } })
  if (!customer) return { ok: false, error: 'Choose a customer of this product (add customers under Products › Branding & customers).' }
  const type = String(req?.licenceType ?? '') as LicenceType
  if (!LICENCE_TYPES[type]) return { ok: false, error: 'Choose the licence type.' }
  const devices = Math.floor(Number(req?.devices))
  if (!Number.isFinite(devices) || devices < 1 || devices > 10000) return { ok: false, error: 'Devices: 1 to 10000.' }
  const expiresOn = String(req?.expiresOn ?? '').trim()
  if (expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) return { ok: false, error: 'Expiry date as yyyy-mm-dd.' }
  const method = String(req?.method ?? 'bank-transfer') as PaymentMethodKey
  if (!PAYMENT_METHODS[method]) return { ok: false, error: 'Unknown payment method.' }
  const amount = String(req?.amount ?? '').trim()
  if (!AMOUNT_RE.test(amount)) return { ok: false, error: 'Amount like 149.00 (the price you agreed; DDCC stores no prices).' }
  if (method === 'free' && Number(amount) !== 0) return { ok: false, error: 'A free order has the amount 0.' }
  if (method !== 'free' && Number(amount) === 0) return { ok: false, error: 'Amount 0: choose "Free – no payment".' }
  const currency = String(req?.currency ?? '').trim().toUpperCase()
  if (!CURRENCY_RE.test(currency)) return { ok: false, error: 'Currency as a 3-letter code, e.g. LKR, USD, EUR.' }
  const number = `ORD-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`
  const o = await prisma.productOrder.create({ data: { number, productId: product.id, customerId: customer.id, licenceType: type, devices, expiresOn: expiresOn || null, amount, currency, method, notes: String(req?.notes ?? '').slice(0, 2000) || null, createdById: actor.id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'order.created', targetType: 'Product', targetId: product.id, details: { order: number, customer: customer.name, amount, currency, method } } })
  return { ok: true, id: o.id, number }
}

export async function pickEvidence(sender: WebContents): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const opts = { title: 'Choose the payment slip', properties: ['openFile' as const], filters: [{ name: 'Slip (PDF, PNG, JPG)', extensions: ['pdf', 'png', 'jpg', 'jpeg'] }] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? null : (r.filePaths[0] ?? null)
}

function evidenceKind(path: string): string | null {
  if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size > EVIDENCE_MAX) return null
  const h = Buffer.alloc(8)
  const fd = openSync(path, 'r')
  readSync(fd, h, 0, 8, 0)
  closeSync(fd)
  if (h.subarray(0, 5).toString('latin1') === '%PDF-') return '.pdf'
  if (h.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png'
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return '.jpg'
  return null
}

/** You confirm the money arrived (bank transfer etc.). Optionally issues the licence of the order at once. */
export async function approvePayment(actor: Actor, req: { id?: unknown; reference?: unknown; evidencePath?: unknown; issueLicence?: unknown; confirm?: unknown } | undefined): Promise<{ ok: true; licenceKey: string | null } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators approve payments.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm that the payment arrived.' }
  const prisma = getPrisma()
  const o = await prisma.productOrder.findUnique({ where: { id: String(req?.id ?? '') }, include: { customer: true } })
  if (!o) return { ok: false, error: 'Order not found.' }
  if (o.status !== 'pending') return { ok: false, error: `The order is ${o.status}.` }
  const reference = String(req?.reference ?? '').trim().slice(0, 200)
  if (o.method === 'bank-transfer' && reference.length < 3) return { ok: false, error: 'Enter the bank reference you checked.' }
  let evidenceFile: string | null = null
  if (req?.evidencePath) {
    const src = String(req.evidencePath)
    const ext = evidenceKind(src)
    if (!ext) return { ok: false, error: 'The slip must be a PDF, PNG or JPG up to 10 MB.' }
    mkdirSync(evidenceDir(), { recursive: true })
    evidenceFile = `${o.number}-${Date.now()}${ext}`
    copyFileSync(src, join(evidenceDir(), evidenceFile))
  }
  let licenceKey: string | null = null
  let licenceId: string | null = null
  if (req?.issueLicence === true) {
    const l = await issueLicence(actor, { productId: o.productId, customerId: o.customerId, holder: o.customer.name, type: o.licenceType as LicenceType, maxDevices: o.devices, expiresOn: o.expiresOn ?? undefined, notes: `Order ${o.number}` })
    if (!l.ok) return { ok: false, error: `Payment not recorded, because the licence could not be issued: ${l.error}` }
    licenceKey = l.key
    licenceId = l.id
  }
  const done = await prisma.productOrder.updateMany({ where: { id: o.id, status: 'pending' }, data: { status: 'paid', reference: reference || null, evidenceFile, approvedById: actor.id, approvedAt: new Date(), licenceId } })
  if (!done.count) return { ok: false, error: 'The order changed meanwhile.' }
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'order.paid', targetType: 'Product', targetId: o.productId, details: { order: o.number, amount: money(o.amount), currency: o.currency, reference, licence: licenceId, evidence: !!evidenceFile } } })
  return { ok: true, licenceKey }
}

export async function cancelOrder(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage orders.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const prisma = getPrisma()
  const o = await prisma.productOrder.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!o) return { ok: false, error: 'Order not found.' }
  if (o.status !== 'pending') return { ok: false, error: 'Only unpaid orders can be cancelled; a paid order is refunded instead.' }
  await prisma.productOrder.update({ where: { id: o.id }, data: { status: 'cancelled' } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'order.cancelled', targetType: 'Product', targetId: o.productId, details: { order: o.number } } })
  return { ok: true }
}

/** Records a refund you made yourself; DDCC sends no money. Optionally revokes the order's licence. */
export async function refundOrder(actor: Actor, req: { id?: unknown; amount?: unknown; reason?: unknown; revokeLicence?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators record refunds.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const prisma = getPrisma()
  const o = await prisma.productOrder.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!o) return { ok: false, error: 'Order not found.' }
  if (o.status !== 'paid') return { ok: false, error: 'Only paid orders can be refunded.' }
  const amount = String(req?.amount ?? '').trim()
  if (!AMOUNT_RE.test(amount) || Number(amount) <= 0 || Number(amount) > Number(o.amount)) return { ok: false, error: `Refund between 0.01 and ${money(o.amount)} ${o.currency}.` }
  const reason = String(req?.reason ?? '').trim().slice(0, 500)
  if (reason.length < 3) return { ok: false, error: 'Give the reason for the refund.' }
  if (req?.revokeLicence === true && o.licenceId) {
    const r = await revokeLicence(actor, { id: o.licenceId, reason: `Refund of ${o.number}: ${reason}`, confirm: true })
    if (!r.ok && !/Already revoked/.test(r.error ?? '')) return { ok: false, error: `Refund not recorded: ${r.error}` }
  }
  await prisma.productOrder.update({ where: { id: o.id }, data: { status: 'refunded', refundAmount: amount, refundReason: reason, refundedAt: new Date() } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'order.refunded', targetType: 'Product', targetId: o.productId, details: { order: o.number, amount, currency: o.currency, reason, licenceRevoked: req?.revokeLicence === true && !!o.licenceId } } })
  return { ok: true }
}

/** Copies a package of the product to a folder you choose for the customer (never over a file), with its checksum. */
export async function deliverOrder(actor: Actor, req: { id?: unknown; packageFile?: unknown; destFolder?: unknown } | undefined): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators deliver packages.' }
  const prisma = getPrisma()
  const o = await prisma.productOrder.findUnique({ where: { id: String(req?.id ?? '') }, include: { customer: true, product: { include: { customers: { select: { name: true } } } } } })
  if (!o) return { ok: false, error: 'Order not found.' }
  if (o.status !== 'paid') return { ok: false, error: 'Deliver only after the payment is approved.' }
  const file = basename(String(req?.packageFile ?? ''))
  const src = join(productsRoot(), o.productId, 'packages', file)
  if (!file.endsWith('.zip') || !existsSync(src)) return { ok: false, error: 'Package not found. Make one under Products › Package.' }
  const other = o.product.customers.map((c) => slug(c.name)).find((s) => s && s !== slug(o.customer.name) && file.includes(`-${s}-`))
  if (other) return { ok: false, error: 'This package was made for another customer.' }
  const dest = String(req?.destFolder ?? '')
  if (!isAbsolute(dest) || !existsSync(dest) || !statSync(dest).isDirectory()) return { ok: false, error: 'Choose an existing folder to put the package in.' }
  if ((resolve(dest) + sep).toLowerCase().startsWith((resolve(paths.root) + sep).toLowerCase())) return { ok: false, error: "Choose a folder outside DDCC's own data folder." }
  const target = join(dest, file)
  if (existsSync(target)) return { ok: false, error: `${target} already exists; DDCC does not overwrite files.` }
  copyFileSync(src, target)
  const sumFile = `${src}.sha256`
  const sha256 = existsSync(sumFile) ? readFileSync(sumFile, 'utf8').split(/\s/)[0] : null
  if (sha256 && !existsSync(`${target}.sha256`)) copyFileSync(sumFile, `${target}.sha256`)
  await prisma.orderDelivery.create({ data: { orderId: o.id, packageFile: file, sha256, destination: target, createdById: actor.id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'order.delivered', targetType: 'Product', targetId: o.productId, details: { order: o.number, file, destination: target } } })
  return { ok: true, path: target }
}

// ── Support ─────────────────────────────────────────────────────────────────

function ticketRow(t: { id: string; productId: string; customerId: string | null; orderId: string | null; subject: string; status: string; messages: unknown; createdAt: Date; updatedAt: Date; product: { name: string }; customer: { name: string } | null }): TicketRow {
  return { id: t.id, productId: t.productId, productName: t.product.name, customerId: t.customerId, customerName: t.customer?.name ?? null, orderId: t.orderId, subject: t.subject, status: t.status as TicketRow['status'], messages: (t.messages as TicketMessage[]) ?? [], createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString() }
}

export async function listTickets(actor: Actor, req: { status?: unknown } | undefined): Promise<TicketRow[] | null> {
  if (!isAdmin(actor)) return null
  const rows = await getPrisma().supportTicket.findMany({ where: req?.status ? { status: String(req.status) } : {}, include: { product: { select: { name: true } }, customer: { select: { name: true } } }, orderBy: { updatedAt: 'desc' }, take: 300 })
  return rows.map(ticketRow)
}

export async function createTicket(actor: Actor, req: { productId?: unknown; customerId?: unknown; orderId?: unknown; subject?: unknown; text?: unknown } | undefined): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage support.' }
  const prisma = getPrisma()
  const product = await prisma.product.findUnique({ where: { id: String(req?.productId ?? '') } })
  if (!product) return { ok: false, error: 'Product not found.' }
  const customer = req?.customerId ? await prisma.productCustomer.findFirst({ where: { id: String(req.customerId), productId: product.id } }) : null
  if (req?.customerId && !customer) return { ok: false, error: 'Customer not found for this product.' }
  const subject = String(req?.subject ?? '').trim().slice(0, 200)
  const text = String(req?.text ?? '').trim().slice(0, 10000)
  if (subject.length < 3 || !text) return { ok: false, error: 'Give a subject and what the customer wrote.' }
  const t = await prisma.supportTicket.create({ data: { productId: product.id, customerId: customer?.id ?? null, orderId: req?.orderId ? String(req.orderId) : null, subject, messages: [{ at: new Date().toISOString(), from: 'customer', text }] } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'support.opened', targetType: 'Product', targetId: product.id, details: { ticket: t.id, subject } } })
  return { ok: true, id: t.id }
}

export async function addTicketMessage(actor: Actor, req: { id?: unknown; from?: unknown; text?: unknown; status?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage support.' }
  const prisma = getPrisma()
  const t = await prisma.supportTicket.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!t) return { ok: false, error: 'Ticket not found.' }
  const text = String(req?.text ?? '').trim().slice(0, 10000)
  const from = req?.from === 'customer' ? 'customer' : 'you'
  const status = ['open', 'answered', 'closed'].includes(String(req?.status)) ? String(req?.status) : from === 'you' ? 'answered' : 'open'
  if (!text && req?.status === undefined) return { ok: false, error: 'Write the message.' }
  const messages = [...((t.messages as unknown as TicketMessage[]) ?? []), ...(text ? [{ at: new Date().toISOString(), from, text }] : [])]
  await prisma.supportTicket.update({ where: { id: t.id }, data: { messages: messages as never, status } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'support.updated', targetType: 'Product', targetId: t.productId, details: { ticket: t.id, status } } })
  return { ok: true }
}

// ── Releases and user guide ─────────────────────────────────────────────────

export async function listReleases(actor: Actor, req: { productId?: unknown } | undefined): Promise<{ releases: ReleaseRow[]; docs: string } | null> {
  if (!isAdmin(actor)) return null
  const p = await getPrisma().product.findUnique({ where: { id: String(req?.productId ?? '') }, select: { docs: true, releases: { orderBy: { createdAt: 'desc' } } } })
  if (!p) return null
  return { releases: p.releases.map((r) => ({ id: r.id, version: r.version, notes: r.notes, createdAt: r.createdAt.toISOString() })), docs: p.docs ?? '' }
}

/** Records a release (also done automatically when a package is made). The same version is never recorded twice. */
export async function recordRelease(productId: string, version: string, notes: string | null): Promise<void> {
  await getPrisma().productRelease.upsert({ where: { productId_version: { productId, version } }, create: { productId, version, notes }, update: {} })
}

export async function addRelease(actor: Actor, req: { productId?: unknown; version?: unknown; notes?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage releases.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.productId ?? '') } })
  if (!p) return { ok: false, error: 'Product not found.' }
  const version = String(req?.version ?? '').trim()
  if (!PRODUCT_VERSION_RE.test(version)) return { ok: false, error: 'Version like 1.2.0.' }
  if (await prisma.productRelease.findUnique({ where: { productId_version: { productId: p.id, version } } })) return { ok: false, error: `Version ${version} is already recorded.` }
  await prisma.productRelease.create({ data: { productId: p.id, version, notes: String(req?.notes ?? '').slice(0, 20000) || null } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'release.recorded', targetType: 'Product', targetId: p.id, details: { version } } })
  return { ok: true }
}

export async function saveDocs(actor: Actor, req: { productId?: unknown; docs?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators edit documentation.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.productId ?? '') } })
  if (!p) return { ok: false, error: 'Product not found.' }
  const docs = String(req?.docs ?? '').slice(0, 200000)
  await prisma.product.update({ where: { id: p.id }, data: { docs: docs || null } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.docs', targetType: 'Product', targetId: p.id, details: { chars: docs.length } } })
  return { ok: true }
}

