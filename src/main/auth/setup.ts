import type { SetupResult, SetupStatus } from '../../shared/ipc'
import { normaliseAccount, validateAccount, type AccountInput } from '../../shared/validation'
import { getPrisma } from '../database/client'
import { getDbStatus } from '../database/postgres-manager'
import { hashPassword } from './password'

const SETUP_LOCK = 72417002

export async function getSetupStatus(): Promise<SetupStatus> {
  if (getDbStatus().state !== 'running') return { dbReady: false, needsSetup: false }
  const owners = await getPrisma().user.count({ where: { role: 'OWNER' } })
  return { dbReady: true, needsSetup: owners === 0 }
}

/**
 * Creates the Owner (main administrator). Only possible while no Owner exists:
 * checked inside a locked transaction, and guaranteed again by a unique index in the database.
 */
export async function createOwner(raw: AccountInput): Promise<SetupResult> {
  if (getDbStatus().state !== 'running') return { ok: false, error: 'The database is not running yet.' }

  const input = normaliseAccount({
    fullName: String(raw?.fullName ?? ''),
    email: String(raw?.email ?? ''),
    username: String(raw?.username ?? ''),
    password: String(raw?.password ?? '')
  })
  const fieldErrors = validateAccount(input)
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Please correct the highlighted fields.', fieldErrors }

  const passwordHash = await hashPassword(input.password)
  const prisma = getPrisma()

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SETUP_LOCK})`
    if ((await tx.user.count({ where: { role: 'OWNER' } })) > 0) {
      return { ok: false, error: 'Setup has already been completed.' } satisfies SetupResult
    }
    const owner = await tx.user.create({
      data: {
        fullName: input.fullName,
        email: input.email,
        username: input.username,
        passwordHash,
        role: 'OWNER',
        status: 'ACTIVE',
        accessType: 'FREE'
      },
      select: { id: true }
    })
    await tx.auditLog.create({
      data: { actorId: owner.id, action: 'setup.ownerCreated', targetType: 'User', targetId: owner.id }
    })
    await tx.setting.upsert({
      where: { key: 'setup.completedAt' },
      create: { key: 'setup.completedAt', value: new Date().toISOString() },
      update: { value: new Date().toISOString() }
    })
    return { ok: true } satisfies SetupResult
  })
}
