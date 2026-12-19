import { createHash } from 'node:crypto'
import { arch, hostname, platform, userInfo } from 'node:os'

/**
 * Identifies this computer for the "devices" list. The fingerprint is a one-way hash, so the
 * stored value reveals nothing; the visible name is the computer name.
 */
export function thisDevice(): { name: string; fingerprint: string } {
  let account = ''
  try {
    account = userInfo().username
  } catch {
    // Some Windows accounts have no readable profile name; the hash still works without it.
  }
  const name = hostname() || 'This computer'
  const fingerprint = createHash('sha256').update(`ddcc-device|${name}|${account}|${platform()}|${arch()}`).digest('hex')
  return { name: name.slice(0, 100), fingerprint }
}
