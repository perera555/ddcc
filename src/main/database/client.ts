import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/client'
import { connectionConfig } from './postgres-manager'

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
      max: 5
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
