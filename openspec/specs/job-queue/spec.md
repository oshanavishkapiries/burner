# job-queue Specification

## Purpose

Runs every long operation as a persistent background job with a clear lifecycle, bounded parallelism, live progress, cancellation, retry, recovery after restarts and understandable failure reasons, and shows them on the Jobs page.

## Requirements

### Requirement: Persistent jobs
Every background operation SHALL be stored as a job with a kind (`transfer`, `extract`, `analyse`, `preview`, `burn`), a state (`queued`, `waiting`, `running`, `completed`, `failed`, `cancelled`), its parameters, input and output file references, progress, timestamps and attempt count.

#### Scenario: Job survives restart
- **WHEN** a job is queued and the container restarts
- **THEN** the job is still queued after the restart and runs when a slot is free

### Requirement: Concurrency limits per kind
The scheduler SHALL run at most the configured number of jobs per kind at once — burns `MAX_CONCURRENT_BURNS`, transfers `MAX_CONCURRENT_TRANSFERS`, extractions 1, analyses 2, previews 1 — and SHALL start queued jobs in creation order within a kind.

#### Scenario: Burn limit
- **WHEN** the burn limit is 2 and the user starts 5 burns
- **THEN** 2 run and 3 stay queued showing their queue position

### Requirement: Preview priority
Preview jobs SHALL use their own slot and SHALL NOT wait behind queued or running burns.

#### Scenario: Preview while burns run
- **WHEN** all burn slots are busy and the user requests a preview
- **THEN** the preview starts immediately

### Requirement: Storage-aware waiting
A job that cannot obtain its storage reservation when it is due to start SHALL enter `waiting` with the reason and amounts, and SHALL start automatically once enough space becomes available.

#### Scenario: Space freed
- **WHEN** a burn is waiting for 30 GB and the user deletes files freeing 35 GB
- **THEN** the burn starts without user action

### Requirement: Progress and ETA
Running jobs SHALL report percentage progress, a phase label (for example "Pass 1 of 2"), speed where meaningful, and an estimated time remaining, delivered to open browsers live.

#### Scenario: Live progress
- **WHEN** a burn is running and the Jobs page is open
- **THEN** its progress bar, phase and ETA update at least every 2 seconds without reload

### Requirement: Cancel
The user SHALL be able to cancel a queued, waiting or running job; cancellation SHALL stop its processes within 10 seconds, delete its temporary data and release its reservation.

#### Scenario: Cancel running burn
- **WHEN** the user cancels a running burn and confirms
- **THEN** the job becomes `cancelled`, no output file is created and its temp folder is removed

### Requirement: Retry
The user SHALL be able to retry a failed or cancelled job with the same parameters, which creates a new attempt in `queued` state.

#### Scenario: Retry failed transfer
- **WHEN** the user retries a transfer that failed due to a network error
- **THEN** the job is queued again and resumes from data already downloaded where the transfer type supports resuming

### Requirement: Restart recovery
At startup, jobs found in `running` SHALL be returned to `queued` with the note "Interrupted by restart" and processed again; transfers SHALL resume from partial data and other kinds SHALL start over.

#### Scenario: Restart mid-burn
- **WHEN** the container restarts while a burn is at 60 %
- **THEN** after startup the burn is queued again with the interruption note and later starts from the beginning

### Requirement: Clear failure reasons
A failed job SHALL show a one-sentence human-readable reason and SHALL keep the technical details (command and last 200 lines of tool output) available behind a "Details" action.

#### Scenario: Corrupt input
- **WHEN** ffmpeg fails because the input is corrupt
- **THEN** the job shows "The video file is damaged or incomplete" and Details shows the ffmpeg log tail

### Requirement: Job outputs isolated until success
A job SHALL write intermediate data only into its own temporary workspace and SHALL register output files in storage only after it succeeds.

#### Scenario: Failed burn leaves nothing
- **WHEN** a burn fails at 90 %
- **THEN** no output file appears in the Files page and the workspace is deleted

### Requirement: Jobs page
The Jobs page SHALL show running and waiting jobs first, then queued jobs with queue position, then history (completed, failed, cancelled; newest first, kept 30 days), each with name, kind, state, progress or result, and actions (Cancel, Retry, Details, Download output, Open video).

#### Scenario: Completed burn row
- **WHEN** a burn completes
- **THEN** its row shows the output size and duration taken, with Download and Copy link actions

#### Scenario: Clear history
- **WHEN** the user chooses "Clear history"
- **THEN** finished job records are removed while their output files remain

### Requirement: Recent jobs on Home
The Home page SHALL list up to five most recent active or finished jobs beneath the input box, each linking to the Jobs page entry.

#### Scenario: Active job visible on Home
- **WHEN** a transfer is running
- **THEN** Home shows it with a compact progress bar
