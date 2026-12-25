import { dialog, type WebContents, BrowserWindow } from 'electron'
import { copyFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { ActionResult } from '../../shared/ipc'
import { EMPTY_BRANDING, SECRET_KEY_RE, SETTING_KEY_RE, type ProductBranding, type ProductConfigPreview, type ProductCustomerRow, type ProductDetail, type ProductSetting } from '../../shared/products'
import type { Actor } from '../auth/auth-service'
import { paths } from '../core/paths'
import { getPrisma } from '../database/client'
import { scanText } from '../security/secret-scan'

/**
 * Phase 14 step 2: product branding, the settings every customer copy gets, and customers with their own
 * branding and values. Secrets are never kept here: setting names that point to passwords or keys are refused,
 * and values are checked with the secret rules. Logos are copied into DDCC's data folder (the project is untouched).
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const COLOR = /^#[0-9a-f]{6}$/i
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i
const URL_RE = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,24}(\/[^\s]*)?$/i
const LOGO_MAX = 2 * 1024 * 1024
export const productsRoot = (): string => join(paths.root, 'products')

type BrandingInput = Partial<Record<keyof ProductBranding, unknown>>

/** Checks branding fields; `partial` keeps only the fields given (customer overrides). */
function cleanBranding(b: BrandingInput | undefined, partial: boolean): { ok: true; value: Partial<ProductBranding> } | { ok: false; error: string } {
  const out: Partial<ProductBranding> = {}
  const text = (k: 'productName' | 'company' | 'copyright', max: number): string | null => {
    if (b?.[k] === undefined || b[k] === null) return null
    const v = String(b[k]).trim()
    if (v.length > max || /[<>\u0000-\u001f]/.test(v)) return `${k}: at most ${max} characters, no < or >.`
    if (v || !partial) out[k] = v
    return null
  }
  const err = text('productName', 80) ?? text('company', 120) ?? text('copyright', 200)
  if (err) return { ok: false, error: err }
  for (const k of ['website', 'supportEmail', 'primaryColor', 'accentColor'] as const) {
    if (b?.[k] === undefined || b[k] === null) continue
    const v = String(b[k]).trim()
    if (!v) {
      if (!partial) out[k] = k.endsWith('Color') ? EMPTY_BRANDING[k] : ''
      continue
    }
    if (k === 'website' && !URL_RE.test(v)) return { ok: false, error: 'Website: an https:// address.' }
    if (k === 'supportEmail' && !EMAIL.test(v)) return { ok: false, error: 'Support email is not an email address.' }
    if (k.endsWith('Color') && !COLOR.test(v)) return { ok: false, error: 'Colours like #2563eb.' }
    out[k] = v
  }
  return { ok: true, value: out }
}

/** A value must not be a secret: checked with the same rules as the credential review. */
function looksSecret(v: string): boolean {
  return scanText('value.txt', `value = "${v}"`).some((h) => h.severity === 'CRITICAL' || h.severity === 'HIGH')
}

function cleanSettings(list: unknown): { ok: true; value: ProductSetting[] } | { ok: false; error: string } {
  if (!Array.isArray(list)) return { ok: true, value: [] }
  if (list.length > 50) return { ok: false, error: 'At most 50 settings.' }
  const out: ProductSetting[] = []
  for (const s of list) {
    const key = String(s?.key ?? '').trim()
    if (!SETTING_KEY_RE.test(key)) return { ok: false, error: `"${key}": setting names in capitals, e.g. SITE_TITLE.` }
    if (SECRET_KEY_RE.test(key)) return { ok: false, error: `"${key}" looks like a password or key. Secrets are never stored in a product: the customer enters them when installing.` }
    if (out.some((x) => x.key === key)) return { ok: false, error: `"${key}" is listed twice.` }
    const label = String(s?.label ?? '').trim().slice(0, 120)
    const def = String(s?.default ?? '').slice(0, 500)
    if (def && looksSecret(def)) return { ok: false, error: `The default of ${key} looks like a key or password; it was not saved.` }
    out.push({ key, label: label || key, default: def })
  }
  return { ok: true, value: out }
}

const brandingOf = (v: unknown): ProductBranding => ({ ...EMPTY_BRANDING, ...((v as Partial<ProductBranding>) ?? {}) })

export async function productDetail(actor: Actor, req: { id?: unknown } | undefined): Promise<ProductDetail | null> {
  if (!isAdmin(actor)) return null
  const p = await getPrisma().product.findUnique({ where: { id: String(req?.id ?? '') }, include: { customers: { orderBy: { name: 'asc' } } } })
  if (!p) return null
  return {
    id: p.id,
    name: p.name,
    version: p.version,
    branding: brandingOf(p.branding),
    settings: (p.settings as ProductSetting[] | null) ?? [],
    customers: p.customers.map((c) => ({ id: c.id, name: c.name, email: c.email, branding: (c.branding as Partial<ProductBranding>) ?? {}, values: (c.values as Record<string, string>) ?? {}, notes: c.notes }))
  }
}

export async function saveBranding(actor: Actor, req: { id?: unknown; branding?: BrandingInput; settings?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators change products.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!p) return { ok: false, error: 'Product not found.' }
  const b = cleanBranding(req?.branding, false)
  if (!b.ok) return b
  const st = cleanSettings(req?.settings)
  if (!st.ok) return st
  const branding = { ...brandingOf(p.branding), ...b.value, logo: brandingOf(p.branding).logo }
  await prisma.product.update({ where: { id: p.id }, data: { branding: branding as never, settings: st.value as never } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.branded', targetType: 'Product', targetId: p.id, details: { settings: st.value.map((s) => s.key) } } })
  return { ok: true }
}

export async function pickLogo(sender: WebContents): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const opts = { title: 'Choose a logo', properties: ['openFile' as const], filters: [{ name: 'Logo (PNG, JPG, SVG)', extensions: ['png', 'jpg', 'jpeg', 'svg'] }] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? null : (r.filePaths[0] ?? null)
}

/** The file must really be a PNG, JPEG or a script-free SVG, at most 2 MB. */
function logoKind(path: string): { ok: true; ext: string } | { ok: false; error: string } {
  if (!existsSync(path) || !statSync(path).isFile()) return { ok: false, error: 'File not found.' }
  if (statSync(path).size > LOGO_MAX) return { ok: false, error: 'The logo is larger than 2 MB.' }
  const head = Buffer.alloc(8)
  const fd = openSync(path, 'r')
  readSync(fd, head, 0, 8, 0)
  closeSync(fd)
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ok: true, ext: '.png' }
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { ok: true, ext: '.jpg' }
  if (extname(path).toLowerCase() === '.svg') {
    const t = readFileSync(path, 'utf8')
    if (!/<svg[\s>]/i.test(t)) return { ok: false, error: 'Not an SVG image.' }
    if (/<script|\son\w+\s*=|javascript:|<foreignObject|xlink:href\s*=\s*["']https?:|href\s*=\s*["']https?:/i.test(t)) return { ok: false, error: 'The SVG contains scripts or outside links; export a plain SVG.' }
    return { ok: true, ext: '.svg' }
  }
  return { ok: false, error: 'Use a PNG, JPG or SVG image.' }
}

export async function setLogo(actor: Actor, req: { id?: unknown; customerId?: unknown; path?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators change products.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!p) return { ok: false, error: 'Product not found.' }
  const customer = req?.customerId ? await prisma.productCustomer.findFirst({ where: { id: String(req.customerId), productId: p.id } }) : null
  if (req?.customerId && !customer) return { ok: false, error: 'Customer not found.' }
  const clear = req?.path === null || req?.path === ''
  let file: string | null = null
  if (!clear) {
    const src = String(req?.path ?? '')
    const k = logoKind(src)
    if (!k.ok) return k
    const dir = join(productsRoot(), p.id)
    mkdirSync(dir, { recursive: true })
    // A new name each time: the old logo file stays (DDCC deletes nothing), only the setting changes.
    file = `logo-${customer ? customer.id : 'product'}-${Date.now()}${k.ext}`
    copyFileSync(src, join(dir, file))
  }
  if (customer) await prisma.productCustomer.update({ where: { id: customer.id }, data: { branding: { ...((customer.branding as object) ?? {}), logo: file } as never } })
  else await prisma.product.update({ where: { id: p.id }, data: { branding: { ...brandingOf(p.branding), logo: file } as never } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.logo', targetType: 'Product', targetId: p.id, details: { customer: customer?.name ?? null, cleared: clear } } })
  return { ok: true }
}

/** The logo as a data: address for the preview (only files inside DDCC's products folder). */
export async function logoData(actor: Actor, req: { id?: unknown; file?: unknown } | undefined): Promise<string | null> {
  if (!isAdmin(actor)) return null
  const file = String(req?.file ?? '')
  if (!/^logo-[\w-]+\.(png|jpg|svg)$/.test(file)) return null
  const path = join(productsRoot(), String(req?.id ?? '').replace(/[^\w-]/g, ''), file)
  if (!existsSync(path)) return null
  const mime = file.endsWith('.png') ? 'image/png' : file.endsWith('.jpg') ? 'image/jpeg' : 'image/svg+xml'
  return `data:${mime};base64,${readFileSync(path).toString('base64')}`
}

export async function saveCustomer(actor: Actor, req: { productId?: unknown; id?: unknown; name?: unknown; email?: unknown; branding?: BrandingInput; values?: unknown; notes?: unknown } | undefined): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage customers.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.productId ?? '') } })
  if (!p) return { ok: false, error: 'Product not found.' }
  const name = String(req?.name ?? '').trim()
  if (name.length < 2 || name.length > 120 || /[<>]/.test(name)) return { ok: false, error: 'Customer name: 2–120 characters.' }
  const email = String(req?.email ?? '').trim()
  if (email && !EMAIL.test(email)) return { ok: false, error: 'Email is not an email address.' }
  const b = cleanBranding(req?.branding, true)
  if (!b.ok) return b
  const settings = (p.settings as ProductSetting[] | null) ?? []
  const values: Record<string, string> = {}
  for (const [k, v] of Object.entries((req?.values as Record<string, unknown>) ?? {})) {
    if (!settings.some((s) => s.key === k)) return { ok: false, error: `${k} is not one of the product's settings.` }
    const val = String(v ?? '').slice(0, 500)
    if (val && looksSecret(val)) return { ok: false, error: `The value of ${k} looks like a key or password; it was not saved. Secrets are entered by the customer at installation.` }
    if (val) values[k] = val
  }
  const notes = String(req?.notes ?? '').slice(0, 2000) || null
  const id = req?.id ? String(req.id) : null
  const clash = await prisma.productCustomer.findFirst({ where: { productId: p.id, name, ...(id ? { NOT: { id } } : {}) } })
  if (clash) return { ok: false, error: `${name} is already a customer of this product.` }
  if (id) {
    const cur = await prisma.productCustomer.findFirst({ where: { id, productId: p.id } })
    if (!cur) return { ok: false, error: 'Customer not found.' }
    const logo = (cur.branding as Partial<ProductBranding> | null)?.logo
    await prisma.productCustomer.update({ where: { id }, data: { name, email: email || null, branding: { ...b.value, ...(logo ? { logo } : {}) } as never, values, notes } })
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.customerUpdated', targetType: 'Product', targetId: p.id, details: { customer: name } } })
    return { ok: true, id }
  }
  const c = await prisma.productCustomer.create({ data: { productId: p.id, name, email: email || null, branding: b.value as never, values, notes } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.customerAdded', targetType: 'Product', targetId: p.id, details: { customer: name } } })
  return { ok: true, id: c.id }
}

export async function removeCustomer(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage customers.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const prisma = getPrisma()
  const c = await prisma.productCustomer.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!c) return { ok: false, error: 'Customer not found.' }
  if (await prisma.productOrder.count({ where: { customerId: c.id } })) return { ok: false, error: `${c.name} has orders; their records stay, so the customer cannot be removed.` }
  await prisma.productCustomer.delete({ where: { id: c.id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.customerRemoved', targetType: 'Product', targetId: c.productId, details: { customer: c.name } } })
  return { ok: true }
}

/** The branding and settings a package for this customer (or the general product) would carry. */
export async function configPreview(actor: Actor, req: { id?: unknown; customerId?: unknown } | undefined): Promise<ProductConfigPreview | null> {
  const d = await productDetail(actor, req)
  if (!d) return null
  const c = req?.customerId ? d.customers.find((x) => x.id === String(req.customerId)) : null
  if (req?.customerId && !c) return null
  const branding: ProductBranding = { ...d.branding, ...(c?.branding ?? {}) }
  if (!branding.productName) branding.productName = d.name
  const settings: Record<string, string> = {}
  const empty: string[] = []
  for (const s of d.settings) {
    const v = c?.values[s.key] ?? s.default
    settings[s.key] = v
    if (!v) empty.push(s.key)
  }
  return { customer: c?.name ?? null, branding, settings, empty }
}

export type { ProductCustomerRow }
