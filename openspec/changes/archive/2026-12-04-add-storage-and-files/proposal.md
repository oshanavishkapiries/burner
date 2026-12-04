# Proposal

## Why

Every later feature produces or consumes multi-gigabyte files. Before any file
enters Burner we need one place that stores files, enforces the single storage
limit without failing midway, cleans up old files, lets the user see and manage
everything, and gives every file a login-free direct download link.

## What Changes

- Storage layer with an adapter interface and the Local adapter (`/data/files`).
- File registry (database) for every stored file: kind, name, size, origin, pin state.
- Single global storage budget from `STORAGE_LIMIT` capped by real free disk, with
  reservations that operations must obtain before writing.
- Retention sweeper: unpinned files deleted after `RETENTION_DAYS`, previews after 24 h,
  files used by active jobs protected; orphaned temp data cleaned at startup.
- Tokenised download links for every file (`/d/<token>/<name>`), with Range/resume,
  optional expiry, revoke and regenerate.
- Files page: list/search/filter all files, storage usage meter, download, copy link,
  pin/unpin, delete (single and multi), link settings.

## Capabilities

### New Capabilities
- `storage`: Where files are stored, the adapter abstraction, the single storage limit, space reservations and retention/cleanup rules.
- `file-library`: The Files page and file-management actions (browse, search, pin, delete, usage meter).
- `download-links`: Login-free tokenised direct download links for every file, including resume, expiry and revocation.

### Modified Capabilities
- None.

## Impact

- New tables `files`, `download_links`, `reservations`; new API routes `/api/files/*`, `/api/storage`, public route `/d/:token/:name`.
- The Files page replaces the placeholder from `setup-foundation`.

## Out of scope

- Adapters other than Local and any UI for moving files between adapters.
- Creating files (ingest, outputs) — those changes register files through this layer.
- Auto-deleting files to make room when storage is full.
