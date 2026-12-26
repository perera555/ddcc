import { safeStorage } from 'electron'

/**
 * Whether DDCC can keep passwords, keys and tokens encrypted on this computer:
 *  - Windows: DPAPI (Windows secure storage)
 *  - Mac: the macOS Keychain
 *  - Linux: a keyring (GNOME Keyring / KWallet through libsecret). Electron's "basic_text" fallback
 *    uses a fixed key and is NOT real protection, so it counts as not available.
 * DDCC never stores a secret in plain text: when this is false, it refuses and says why.
 */
export function secureStorageReady(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform === 'linux') {
    const backend = safeStorage.getSelectedStorageBackend()
    if (backend === 'basic_text' || backend === 'unknown') return false
  }
  return true
}

/** The protection's name, for messages. */
export function secureStorageName(): string {
  return process.platform === 'win32' ? 'Windows secure storage' : process.platform === 'darwin' ? 'The macOS Keychain' : 'A keyring (GNOME Keyring or KWallet)'
}

/** What to do when it is missing (Linux: usually a desktop without a keyring, or a locked one). */
export function secureStorageHelp(): string {
  return process.platform === 'linux'
    ? ' Install and unlock GNOME Keyring or KWallet (most desktops have one), then start DDCC again.'
    : ''
}
