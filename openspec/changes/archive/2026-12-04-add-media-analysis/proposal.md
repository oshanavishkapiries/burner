# Proposal

## Why

Every ingested file is only a *candidate* video. Before offering subtitle and burn
options, Barner must confirm the file is playable and know its streams: resolution
(which presets are allowed), HDR/bit depth and interlacing (which filters are
needed), audio tracks (which to keep) and embedded subtitles (which can be burned).

## What Changes

- `analyse` job handler run automatically after every ingest.
- Stream inventory stored per video: container, duration, video stream properties,
  audio tracks, subtitle tracks (text vs bitmap), chapters count.
- Damaged/incomplete-file detection: unplayable files are rejected and removed;
  files with a damaged tail are kept with a warning.
- The Video page (`/videos/:id`) with header, Source card, Audio tracks and
  Subtitle tracks lists; "Ready" notification with an "Open" action after ingest.

## Capabilities

### New Capabilities
- `media-analysis`: Inspecting ingested files, recording their streams and properties, rejecting unplayable files, and presenting this on the Video page.

### Modified Capabilities
- None.

## Impact

- New table `media_info` (or JSON column on `files`), `analyse` handler using ffprobe/ffmpeg.
- New route `/api/videos/:id`; new web page `/videos/:id`.

## Out of scope

- Editing, removing or extracting embedded streams.
- Choosing tracks for burning (subtitle pipeline and burn changes use this inventory).
