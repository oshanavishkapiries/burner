# ADR 0010 — Resource detection and auto-tuning

- Status: Accepted
- Date: 2026-12-03

## Context

Burner may run on anything from a 2-vCPU VPS to a 32-core server. Encoding speed,
safe parallelism and ETA all depend on the hardware actually available to the
container.

## Decision

- **Detection at startup:** CPU count from the cgroup CPU quota if set, otherwise
  `os.availableParallelism()`; memory from the cgroup memory limit if set, otherwise
  total RAM; free disk on the `/data` filesystem. Results are shown on the Jobs page.
- **Derived defaults** (each overridable in `.env`):
  - burn concurrency `MAX_CONCURRENT_BURNS` = `clamp(floor(cpus / 4), 1, 4)`,
    further reduced so each burn has ≥ 2 GB RAM;
  - ffmpeg threads per burn = `floor(cpus / concurrency)`;
  - encoder speed (`ENCODER_SPEED`): user-facing levels Fastest / Faster /
    Balanced / Better quality = x264/x265 presets `veryfast` / `faster` / `medium` /
    `slow`; auto: ≤ 2 CPUs Fastest, ≤ 4 Faster, > 4 Balanced (x265 one level faster);
  - preview concurrency 1 (reserved slot, does not count toward burns);
  - transfers 3, extractions 1.
- **Benchmark:** on first start (and when detected hardware changes) a ~20 s
  benchmark encodes a generated 1080p clip with each codec and stores frames per
  second. ETA before a job = frames ÷ measured fps × 2 passes × resolution factor;
  ETA during a job comes from live progress.
- **Slow-job confirmation:** if the estimate exceeds `SLOW_JOB_HOURS`
  (default 6 h), the UI shows the estimate and offers "use faster preset" or
  "start anyway"; nothing is changed automatically.

## Alternatives considered

- Fixed defaults — wrong for both small and big machines.
- Automatically downgrading quality — rejected: the owner decides.
