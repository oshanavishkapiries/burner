# deployment Specification

## Purpose

Defines how Burner is packaged and run with Docker, where its data persists, and what the shipped image guarantees about its media toolchain and fonts.

## Requirements

### Requirement: Single-container Docker deployment
Burner SHALL be distributed as one Docker image and started with the repository's `docker-compose.yml`, serving the web UI and API over plain HTTP on the port given by `PORT`.

#### Scenario: Start with compose
- **WHEN** a deployer with a valid `.env` runs `docker compose up -d`
- **THEN** one container starts and `http://<host>:<PORT>/` serves the login page within 60 seconds

#### Scenario: Container restarts automatically
- **WHEN** the container process exits unexpectedly or the host reboots
- **THEN** Docker restarts the container (`restart: unless-stopped`) without manual action

### Requirement: Persistent data location
All persistent state (database, stored files, temporary job data, user fonts) SHALL live under `/data` in the container, mapped to a named Docker volume by default or to a host directory when `BURNER_DATA` is set.

#### Scenario: Data survives re-creation
- **WHEN** the container is removed and re-created with `docker compose up -d`
- **THEN** previously stored files, jobs and download links are still present

#### Scenario: Bind mount to a chosen disk
- **WHEN** `BURNER_DATA=/mnt/bigdisk/burner` is set in `.env` and the stack is started
- **THEN** all Burner data is written below `/mnt/bigdisk/burner` on the host

### Requirement: Bundled media toolchain
The image SHALL contain ffmpeg and ffprobe built with libass, HarfBuzz, FriBidi and fontconfig, plus aria2c and 7-Zip, so no host packages other than Docker are required.

#### Scenario: Toolchain present
- **WHEN** `docker compose exec burner ffmpeg -hide_banner -filters` is run
- **THEN** the output lists the `subtitles`, `ass`, `overlay`, `zscale` and `tonemap` filters

### Requirement: Bundled fonts
The image SHALL include Noto Sans Sinhala, Noto Serif Sinhala, Abhaya Libre, Yaldevi, Noto Sans and Roboto, and SHALL additionally load `.ttf`/`.otf` files placed in `/data/fonts` at startup.

#### Scenario: User-added font becomes available
- **WHEN** a deployer copies `MyFont.ttf` into `/data/fonts` and restarts the container
- **THEN** "MyFont" appears in the list of fonts offered for subtitles

### Requirement: Health endpoint with shaping self-check
`GET /api/health` SHALL report status without authentication, including whether a Sinhala test string renders with correct complex-script shaping through the bundled ffmpeg.

#### Scenario: Healthy toolchain
- **WHEN** the image is correctly built and `GET /api/health` is requested
- **THEN** the response is `200` with `{"status":"ok","sinhalaShaping":true}` and tool versions

#### Scenario: Broken shaping
- **WHEN** the self-check detects that HarfBuzz shaping is unavailable
- **THEN** `/api/health` reports `sinhalaShaping:false`, the UI shows a persistent warning, and burn and preview jobs are refused with an explanatory error

### Requirement: Setup user guide
The repository SHALL contain `docs/user-guide.md` that lets a non-technical person install Docker on Linux or Windows, configure `.env`, start, stop, upgrade, back up and troubleshoot Burner, with no install scripts required.

#### Scenario: Guide covers both operating systems
- **WHEN** a reader opens `docs/user-guide.md`
- **THEN** it contains separate step-by-step sections for Linux (Docker Engine) and Windows (Docker Desktop with WSL2, including `.wslconfig` memory guidance)

#### Scenario: Guide states the HTTP security trade-off
- **WHEN** a reader reads the security section
- **THEN** it explains that the passcode is sent unencrypted over plain HTTP and describes optional HTTPS via the deployer's own reverse proxy or VPN, and warns that some VPS providers forbid BitTorrent traffic
