<div align="center">

```text
 ____   _    ____  _   _ _____ ____
| __ ) / \  |  _ \| \ | | ____|  _ \
|  _ \/ _ \ | |_) |  \| |  _| | |_) |
| |_) / ___ \|  _ <| |\  | |___|  _ <
|____/_/   \_\_| \_\_| \_|_____|_| \_\

     burn subtitles into video  ▶
```

**Self-hosted web tool that burns subtitles into movies and TV series.**

[Demo](#demo) · [Install](#install) · [Configuration](#configuration) · [Docs](#documentation)

</div>

![Barner home](artifacts/screenshots/refine-visual-design/home.png)

## Features

- **Add videos** by upload, HTTPS link, or torrent / magnet.
- **Any subtitle format**: SRT, ASS, VTT, SUB, SMI and more, with encoding
  detection. Sinhala-ready (libass + HarfBuzz shaping, Noto Sans Sinhala).
- **Preview** a 10-second clip before committing to a full burn.
- **Burn** at 1080p, 720p or 480p (H.264 or H.265), several jobs in parallel,
  tuned automatically to the server's CPU and RAM.
- **Direct download links** for every output, resumable and login-free.
- Single user, one Docker container, no reverse proxy needed.

## Demo

![Barner walkthrough: upload, subtitles, preview, burn](docs/media/demo.gif)

[Watch the full-quality video](docs/media/demo.mp4) (upload → add subtitles →
preview → burn 720p → download).

## Install

You need [Docker](https://docs.docker.com/engine/install/) with the Compose
plugin (Docker Desktop with WSL 2 on Windows) and some free disk space.

```bash
git clone https://github.com/oshanavishkapiries/barner.git
cd barner
cp .env.example .env        # then edit .env: set BARNER_EMAIL and BARNER_PASSCODE
docker compose up -d
```

Open <http://localhost:8080> and sign in with the email and passcode from `.env`.
On a remote server use `http://<server-ip>:8080` and open that port in the
firewall.

Day to day:

| Task | Command |
|------|---------|
| Status / logs | `docker compose ps` · `docker compose logs -f barner` |
| Stop / start | `docker compose stop` · `docker compose up -d` |
| Upgrade (source install) | `git pull && docker compose up -d --build` |

Full guide with Windows steps, backup and troubleshooting:
[docs/user-guide.md](docs/user-guide.md).

## Configuration

Set in `.env`. Only the first three are required.

| Variable | Meaning | Default |
|----------|---------|---------|
| `BARNER_EMAIL` | Owner sign-in email | required |
| `BARNER_PASSCODE` | Passcode, 8+ characters | required |
| `STORAGE_LIMIT` | Storage budget, minimum `10GB` | required |
| `PORT` | HTTP port | `8080` |
| `RETENTION_DAYS` | Delete files after N days (`0` keeps forever) | `7` |
| `DEFAULT_PRESET` / `DEFAULT_CODEC` | Output defaults | `1080p` / `h264` |
| `BARNER_DATA` | Host folder for data (default: Docker volume) | volume |

All options are documented in [.env.example](.env.example).

> **Security:** Barner serves plain HTTP. Before exposing it to the internet,
> use a strong passcode and ideally put it behind your own HTTPS proxy or VPN.

## Documentation

- [User guide](docs/user-guide.md): setup, operation, backup, troubleshooting
- [Product overview](docs/overview.md)
- [Design system](docs/design-system.md): colours, logo, icons, illustrations
- [Architecture decisions](docs/adr/README.md)
- [Specs](openspec/specs): current behaviour, written with OpenSpec

## Tech stack

Docker · Node.js + TypeScript (Fastify) · React + Vite (Material 3 via MUI) ·
SQLite · ffmpeg · aria2 · 7-Zip.

Re-record the demo against a running instance with `scripts/demo/record.mjs`.
