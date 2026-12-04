# Design

## Context

Builds on storage (reservations, file registry) and the job queue (handlers,
workspaces, resumable kinds). Binding: ADR 0007.

## Goals / Non-Goals

**Goals:** three ingest paths sharing one classification step; resumability everywhere.
**Non-Goals:** media verification (analysis change), subtitle parsing (subtitle change).

## Decisions

### Ingest classification (`apps/server/src/ingest/classify.ts`)
Single function used by all paths after bytes are complete:
1. Magic-byte sniff: ZIP `PK\x03\x04`, RAR `Rar!\x1A\x07`, 7z `7z\xBC\xAF\x27\x1C` → archive.
2. Subtitle by extension list (`.srt .vtt .ass .ssa .sub .idx .sup .sbv .smi .sami .ttml .dfxp .xml(ttml)`) and size < 20 MB → subtitle.
3. Otherwise → video candidate: registered as `video` with `analysis_state = pending`
   and an `analyse` job is enqueued (the handler is added by `add-media-analysis`;
   until then the job stays queued — acceptable inside this change sequence).
Archives are never registered as files; their bytes stay in the job workspace and
the follow-up `extract` job takes over the workspace path and reservation.

### Uploads (tus)
- `@tus/server` mounted at `/api/uploads`, behind the auth hook, `FileStore` at
  `/data/tmp/uploads`. `onUploadCreate`: create a `transfer` job (variant `upload`)
  and reserve `Upload-Length`; reject with 413 + message if it doesn't fit.
  `onUploadFinish`: move data into the job workspace and run classification.
- Progress = server-confirmed offset (so the Jobs page shows the same progress in
  every browser). Client: `tus-js-client` with `chunkSize` 50 MB, fingerprint stored
  in `localStorage` for resume-after-reload, `retryDelays` [0, 1s, 3s, 10s, 30s, 60s].
- An expiry sweeper deletes uploads idle > 24 h and fails their jobs.

### aria2 management
- Server spawns `aria2c --enable-rpc --rpc-listen-all=false --rpc-secret=<random>
  --dir=/data/tmp/jobs --continue=true --max-connection-per-server=8 --split=8
  --seed-time=0 --bt-stop-timeout=1800 --max-tries=5 --retry-wait=10
  --follow-torrent=mem --bt-save-metadata=true --save-session=/data/tmp/aria2/session`
  and restarts it if it exits. One RPC client (WebSocket) receives `onDownloadComplete`,
  `onBtDownloadComplete`, `onDownloadError` notifications plus 1 s `tellStatus` polling
  for progress.
- Each transfer job owns one aria2 GID (stored in job params) and its own `--dir`
  (`/data/tmp/jobs/<jobId>`); on restart, jobs re-add their URI/torrent with the same
  dir, and aria2's `.aria2` control files resume partial data.
- **Link pre-flight** (in-app, before handing to aria2): DNS-resolve the host and
  reject private ranges (unless allowed); `HEAD` (fallback ranged `GET 0-0`) to read
  `Content-Type`, `Content-Disposition`, `Content-Length`, `Accept-Ranges`. HTML →
  fail. Redirect chains are followed manually (max 10) with the private check per hop;
  the final URL is given to aria2.
- **Torrents:** magnet → `addUri` with `bt-metadata-only=true` and a 10 min timer;
  `.torrent` → `addTorrent` paused. The file list comes from `getFiles`; after the
  user's selection, `changeOption(select-file=…)` and `unpause`. Single-file torrents
  auto-select. `bt-stop-timeout=1800` implements stall detection (mapped to the stall
  message). On complete: `aria2.remove` + `removeDownloadResult`, `seed-time=0`
  guarantees no seeding. Upload during download is capped with
  `max-upload-limit=50K`.
- Selection UI: dialog listing files (path, size, checkbox), presets by extension
  class, live "Selected X · Y available"; the reservation is made on confirm.

### Extraction (7zz)
- `7zz l -slt -ba <archive>` → entries, sizes, `Encrypted = +` detection, paths.
- Reject unsafe entries by listing check; extract with `7zz x -o<work>/out -y -snl-`
  (no symlinks), passing only the safe entry list via `@listfile`.
- Volume detection: for multi-volume sets 7zz reports missing volume errors → mapped
  to the friendly message with the volume number parsed from output.
- Post-extraction: `ffprobe -show_streams` on each file (video stream present →
  video), subtitle extension → subtitle, nested archive → skipped note, else delete.
- Subtitle-to-video linking by normalised base name (strip language suffixes like
  `.si`, `.en`, `.sinhala`); stored as `files.source_file_id`.

### Home input
One `InputBase` handles: drop (files), paste/Enter (text → regex: `^magnet:\?`,
`^https?://`), and the two chips (hidden `<input type=file>`; Torrent chip accepts
`.torrent`). `.torrent` files dropped on the box are routed to torrent ingest.

## Risks / Trade-offs

- [VPS provider bans BitTorrent] → warned in the user guide; feature can be ignored.
- [HEAD not supported by some servers] → ranged GET fallback.
- [aria2 crash] → supervised restart; jobs re-add their downloads.
- [Upload throughput through Node] → tus streaming write; measured in tasks.
