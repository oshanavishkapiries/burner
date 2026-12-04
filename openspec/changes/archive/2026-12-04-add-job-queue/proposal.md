# Proposal

## Why

Downloads, archive extraction, analysis, previews and burns are all long-running and
must survive restarts, run in parallel within limits, report progress, and fail
with understandable reasons. A single job system built once — before the first
feature that needs it (ingest) — avoids four ad-hoc implementations.

## What Changes

- Persistent job model with kinds (`transfer`, `extract`, `analyse`, `preview`, `burn`)
  and states (`queued`, `waiting`, `running`, `completed`, `failed`, `cancelled`).
- Scheduler with per-kind concurrency limits and priority (previews first).
- Per-job temp workspace, progress/ETA reporting, cancel, retry, restart recovery.
- Storage-aware execution: a job whose reservation does not fit waits with a reason
  and resumes automatically when space is freed.
- Structured, human-readable failure reasons with technical details on demand.
- Live job events over the existing SSE stream.
- Jobs page (active, queued, history) and the recent-jobs list on Home.

## Capabilities

### New Capabilities
- `job-queue`: Persistent background jobs: lifecycle, concurrency, priority, progress, cancellation, retry, restart recovery, failure reporting and the Jobs page.

### Modified Capabilities
- None.

## Impact

- New `jobs` table, `/api/jobs/*` routes, `job.*` SSE events; the storage
  retention "in use" predicate is wired to active jobs.
- Jobs page replaces the placeholder; Home gains the recent-jobs list.

## Out of scope

- The job kinds' actual work (ingest, analysis, preview, burn) — later changes.
- Automatic concurrency tuning (`resource-tuning` in `add-burn-jobs`); until then
  `MAX_CONCURRENT_BURNS=auto` resolves to 1.
- Notifications outside the browser.
