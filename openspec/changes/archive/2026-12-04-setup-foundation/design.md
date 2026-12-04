# Design

## Context

Greenfield repository. Binding decisions: ADR 0001 (Docker-only), 0002 (env auth),
0003 (stack), 0011 (Material 3 UI), 0012 (English). See proposal.md for scope.

## Goals / Non-Goals

**Goals:**
- A `docker compose up -d` that yields a working, logged-in empty app.
- A layout and conventions that later changes extend without restructuring.

**Non-Goals:**
- Any media processing beyond the health self-check.

## Decisions

### Repository layout
```
apps/server/src/
  config/        env schema (zod) → typed Config; parse sizes
  db/            better-sqlite3 connection, migrations/NNN_*.sql, migrate on boot
  auth/          login route, session store, lockout, auth hook
  system/        /api/health, /api/system, toolchain self-check
  http/          fastify instance, error handler, static SPA + history fallback
  index.ts
apps/web/src/
  theme/         M3 tokens → MUI theme (light/dark), fonts
  app/           router, layout (AppBar, Drawer), auth guard, global states
  pages/         Login, Home, NotFound (Jobs/Files placeholders)
  api/           fetch wrapper (401 → login redirect, network-error banner)
packages/shared/src/  zod schemas + types shared by server and web
docs/user-guide.md
Dockerfile, docker-compose.yml, .env.example
```

### Docker image
- Multi-stage: `node:22-bookworm` builder runs `npm ci && npm run build`;
  runtime `debian:bookworm-slim` + Node 22 runtime.
- ffmpeg: Debian bookworm's ffmpeg 5.1 has libass/HarfBuzz but not `zscale`;
  use a static build that includes libass, libharfbuzz, libfribidi, fontconfig,
  libzimg, libx264, libx265 (e.g. the BtbN/johnvansickle-style GPL static build,
  pinned by version + SHA-256 in the Dockerfile). `ffprobe` from the same build.
- `aria2` and `7zip` (`7zz`) from Debian packages; fonts copied from `fonts/` in the
  repo (OFL licences included) into `/usr/share/fonts/barner`, plus a fontconfig
  conf that adds `/data/fonts` and sets Sinhala/Latin fallbacks.
- Runs as non-root user `barner` (UID 1000); `/data` owned by it. Entrypoint creates
  `/data/{db,files,tmp,fonts}` if missing.
- `HEALTHCHECK` calls `/api/health`.

### docker-compose.yml
```yaml
services:
  barner:
    image: ghcr.io/oshanavishkapiries/barner:latest
    build: .
    env_file: .env
    ports: ["${PORT:-8080}:${PORT:-8080}"]
    volumes: ["${BARNER_DATA:-barner-data}:/data"]
    restart: unless-stopped
volumes:
  barner-data: {}
```

### Configuration
A single zod schema in `config/` with coercion and custom size parsing; errors are
aggregated and printed as one block, then `process.exit(1)`. The resolved config is
frozen and injected (no `process.env` reads elsewhere).

### Sessions & lockout
- Tables: `sessions(id_hash, cred_fingerprint, created_at, expires_at, last_seen_at)`,
  `login_failures(ip, count, first_at, locked_until)`; a global failure counter is
  kept in memory (reset on restart is acceptable).
- `cred_fingerprint = sha256(email_lower + "\0" + passcode)`; on each request the
  session's fingerprint must equal the current one.
- Client IP: the socket address only (`X-Forwarded-For` is ignored, since there is
  no bundled proxy to trust). Documented limitation: behind a user-provided proxy
  all clients share the proxy IP, so the per-IP lockout behaves like a global one.

### Health self-check
At startup, exercise the real burn path: generate a 1-frame ASS file containing
"ශ්‍රී ලංකා" and render it with the `subtitles` filter twice: once with shaping (default) and once with
`shaping=simple`; if the two frames are pixel-identical, complex shaping is not
working. Result is cached; `/api/health` returns it with ffmpeg/aria2/7zz versions.

### Web shell
- React Router; routes `/login`, `/`, `/jobs`, `/files`, `/videos/:id` (later), `*`.
- MUI `createTheme` fed from M3 tokens generated once from the seed colour
  (`@material/material-color-utilities` at build time → static JSON) to keep runtime small.
- Fonts via `@fontsource/roboto`, `@fontsource/noto-sans-sinhala`;
  icons via `material-symbols` (rounded) subset.
- Network banner: the fetch wrapper tracks consecutive network failures with a 5 s timer.

## Risks / Trade-offs

- [Static ffmpeg build URL disappears] → pin version and checksum; mirror the
  tarball as a GitHub release asset of this repo if needed.
- [Per-IP lockout behind a reverse proxy] → documented; acceptable for single user.
- [x265 in static build increases image size (~100 MB)] → acceptable.

## Migration Plan

None (first release).
