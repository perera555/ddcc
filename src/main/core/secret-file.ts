import { safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

/**
 * Stores a small secret on disk encrypted with Windows DPAPI (via Electron safeStorage).
 * Only the same Windows user on the same computer can decrypt it.
 */
export function writeSecretFile(path: string, value: string): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows secure storage is not available; refusing to store the secret in plain text')
  }
  writeFileSync(path, safeStorage.encryptString(value))
}

export function readSecretFile(path: string): string | null {
  if (!existsSync(path)) return null
  return safeStorage.decryptString(readFileSync(path))
}
