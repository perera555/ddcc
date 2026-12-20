import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/client'
import { connectionConfig } from './postgres-manager'
import { thisComputer } from '../computers/identity'

/** One Prisma client for DDCC's own database, created after PostgreSQL is running. */
let prisma: PrismaClient | null = null

export function getPrisma(): PrismaClient {
  if (!prisma) {
    const cfg = connectionConfig()
    const adapter = new PrismaPg({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password as string,
      database: cfg.database,
      max: 5,
      // Every connection says which computer it comes from: audit entries and sessions get it as their
      // default "computerId" (see migration 20261229000000_computers), so no write can forget it.
      options: `-c ddcc.computer_id=${thisComputer().id}`
    })
    prisma = new PrismaClient({ adapter })
  }
  return prisma
}

export async function disconnectPrisma(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect()
    prisma = null
  }
}
