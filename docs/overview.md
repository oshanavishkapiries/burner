# Barner — Platform Overview

Barner is a **self-hosted web tool that burns (hardcodes) subtitles into videos**.
It is built for long-form content — full movies and TV-series episodes that are
hours long and several gigabytes in size — and runs on a single machine (usually a
powerful VPS) inside Docker.

The UI is intentionally as simple as Google's home page: one box to drop a video
or paste a link, and everything else is revealed only when needed. Simplicity of
the UI never removes features; advanced options live behind "Advanced" panels.

---

## 1. Who uses it

- **Exactly one user** — the person who deployed the platform.
- There is no sign-up, no user management, no password reset flow. The login
  e-mail and passcode come from environment variables; to change them, edit the
  `.env` file and restart the container.
- The person deploying it is **not necessarily technical**. Setup is documented in
  a single Markdown user guide (Docker install → edit `.env` → `docker compose up -d`).
  There are no install scripts.

## 2. Core workflow

```
 ┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌──────────┐   ┌──────────┐   ┌────────────┐
 │ 1. Ingest    │──▶│ 2. Analyse   │──▶│ 3. Subtitle  │──▶│ 4. Preview│──▶│ 5. Burn  │──▶│ 6. Download │
 │ upload/link/ │   │ ffprobe:     │   │ upload file  │   │ 10 s clip │   │ queued,  │   │ tokenised   │
 │ torrent/zip  │   │ audio & subs │   │ or embedded  │   │ check text│   │ parallel │   │ direct link │
 └──────────────┘   └──────────────┘   └──────────────┘   └──────────┘   └──────────┘   └────────────┘
```

1. **Ingest** a video by
   - uploading a file from the local computer (resumable, chunked upload),
   - pasting a plain HTTP/HTTPS link,
   - uploading a `.torrent` file or pasting a magnet link
     (download stops when complete — **no seeding**),
   - if the downloaded item is an archive (`.zip`, `.rar`, `.7z`), extracting it and
     detecting the video file(s) inside.
2. **Analyse** the video automatically: duration, resolution, HDR/bit depth,
   interlacing, frame rate, every audio track and every embedded subtitle track
   (language, codec, channels, text vs. bitmap).
3. **Choose subtitles**: upload a subtitle file in any common format, or pick a
   subtitle track already embedded in the video. Adjust style (font, size, colour,
   outline, position) and timing shift (± ms) under "Advanced".
4. **Preview**: render a short (~10 s) clip with the subtitles burned in, starting
   at a chosen time, to verify that text — especially **Sinhala** — renders correctly.
5. **Burn**: start a burn job. Jobs are queued, persisted, run in parallel up to an
   automatically tuned limit, and show progress and ETA. They can be cancelled and retried.
6. **Download**: every file on the platform (sources, subtitles, previews, outputs)
   has a **direct, tokenised download link** that works without logging in
   (for `wget`, phones, sharing) and supports resume.

## 3. Output quality presets

| Preset | Max height | Video bitrate (avg) |
|--------|-----------:|--------------------:|
| 1080p  | 1080 px    | 3200 kbps           |
| 720p   |  720 px    | 1600 kbps           |
| 480p   |  480 px    |  750 kbps           |

- Default codec **H.264 (x264), 2-pass average bitrate**; **H.265 (x265)** selectable.
- Audio **AAC** (stereo 192 kbps, 5.1 384 kbps); one selected track by default,
  optionally keep all tracks.
- Container **MP4** (`+faststart`), 8-bit `yuv420p` for maximum player compatibility.
- Never upscale: presets above the source height are not offered.
- HDR / 10-bit sources are tone-mapped to SDR 8-bit; interlaced sources are deinterlaced.

## 4. Feature list (v1)

| Area | Features |
|------|----------|
| Deployment | Docker Compose only; one container; app listens on one port (`PORT`); no reverse proxy bundled; Linux and Windows (Docker Desktop/WSL2) documented |
| Configuration | Everything via `.env`: e-mail, passcode, port, storage limit, concurrency override, retention days, session days, defaults. No settings page |
| Authentication | Single user, e-mail + passcode from env; login rate limiting & lockout; 30-day sessions; credential change invalidates sessions |
| Storage | Storage-adapter abstraction (only **Local** adapter in v1, designed for future S3/Drive/etc. and cross-adapter transfer); one global storage limit; space reservation before every write-heavy operation; auto-delete after N days unless pinned |
| Files | Files page listing every file; pin, delete, copy link, revoke/regenerate link, optional link expiry |
| Ingest | Resumable browser upload; HTTP(S) links; `.torrent` and magnet with file selection inside multi-file torrents; archive extraction (zip/rar/7z) with video detection |
| Analysis | ffprobe-based stream inventory (video, audio, subtitles), corrupt-file detection |
| Subtitles | SRT, WebVTT, ASS/SSA, MicroDVD, SubViewer, SBV, SAMI, TTML/DFXP, PGS (`.sup`), VobSub (`.idx/.sub`); embedded text and bitmap tracks; encoding auto-detection → UTF-8; Sinhala-correct shaping (libass + HarfBuzz) with bundled fonts and fallback |
| Preview | ~10 s burned clip from a chosen timestamp, playable in the browser |
| Burn jobs | Persistent queue, parallel execution, progress/ETA, cancel/retry, restart recovery, clear failure reasons, disk-space pre-check |
| Resource tuning | Detects CPU/RAM/disk visible to the container; auto concurrency, threads and encoder preset; one-time benchmark for ETA; confirmation when a job would be very slow |
| UI | React + Vite, Google Material 3–style design system, light/dark, responsive; four pages: Home, Video, Jobs, Files |

## 5. Explicitly out of scope for v1

- Multiple users, roles, sign-up, password reset, e-mail sending.
- Bundled HTTPS / reverse proxy (users may add their own).
- Install scripts (the Markdown guide is the installer).
- Settings page in the UI.
- Editing/removing/extracting embedded streams (identification + use only).
- Subtitle editor and automatic transcription.
- YouTube/yt-dlp and Google Drive/Dropbox share-page links.
- Torrent seeding; password-protected archives.
- Storage adapters other than Local; cross-adapter transfer UI.
- Notifications (e-mail/Telegram/browser), duplicate detection, saved style profiles
  (planned for v1.1).
- Legacy non-Unicode (font-encoded, e.g. "FM") Sinhala subtitles.
- UI translations (v1 UI is English).

## 6. Architecture at a glance

```
                    Browser (React + Vite SPA, Material 3 style)
                                   │  HTTP (PORT)
┌──────────────────────────────────┼─────────────────────────────────────┐
│ Docker container "barner"        ▼                                     │
│  ┌─────────────────────────────────────────────────────────────────┐   │
│  │ Node.js + TypeScript (Fastify)                                  │   │
│  │  auth · REST API · tus upload · download links · static SPA     │   │
│  │  job scheduler (SQLite-backed) · resource tuner · storage layer │   │
│  └───────┬───────────────┬───────────────┬───────────────┬─────────┘   │
│          │ spawn         │ JSON-RPC      │ spawn         │ spawn       │
│      ffmpeg/ffprobe    aria2c         7-Zip (7zz)     fc-list/fonts    │
│  (libass + HarfBuzz)  (HTTP/torrent)                                   │
│                                                                        │
│  /data  (Docker volume or bind mount)                                  │
│    ├── db/barner.sqlite      ├── files/  (Local storage adapter)       │
│    ├── tmp/  (per-job work)  └── fonts/  (user-added fonts, optional)  │
└────────────────────────────────────────────────────────────────────────┘
```

Detailed decisions are recorded as ADRs in [`docs/adr/`](adr/README.md).

## 7. Specs and delivery plan

Behaviour is specified with **OpenSpec** in [`openspec/`](../openspec). v1 is
delivered as a sequence of changes, implemented in this order:

| # | Change | Capabilities |
|---|--------|--------------|
| 1 | `setup-foundation` | `deployment`, `configuration`, `authentication`, `app-shell` |
| 2 | `add-storage-and-files` | `storage`, `file-library`, `download-links` |
| 3 | `add-job-queue` | `job-queue` |
| 4 | `add-media-ingest` | `upload-ingest`, `link-ingest`, `torrent-ingest`, `archive-extraction` |
| 5 | `add-media-analysis` | `media-analysis` |
| 6 | `add-subtitle-pipeline` | `subtitle-sources`, `subtitle-styling` |
| 7 | `add-burn-jobs` | `burn-jobs`, `encoding-profiles`, `burn-preview`, `resource-tuning` |

Each change is self-contained: implement one, verify, archive it (its specs move to
`openspec/specs/`), then start the next.

## 8. Glossary

- **Burn / hardsub** — render subtitles into the video pixels (not a selectable track).
- **Ingest** — any way a file enters the platform.
- **Job** — a persisted background task (transfer, extraction, analysis, preview, burn).
- **Storage limit** — the single byte budget (`STORAGE_LIMIT`) shared by everything Barner stores.
- **Reservation** — bytes set aside before an operation starts so it cannot run out of space midway.
- **Download link** — `/d/<token>/<filename>` URL that downloads a file without login.
