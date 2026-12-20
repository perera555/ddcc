import { createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomInt, scrypt, sign, timingSafeEqual, verify } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'

/**
 * The pairing protocol between two DDCC computers (pure: Node crypto only, no Electron).
 *
 * 1. The administrator opens pairing on computer A; A shows a one-time code (10 characters, ~50 bits).
 * 2. Computer B asks A for its id, public key and a random salt ("info"), then sends "hello" with its own
 *    id and public key and a proof: an HMAC made with a key derived from the code (scrypt, slow on purpose,
 *    so a recorded exchange cannot be used to guess the code quickly). The code itself is never sent.
 * 3. A checks the proof (5 wrong codes close pairing), records B as "waiting for approval" and answers with
 *    its own proof, so B knows it reached the computer that shows the code and not an impostor.
 * 4. After that both sides only trust messages signed with the other's Ed25519 key (status polling now,
 *    sync later). The administrator approves B on A.
 */

export const PAIR_VERSION = 1
export const PAIR_PORT = 54340
export const PAIR_WINDOW_MS = 15 * 60000
export const PAIR_MAX_ATTEMPTS = 5
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no 0/O, 1/I/L
const CODE_LEN = 10

export function newPairingCode(): string {
  let s = ''
  for (let i = 0; i < CODE_LEN; i++) s += ALPHABET[randomInt(ALPHABET.length)]
  return s
}

export const formatCode = (c: string): string => `${c.slice(0, 5)}-${c.slice(5)}`

/** Accepts what a person types (spaces, dashes, lower case); null when it cannot be a code. */
export function normaliseCode(input: unknown): string | null {
  const c = String(input ?? '').toUpperCase().replace(/[\s-]/g, '')
  return c.length === CODE_LEN && [...c].every((ch) => ALPHABET.includes(ch)) ? c : null
}

/** The shared key both computers derive from the code and A's salt. */
export function pairingKey(code: string, salt: string): Promise<Buffer> {
  return new Promise((ok, fail) =>
    scrypt(code, `ddcc-pair|${salt}`, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? fail(err) : ok(key)))
  )
}

const mac = (key: Buffer, parts: string[]): string => createHmac('sha256', key).update(['ddcc-pair-1', ...parts].join('\n')).digest('base64url')

export const helloProof = (key: Buffer, aId: string, bId: string, bPublicKey: string, nonce: string): string => mac(key, ['hello', aId, bId, bPublicKey, nonce])
export const welcomeProof = (key: Buffer, aId: string, aPublicKey: string, bId: string, nonce: string): string => mac(key, ['welcome', aId, aPublicKey, bId, nonce])

export function sameProof(a: unknown, b: string): boolean {
  const x = Buffer.from(String(a ?? ''))
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** A computer's long-term signing key (Ed25519), as base64 DER. */
export function newIdentityKey(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  }
}

/** Short fingerprint people can compare on both screens. */
export function fingerprintOf(publicKey: string): string {
  const hex = createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').toUpperCase()
  return hex.slice(0, 20).match(/.{4}/g)!.join(' ')
}

export function isPublicKey(k: unknown): k is string {
  if (typeof k !== 'string' || k.length > 120) return false
  try {
    return createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType === 'ed25519'
  } catch {
    return false
  }
}

export function signText(privateKey: string, text: string): string {
  return sign(null, Buffer.from(text), createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' })).toString('base64')
}

export function verifyText(publicKey: string, text: string, signature: unknown): boolean {
  try {
    return verify(null, Buffer.from(text), createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }), Buffer.from(String(signature ?? ''), 'base64'))
  } catch {
    return false
  }
}

export type PairStatus = 'PENDING' | 'APPROVED' | 'UNKNOWN'
export const statusText = (aId: string, bId: string, ts: number): string => `ddcc-pair-1|status|${aId}|${bId}|${ts}`
export const statusReplyText = (aId: string, bId: string, status: PairStatus, central: boolean, ts: number): string =>
  `ddcc-pair-1|status-reply|${aId}|${bId}|${status}|${central}|${ts}`
/** Signed messages older or newer than this are refused (replay protection). */
export const CLOCK_SKEW_MS = 2 * 60000

/** Computer ids are random UUIDs; names and other fields are checked before use. */
export const isComputerId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)
export const cleanText = (v: unknown, max: number): string => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * Addresses of your own network: private IPv4 ranges, loopback, link-local, IPv6 unique-local, and the
 * 100.64.0.0/10 range used by mesh VPNs such as Tailscale. Everything else (the internet) is refused.
 */
export function isPrivateAddress(ip: string): boolean {
  let a = String(ip ?? '').trim().toLowerCase()
  if (a.startsWith('::ffff:')) a = a.slice(7)
  if (isIPv4(a)) {
    const [x, y] = a.split('.').map(Number) as [number, number]
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254) || (x === 100 && y >= 64 && y <= 127)
  }
  if (isIPv6(a)) return a === '::1' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe[89ab][0-9a-f]:/.test(a)
  return false
}

/** "192.168.1.20", "192.168.1.20:54340", "office-pc", "[fd00::5]:54340" → host and port; null when not usable. */
export function parseAddress(input: unknown): { host: string; port: number } | null {
  const s = String(input ?? '').trim()
  let host = s
  let port = PAIR_PORT
  const v6 = /^\[([0-9a-fA-F:]+)\](?::(\d{1,5}))?$/.exec(s)
  if (v6) {
    host = v6[1]!
    if (v6[2]) port = Number(v6[2])
  } else if (!isIPv6(s)) {
    const m = /^([A-Za-z0-9.-]{1,253})(?::(\d{1,5}))?$/.exec(s)
    if (!m) return null
    host = m[1]!
    if (m[2]) port = Number(m[2])
  }
  if (!(port >= 1 && port <= 65535)) return null
  return { host, port }
}
