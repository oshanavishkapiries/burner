# Tasks

## 1. Resource tuning

- [ ] 1.1 Implement cgroup v1/v2 CPU and memory detection with host fallback and disk statfs; verify unit tests with fixture cgroup files (4-CPU limit, no limit, memory limit ≥ host ignored)
- [ ] 1.2 Implement derived concurrency/threads/speed with `.env` overrides and feed burn concurrency into the job scheduler; verify tests for the 8 CPU/16 GB, override and 2-CPU scenarios
- [ ] 1.3 Implement the ≤ 60 s benchmark (generated 1080p + dense ASS), `system_benchmark` table, re-run on CPU-count change, burns blocked until done; verify an integration test in the container completes within 60 s and stores fps per codec/speed

## 2. Command builder

- [ ] 2.1 Implement the pure command builder (deinterlace, tone-map, square-pixel scale, subtitles/overlay after scale, codec args per pass, audio rules, faststart, passthrough timing, naming with collision suffix); verify snapshot tests of argument lists for: 4K HDR → 1080p H.264, anamorphic 720×576 → 480p, interlaced source, image subtitles, H.265 with `hvc1`, keep-all-audio, no-audio source
- [ ] 2.2 Implement preset availability (no upscaling, Original preset formula); verify unit tests for 2160p, 720p and 360p sources

## 3. Burn job

- [ ] 3.1 Implement the `burn` handler: reservation `2 × size + 200 MB`, two passes with `-progress` parsing into overall %, phase, speed and EMA ETA, cancellation, output verification (stream + duration ± 2 s or damaged-tail rule), registration as `output` linked to source; verify an integration test burning the 10 s fixture at 480p producing a valid MP4 with bitrate within ±5 % (looser tolerance accepted for 10 s clips, documented in the test)
- [ ] 3.2 Implement error mapping (damaged-at timestamp, font/shaping, generic) and shaping-unavailable refusal; verify tests with a corrupted-middle fixture and a mocked shaping failure
- [ ] 3.3 Implement `POST /api/videos/:id/burns` (one job per preset, captured settings, budget refusal vs waiting, subtitle required) and estimates endpoint (size, time, available now); verify integration tests for each `burn-jobs` scenario

## 4. Preview

- [ ] 4.1 Implement the `preview` handler (10 s range, default start = first cue after shift, ASS time shift for clip, image-sub seeking, veryfast CRF single pass, replaces previous preview, 24 h retention, "no cues in range" flag); verify integration tests that the clip is 10 s, contains subtitle pixels at the expected time, and replaces the prior preview
- [ ] 4.2 Verify preview speed: a 1080p fixture preview finishes within 60 s with `--cpus=4` in the container (recorded in the PR)

## 5. UI

- [ ] 5.1 Build the Output card (preset chips multi-select, codec, audio select incl. Keep all, Advanced encoder speed, estimate line, Burn disabled without subtitles) and Outputs list on the Video page; verify Playwright tests for defaults, three-preset burn creating three jobs, and the disabled hint
- [ ] 5.2 Build the slow-job confirmation dialog (estimate, "Use a faster setting" with new estimate, "Start anyway"); verify a Playwright test with a mocked slow benchmark
- [ ] 5.3 Build the Preview dialog (start time field + slider, player, no-cues notice, download); verify a Playwright test previewing the Sinhala fixture
- [ ] 5.4 Build the System panel on the Jobs page (CPUs, memory, storage, concurrency/threads/speed with auto vs `.env` marker, benchmark results, tool versions, shaping status); verify a Playwright test showing "(set in .env)" for an override
- [ ] 5.5 Update `docs/user-guide.md` with "Burning", "Previewing", quality presets, H.264 vs H.265 trade-off, encoder speed, time estimates and tuning variables; verify labels match the UI

## 6. End-to-end

- [ ] 6.1 Run a full v1 flow in the built container with Playwright: login → upload fixture MKV → analysis → upload Sinhala SRT → preview → burn 720p → download via tokenised link with `curl -C -` resume; verify the downloaded MP4 plays (ffprobe) and its subtitle frame matches the preview frame
