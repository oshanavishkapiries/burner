# ADR 0003 — TypeScript monorepo: Fastify + React/Vite + SQLite

- Status: Accepted
- Date: 2026-12-03

## Context

The app is mostly orchestration: HTTP API, long-running child processes (ffmpeg,
aria2, 7-Zip), file streaming and a small SPA. The owner asked for React + Vite on
the frontend and minimal code overall.

## Decision

- **Language:** TypeScript everywhere, Node.js 22 LTS (or newer LTS) in the image.
- **Layout:** npm workspaces monorepo
  - `apps/server` — Fastify API, job scheduler, storage layer, process runners.
  - `apps/web` — React + Vite SPA, built to static files and served by the server.
  - `packages/shared` — shared types and API schemas (zod).
- **Database:** SQLite (via `better-sqlite3`) in WAL mode at `/data/db/barner.sqlite`,
  with versioned SQL migrations run at startup. No Redis/Postgres.
- **Validation:** zod schemas shared by server and web.
- **Testing:** Vitest for unit/integration; Playwright for a small set of end-to-end
  flows; ffmpeg-based tests use tiny generated fixture clips.
- **Lint/format:** ESLint + Prettier.

## Consequences

- One language, one package manager, one container.
- SQLite limits us to one server process — acceptable for a single-user tool.

## Alternatives considered

- Python (FastAPI) backend — fine, but two languages in one repo.
- Postgres/Redis — operational overhead with no benefit at this scale.

## Container implementation

The image uses Debian Bookworm's packaged ffmpeg and ffprobe. The deployment
check verifies the required subtitle, overlay, zscale and tonemap filters and
the application checks Sinhala shaping at startup.
