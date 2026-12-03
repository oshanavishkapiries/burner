# Tasks

## 1. Classification

- [ ] 1.1 Implement magic-byte archive detection, subtitle-by-extension rule and video-candidate registration (enqueue `analyse`); verify unit tests with fixture headers for zip, rar, 7z, an `.srt`, and an `.mkv`

## 2. Browser uploads

- [ ] 2.1 Mount `@tus/server` at `/api/uploads` behind auth with FileStore in `/data/tmp/uploads`; create transfer job and reservation on create (413 with "Needs X, Y available" when too large); classify on finish; verify integration tests for success, too-large and unauthenticated (401)
- [ ] 2.2 Implement the 24 h idle-upload sweeper failing the job and releasing the reservation; verify a fake-clock test
- [ ] 2.3 Wire Home drop/chip to `tus-js-client` (50 MB chunks, retries, localStorage fingerprint) with progress rows (size, speed, ETA); verify Playwright tests for a two-file drop and resume after reload with the same file (network throttled)
- [ ] 2.4 Measure upload throughput of a 2 GB file over loopback in the container and record it in the PR; verify it is ≥ 100 MB/s

## 3. aria2 and link downloads

- [ ] 3.1 Implement the aria2 supervisor (spawn with documented options, random RPC secret, restart on exit) and RPC client (notifications + 1 s polling); verify an integration test that kills aria2 and sees it restarted
- [ ] 3.2 Implement link pre-flight (DNS private-range check per redirect hop, HEAD/ranged-GET fallback, name from Content-Disposition/URL, size, HTML detection, `ALLOW_PRIVATE_LINKS`); verify tests against a local test HTTP server covering each scenario of the `link-ingest` spec
- [ ] 3.3 Implement the link transfer handler (reservation known/progressive 1 GB steps, aria2 add, progress mapping, friendly 401/403/404/5xx errors, resume on retry, no-range restart note, classification on completion); verify integration tests with a test server that drops connections mid-transfer with and without range support

## 4. Torrents

- [ ] 4.1 Implement magnet metadata fetch (metadata-only, 10 min timeout) and `.torrent` add-paused; expose the file list via the selection API; verify tests using a local tracker + seeder fixture (e.g. a second aria2 instance seeding a generated file)
- [ ] 4.2 Implement the selection dialog (preselect media by extension, live selected/available total, disabled Download when too large, auto-start for single-file torrents); verify Playwright tests for season-pack preselection and the disabled state
- [ ] 4.3 Implement download progress (speed, peers, ETA), stall failure after `bt-stop-timeout`, removal on completion with no seeding, classification and subtitle-to-video linking; verify an integration test that upload traffic for the info-hash stops within 10 s of completion

## 5. Archive extraction

- [ ] 5.1 Implement the `extract` handler: 7zz listing, encrypted detection, unsafe-entry filtering, uncompressed-size reservation, extraction without symlinks, missing-volume mapping; verify tests with generated fixtures (zip with `../` entry, encrypted 7z, 3-volume rar with one volume removed)
- [ ] 5.2 Implement post-extraction inspection (ffprobe video detection, subtitles, nested archive skip note, discard others), "No video files found" failure, archive deletion on success and 24 h retention on failure; verify the mixed-contents scenario test

## 6. Docs

- [ ] 6.1 Update `docs/user-guide.md` with "Adding videos": upload and resume, links (direct links only, why share pages fail), torrents (file selection, no seeding, VPS provider warning), archives (supported formats, passwords unsupported); verify wording matches UI messages
