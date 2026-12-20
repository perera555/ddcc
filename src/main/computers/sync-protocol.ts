import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto'
import { CLOCK_SKEW_MS, signText, verifyText } from './pair-protocol'

/**
 * Sync messages between paired computers (pure: Node crypto only).
 *
 * Each request carries a fresh X25519 key; with the receiving computer's X25519 key (published signed by
 * its Ed25519 key) both sides derive an AES-256-GCM key. The request is signed by the sender's Ed25519 key
 * (sender, receiver, time, nonce, ciphertext hash), the reply by the receiver's. So users' data, password
 * hashes included, never travel readable, and a computer that was not paired cannot read, send or replay.
 */

export const SYNC_PORT = 54350
export const SYNC_PORTS = Array.from({ length: 10 }, (_, i) => SYNC_PORT + i)
export type SyncOp = 'push' | 'pull'

export function newExchangeKey(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('x25519')
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  }
}

const pub = (k: string) => createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' })
const priv = (k: string) => createPrivateKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'pkcs8' })
const sha = (b: string): string => createHash('sha256').update(b).digest('base64url')

export const exchangeKeyText = (id: string, x: string): string => `ddcc-sync-1|x25519|${id}|${x}`

function derive(secret: Buffer, nonce: string, from: string, to: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.from(nonce), Buffer.from(`ddcc-sync-1|${from}|${to}`), 32))
}

function seal(key: Buffer, aad: string, data: unknown): { iv: string; ct: string } {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(Buffer.from(aad))
  const body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final(), c.getAuthTag()])
  return { iv: iv.toString('base64'), ct: body.toString('base64') }
}

function unseal(key: Buffer, aad: string, iv: string, ct: string): unknown {
  const raw = Buffer.from(ct, 'base64')
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'))
  d.setAAD(Buffer.from(aad))
  d.setAuthTag(raw.subarray(raw.length - 16))
  return JSON.parse(Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8'))
}

export interface SyncEnvelope {
  from: string
  to: string
  ts: number
  nonce: string
  eph: string
  iv: string
  ct: string
  sig: string
}

const requestText = (op: SyncOp, e: Omit<SyncEnvelope, 'sig' | 'iv'>): string => `ddcc-sync-1|${op}|${e.from}|${e.to}|${e.ts}|${e.nonce}|${e.eph}|${sha(e.ct)}`
const replyText = (op: SyncOp, from: string, to: string, nonce: string, ct: string): string => `ddcc-sync-1|reply|${op}|${from}|${to}|${nonce}|${sha(ct)}`

/** Sender side: builds the request and returns the key to read the reply with. */
export function sealRequest(
  op: SyncOp,
  me: { id: string; signingKey: string },
  peer: { id: string; exchangeKey: string },
  data: unknown
): { envelope: SyncEnvelope; key: Buffer } {
  const eph = generateKeyPairSync('x25519')
  const nonce = randomBytes(16).toString('base64url')
  const key = derive(diffieHellman({ privateKey: eph.privateKey, publicKey: pub(peer.exchangeKey) }), nonce, me.id, peer.id)
  const { iv, ct } = seal(key, `request|${op}`, data)
  const base = { from: me.id, to: peer.id, ts: Date.now(), nonce, eph: eph.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), ct }
  return { envelope: { ...base, iv, sig: signText(me.signingKey, requestText(op, base)) }, key }
}

/** Receiver side: checks the signature and time, then decrypts. Null when anything is wrong. */
export function openRequest(op: SyncOp, e: SyncEnvelope, me: { id: string; exchangePrivate: string }, senderSigningKey: string): { data: unknown; key: Buffer } | null {
  try {
    if (e.to !== me.id || Math.abs(Date.now() - Number(e.ts)) > CLOCK_SKEW_MS) return null
    if (!verifyText(senderSigningKey, requestText(op, e), e.sig)) return null
    const key = derive(diffieHellman({ privateKey: priv(me.exchangePrivate), publicKey: pub(e.eph) }), e.nonce, e.from, e.to)
    return { data: unseal(key, `request|${op}`, e.iv, e.ct), key }
  } catch {
    return null
  }
}

export function sealReply(op: SyncOp, key: Buffer, me: { id: string; signingKey: string }, requester: string, nonce: string, data: unknown): { iv: string; ct: string; sig: string } {
  const { iv, ct } = seal(key, `reply|${op}`, data)
  return { iv, ct, sig: signText(me.signingKey, replyText(op, me.id, requester, nonce, ct)) }
}

export function openReply(op: SyncOp, key: Buffer, peer: { id: string; signingKey: string }, me: string, nonce: string, r: { iv?: unknown; ct?: unknown; sig?: unknown }): unknown | null {
  try {
    if (typeof r.iv !== 'string' || typeof r.ct !== 'string' || !verifyText(peer.signingKey, replyText(op, peer.id, me, nonce, r.ct), r.sig)) return null
    return unseal(key, `reply|${op}`, r.iv, r.ct)
  } catch {
    return null
  }
}
