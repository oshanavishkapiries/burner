# Proposal

## Why

Subtitles arrive in many formats and encodings, as separate files or inside the
video, as text or as images. Sinhala text must render with correct shaping, timing
must be adjustable when a subtitle is out of sync, and the look must be configurable
without cluttering the Google-simple UI. This change turns "a subtitle" into a
validated, styled, render-ready input for preview and burn.

## What Changes

- Subtitles card on the Video page: drop/choose a subtitle file, or pick an embedded
  track, or pick a subtitle that arrived with the video (torrent/archive).
- Support for SRT, WebVTT, ASS/SSA, MicroDVD, SubViewer, SBV, SAMI, TTML/DFXP
  (text) and PGS `.sup`, VobSub `.idx`+`.sub` (image).
- Encoding auto-detection with manual override and a readable cue preview.
- Validation with friendly errors (no cues, malformed lines skipped, cues past the end).
- Style options under "Advanced": font, size, colours, outline, shadow, background
  box, bold, position, margin; ASS original styles kept unless overridden.
- Timing shift (± milliseconds).
- A render-ready subtitle description consumed by preview and burn.

## Capabilities

### New Capabilities
- `subtitle-sources`: Getting subtitles into a burn: uploaded files in all supported formats, embedded tracks, companion files, encoding handling and validation.
- `subtitle-styling`: How burned subtitles look and when they appear: fonts, size, colours, outline, background, position, ASS style handling and timing shift.

### Modified Capabilities
- None.

## Impact

- New routes `/api/videos/:id/subtitles`, `/api/subtitles/:id` (parse info, re-decode
  with encoding), `/api/fonts`.
- Video page gains the Subtitles card and Advanced style panel.

## Out of scope

- Burning two subtitle tracks at once (e.g. Sinhala + English) — v1.1 candidate.
- Subtitle editor, auto-transcription, translation.
- Legacy font-encoded (FM) Sinhala.
- Saved, named style profiles (v1.1); v1 remembers the last-used style in the browser.
