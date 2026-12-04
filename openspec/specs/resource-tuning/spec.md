# resource-tuning Specification

## Purpose

Adapts Burner to the machine it runs on by detecting the resources available to the container and deriving parallelism, threads, encoder speed and time estimates, while letting the owner override each value.

## Requirements

### Requirement: Resource detection
At startup the system SHALL determine the CPU count and memory available to the container, honouring container CPU and memory limits when set and otherwise using the host's values, and the free disk space of the data volume.

#### Scenario: Container CPU limit
- **WHEN** the container runs with a 4-CPU limit on a 16-core host
- **THEN** the detected CPU count is 4

#### Scenario: No limits
- **WHEN** no container limits are set on an 8-vCPU VPS
- **THEN** the detected CPU count is 8

### Requirement: Derived concurrency and threads
With `MAX_CONCURRENT_BURNS=auto`, burn concurrency SHALL be `floor(CPUs ÷ 4)` clamped to 1–4 and reduced so each burn has at least 2 GB of memory; each burn SHALL use `floor(CPUs ÷ concurrency)` encoder threads; an explicit numeric setting SHALL override the derived concurrency.

#### Scenario: 8 CPUs, 16 GB
- **WHEN** 8 CPUs and 16 GB are detected with `auto`
- **THEN** 2 burns run in parallel with 4 threads each

#### Scenario: Override
- **WHEN** `MAX_CONCURRENT_BURNS=1` is set on the same machine
- **THEN** 1 burn runs at a time with 8 threads

### Requirement: Derived encoder speed
With `ENCODER_SPEED=auto`, the default H.264 speed SHALL be "Fastest" for up to 2 CPUs, "Faster" up to 4 and "Balanced" above 4, with H.265 one step faster; an explicit `ENCODER_SPEED` (`fastest`, `faster`, `balanced`, `quality`) SHALL override it.

#### Scenario: Small VPS
- **WHEN** 2 CPUs are detected with `auto`
- **THEN** H.264 burns default to "Fastest"

### Requirement: Benchmark for estimates
On first start, and whenever the detected CPU count changes, the system SHALL run a benchmark of at most 60 seconds measuring encoding speed for each codec and speed setting in use, and SHALL use it for time estimates; burns SHALL NOT start until the benchmark finishes.

#### Scenario: First start
- **WHEN** Burner starts for the first time
- **THEN** the System panel shows "Measuring server speed…" and then the measured speeds

### Requirement: Slow-job confirmation
When a burn's estimated time exceeds `SLOW_JOB_HOURS`, the system SHALL ask for confirmation, showing the estimate and offering "Use a faster setting" (showing its new estimate) or "Start anyway", and SHALL NOT change settings without the user's choice.

#### Scenario: Very slow H.265
- **WHEN** an H.265 1080p burn is estimated at 14 h with `SLOW_JOB_HOURS=6`
- **THEN** a dialog shows "About 14 hours on this server" with both options

### Requirement: System panel
The Jobs page SHALL include a System panel showing detected CPUs, memory, storage usage, burn concurrency, threads per burn, encoder speed defaults (marked auto or override), benchmark results, tool versions and the Sinhala rendering self-check status.

#### Scenario: Override visible
- **WHEN** `MAX_CONCURRENT_BURNS=3` is set
- **THEN** the panel shows "Parallel burns: 3 (set in .env)"
