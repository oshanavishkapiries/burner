# Proposal

## Why

Burner has no code yet. Every later feature (storage, ingest, subtitles, burn jobs)
needs a runnable, deployable skeleton: a Docker image containing the media tools,
environment-based configuration, single-user login, and the Material 3–style UI
shell that all pages share. Building this first makes every later change shippable
on its own.

## What Changes

- npm-workspaces monorepo (`apps/server`, `apps/web`, `packages/shared`) with lint,
  format and test tooling.
- Multi-stage Dockerfile producing one image that contains Node.js, the built SPA,
  ffmpeg (libass + HarfBuzz + fontconfig + FriBidi), ffprobe, aria2c, 7-Zip and the
  bundled fonts; `docker-compose.yml` and `.env.example`.
- Configuration loader: validates all environment variables at startup and refuses
  to start with a clear message when required values are missing or invalid.
- SQLite database with migrations under `/data/db`.
- Login with `BURNER_EMAIL` / `BURNER_PASSCODE`, sessions, logout, lockout.
- Health endpoint including a Sinhala-shaping self-check of the media toolchain.
- Web app shell: Material 3 theme (light/dark), top app bar with Home / Jobs / Files,
  responsive navigation, login page, empty Home page with the main input box
  (non-functional until ingest lands), not-found and error states.
- `docs/user-guide.md`: installing Docker on Linux and Windows, configuring `.env`,
  starting, upgrading, backing up, troubleshooting, security note about plain HTTP.

## Capabilities

### New Capabilities
- `deployment`: How Burner is packaged, started, persisted and upgraded with Docker, and what the image guarantees (toolchain, fonts, health).
- `configuration`: The environment variables Burner reads, their defaults, validation and startup failure behaviour.
- `authentication`: Single-user login, sessions, logout, lockout and which routes are protected.
- `app-shell`: The shared web UI frame: theme, navigation, responsive layout, login screen and global states.

### Modified Capabilities
- None.

## Impact

- New repository structure, Dockerfile, compose file, CI-free local scripts (`npm run dev`, `npm test`, `npm run build`).
- Dependencies: fastify, better-sqlite3, zod, react, vite, @mui/material, vitest, playwright.

## Out of scope

- Any file ingest, storage, analysis, subtitle or encoding behaviour (later changes).
- HTTPS/reverse proxy, install scripts, settings page, multiple users.
