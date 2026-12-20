# DDCC – Development Progress Report

_Last updated: 2026-12-20_

## Phase status
| Phase | Status |
|---|---|
| 1 – Architecture and foundation | ✅ Complete (2026-12-19) |
| 2 – Self-contained Windows installation | ⏸ Paused: `electron-builder` download keeps failing on the slow connection (ECONNRESET ×2). Config, icon and licence notices are ready. |
| 8 – Administrator and FREE/PAID user management | ✅ All 6 steps done (2026-12-19). Left for later phases: device-limit check at sign-in (with computer sync), storage/build counters (with those features) |
| 3 – Local runtime and database management | 🟡 Started: steps 1–4 of 5 done |
| 4–7, 9–17 | ⬜ Not started |

### Phase 3 steps (small pieces)
| # | Step | Status |
|---|---|---|
| 1 | Runtime detection (read-only): Node.js, npm, pnpm, Yarn, Git, Python, PHP, Java, .NET SDK, Docker, via the command allowlist | ✅ Done – smoke test pass |
| 2 | Database centre: databases on the bundled PostgreSQL, size, connections, health | ✅ Done – smoke test pass |
| 3 | Per-project databases with their own login (stored encrypted) | ✅ Done – smoke test pass |
| 4 | External PostgreSQL: connection test, credentials encrypted | ✅ Done – smoke test pass |
| 5 | Runtime health and guided install / repair (always asks first) | ⬜ |

### Phase 8 steps (small pieces)
| # | Step | Status |
|---|---|---|
| 1 | User list + Approve / Activate / Suspend / Disable / SET AS FREE / SET AS PAID with confirmation, backend rules, audit log | ✅ Done – smoke test pass |
| 2 | Edit user, reset password (forced change at next sign-in), delete with typed confirmation | ✅ Done – smoke test pass |
| 3 | Plans (Free…Enterprise, Custom): price, currency, limits, modules; assign to users with start/expiry dates | ✅ Done – smoke test pass |
| 4 | Manual bank-transfer payments: record, evidence, approve/reject, extend expiry | ✅ Done – smoke test pass |
| 5 | Free-user module permissions and limits enforced in the backend | ✅ Done – smoke test pass (limit checks hook into each feature as it is built) |
| 6 | View user activity, payments and devices | ✅ Done – smoke test pass |

### Phase 1 steps
| # | Step | Status |
|---|---|---|
| 1 | Inspect Windows development environment | ✅ Done |
| 2 | Technical architecture + component licences (`docs/ARCHITECTURE.md`) | ✅ Done |
| 3 | Database schema design (`prisma/schema.prisma`, Prisma 7.10.1) | ✅ Done – validated |
| 4 | Replace Next.js template with Electron + Vite + React + TS + Tailwind skeleton | ✅ Done |
| 5 | App opens a window, with secure IPC bridge | ✅ Done |
| 6 | Bundled PostgreSQL starts/stops on 127.0.0.1 | ✅ Done |
| 7 | Prisma connects and migrates | ✅ Done |
| 8 | First-run wizard creates the Owner account | ✅ Done |
| 9 | Login screen (Administrator / User / Register), sessions, backend permissions | ✅ Done |
| 10 | Phase 1 tests | ✅ Done – full smoke test 3/3 |

### Phase 2 plan (small steps)
| # | Step | Status |
|---|---|---|
| 1 | electron-builder config (`electron-builder.yml`): NSIS `DDCC-Setup.exe`, per-user install, desktop + Start Menu shortcuts, icon (`build/icon.png`), DDCC licence page (`build/LICENSE-DDCC.txt`), data kept on uninstall | ✅ Written, not yet built |
| 2 | PostgreSQL binaries outside `app.asar` (`asarUnpack`), migrations as extra resources | ✅ Written, not yet built |
| 3 | Install `electron-builder` and build the installer on this PC | ⏸ Blocked by network |
| 4 | Install, launch, smoke-test the installed app (no Node.js needed) | ⬜ |
| 5 | Uninstall keeps user data in `%LOCALAPPDATA%\DDCC`; reinstall reuses it | ⬜ |
| 6 | Third-party licence notices (`npm run licences` → `build/THIRD-PARTY-NOTICES.txt`) | ✅ Script done; items flagged for human review: LGPL libiconv/libintl DLLs and wxWidgets DLLs inside the PostgreSQL build, plus a few npm packages that ship no licence file |

## Completed features
- Database schema: users, plans, payments, sessions, computers, projects and apps, secrets, settings, audit log, notifications.
- Desktop app: Electron 45 + electron-vite 6 + React 19 + TypeScript 7 + Tailwind 4.
- Secure window: context isolation, sandbox, no Node.js in UI, navigation and pop-ups blocked, web permission requests denied.
- IPC router: one entry point, channel allowlist, trusted-sender check, errors returned as data, and a permission level per channel (`public` / `signedIn` / `admin`, in `src/shared/ipc.ts` → `IPC_ACCESS`) enforced in the backend on every request.
- Single-instance lock.
- UI re-sends backend requests that get no reply within 5 s (3 attempts).
- Bundled PostgreSQL 18.7 (`@embedded-postgres/windows-x64`): created on first launch in `%LOCALAPPDATA%\DDCC\postgres\data`, listens on 127.0.0.1 only, port 54329 (next free port if taken), SCRAM password auth, random password stored DPAPI-encrypted. Starts in the background on launch (window opens even if it fails), health-checked with a real query, stopped cleanly on exit. Status shown on screen.
- Prisma 7.10.1 client (`src/main/database/client.ts`) using the `pg` driver adapter.
- Migrations: SQL files in `prisma/migrations/<name>/migration.sql`. DDCC applies them itself on startup (`src/main/database/migrator.ts`): each in a transaction, recorded with a checksum in `_ddcc_migrations`, locked so only one process migrates, refuses to continue if an applied migration file was edited. No Prisma CLI needed in the installed app.
- First-run setup wizard (welcome, create Owner, done). Shown only while no Owner exists.
- Owner creation: shared validation (UI + backend), Argon2id via `hash-wasm` (19 MiB, 2 passes), normalised email/username, audit log entry, locked transaction.
- Database-level Owner rules (migration `20261219010000_owner_rules`): only one OWNER can exist; the OWNER can never have a plan or an expiry date.
- Login screen with ADMINISTRATOR LOGIN / USER LOGIN / REGISTER NEW ACCOUNT. Sign in with username or email.
- Sessions held in the backend, tied to the window (the UI never holds a token), 12-hour lifetime, re-checked against the database on every request: suspended, disabled or expired accounts are signed out immediately. Closing the window signs out.
- Same error for unknown user and wrong password (with a dummy hash, so timing does not reveal accounts). Lockout for 15 minutes after 5 failed attempts. Admin accounts must use ADMINISTRATOR LOGIN and users USER LOGIN.
- Registration always creates a USER with status PENDING and FREE access, whatever the request contains; duplicate username/email rejected; administrators get a notification.
- Placeholder user dashboard (shows FREE/PAID access) with sign-out.
- User management (administrator dashboard): user table with status/role/access, filters by status, search, counts (pending, free, paid); Approve, Activate, Suspend, Disable, SET AS FREE, SET AS PAID, each behind a confirmation dialog. Backend rules: only administrators; nobody can change the Owner or their own account; only the Owner can change other administrators; suspending/disabling ends the user's sessions immediately; every change is audit-logged and the user gets a notification. Access changes never touch the user's projects or data.
- Edit user (name, email, username) with validation and duplicate checks; changes audit-logged with before/after.
- Reset password: DDCC generates a 12-character temporary password (shown once to the administrator, only the hash is stored), signs the user out everywhere, and sets "must change password". Until they change it, the backend refuses every request except sign-out, `auth:me` and `auth:changePassword`. Old and temporary passwords stop working after the change.
- Delete account: typed-username confirmation; refused for the Owner, yourself, and any account that owns projects or has payment records (disable instead); audit-logged with the deleted username.
- Copy button for the temporary password: only clipboard **write** permission is allowed in the app window.
- Plans (administrator dashboard → Plans tab): create, edit, activate/deactivate; tier (Free, Starter, Professional, Business, Enterprise, Custom), price as an exact decimal (no rounding), 3-letter currency (default LKR), billing period, included modules, limits (projects, storage MB, devices, builds/month; empty = no limit). Nothing is hard-coded. Unique names (case-insensitive). Plans in use or with payments cannot be deleted, only deactivated; inactive plans cannot be newly assigned. All changes audit-logged.
- Assign plan (user table → Plan): plan, start date and optional expiry date (end of that day, local time). Expired users cannot sign in, and signed-in users are signed out once it passes. FREE/PAID stays a separate administrator decision. The Owner can never be given a plan.
- Payments (administrator dashboard → Payments tab, opens on pending payments): record a manual payment (bank transfer, cash, cheque, other) for a user with amount (exact decimal), currency, plan, reference (required for bank transfers), paid period and optional evidence (PNG, JPG, WEBP or PDF, max 10 MB). Evidence is checked by its file content, not its name, and saved under a generated name in `%LOCALAPPDATA%\DDCC\payment-evidence` (never the uploaded name). Images open inside DDCC; PDFs open in the default viewer. Approve sets the user to PAID, assigns the plan, and extends expiry to the end of the paid period, never shortening it. Reject changes nothing on the account. Refund (up to the paid amount) is recorded only; access is not changed automatically. Only pending payments can be reviewed; an administrator cannot record or review payments for their own account or for the Owner. Every step is audit-logged and the user is notified. No online payment gateway (none is required).
- Access periods (requested by the user): when recording a payment the administrator picks **1 week, 1 month, 3 months, 6 months, 1 year** or custom dates; the end date fills in automatically (last day inclusive; 1 month from 31 Jan runs to the end of February). Choosing a user whose access is still running starts the new period the day after it ends. Plans can also be billed weekly or every 6 months (migration `20261219020000_billing_periods`, which only adds the two values; existing data is untouched).
- Module access and limits (`src/main/users/entitlements.ts`), worked out in the backend on every request: Owner and administrators get every module with no limits (always free); PAID users with a started plan get the plan's modules and limits; FREE users (and PAID users without a usable plan) get the **FREE user access** the administrator sets in the Plans tab (modules + limits). The safe default until the administrator decides is no modules. Per-user exceptions (user table → **Access**): always allow or always deny single modules. Channels can require a module (`{ module: 'projects' }` in `IPC_ACCESS`); the router refuses the request otherwise. First module-protected channel: `projects:mine` (the user's own projects). The user's dashboard shows their modules, limits and usage. Changes are audit-logged.
- User details (user table → **Details**, read-only): status, access, plan, expiry, registered, last sign-in, projects and devices against their limits, modules; tabs for **Activity** (from the audit log: what, when, by whom; failed sign-in attempts are not attributed to the user; before/after values are not shown), **Payments**, **Devices** and **Sign-ins**. The Owner can view anyone; other administrators can view normal users and themselves.
- Devices: each sign-in records the computer (name = computer name; identity = a one-way hash of computer name, Windows account, platform and architecture, never shown). Signing in again from the same computer updates "last seen". The device limit is not checked at sign-in yet: that comes with three-computer sync (Phase 7), when more than one computer is involved.
- **Admin overview** (first tab, requested by the user): tiles (customers, active, waiting approval, suspended/disabled, payments to review, approved this month per currency); **user coverage** bar (FREE vs PAID share); access ending in the next 7 days; **Problems** list, errors first, each with a fix button where one exists: *Approve* (waiting registration, with confirmation), *Open user* (access ended), *Assign plan* (PAID without a plan), *Review payments*, *Set FREE access* (FREE policy never chosen); also reported: repeated failed sign-ins, missing bank slip files, low disk space (< 5 GB). **Data coverage**: database size, bank slip files and size, payments with a bank slip, free disk space and a used-space bar, record counts, data folder. Recent activity and administrator notifications (mark all read). Fix buttons only use the normal permission-checked actions; nothing is changed without a click and confirmation.
- **User overview** (the user's dashboard): access, plan, end date, days left; warnings when access ends within 7 days or a payment is waiting; modules and limits; own payments (no administrator notes); messages (mark all read).
- **Command allowlist** (`src/main/core/safe-exec.ts`): the only way DDCC runs other programs. Commands are chosen by id from a fixed list in code; callers cannot pass a program or arguments; no shell (cmd.exe only for npm/yarn/pnpm launchers, with fixed arguments); 8 s time limit; hidden window; output capped at 64 KB.
- **System tab → Runtimes on this computer** (administrators): installed version, location and purpose of Node.js, npm, pnpm, Yarn, Git, Python, PHP, Java, .NET SDK and Docker, plus the runtimes inside DDCC (Node.js, PostgreSQL). Explains problems in plain words (e.g. Microsoft Store Python shortcut, .NET runtime without SDK). Read-only. On this PC: Node.js 24.18.1, npm 11.16.0, Git 2.49.0, Python 3.13.3, Java 23.0.2 found; pnpm, Yarn, PHP, Docker not found; .NET runtime only (no SDK).
- **Databases tab → Database centre** (administrators, read-only): PostgreSQL version, address, running since, connections; 8 health checks with plain explanations (responds, this computer only, password required, connections, structure up to date, memory cache, long-running queries, disk space); databases with size and connections (DDCC's own marked as system); applied structure updates (migrations) and any not applied; DDCC's tables with estimated rows and size. Only SELECT queries on PostgreSQL's system views; the database password is never read into the page.
- **Project databases** (Databases tab → Project databases): create a database on DDCC's server for a project (optional link to a project). Each gets its own login `<name>_user` that owns only that database: no superuser, cannot create databases or logins, connection limit 20, and cannot open DDCC's data (`ddcc`), `postgres`, or other projects' databases (CONNECT revoked from everyone else). Password: 32 random characters, stored DPAPI-encrypted in `Secret`, never sent to the UI. Names validated (lowercase, reserved names refused); an existing database or login with the same name blocks creation. If creation fails halfway, only what was just created (empty) is removed. "Test login" signs in with the project's login and confirms it cannot open DDCC's data; result saved. Audit-logged. Deleting a project database is not offered (no automatic or casual deletion; it comes with backups in Phase 16). New table `ProjectDatabase` (migration `20261220000000_project_databases`, additive only).
- **External PostgreSQL** (Databases tab → Connect external): save a connection to a PostgreSQL server elsewhere (e.g. a hosting provider). DDCC never creates or changes anything on that server. Fields: name, host, port, database, user, password, encryption (Off / Required / Required and verified, default verified) and optional project. "Test connection" connects with 8-second limits and reports the server version and whether the link is encrypted; failures are explained in plain words (wrong user or password, no such database, user not allowed, nothing answering, unknown host, no answer, server without encryption, certificate not trusted) and never include the password. Only details that pass the test can be saved (saved connections cannot be edited yet). Password stored DPAPI-encrypted; the same server/database cannot be saved twice; a warning shows when encryption is off for a non-local host. Saved connections appear in the list as "External" with their server and encryption and can be re-tested. Audit-logged without the password.
- Project code errors with fix buttons: not built. Needs project import (Phase 4) first; fixes will show the exact change and ask before writing any file.
- Limits: `limitDenied()` checks a limit before something is created (tested with projects). The features that create projects, devices, builds and stored files arrive in later phases; each will call it, so limits apply as those features appear. Storage and build counters do not exist yet.

## How to change the database structure (developer)
1. Edit `prisma/schema.prisma`.
2. `npm run db:generate`
3. Create a new folder `prisma/migrations/<YYYYMMDDHHMMSS>_<name>/` and generate its SQL from the previous state, e.g. `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script -o <folder>/migration.sql` (needs `DATABASE_URL` pointing at a scratch database for the shadow comparison).
4. Never edit or delete an applied migration.

## Incomplete features
- Everything from Phase 2 onwards.
- Automatic backup before applying new migrations to an existing database (Phase 16; required before any further migration ships to real installations).
- Installer must unpack the PostgreSQL binaries outside `app.asar` (Phase 2).
- Login lockout is in memory: restarting DDCC clears it. Locking is per username, so someone at the keyboard could lock an account for 15 minutes.

## Known issues / risks
- **I: drive is an external USB SSD (Samsung T7).** On 2026-12-19 at about 10:30 its USB connection dropped, causing a failed write to the file index and a broken `node_modules`. Fixed by reinstalling dependencies; no disk errors since. Keep work pushed to GitHub. If strange missing-file errors appear, check Windows System events (disk 153, Ntfs 50) first.
- C: drive has only about 25 GB free (94 % used, seen in the overview's data section). DDCC's own data lives on C: (`%LOCALAPPDATA%\DDCC`); the overview warns below 5 GB. Put build caches and installer output on I:.
- Smoke-test screenshots (`DDCC_SCREENSHOT_DIR`) can fail when the test window is covered; the test skips them after 5 s.
- No code-signing certificate, so Windows SmartScreen will warn on DDCC-Setup.exe (works with "Run anyway").
- iOS/macOS builds need a Mac. Not possible from Windows alone.
- Internet connection is slow and drops (npm ECONNRESET). Installs need `--prefer-offline --fetch-retries=6 --fetch-timeout=600000`.
- npm 11.16 on this PC blocks dependency install scripts (`allow-scripts`). After a fresh install run `node node_modules/electron/install.js`. Review blocked scripts with `npm approve-scripts --allow-scripts-pending`.
- Prisma 7.10.1: `migrate diff` silently prints nothing if no datasource URL is configured. A placeholder URL in `prisma.config.ts` fixes this.
- Antivirus or Windows can briefly lock files after PostgreSQL stops; test cleanup retries for up to 30 s.
- Seen once in 1 of 3 early cold launches: the UI's first backend request got no reply, although the backend answered a direct request instantly. Root cause not found. Mitigated by the 5 s retry in `src/renderer/src/lib/backend.ts`; not seen again in about 15 later runs.

## Blocked tasks
- None.

## Tests passed (all 2026-12-19)
- `prisma validate`: schema valid.
- `npm run typecheck`: no errors.
- `npm run build`: main, preload and renderer build.
- `npm run test:smoke` (temporary data folder, real UI bridge). Full suite passed 3/3 after step 9:
  - App: launches; UI receives data from backend; Node.js not exposed to UI.
  - Database: created and running; listens only on 127.0.0.1; wrong password refused; stops cleanly; no leftover processes or temp folders.
  - Prisma: migrations applied; a record survives a database restart; migrations not re-applied.
  - Setup: wizard shown on fresh install; weak password rejected; Owner created; second Owner refused; Argon2id hash stored (no plain text); database refuses an expiry date on the Owner.
  - Auth: admin channel refused when signed out and for normal users; registration forced to USER/PENDING/FREE even when the request asks for OWNER/ACTIVE/PAID; duplicate username rejected; pending user cannot sign in; wrong login button refused; wrong password and unknown user give the same message; approved user signs in; suspending a signed-in user ends the session immediately; Owner signs in with email (case-insensitive); `auth:me` does not leak the password hash or session id; logout works; lockout after 5 failures; login screen shows the three buttons.

  - Users: user list refused when signed out and for normal users; no password hashes in the list; Owner cannot be disabled or set to PAID; approve, set PAID, set FREE work and are audit-logged; invalid values refused; Owner can suspend an administrator; a non-Owner administrator cannot change another administrator or themselves but can manage users; a normal user cannot change their own access; the table appears in the UI. Pass (2026-12-19).

  - Edits: edit saved and normalised; duplicate username and invalid email refused; Owner cannot be edited; edit audit-logged; reset gives a temporary password, stores only a hash, old password stops working; reset administrator blocked from user management until the password is changed; wrong current password and reusing the temporary password refused; temporary password stops working after the change; delete refused while the user owns a project (project kept); delete needs the exact username; deleted and audit-logged with the actor; Owner cannot be deleted. Pass (2026-12-19).
  - Plans: list refused when signed out; plan created with exact price, limits, unknown module dropped; invalid price, 3-decimal price, paid plan without billing period, invalid currency, negative limit and duplicate name (different case) all refused; edit keeps an exact price; plan assigned with start/expiry (expiry saved as end of day); expiry before start refused; plan cannot be assigned to the Owner; plan in use cannot be deleted; inactive plan cannot be assigned; unused plan deleted; audit-logged; Plans tab shows the plan; a user whose access expired cannot sign in. Pass (2026-12-19).
  - Payments: list refused when signed out; zero amount, bank transfer without reference, period ending before it starts and a fake image file all refused; payment for the Owner refused; payment saved as pending with a generated evidence file name; evidence viewable; approval sets PAID, plan and expiry (end of day); cannot approve twice; a shorter payment does not shorten access; reject leaves the account unchanged; refund larger than the payment and refund of a rejected payment refused; refund recorded; administrator cannot approve their own payment; an expired user can sign in again after approval; audit-logged; Payments tab shows the pending payment; end dates for 1 week, 1 / 3 / 6 months and 1 year (including 31 Jan + 1 month); weekly and 6-month plans saved; a 1-week payment continues from the current expiry. Pass (2026-12-19).
  - Access: module channels refused when signed out; FREE default is "no modules"; negative limit refused; Owner has every module without limits; FREE user refused Projects by the backend; a normal user cannot change the FREE policy or give themselves a module; after the administrator allows Projects (max 1) the user can use it and an unknown module is dropped; first project allowed, second refused by the limit; invalid exception value refused; exceptions cannot be set on the Owner or an administrator; deny Projects + allow Builds applied; project usage counted; PAID user gets the plan's access; switching PAID→FREE switches to FREE access with an explanation; audit-logged; Plans tab shows the FREE access card; the user's dashboard lists the allowed modules. Pass (2026-12-19).
  - Details: refused when signed out and for normal users; no fingerprint, hashes or audit details sent; summary, the user's 4 payments only, activity (sign-in, payments, FREE/PAID, plan), failed sign-in not attributed to the user, approval attributed to the Owner; two sign-ins from this computer = one device named after it; sign-ins listed and ended after sign-out; unknown user refused; Details dialog shows the activity in the UI; a non-Owner administrator can view normal users and themselves but not the Owner. Pass (2026-12-19).
  - Overview: refused when signed out; normal user cannot open the admin overview; user dashboard shows access, plan, days left, own 4 payments without admin notes, unread messages, mark read works; admin counts match the database (FREE + PAID = customers); approved-this-month total matches; waiting registration listed with an Approve fix, and gone after approving; ended access listed as an error whose fix opens that user only; PAID without plan, pending payments and repeated failed sign-ins listed; saved FREE policy not reported missing; errors sorted first; database size, disk space, bank slip coverage and record counts correct; a moved bank slip file is reported missing; admin notifications listed and marked read; Overview tab shows coverage and data sections. Pass (2026-12-19). Full suite takes about 1.5 minutes; overall limit raised to 6 minutes.
  - Runtimes: a command outside the allowlist is refused without running anything; versions parsed (Git, Java, Python formats); .NET runtime-only explained; refused when signed out and for normal users; 10 runtimes reported in under 30 s (about 3 s here); Node.js, npm (a .cmd launcher) and Git detected with versions; every missing runtime has an explanation; bundled Node.js and PostgreSQL versions correct; System tab shows Node.js as installed. Pass (2026-12-19).
  - Database centre: refused when signed out and for normal users; database password and hashes never in the result; server on 127.0.0.1, version 18.x; ddcc database marked system with size and connections; postgres marked system; responds / this computer only / password required / structure up to date all pass; 8 checks with explanations; migration list equals the shipped files with none pending; core tables listed; Databases tab shows the ddcc database and a passing local-only check. Pass (2026-12-20).
  - Project databases: refused when signed out and for normal users; invalid, injection-like and reserved names, short label and unknown project refused; database created and linked to a project; duplicate name refused; a leftover login with the same name blocks creation (no database created); password 32 characters and not stored in plain text; login is not superuser, cannot create databases or logins, owns its database; the login opens its own database but NOT `ddcc`, `postgres` or another project's database, and not with a wrong password; list shows login, project and size without any password; Test login passes and is recorded; audit-logged; database centre lists it as a project database; Databases tab shows it with ✓ OK. Pass (2026-12-20).
  - External PostgreSQL (DDCC's own server used as the "other" server): connection test succeeds and reports PostgreSQL 18 and "not encrypted"; wrong password, closed port, missing database, encryption required on a server without it, and unknown host each explained in plain words, with the password never in the message; invalid host and port 0 refused; a connection with a wrong password is not saved; correct one saved with a passing check; same database refused a second time; password not stored in plain text; list shows it as External without the password; re-test passes; audit entry without the password; refused when signed out; Databases tab lists it and the Connect external dialog opens. Pass (2026-12-20).
- Seen during testing: the real DDCC (opened by the user) and the test ran at the same time without conflict; the real one moved to port 54330 automatically.
- Fixed: two garbled characters in the setup wizard ("·" and "…"), caused by a PowerShell edit. Source files must be edited with UTF-8-safe tools only.

## Next step
Phase 3 step 5 (runtime health and guided install / repair: show what is missing or broken and offer the official installer or fix, always asking first). Or resume Phase 2 when the internet connection is stable: `npm install -D --save-exact electron-builder@26.18.0` with the retry flags.
