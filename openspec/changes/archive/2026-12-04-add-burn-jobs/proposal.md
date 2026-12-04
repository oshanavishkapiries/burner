# Proposal

## Why

This is the product's core: turning a video plus a styled subtitle into an MP4 with
subtitles burned in, at the owner's fixed quality presets, efficiently on whatever
machine Barner runs on — with a quick preview first so hours of encoding are never
wasted on broken text or wrong timing.

## What Changes

- Output card on the Video page: preset(s), codec, audio choice, estimate of size
  and time, and the primary **Burn** button (one job per selected preset).
- Encoding profiles: 1080p/3200k, 720p/1600k, 480p/750k, H.264 2-pass default,
  H.265 option, AAC audio rules, MP4 output, no upscaling, HDR tone-mapping,
  deinterlacing, square pixels, rotation, VFR passthrough.
- `burn` job handler with two-pass progress, output verification and friendly errors.
- **Preview**: ~10 s burned clip from a chosen time, played in the browser.
- Resource tuning: detect CPU/RAM/disk available to the container, derive
  concurrency, threads and encoder speed, one-time benchmark for ETAs, slow-job
  confirmation, and a System panel on the Jobs page.

## Capabilities

### New Capabilities
- `burn-jobs`: Starting burns from the Video page, estimates, validation, the burn job's progress, output verification and registration.
- `encoding-profiles`: The exact output formats Barner produces: presets, codecs, bitrates, audio, container and source-normalisation rules.
- `burn-preview`: Short burned preview clips for checking subtitles before a full burn.
- `resource-tuning`: Detecting the machine's resources and tuning parallelism, threads, encoder speed and time estimates to them.

### Modified Capabilities
- None (job concurrency limits defined in `job-queue` now receive tuned values).

## Impact

- New handlers `burn`, `preview`, startup `benchmark`; routes `/api/videos/:id/burns`,
  `/api/videos/:id/preview`, `/api/system` extended with resources.
- Video page gains Output card, Preview, Burn; Jobs page gains System panel.

## Out of scope

- GPU encoding, AV1, custom bitrates beyond the three presets, MKV output,
  soft-subtitle muxing, batch "burn every episode" automation, notifications.
