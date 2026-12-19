// Prisma CLI configuration (development only).
// The installed DDCC app applies migrations itself: see src/main/database/migrator.ts.
import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Prisma's schema engine refuses to run without a URL, even for offline commands such as
    // `migrate diff --from-empty` (it then silently prints nothing). This placeholder is never
    // connected to by those commands. Set DATABASE_URL to use commands that need a real database.
    url: process.env['DATABASE_URL'] ?? 'postgresql://placeholder@127.0.0.1:1/placeholder'
  }
})
