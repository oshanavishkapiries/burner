# ADR 0001 — Docker-only deployment, no reverse proxy, no install scripts

- Status: Accepted
- Date: 2026-12-03

## Context

Barner is deployed by non-technical people, mostly on a Linux VPS, sometimes on a
Windows machine. It depends on native tools (ffmpeg with libass/HarfBuzz, aria2,
7-Zip, fonts) whose versions and build flags matter for correctness (e.g. Sinhala
text shaping). The owner wants no unnecessary code in the repository.

## Decision

- Ship **one Docker image** and a `docker-compose.yml`. Docker is the only
  supported way to run Barner.
- The container listens on a single HTTP port set by `PORT` (default `8080`).
- **No reverse proxy** (Nginx/Caddy) and **no TLS** are bundled. HTTPS is the
  deployer's choice and is documented as optional.
- **No install scripts.** A Markdown guide (`docs/user-guide.md`) walks through:
  installing Docker (Linux / Windows), copying `.env.example` to `.env`,
  `docker compose up -d`, upgrading, backing up, and troubleshooting.
- All persistent state lives under `/data` in the container. The compose file maps
  it with `${BARNER_DATA:-barner-data}:/data`, so the default is a named Docker
  volume, and setting `BARNER_DATA=/path/on/host` turns it into a bind mount
  (needed when the VPS root disk is small and a larger disk is mounted elsewhere).
- No CPU/memory limits are set in the compose file, so the container sees the
  host's real resources (see ADR 0010).

## Consequences

- On Linux, containers are ordinary processes: encoding performance is native
  (overhead ≈ 1–2 %). Volumes write at native disk speed.
- On Windows, Docker Desktop runs a WSL2 VM that by default receives ~50 % of RAM;
  the guide explains `.wslconfig`. Bind mounts from the Windows filesystem are slow,
  so the guide recommends the default named volume on Windows.
- Without HTTPS, the passcode crosses the network in clear text. The guide states
  this plainly and shows how to put the app behind the deployer's own proxy or VPN.

## Alternatives considered

- **Native install + OS-detecting scripts (bash + PowerShell)** — rejected: two
  scripts to maintain, fragile across distros, ffmpeg builds differ per OS.
- **Bundled Caddy for auto-HTTPS** — rejected by the owner to keep the deployment
  minimal; can be added later without changing the app.
