# Tasks

## 1. Job runtime

- [ ] 1.1 Migration for `jobs`; job repository (create, transition with state-machine guard, list by section, prune history > 30 days); verify unit tests rejecting illegal transitions (e.g. completed → running)
- [ ] 1.2 Implement handler registry, `JobContext`, workspace creation/removal rules and output registration via storage; verify tests with a fake handler that outputs a file only on success
- [ ] 1.3 Implement the scheduler: per-kind limits (burn limit from config, `auto` → 1 for now), FIFO within kind, preview slot, reservation attempt with `waiting` + reason, wake-up on storage freed; verify tests for the 2-of-5 burn case, preview bypass and automatic start after space is freed
- [ ] 1.4 Implement the process helper (spawn, AbortSignal → SIGTERM/SIGKILL in ≤ 10 s, 200-line stderr ring buffer) and `JobError` mapping; verify tests with a dummy long-running process for cancel timing and log capture

## 2. Lifecycle features

- [ ] 2.1 Implement cancel (all non-terminal states), retry (new attempt, resumable data reuse) and restart recovery (`running` → `queued` + note; workspace kept for resumable kinds); verify tests simulating restart via re-initialising the scheduler on the same DB
- [ ] 2.2 Wire the storage retention "in use" predicate to active jobs and add the stale resumable-workspace sweep (24 h); verify the retention test from storage now passes against real jobs
- [ ] 2.3 Emit throttled `job.created|updated|finished` SSE events; verify an integration test receives progress events at most once per second per job

## 3. API and UI

- [ ] 3.1 Add `/api/jobs` (list by section, get, cancel, retry, details, clear history); verify integration tests for each route and 401 without session
- [ ] 3.2 Build the Jobs page (sections, queue positions, live progress/phase/ETA, state chips, Cancel with confirmation for running jobs, Retry, Details dialog with copyable log, Download/Copy link/Open video for completed jobs, Clear history); verify Playwright tests with a fake handler enabled in test mode
- [ ] 3.3 Add the recent-jobs list (max 5) to Home; verify a Playwright test that a running fake job appears with progress
- [ ] 3.4 Update `docs/user-guide.md` with "Jobs": states, waiting for storage, cancel/retry, what happens on restart; verify labels match the UI
