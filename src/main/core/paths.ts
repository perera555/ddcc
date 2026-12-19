import { app } from 'electron'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'

/**
 * All DDCC data lives in one folder (default %LOCALAPPDATA%\DDCC).
 * Updates and repairs of the program never touch this folder.
 * DDCC_DATA_DIR overrides it (used by automated tests).
 */
function resolveDataRoot(): string {
  const override = process.env['DDCC_DATA_DIR']
  if (override) return override
  const local = process.env['LOCALAPPDATA'] ?? app.getPath('appData')
  return join(local, 'DDCC')
}

const root = resolveDataRoot()

export const paths = {
  root,
  config: join(root, 'config'),
  logs: join(root, 'logs'),
  paymentEvidence: join(root, 'payment-evidence'),
  postgresData: join(root, 'postgres', 'data'),
  postgresLog: join(root, 'logs', 'postgres.log')
} as const

export function ensureDataFolders(): void {
  for (const dir of [paths.root, paths.config, paths.logs, paths.paymentEvidence, join(root, 'postgres')]) {
    mkdirSync(dir, { recursive: true })
  }
}
