import { safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { secureStorageReady, secureStorageName, secureStorageHelp } from './secure-storage'

/**
 * Stores a small secret on disk encrypted with Windows DPAPI (via Electron safeStorage).
 * Only the same Windows user on the same computer can decrypt it.
 */
export function writeSecretFile(path: string, value: string): void {
  if (!secureStorageReady()) {
    throw new Error(`${secureStorageName()} is not available; refusing to store the secret in plain text${secureStorageHelp()}`)
  }
  writeFileSync(path, safeStorage.encryptString(value))
}

export function readSecretFile(path: string): string | null {
  if (!existsSync(path)) return null
  return safeStorage.decryptString(readFileSync(path))
}
