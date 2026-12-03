# Tasks

## 1. Storage layer

- [ ] 1.1 Define the `StorageAdapter` interface and implement `LocalAdapter` (put from stream/path with same-filesystem rename, ranged read, stat, delete, list) plus `copyBetween`; verify unit tests including a cross-adapter copy between two temp roots with byte-identical result
- [ ] 1.2 Migration for `files` and `reservations`; implement the file registry service (register, get, list, mark missing, delete data-then-row); verify unit tests for each kind and the source/output reference

## 2. Budget and reservations

- [ ] 2.1 Implement budget computation (`min(limit, used + statfs.free − 2 GiB)`) and `GET /api/storage`; verify tests with a mocked statfs covering the disk-smaller-than-limit scenario
- [ ] 2.2 Implement reserve/grow/release/convert-to-file inside `BEGIN IMMEDIATE` transactions with the "Needs X, Y available" error; verify tests for refusal, release on failure/cancel, and two concurrent reservations where exactly one succeeds

## 3. Retention and cleanup

- [ ] 3.1 Implement the hourly + startup retention sweeper (kind rules, `RETENTION_DAYS=0`, 24 h previews, pinned, in-use predicate registry); verify tests with a fake clock for expiry, pinned and in-use cases
- [ ] 3.2 Implement startup consistency: orphaned `/data/tmp/jobs/*` removal and `missing` marking for records without data; verify tests that create both situations and restart the service

## 4. Download links

- [ ] 4.1 Migration for `download_links`; install-secret generation and AES-GCM token encryption; create link on file registration; verify tests that tokens are ≥ 256-bit, absent in plain text from the DB, and survive a passcode change
- [ ] 4.2 Implement `GET|HEAD /d/:token/:name` with Content-Disposition, Content-Type, ETag, Last-Modified, single Range/206, 416, 404 for unknown/revoked/expired, `PUBLIC_URL` origin handling; verify integration tests including `curl -C -` resume of a generated 50 MB file
- [ ] 4.3 Implement the failed-lookup limiter (30 per 10 min per IP → 429 for 10 min); verify a test with a fake clock
- [ ] 4.4 Implement link expiry, revoke and regenerate APIs; verify tests that the old URL 404s after regenerate and an expired link 404s
- [ ] 4.5 Verify streaming memory: integration test downloading three 2 GB sparse files in parallel keeps RSS growth under 200 MB

## 5. Events and Files page

- [ ] 5.1 Add the authenticated SSE endpoint `/api/events` with `file.created|updated|deleted` and `storage.changed` events; verify an integration test receives an event after a file is deleted
- [ ] 5.2 Build the Files page: list newest-first with kind/size/date/pin/"Deletes in N days", kind filter chips, Sinhala-safe search, empty state, storage meter (used/reserved/available) updated from events; verify Playwright tests for filter, search ("s01e02"), and meter update after delete
- [ ] 5.3 Add row actions: Download, Copy link (snackbar with sharing warning), Link settings dialog (expiry, revoke, regenerate), Pin/Unpin, Delete with confirmation and multi-select; refuse deleting in-use files with a job link; verify Playwright tests for each action
- [ ] 5.4 Update `docs/user-guide.md` with "Managing files": retention, pinning, storage limit behaviour, download links and sharing warning; verify the section matches the UI labels
