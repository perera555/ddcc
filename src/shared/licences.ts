// Phase 15 step 1: licences for your own products (customer licensing – kept apart from DDCC's own users and plans).

export type LicenceType = 'personal' | 'professional' | 'business' | 'trial' | 'lifetime' | 'subscription' | 'customer'

export const LICENCE_TYPES: Record<LicenceType, { label: string; needsExpiry: boolean; noExpiry?: boolean; devices: number; days?: number }> = {
  personal: { label: 'Personal', needsExpiry: false, devices: 1 },
  professional: { label: 'Professional', needsExpiry: false, devices: 3 },
  business: { label: 'Business', needsExpiry: false, devices: 10 },
  trial: { label: 'Trial', needsExpiry: true, devices: 1, days: 30 },
  lifetime: { label: 'Lifetime', needsExpiry: false, noExpiry: true, devices: 1 },
  subscription: { label: 'Subscription', needsExpiry: true, devices: 1, days: 365 },
  customer: { label: 'Customer-specific', needsExpiry: false, devices: 1 }
}

/** What a licence key says (signed with this DDCC's private key; checkable offline with the public key). */
export interface LicencePayload {
  v: 1
  lid: string
  product: string
  pid: string
  /** Major version the licence covers, e.g. "2". */
  ver: string
  holder: string
  type: LicenceType
  devices: number
  iat: string
  exp: string | null
}

export interface LicenceActivationRow {
  id: string
  deviceId: string
  deviceName: string | null
  token: string
  createdAt: string
  deactivatedAt: string | null
}

export interface LicenceRow {
  id: string
  productId: string
  productName: string
  customerId: string | null
  customerName: string | null
  type: LicenceType
  holder: string
  maxDevices: number
  issuedAt: string
  expiresAt: string | null
  revokedAt: string | null
  revokeReason: string | null
  key: string
  notes: string | null
  state: 'active' | 'expired' | 'revoked'
  activeDevices: number
  activations: LicenceActivationRow[]
}

export interface IssueLicenceInput {
  productId: string
  customerId?: string
  holder?: string
  type: LicenceType
  maxDevices: number
  /** yyyy-mm-dd or empty. */
  expiresOn?: string
  notes?: string
}

export interface LicenceCheck {
  /** The signature matches this DDCC's key. */
  valid: boolean
  payload: LicencePayload | null
  expired: boolean
  revoked: boolean
  /** Known to this DDCC (issued here). */
  known: boolean
  message: string
}

/** Offline check for the product's own code (Node.js 16+). Shipped in packages as licence/verify-licence.js. */
export const VERIFY_LICENCE_JS = `// verify-licence.js - offline check of a licence key made by DDCC (Node.js 16 or newer).
// Usage: const { verifyLicence } = require('./verify-licence'); const r = verifyLicence(key, { activation, deviceId, revocationList })
'use strict'
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const PUBLIC_KEY = fs.readFileSync(path.join(__dirname, 'public-key.pem'), 'utf8')

function open(token, prefix) {
  const parts = String(token || '').trim().split('.')
  if (parts.length !== 3 || parts[0] !== prefix) return null
  const ok = crypto.verify(null, Buffer.from(parts[0] + '.' + parts[1]), PUBLIC_KEY, Buffer.from(parts[2], 'base64url'))
  if (!ok) return null
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) } catch { return null }
}

function verifyLicence(key, opts) {
  opts = opts || {}
  const lic = open(key, 'DDCC-LIC1')
  if (!lic) return { ok: false, reason: 'The licence key is not genuine.' }
  if (lic.exp && new Date(lic.exp) < new Date()) return { ok: false, reason: 'The licence has expired.', licence: lic }
  if (opts.revocationList) {
    const list = open(opts.revocationList, 'DDCC-REV1')
    if (list && Array.isArray(list.revoked) && list.revoked.indexOf(lic.lid) >= 0) return { ok: false, reason: 'The licence was revoked.', licence: lic }
  }
  if (opts.activation !== undefined) {
    const act = open(opts.activation, 'DDCC-ACT1')
    if (!act || act.lid !== lic.lid || (opts.deviceId && act.device !== opts.deviceId)) return { ok: false, reason: 'This device is not activated for the licence.', licence: lic }
  }
  return { ok: true, licence: lic }
}

module.exports = { verifyLicence }
`
