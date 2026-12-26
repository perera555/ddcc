// Launches the built DDCC app in smoke-test mode, with a throwaway data folder, and reports PASS/FAIL.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'

const dataDir = mkdtempSync(join(tmpdir(), 'ddcc-smoke-data-'))
const env = { ...process.env, DDCC_SMOKE_TEST: '1', DDCC_DATA_DIR: dataDir }
delete env.ELECTRON_RUN_AS_NODE

// DDCC_APP_EXE=release/win-unpacked/DDCC.exe runs the same checks against the packaged app (Phase 2).
const packaged = process.env.DDCC_APP_EXE
const child = packaged ? spawn(packaged, [], { env, stdio: ['ignore', 'pipe', 'pipe'] }) : spawn(electronPath, ['.'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
child.stdout.on('data', (d) => (output += d))
child.stderr.on('data', (d) => (output += d))
child.on('exit', (code) => {
  const lines = output.split(/\r?\n/)
  const line =
    lines.find((l) => l.startsWith('SMOKE_TEST')) ?? `SMOKE_TEST FAIL app exited (code ${code}) without a result`
  console.log(line)
  for (const l of lines.filter((l) => /^SMOKE_(DB|PRISMA|SETUP|AUTH|USERS|EDITS|PLANS|PAYMENTS|ACCESS|DETAIL|OVERVIEW|RUNTIMES|DBCENTRE|PROJECTDB|PROJECTS|SECURITY|SECRETS|PACKAGES|OSVLIVE|WEBSITES|SITECHECKS|SITELIVE|SSLDNS|ALERTS|REPORTS|MODES|TOOLS|TOOLSLIVE|HOSTING|INTEGRITY|COMPUTERS|PAIRING|PARTS|SYNC|DETAILS|DATA|CODE|BACKUP|BACKUPDB|BACKUPFILES|RESTORE|RESTOREDDCC|BACKUPSCHEDULE|RUNAPP|INSTALL|PROJECTRUN|RUNNING|RESOURCES|RESALERTS|STORAGE|CLEANUP|REALTRASH|GITVIEW|GITCOMMIT|COMPUTER|ONECLICK|READY|MARIADB|MYSQLPROJECT|GITBRANCH|GITSYNC|GITTAG|DEPLOYPLAN|LAYOUT|ORPHANS|DEPLOYGIT|DEPLOYUPLOAD|DEPLOYSERVER|DEPLOYSTATUS|BUILDPLAN|BUILDRUN|MULTISOURCE|MASTER|RELATIONS|PRODUCTREVIEW|PRODUCTBRAND|PRODUCTPACKAGE|LICENCES|MARKETPLACE|ADMINROLES|TRAFFIC|SOCIAL|POSTS|CAMPAIGNS|MREPORTS|MCHECK|GOOGLESRC|GRAPHICS|LAUNCH|USERINSTALL|PORTABLE)/.test(l))) console.log(l)
  // Show the app's own output whenever the run did not pass, to help diagnose it.
  if (code !== 0 || !line.startsWith('SMOKE_TEST PASS')) console.log(lines.filter((l) => !l.startsWith('SMOKE_')).join('\n'))
  try {
    // Windows may hold files for a moment after PostgreSQL exits, so retry.
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 30, retryDelay: 1000 })
  } catch (err) {
    console.log(`warning: could not remove ${dataDir}: ${err.message}`)
  }
  process.exit(code === 0 && line.startsWith('SMOKE_TEST PASS') ? 0 : 1)
})
