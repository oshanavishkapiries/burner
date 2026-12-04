# Proposal

## Why

Nothing can be burned until a video is on the server. Videos come from the owner's
computer (multi-GB uploads over home connections), from direct HTTP(S) links, and
from torrents/magnets — often packed in archives or season packs. Each path must be
resumable, storage-safe and understandable when it fails.

## What Changes

- Home input box becomes functional: drop/choose a file, paste an HTTP(S) link or a
  magnet link, or choose a `.torrent` file.
- Resumable chunked browser uploads (tus) with live progress and resume after
  network drops or page reloads.
- HTTP(S) link downloads (aria2) with resume, retries, name/size detection,
  private-address blocking and "this is a web page, not a file" detection.
- Torrent and magnet downloads (aria2) with metadata fetch, file selection for
  multi-file torrents, stall detection, and **no seeding**.
- Archive extraction (zip, rar incl. multi-volume, 7z) with safe-path checks,
  encrypted-archive detection, and keeping only video and subtitle files.
- Ingested items are classified: archives → extraction job; subtitle files from
  torrents/archives → stored as subtitles linked to their videos; everything else
  treated as a video candidate (verified by `add-media-analysis`).

## Capabilities

### New Capabilities
- `upload-ingest`: Uploading files from the user's computer through the browser, resumably.
- `link-ingest`: Downloading files from plain HTTP(S) links.
- `torrent-ingest`: Downloading selected files from `.torrent` files and magnet links without seeding.
- `archive-extraction`: Extracting zip/rar/7z archives and keeping the video and subtitle files inside.

### Modified Capabilities
- None.

## Impact

- New job handlers `transfer` (upload/link/torrent variants) and `extract`.
- New routes `/api/uploads` (tus), `/api/ingest/link`, `/api/ingest/torrent`,
  `/api/ingest/torrent/:jobId/selection`.
- aria2c runs as a managed child process; 7zz invoked per extraction.

## Out of scope

- YouTube/yt-dlp, Google Drive/Dropbox share pages, FTP/SFTP.
- Seeding, torrent ratio management, password-protected archives, nested archives
  beyond the first level.
- Verifying that a file is a playable video (done by `media-analysis`).
