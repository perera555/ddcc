# DDCC – Dhanushka Digital Control Centre

A Windows desktop application for managing projects, repositories, databases, local hosting, users and builds from one place.

Status: **in development, Phase 1.** See [docs/PROGRESS.md](docs/PROGRESS.md).

## Developer setup

Requirements on the development computer only: Node.js 22.12+ and npm. End users will receive everything bundled in `DDCC-Setup.exe`.

```bash
npm install        # install dependencies
npm run dev        # run DDCC with live reload
npm run typecheck  # TypeScript checks
npm run build      # production build into out/
npm start          # run the production build
```

## Documents

- [Architecture](docs/ARCHITECTURE.md)
- [Progress report](docs/PROGRESS.md)
- Database schema: [prisma/schema.prisma](prisma/schema.prisma)
