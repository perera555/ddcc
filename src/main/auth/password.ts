import { randomBytes } from 'node:crypto'
import { argon2id, argon2Verify } from 'hash-wasm'

/**
 * Argon2id password hashing (OWASP recommended parameters: 19 MiB memory, 2 passes).
 * The stored value is the standard encoded form: $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>.
 * Plain-text passwords are never stored or logged.
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2id({
    password,
    salt: randomBytes(16),
    parallelism: 1,
    iterations: 2,
    memorySize: 19456,
    hashLength: 32,
    outputType: 'encoded'
  })
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash })
  } catch {
    return false
  }
}
