# ADR 0004 — In-process, SQLite-backed job queue with child processes

- Status: Accepted
- Date: 2026-12-03

## Context

Burning a 2-hour movie can take hours. Transfers (uploads finish quickly, but
HTTP/torrent downloads can take long), archive extraction, analysis and previews
are also background work. Jobs must survive restarts and run in parallel within
the machine's capacity.

## Decision

- A single `jobs` table holds every background task with a `kind`
  (`transfer`, `extract`, `analyse`, `preview`, `burn`), `state`
  (`queued`, `waiting`, `running`, `completed`, `failed`, `cancelled`),
  progress, ETA, timestamps, attempts, structured error and JSON parameters.
- An in-process scheduler polls/receives events and starts jobs while respecting
  **per-kind concurrency limits** (burn and preview limits come from ADR 0010;
  transfers and extraction have their own small limits). Previews jump ahead of
  queued burns.
- Heavy work runs in **child processes** (ffmpeg, aria2c via RPC, 7zz). Progress is
  parsed from `ffmpeg -progress pipe:1`, aria2 RPC status and 7-Zip output.
- Each job works in `/data/tmp/jobs/<jobId>/`; outputs are moved into storage only
  on success. Temp directories are deleted on completion, failure and cancellation,
  and orphaned ones are swept at startup.
- **Restart recovery:** at startup, jobs in `running` are reset to `queued` with an
  "interrupted by restart" note. Burns restart from the beginning (2-pass encodes
  cannot be resumed safely); transfers resume from partial data.
- Cancel sends SIGTERM, then SIGKILL after a grace period, and releases reservations.
- Live updates reach the browser via Server-Sent Events.

## Alternatives considered

- BullMQ/Redis — extra service. - Worker threads — the heavy lifting is already in
  external binaries, so child processes are sufficient.
