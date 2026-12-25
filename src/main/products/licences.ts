import { safeStorage } from 'electron'
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto'
import type { ActionResult } from '../../shared/ipc'
import { LICENCE_TYPES, type IssueLicenceInput, type LicenceCheck, type LicencePayload, type LicenceRow, type LicenceType } from '../../shared/licences'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Phase 15 step 1: licences for your own products. Keys are signed with an Ed25519 key that DDCC makes once and
 * keeps encrypted (Windows DPAPI); the product checks them offline with the public key. Device activations are
 * signed the same way and limited per licence. Revocation is recorded here and published as a signed list –
 * an offline copy only learns of it when it receives the new list (said plainly in the interface).
 * This is customer licensing only; it never affects DDCC's own users, plans or administrator access.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const SCOPE = 'licensing'
const NAME = 'signing-key'
const b64 = (b: Buffer | string): string => Buffer.from(b).toString('base64url')

async function signingKey(create: boolean): Promise<KeyObject | null> {
  const prisma = getPrisma()
  const s = await prisma.secret.findUnique({ where: { scope_name: { scope: SCOPE, name: NAME } } })
  if (s) {
    try {
      return createPrivateKey(safeStorage.decryptString(Buffer.from(s.encryptedValue)))
    } catch {
      throw new Error('The licence signing key was made on another computer or Windows account and cannot be read here. Licences must be issued on the computer that holds it.')
    }
  }
  if (!create) return null
  const { privateKey } = generateKeyPairSync('ed25519')
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  await prisma.secret.create({ data: { scope: SCOPE, name: NAME, encryptedValue: new Uint8Array(safeStorage.encryptString(pem)) } })
  return privateKey
}

const seal = (prefix: string, payload: object, key: KeyObject): string => {
  const head = `${prefix}.${b64(JSON.stringify(payload))}`
  return `${head}.${b64(sign(null, Buffer.from(head), key))}`
}

function open<T>(token: string, prefix: string, pub: KeyObject): T | null {
  const parts = token.trim().split('.')
  if (parts.length !== 3 || parts[0] !== prefix) return null
  try {
    if (!verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), pub, Buffer.from(parts[2], 'base64url'))) return null
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as T
  } catch {
    return null
  }
}

/** The public key (PEM) the product uses to check keys offline. Made on first use. */
export async function licencePublicKey(actor: Actor): Promise<{ ok: true; pem: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage licences.' }
  try {
    const key = await signingKey(true)
    return { ok: true, pem: createPublicKey(key!).export({ type: 'spki', format: 'pem' }).toString() }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** For packaging: the public key PEM, if licences were ever set up (never creates one). */
export async function existingPublicKeyPem(): Promise<string | null> {
  try {
    const key = await signingKey(false)
    return key ? createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString() : null
  } catch {
    return null
  }
}

const stateOf = (l: { revokedAt: Date | null; expiresAt: Date | null }): LicenceRow['state'] => (l.revokedAt ? 'revoked' : l.expiresAt && l.expiresAt < new Date() ? 'expired' : 'active')

export async function listLicences(actor: Actor, req: { productId?: unknown } | undefined): Promise<LicenceRow[] | null> {
  if (!isAdmin(actor)) return null
  const rows = await getPrisma().productLicence.findMany({
    where: req?.productId ? { productId: String(req.productId) } : {},
    include: { product: { select: { name: true } }, customer: { select: { name: true } }, activations: { orderBy: { createdAt: 'desc' } } },
    orderBy: { issuedAt: 'desc' }
  })
  return rows.map((l) => ({
    id: l.id,
    productId: l.productId,
    productName: l.product.name,
    customerId: l.customerId,
    customerName: l.customer?.name ?? null,
    type: l.type as LicenceType,
    holder: l.holder,
    maxDevices: l.maxDevices,
    issuedAt: l.issuedAt.toISOString(),
    expiresAt: l.expiresAt?.toISOString() ?? null,
    revokedAt: l.revokedAt?.toISOString() ?? null,
    revokeReason: l.revokeReason,
    key: l.key,
    notes: l.notes,
    state: stateOf(l),
    activeDevices: l.activations.filter((a) => !a.deactivatedAt).length,
    activations: l.activations.map((a) => ({ id: a.id, deviceId: a.deviceId, deviceName: a.deviceName, token: a.token, createdAt: a.createdAt.toISOString(), deactivatedAt: a.deactivatedAt?.toISOString() ?? null }))
  }))
}

export async function issueLicence(actor: Actor, req: Partial<IssueLicenceInput> | undefined): Promise<{ ok: true; id: string; key: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators issue licences.' }
  const prisma = getPrisma()
  const product = await prisma.product.findUnique({ where: { id: String(req?.productId ?? '') } })
  if (!product) return { ok: false, error: 'Product not found.' }
  const type = String(req?.type ?? '') as LicenceType
  const def = LICENCE_TYPES[type]
  if (!def) return { ok: false, error: 'Choose the licence type.' }
  const customer = req?.customerId ? await prisma.productCustomer.findFirst({ where: { id: String(req.customerId), productId: product.id } }) : null
  if (req?.customerId && !customer) return { ok: false, error: 'Customer not found for this product.' }
  if (type === 'customer' && !customer) return { ok: false, error: 'A customer-specific licence needs a customer.' }
  const holder = (String(req?.holder ?? '').trim() || customer?.name || '').slice(0, 120)
  if (holder.length < 2 || /[<>]/.test(holder)) return { ok: false, error: 'Name the licence holder (2–120 characters).' }
  const devices = Math.floor(Number(req?.maxDevices))
  if (!Number.isFinite(devices) || devices < 1 || devices > 10000) return { ok: false, error: 'Devices: 1 to 10000.' }
  let expiresAt: Date | null = null
  const on = String(req?.expiresOn ?? '').trim()
  if (on) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(`${on}T23:59:59Z`))) return { ok: false, error: 'Expiry date as yyyy-mm-dd.' }
    expiresAt = new Date(`${on}T23:59:59Z`)
    if (expiresAt < new Date()) return { ok: false, error: 'The expiry date is in the past.' }
  }
  if (def.needsExpiry && !expiresAt) return { ok: false, error: `A ${def.label.toLowerCase()} licence needs an expiry date.` }
  if (def.noExpiry && expiresAt) return { ok: false, error: 'A lifetime licence has no expiry date.' }
  let key: import('node:crypto').KeyObject
  try {
    key = (await signingKey(true))!
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  const lid = `L-${randomBytes(9).toString('base64url')}`
  const payload: LicencePayload = { v: 1, lid, product: product.name, pid: product.id, ver: product.version.split('.')[0], holder, type, devices, iat: new Date().toISOString(), exp: expiresAt?.toISOString() ?? null }
  const signed = seal('DDCC-LIC1', payload, key)
  const l = await prisma.productLicence.create({ data: { id: lid, productId: product.id, customerId: customer?.id ?? null, type, holder, maxDevices: devices, expiresAt, key: signed, notes: String(req?.notes ?? '').slice(0, 2000) || null, createdById: actor.id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'licence.issued', targetType: 'Product', targetId: product.id, details: { licence: l.id, type, holder, devices, expires: expiresAt?.toISOString() ?? null } } })
  return { ok: true, id: l.id, key: signed }
}

/** Activates a device (the device id the product shows its user). Refused when all seats are used. */
export async function activateLicence(actor: Actor, req: { licenceId?: unknown; deviceId?: unknown; deviceName?: unknown } | undefined): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage licences.' }
  const prisma = getPrisma()
  const l = await prisma.productLicence.findUnique({ where: { id: String(req?.licenceId ?? '') }, include: { activations: true } })
  if (!l) return { ok: false, error: 'Licence not found.' }
  const st = stateOf(l)
  if (st !== 'active') return { ok: false, error: `The licence is ${st}.` }
  const deviceId = String(req?.deviceId ?? '').trim()
  if (!/^[\w:.-]{6,128}$/.test(deviceId)) return { ok: false, error: 'Device id: 6–128 letters, digits or : . - _ (as the product shows it).' }
  const active = l.activations.filter((a) => !a.deactivatedAt)
  const same = active.find((a) => a.deviceId === deviceId)
  if (same) return { ok: true, token: same.token }
  if (active.length >= l.maxDevices) return { ok: false, error: `All ${l.maxDevices} device(s) of this licence are in use. Deactivate one first.` }
  let key: import('node:crypto').KeyObject
  try {
    key = (await signingKey(true))!
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  const token = seal('DDCC-ACT1', { v: 1, lid: l.id, device: deviceId, iat: new Date().toISOString(), exp: l.expiresAt?.toISOString() ?? null }, key)
  await prisma.licenceActivation.create({ data: { licenceId: l.id, deviceId, deviceName: String(req?.deviceName ?? '').slice(0, 120) || null, token } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'licence.activated', targetType: 'Product', targetId: l.productId, details: { licence: l.id, device: deviceId } } })
  return { ok: true, token }
}

export async function deactivateDevice(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage licences.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const prisma = getPrisma()
  const a = await prisma.licenceActivation.findUnique({ where: { id: String(req?.id ?? '') }, include: { licence: { select: { productId: true } } } })
  if (!a || a.deactivatedAt) return { ok: false, error: 'Activation not found or already ended.' }
  await prisma.licenceActivation.update({ where: { id: a.id }, data: { deactivatedAt: new Date() } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'licence.deactivated', targetType: 'Product', targetId: a.licence.productId, details: { licence: a.licenceId, device: a.deviceId } } })
  return { ok: true }
}

export async function revokeLicence(actor: Actor, req: { id?: unknown; reason?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage licences.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const reason = String(req?.reason ?? '').trim().slice(0, 500)
  if (reason.length < 3) return { ok: false, error: 'Give a reason for the revocation.' }
  const prisma = getPrisma()
  const l = await prisma.productLicence.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!l) return { ok: false, error: 'Licence not found.' }
  if (l.revokedAt) return { ok: false, error: 'Already revoked.' }
  await prisma.productLicence.update({ where: { id: l.id }, data: { revokedAt: new Date(), revokeReason: reason } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'licence.revoked', targetType: 'Product', targetId: l.productId, details: { licence: l.id, reason } } })
  return { ok: true }
}

/** A signed list of revoked licences of a product, to give to the product's installations (offline they cannot know otherwise). */
export async function revocationList(actor: Actor, req: { productId?: unknown } | undefined): Promise<{ ok: true; list: string; count: number } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators manage licences.' }
  const productId = String(req?.productId ?? '')
  const revoked = await getPrisma().productLicence.findMany({ where: { productId, revokedAt: { not: null } }, select: { id: true } })
  try {
    const key = (await signingKey(true))!
    return { ok: true, list: seal('DDCC-REV1', { v: 1, pid: productId, issued: new Date().toISOString(), revoked: revoked.map((r) => r.id) }, key), count: revoked.length }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** Checks any key with this DDCC's public key: genuine, expired, revoked. */
export async function checkLicence(actor: Actor, req: { key?: unknown } | undefined): Promise<LicenceCheck | null> {
  if (!isAdmin(actor)) return null
  let pub: KeyObject
  try {
    const k = await signingKey(false)
    if (!k) return { valid: false, payload: null, expired: false, revoked: false, known: false, message: 'No licence has been issued on this DDCC yet.' }
    pub = createPublicKey(k)
  } catch (e) {
    return { valid: false, payload: null, expired: false, revoked: false, known: false, message: (e as Error).message }
  }
  const payload = open<LicencePayload>(String(req?.key ?? ''), 'DDCC-LIC1', pub)
  if (!payload) return { valid: false, payload: null, expired: false, revoked: false, known: false, message: 'Not a genuine key from this DDCC (changed, cut short or signed by another key).' }
  const rec = await getPrisma().productLicence.findUnique({ where: { id: payload.lid } })
  const expired = !!payload.exp && new Date(payload.exp) < new Date()
  const revoked = !!rec?.revokedAt
  return { valid: true, payload, expired, revoked, known: !!rec, message: revoked ? `Genuine, but revoked: ${rec?.revokeReason}` : expired ? 'Genuine, but expired.' : 'Genuine and valid.' }
}
