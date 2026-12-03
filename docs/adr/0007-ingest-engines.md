# ADR 0007 — Ingest: tus uploads, aria2 for links and torrents, 7-Zip for archives

- Status: Accepted
- Date: 2026-12-03

## Context

Videos enter Barner by browser upload (multi-GB), plain HTTP(S) links, `.torrent`
files and magnet links. Torrents and releases often contain archives
(`.zip`, `.rar`, `.7z`) or several files (season packs).

## Decision

- **Browser upload:** the **tus** resumable-upload protocol (server: `@tus/server`
  with a file store under `/data/tmp/uploads`; client: `tus-js-client`). Uploads
  survive network drops and page reloads; size is declared up front, so storage
  is reserved before the first byte.
- **HTTP(S) and BitTorrent:** **aria2c** runs as a long-lived child process
  controlled over JSON-RPC (bound to localhost inside the container, random secret).
  - HTTP(S): resumable, multi-connection; size from `Content-Length` when available.
  - Torrent/magnet: metadata is fetched first, the user picks files, then download.
    `seed-time=0` and `max-upload-limit` minimal — **no seeding**; the torrent is
    removed from aria2 as soon as the selected files complete.
  - Links whose host resolves to loopback/private/link-local addresses are rejected
    unless `ALLOW_PRIVATE_LINKS=true` (the platform is single-user, so this guards
    against mistakes more than attackers).
- **Archives:** **7-Zip (`7zz`)** handles zip, rar and 7z. The archive is listed first
  (uncompressed size → reservation; entries with absolute paths or `..` are
  rejected), extracted into the job temp dir, and every extracted file is probed
  with ffprobe; files with a video stream become videos, subtitle files become
  subtitles, everything else is discarded. Password-protected archives fail with a
  clear message.
- Detection is by content (ffprobe), not by file extension.

## Consequences

- One download engine for HTTP and torrents.
- Many VPS providers forbid or police BitTorrent traffic; the user guide warns about it.
