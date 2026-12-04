# Tasks

## 1. Monorepo scaffolding

- [x] 1.1 Create npm workspaces (`apps/server`, `apps/web`, `packages/shared`), root `tsconfig` base, ESLint + Prettier, and root scripts `dev`, `build`, `test`, `lint`; verify `npm ci && npm run build && npm run lint` succeed on a clean clone
- [x] 1.2 Add Vitest to server and shared, Playwright to web (one smoke test placeholder); verify `npm test` runs and passes

## 2. Configuration

- [x] 2.1 Implement the zod env schema with every variable from the `configuration` spec, size parsing (MB/GB/TB, base 1024, ≥ 10 GB) and aggregated error output; verify unit tests cover each scenario (missing, too short, invalid enum, size parsing, minimum)
- [x] 2.2 Write `.env.example` documenting every variable with default and example; verify a test asserts the schema keys and `.env.example` keys are identical
- [x] 2.3 Implement `GET /api/system` (authenticated, passcode omitted); verify an integration test asserts no field contains the passcode

## 3. Database

- [x] 3.1 Add better-sqlite3 connection (WAL, foreign keys on) at `/data/db/burner.sqlite` and a forward-only migration runner over `migrations/NNN_*.sql` with a `schema_migrations` table; verify tests that migrations apply once and are idempotent on restart

## 4. Authentication

- [x] 4.1 Migration for `sessions` and `login_failures`; implement login (constant-time compare, case-insensitive trimmed e-mail), session cookie flags, `SESSION_DAYS` expiry and credential fingerprint check; verify integration tests for correct/wrong credentials, expiry and credential rotation
- [x] 4.2 Implement logout and the global auth hook with the public-route allow-list (`/api/auth/login`, `/api/health`, static assets, `/d/*`); verify tests that every non-allow-listed route returns 401 without a session
- [x] 4.3 Implement per-IP (5 → 15 min) and global (20 in 15 min → 15 min) lockout returning 429 with remaining seconds; verify tests using a fake clock

## 5. Docker image and health

- [x] 5.1 Write the multi-stage Dockerfile (pinned static ffmpeg/ffprobe with checksum, aria2, 7zz, Node runtime, non-root user, `/data` layout entrypoint, HEALTHCHECK) and `docker-compose.yml` with `${BURNER_DATA:-burner-data}:/data`; verify `docker compose up -d` serves the login page and `ffmpeg -filters` lists subtitles, ass, overlay, zscale, tonemap
- [x] 5.2 Add bundled fonts with licence files and fontconfig config (bundled dir, `/data/fonts`, Sinhala/Latin fallbacks); verify `fc-list` in the container lists all six families and a font dropped into `/data/fonts` appears after restart
- [x] 5.3 Implement the Sinhala shaping self-check and `GET /api/health` (status, sinhalaShaping, tool versions); verify an integration test inside the container returns `sinhalaShaping:true`, and a unit test with a mocked identical-frame result returns false

## 6. Web app shell

- [x] 6.1 Generate M3 tonal palettes from the seed colour into static tokens and build light/dark MUI themes, self-hosted Roboto, Noto Sans Sinhala and Material Symbols; verify a Playwright test that the page makes no cross-origin requests and that dark mode follows `prefers-color-scheme`
- [x] 6.2 Implement router, app bar (logo, Home/Jobs/Files, account menu with Log out), navigation drawer below 600 px, NotFound page; verify Playwright tests at 360 px and 1280 px widths with no horizontal scroll
- [x] 6.3 Implement the Login page (show/hide passcode, lockout countdown) and auth guard with return-to-original-route; verify Playwright tests for login, wrong passcode, lockout message and redirect back to `/jobs`
- [x] 6.4 Implement the Home page layout (logo, rounded input box, Upload file and Torrent file chips; inert until ingest lands) and global states (loading indicator, error snackbar, server-unreachable banner); verify Playwright tests including the offline banner appearing after 5 s and clearing on reconnect
- [x] 6.5 Serve the built SPA from Fastify with history-API fallback; verify deep-link reload of `/files` works in the container

## 7. User guide

- [ ] 7.1 Write `docs/user-guide.md`: requirements, installing Docker on Linux (Docker Engine) and Windows (Docker Desktop + WSL2, `.wslconfig`), creating `.env` from `.env.example`, `BURNER_DATA` for a bigger disk, start/stop/logs, upgrade (`docker compose pull && docker compose up -d`), backup/restore of `/data`, troubleshooting, security note (plain HTTP, optional own proxy/VPN, BitTorrent policy of VPS providers); verify by following it on a fresh Linux VM to a working login
