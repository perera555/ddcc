import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { paths } from '../core/paths'
import { newIdentityKey } from './pair-protocol'
import { newExchangeKey } from './sync-protocol'
import { secureStorageReady } from '../core/secure-storage'

/**
 * This computer's permanent DDCC identity (a random id, created once).
 *
 * It is kept in the data folder, encrypted with Windows (DPAPI) for this computer and user. A copy of
 * the data folder on another computer therefore cannot read it: that computer gets its own new
 * identity instead of pretending to be this one (two computers with one identity would break sync).
 */
export interface ComputerIdentity {
  id: string
  /** True when an identity file existed but belonged to another computer or user (copied data folder). */
  replacedCopy: boolean
  /** True when it was created on this start. */
  created: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

let cached: ComputerIdentity | null = null

/** Reads or creates the identity stored in `file` (exported for the tests). */
export function loadIdentity(file: string): ComputerIdentity {
  const protect = secureStorageReady()
  let replacedCopy = false
  if (existsSync(file)) {
    try {
      const raw = readFileSync(file)
      const id = protect ? safeStorage.decryptString(raw) : raw.toString('utf8').trim()
      if (UUID.test(id)) return { id, replacedCopy: false, created: false }
    } catch {
      // Not readable here: written on another computer or by another Windows user.
    }
    replacedCopy = true
  }
  const id = randomUUID()
  writeFileSync(file, protect ? safeStorage.encryptString(id) : id)
  return { id, replacedCopy, created: true }
}

export function thisComputer(): ComputerIdentity {
  cached ??= loadIdentity(join(paths.config, 'computer-id.bin'))
  return cached
}

export interface ComputerKey {
  publicKey: string
  privateKey: string
  /** X25519 key for encrypting sync messages (added in Phase 7 step 3; created when missing). */
  exchangePublic: string
  exchangePrivate: string
}

let cachedKey: ComputerKey | null = null

/**
 * This computer's signing key (Ed25519) for pairing and sync. Encrypted like the identity; a copy from
 * another computer cannot be read, so a new key is made (the other computers then no longer trust it,
 * which is the point: they must pair with the new computer again).
 */
export function loadKey(file: string): ComputerKey & { created: boolean } {
  const protect = secureStorageReady()
  if (existsSync(file)) {
    try {
      const raw = readFileSync(file)
      const k = JSON.parse(protect ? safeStorage.decryptString(raw) : raw.toString('utf8')) as ComputerKey
      if (typeof k.publicKey === 'string' && typeof k.privateKey === 'string') {
        if (typeof k.exchangePublic === 'string' && typeof k.exchangePrivate === 'string') return { ...k, created: false }
        // Older key file: keep the signing key (other computers trust it) and add the exchange key.
        const x = newExchangeKey()
        const full = { publicKey: k.publicKey, privateKey: k.privateKey, exchangePublic: x.publicKey, exchangePrivate: x.privateKey }
        const text = JSON.stringify(full)
        writeFileSync(file, protect ? safeStorage.encryptString(text) : text)
        return { ...full, created: false }
      }
    } catch {
      // Not readable here: a new key follows.
    }
  }
  const id = newIdentityKey()
  const x = newExchangeKey()
  const k = { publicKey: id.publicKey, privateKey: id.privateKey, exchangePublic: x.publicKey, exchangePrivate: x.privateKey }
  const text = JSON.stringify(k)
  writeFileSync(file, protect ? safeStorage.encryptString(text) : text)
  return { ...k, created: true }
}

export function thisComputerKey(): ComputerKey {
  if (!cachedKey) {
    const { created: _c, ...k } = loadKey(join(paths.config, 'computer-key.bin'))
    cachedKey = k
  }
  return cachedKey
}
