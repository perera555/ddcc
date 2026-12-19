# DDCC – Development Progress Report

_Last updated: 2026-12-19_

## Current phase: Phase 1 – Architecture and foundation

### Phase 1 small steps
| # | Step | Status |
|---|---|---|
| 1 | Inspect Windows development environment | ✅ Done |
| 2 | Technical architecture + component licences (`docs/ARCHITECTURE.md`) | ✅ Done |
| 3 | Database schema design (`prisma/schema.prisma`, Prisma 7.10.1) | ✅ Done – validated |
| 4 | Replace Next.js template with Electron + Vite + React + TS + Tailwind skeleton | ✅ Done |
| 5 | App opens a window, with secure IPC bridge | ✅ Done – smoke test 5/5 |
| 6 | Bundled PostgreSQL starts/stops on 127.0.0.1 | ✅ Done – smoke test 4/4 |
| 7 | Prisma connects and migrates | ✅ Done – smoke test 2/2 |
| 8 | First-run wizard creates the Owner account | ✅ Done – smoke test pass |
| 9 | Login screen (Administrator / User / Register) | 🟡 Code written + type-checked; NOT yet built or tested (see Known issues: I: drive read error) |
| 10 | Phase 1 tests | ⬜ |

## Completed features
- Database schema (design): users, plans, payments, sessions, computers, projects and apps, secrets, settings, audit log, notifications.
- Desktop app skeleton: Electron 45 + electron-vite 6 + React 19 + TypeScript 7 + Tailwind 4.
- Secure window: context isolation, sandbox, no Node.js in UI, navigation and pop-ups blocked, web permission requests denied.
- Typed IPC router: one entry point, channel allowlist, trusted-sender check, errors returned as data.
- Single-instance lock.
- UI re-sends backend requests that get no reply within 5 s (3 attempts).
- Bundled PostgreSQL 18.7 (`@embedded-postgres/windows-x64`): created on first launch in `%LOCALAPPDATA%\DDCC\postgres\data`, listens on 127.0.0.1 only, port 54329 (next free port if taken), SCRAM password auth, random password stored DPAPI-encrypted. Starts in the background on launch (window opens even if it fails), health-checked with a real query, stopped cleanly on exit. Status shown on screen.
- Prisma 7.10.1 client (`src/main/database/client.ts`) using the `pg` driver adapter, connected to the bundled database.
- Migrations: SQL files in `prisma/migrations/<name>/migration.sql`, generated with `prisma migrate diff`. DDCC applies them itself on startup (`src/main/database/migrator.ts`): each in a transaction, recorded with a checksum in `_ddcc_migrations`, locked so only one process migrates, and it refuses to continue if an applied migration file was edited. No Prisma CLI is needed in the installed app.

- First-run setup wizard (3 screens: welcome, create Owner, done). Shown only while no Owner exists.
- Owner account creation: shared field validation (UI + backend), Argon2id hashing via `hash-wasm` (19 MiB, 2 passes), email/username normalised, audit log entry, locked transaction so only one Owner can ever be created.
- Database-level Owner rules (migration `20261219010000_owner_rules`): only one OWNER row can exist; the OWNER can never have a plan or an expiry date.

## How to change the database structure (developer)
1. Edit `prisma/schema.prisma`.
2. `npm run db:generate`
3. Create a new folder `prisma/migrations/<YYYYMMDDHHMMSS>_<name>/` and generate its SQL from the previous state, e.g. `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script -o <folder>/migration.sql` (needs `DATABASE_URL` pointing at a scratch database for the shadow comparison).
4. Never edit or delete an applied migration.

## Incomplete features
- Everything from Phase 1 step 8 onwards.
- Automatic backup before applying new migrations to an existing database (Phase 16; required before any second migration ships).
- `db:start` / `db:stop` are not yet restricted to administrators (added in step 9, when login exists).
- Installer must unpack the PostgreSQL binaries outside `app.asar` (handled in Phase 2).

## Known issues / risks
- **2026-12-19, paused mid-step 9:** the build crashed with Windows error 0xC0000006 (in-page error: the disk could not be read), and `node_modules/@jridgewell/remapping` was found empty. Possible I: drive problem; a drive health check was running when the session paused. To resume: check I: health, then reinstall dependencies (`npm install` with the retry flags below, then `node node_modules/electron/install.js`), then `npm run test:smoke` (it now includes SMOKE_AUTH checks).
- C: drive has only 22.8 GB free. Put build caches on I:.
- No code-signing certificate, so Windows SmartScreen will warn on DDCC-Setup.exe (works with "Run anyway").
- iOS/macOS builds need a Mac. Not possible from Windows alone.
- Internet connection is slow and drops (npm ECONNRESET). Installs need `--fetch-retries=6 --fetch-timeout=600000`; Electron's binary may need `node node_modules/electron/install.js` run by hand.
- npm 11.16 on this PC blocks dependency install scripts (`allow-scripts`). Electron's binary therefore needs `node node_modules/electron/install.js` after a fresh install. Review blocked scripts with `npm approve-scripts --allow-scripts-pending`.
- Prisma 7.10.1: `migrate diff` silently prints nothing if no datasource URL is configured. A placeholder URL in `prisma.config.ts` fixes this.
- Antivirus or Windows can briefly lock files after PostgreSQL stops; test cleanup retries for up to 30 s.
- Seen once in 1 of 3 cold launches: the UI's first backend request got no reply, although the backend answered a direct request instantly. Root cause not found. Mitigated by the 5 s retry in `src/renderer/src/lib/backend.ts`; 5/5 later runs passed without needing a retry. Watch for it.

## Blocked tasks
- None.

## Tests passed
- `prisma validate`: schema valid (2026-12-19).
- `npm run typecheck`: no errors (2026-12-19).
- `npm run build`: main, preload and renderer build (2026-12-19).
- `npm run test:smoke`: app launches, UI receives data from backend, Node.js not exposed to UI, 5/5 passes (2026-12-19). Uses a temporary data folder.
- `npm run test:smoke` with database checks: database created and running, listens only on 127.0.0.1, wrong password refused, stops cleanly, no DDCC PostgreSQL processes or temp folders left behind. 4/4 passes (2026-12-19).

- `npm run test:smoke` with Prisma checks: initial migration applied, Prisma writes a record, database restarted, record still there, migration not re-applied, clean stop. 2/2 passes (2026-12-19).

- `npm run test:smoke` with setup checks: wizard shown on fresh install, weak password rejected, Owner created through the real UI bridge, second Owner refused, Argon2id hash stored (no plain text), correct/wrong password verified correctly, database refuses an expiry date on the Owner. Pass (2026-12-19).

## Next step
Phase 1, step 9: login screen with ADMINISTRATOR LOGIN / USER LOGIN / REGISTER NEW ACCOUNT, sessions, and backend permission checks on every request (including restricting `db:start`/`db:stop`).
