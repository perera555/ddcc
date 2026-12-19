# DDCC – Technical Architecture (Phase 1, Step 2)

## 1. Development environment (inspected 2026-12-19)

| Item | Found |
|---|---|
| OS | Windows 11 Pro 10.0.26200 |
| CPU | Intel Core i3-7100, 2 cores |
| RAM | 31.9 GB |
| Node.js | v24.18.1 (dev machine only – end users get the Electron-bundled runtime) |
| npm | 11.16.0 |
| Git | 2.49.0 |
| Python | 3.13.3 |
| PostgreSQL | not installed (DDCC will bundle its own) |
| Docker | not installed (not required) |
| Disk | C: 22.8 GB free (low) · I: 48 GB free · G:/H: ~180 GB free |

**Consequences**
- The CPU is modest, so builds are slow but workable. Run one heavy job at a time.
- C: is low on space. Keep build output, caches and the bundled PostgreSQL download on **I:**.

## 2. Technology decisions

| Layer | Choice | Licence | Why |
|---|---|---|---|
| Desktop shell | Electron | MIT | Required by spec; bundles Node + Chromium, so users need no Node.js |
| Build tooling | electron-vite + Vite | MIT | Fast, simple Electron + React setup |
| UI | React 19 + TypeScript + Tailwind CSS 4 | MIT / Apache-2.0 / MIT | As specified |
| Local backend | Node in Electron **main process**, typed IPC to UI | – | No separate server needed for local use |
| Database | PostgreSQL 18.7 binaries via `@embedded-postgres/windows-x64` (MIT wrapper), run by DDCC | PostgreSQL Licence (permissive) | Spec requires PostgreSQL; bundled, no install needed |
| DB client | `pg` | MIT | Health checks, database creation, Prisma adapter |
| ORM | Prisma | Apache-2.0 | As specified |
| Password hashing | Argon2id (`hash-wasm`, WebAssembly) | MIT | Current best practice; Electron's crypto lacks Argon2, and WASM needs no native rebuild |
| Secret storage | Electron `safeStorage` (Windows DPAPI) | MIT | Tokens and DB passwords encrypted per Windows user |
| Git | `dugite` (bundles Git for Windows) | MIT / Git is GPL-2.0 | Git works without installing it. GPL binary redistribution needs a notice and a source link |
| Process control | Own process manager + `tree-kill` | MIT | Start, stop and restart project services |
| System metrics | `systeminformation` | MIT | CPU, RAM and disk monitoring |
| ZIP import | `yauzl` | MIT | Streaming, lets us block path traversal |
| LAN sync | HTTPS with mutual TLS (self-signed device certs) + mDNS discovery (`bonjour-service`) | MIT | Encrypted and LAN-only by default; no cloud |
| Installer | electron-builder NSIS target → `DDCC-Setup.exe` | MIT / zlib | Desktop and Start Menu shortcuts built in |

**Not used:** MongoDB, Docker (optional later), paid APIs, paid cloud services.

**Change from the current repo:** the folder holds a Next.js web template. A Next.js server inside Electron adds weight and complexity, so DDCC's own UI will use Vite + React. Next.js stays fully supported as a type of **imported project** that DDCC runs.

## 3. Module layout

```
ddcc/
  src/
    main/                 Electron main process = local backend
      core/               app paths, config, logging, IPC router
      runtime/            runtime detection, health checks, repair
      database/           bundled PostgreSQL lifecycle + Prisma client
      auth/               login, sessions, roles, permission guard
      users/              user management, plans, payments
      projects/           import (GitHub/folder/ZIP), analysis, multi-app
      hosting/            process manager, ports, logs, health
      git/                version control
      builds/             build centre
      resources/          capacity and storage monitoring
      security/           secret scan, audit log, command allowlist
      sync/               three-computer LAN sync
      backup/             backup and restore
      deploy/             optional deployment integrations
      licensing/          product licences, marketplace
    preload/              safe, typed bridge to the UI (no Node in UI)
    renderer/             React + Tailwind UI
  prisma/                 schema.prisma + migrations
  resources/              bundled binaries (PostgreSQL), icons
  docs/                   architecture, progress, guides
  tests/                  unit and integration tests
```

## 4. Security rules built into the design

1. **Permissions are checked in the main process** on every IPC call. Hidden buttons are never the only protection.
2. The UI runs with `contextIsolation: true`, `nodeIntegration: false` and `sandbox: true`.
3. PostgreSQL listens on **127.0.0.1 only**, with a random generated password stored via DPAPI.
4. Project services bind to localhost by default. LAN exposure is an explicit, per-project opt-in.
5. Commands from imported projects run only after an administrator approves them, and only from an allowlist (npm/pnpm/yarn/node/python/php/git scripts).
6. File writes inside imported projects need explicit approval. Analysis is read-only.

## 5. Data locations

| Data | Location |
|---|---|
| App program files | `C:\Program Files\DDCC` (installer) |
| Database, config, logs | `%LOCALAPPDATA%\DDCC` (user can move to another drive) |
| Imported projects | **left where they are**; DDCC stores paths only |
| Backups | user-selected (any drive or external disk) |

Updates and repairs never touch the data folder.

## 6. Owner access rule

The first account created in the setup wizard is the **Owner** (super-admin). That account can never be given a plan, an expiry date or a charge. Customer and user plans are a separate system.
