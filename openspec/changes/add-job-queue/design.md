# Design

## Context

Builds on `setup-foundation` and `add-storage-and-files` (reservations, SSE stream,
retention predicate). Binding: ADR 0004.

## Goals / Non-Goals

**Goals:** a small, generic job runtime that later changes plug job handlers into.
**Non-Goals:** distributed workers, cron-like scheduling, job dependencies graph
(follow-up jobs are enqueued by a handler on success instead).

## Decisions

### Data model
`jobs(id, kind, state, title, params_json, input_file_ids_json, output_file_ids_json,
progress REAL, phase, eta_seconds, speed, wait_reason, error_summary, error_detail,
attempt, parent_job_id, created_at, started_at, finished_at, note)`.

### Handler contract (`apps/server/src/jobs/`)
```ts
interface JobHandler<P> {
  kind: JobKind;
  estimateReservation(params: P, ctx): Promise<number>;    // bytes
  run(params: P, ctx: JobContext): Promise<{ outputs: FileId[] }>;
  resumable: boolean;                                        // transfers: true
}
interface JobContext {
  jobId: string; workDir: string; signal: AbortSignal;
  report(p: { progress?: number; phase?: string; eta?: number; speed?: string }): void;
  growReservation(bytes: number): Promise<void>;
  registerOutput(path: string, meta): Promise<FileId>;       // moves into storage
  enqueue(kind, params): Promise<JobId>;                     // follow-up jobs
}
```
- Scheduler loop is event-driven (enqueue, finish, cancel, storage freed) with a 5 s
  safety tick. For each kind with a free slot it takes the oldest `queued`/`waiting`
  job, tries to reserve, and either runs it or sets `waiting` + reason.
- Child processes are spawned via a helper that wires `signal` to SIGTERM → SIGKILL
  after 8 s and captures a 200-line ring buffer of stderr for `error_detail`.
- Error mapping: handlers throw `JobError(summary, detail)`; unknown errors map to
  "Something went wrong" + stack in details. A table of known ffmpeg/aria2/7z
  messages → friendly summaries lives with each handler.
- Progress events are throttled to 1/s per job before going to SSE.
- Workspace `/data/tmp/jobs/<jobId>`: created before `run`. Removed on success and on
  cancel. On failure it is removed too, except for resumable kinds (transfers), which
  keep partial data for a retry until 24 h have passed (then swept).
- Retention predicate: `isFileInUse(fileId)` = exists job in queued|waiting|running
  referencing it.
- History pruning: daily, finished jobs older than 30 days.

### UI
- Jobs page sections with MUI `List`; each row: kind icon, title, state chip,
  `LinearProgress` (determinate) with phase and ETA text, overflow menu.
  Details opens a dialog with the summary and a monospaced, copyable log tail.
- Cancel asks for confirmation only for running jobs.
- Home recent list reuses the row component in compact mode.

## Risks / Trade-offs

- [Single process: a crash stops all jobs] → restart recovery + Docker restart policy.
- [Restarting burns from zero wastes time] → accepted; 2-pass x264 cannot resume safely.
