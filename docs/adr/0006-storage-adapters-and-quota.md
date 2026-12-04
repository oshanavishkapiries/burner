# ADR 0006 — Storage adapters, single storage limit and reservations

- Status: Accepted
- Date: 2026-12-03

## Context

Today all files live on the machine running Burner. Later the owner wants other
backends (e.g. S3, Google Drive) and to move files between them. Movies are huge,
so running out of disk mid-operation is a real failure mode.

## Decision

- **Adapter interface** (server-internal): `id`, `put(stream)`, `openRead(range?)`,
  `stat`, `delete`, `list`, `move/copy(to adapter)`, `freeSpace?`. v1 implements
  only `LocalAdapter` rooted at `/data/files`. Every file row records its
  `adapter_id` and an opaque `key`, never an absolute path, so new adapters and
  cross-adapter transfer can be added without schema changes.
- **One storage limit:** `STORAGE_LIMIT` (e.g. `500GB`, required). The effective
  budget is `min(STORAGE_LIMIT, used + real free disk − 2 GB safety margin)`.
  Everything Burner writes counts: sources, subtitles, previews, outputs, temp
  job files and partial downloads. There are no per-category sub-limits.
- **Reservations:** before a write-heavy operation starts, it reserves its expected
  size (known download size, archive uncompressed size, or burn estimate =
  (video + audio bitrate) × duration × 1.05 + temp margin). If the reservation does
  not fit, the operation is refused (or the job waits in `waiting` state with the
  reason "not enough storage") — it never starts and fails midway. Reservations are
  released or converted to real usage when the operation ends.
- **Retention:** unpinned files are deleted `RETENTION_DAYS` (default 7, `0` = never)
  after creation; previews after 24 h. Files referenced by queued/running jobs are
  never deleted. When storage is full, nothing is auto-deleted; the user deletes.

## Alternatives considered

- Per-category quotas — rejected by the owner (one bucket only).
- Auto-evicting oldest outputs when full — rejected: silently losing outputs is worse
  than a clear "not enough storage" message.
