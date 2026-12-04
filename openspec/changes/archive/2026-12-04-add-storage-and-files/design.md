# Design

## Context

Builds on `setup-foundation` (config, DB, auth, shell). Binding: ADR 0006 (storage,
quota, reservations, retention) and ADR 0009 (download links).

## Goals / Non-Goals

**Goals:** one storage API used by every later feature; correct accounting under concurrency.
**Non-Goals:** remote adapters; deduplication.

## Decisions

### Storage module (`apps/server/src/storage/`)
```ts
interface StorageAdapter {
  id: string;
  put(key: string, src: Readable | { fromPath: string }): Promise<{ size: number }>;
  openRead(key: string, range?: { start: number; end: number }): Promise<Readable>;
  stat(key: string): Promise<{ size: number; mtime: Date } | null>;
  delete(key: string): Promise<void>;
  list(prefix?: string): AsyncIterable<string>;
}
```
- `LocalAdapter.put({fromPath})` uses `rename` when source and destination are on the
  same filesystem (job temp dirs are under `/data/tmp`, so moving a 10 GB output is
  instant), falling back to stream copy.
- Keys: `<kind>/<yyyy>/<mm>/<fileId>/<sanitised-name>`.
- `copyBetween(srcAdapter, dstAdapter, key)` is a stream pipe — the internal hook
  for future cross-adapter transfer.

### Accounting
- Tables: `files(id, kind, name, size, mime, adapter, key, source_file_id, origin_job_id,
  pinned, status['ready'|'missing'], created_at)`,
  `reservations(id, owner_job_id, bytes, created_at)`.
- `available = budget − Σfiles.size(ready) − Σreservations − tmp_untracked` where
  `budget = min(limit, used + statfs.free − 2 GiB)`; `statfs` via `fs.statfs`.
- Reservations are created inside a SQLite `BEGIN IMMEDIATE` transaction that
  recomputes `available`, which serialises concurrent reservers (single process).
- Jobs may grow a reservation (e.g. a download whose size becomes known later) via
  the same transactional check.

### Retention sweeper
Runs at startup and hourly: selects unpinned, non-referenced, expired files
(`created_at + RETENTION_DAYS`, previews + 24 h) and deletes data then rows.
"Referenced" = any job in `queued|waiting|running` with the file id in its inputs
(jobs table arrives in `add-media-ingest`; until then the check is a no-op function
that later changes fill in via a registered predicate).

### Download links
- `download_links(id, file_id, token_hash, expires_at, revoked_at, created_at)`;
  one active link per file. Lookups use `token_hash` (SHA-256). So that "Copy link"
  works at any time, the raw token is also stored encrypted (AES-256-GCM,
  `token_enc`) with a key derived via HKDF from a random install secret generated on
  first start at `/data/db/secret`. The passcode is not involved, so rotating
  credentials does not break links.
- Route `GET|HEAD /d/:token/:name`: hash lookup → checks → `adapter.openRead(range)`
  → `reply.send(stream)`; Range parsing for a single range; `ETag = "<fileId>-<size>"`.
- Failed-lookup limiter: in-memory sliding window per IP.

### Files page (`apps/web/src/pages/files/`)
MUI list with kind tabs (chips), search field, usage meter (`LinearProgress` with
used + reserved segments), row overflow menu, multi-select via checkboxes,
confirmation dialog, link-settings dialog (expiry date picker, Revoke, Regenerate).
Live updates via the SSE stream `/api/events` (introduced here: `file.*` and
`storage.changed` events; later changes add job events).

## Risks / Trade-offs

- [Statfs free space includes non-Burner usage that changes over time] → budget is
  recomputed on every reservation and on each `/api/storage` call.
- [Token stored encrypted rather than only hashed] → needed so the owner can copy the
  link at any time; compromise of `/data` already exposes the files themselves.
