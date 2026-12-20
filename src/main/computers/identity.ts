import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { paths } from '../core/paths'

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
  const protect = safeStorage.isEncryptionAvailable()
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
