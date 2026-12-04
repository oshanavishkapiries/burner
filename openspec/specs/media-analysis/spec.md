# media-analysis Specification

## Purpose

Inspects every ingested video to confirm it is playable and to record its container, video, audio and embedded subtitle streams, so later steps can offer the right options, and shows this on the Video page.

## Requirements

### Requirement: Automatic analysis
Every file registered as a video SHALL be analysed by an `analyse` job automatically, and the video SHALL NOT be offered for subtitles or burning until analysis succeeds.

#### Scenario: After ingest
- **WHEN** an upload of `movie.mkv` completes
- **THEN** an analysis job runs and, on success, a snackbar "movie.mkv is ready" with an "Open" action appears

### Requirement: Video properties recorded
Analysis SHALL record container format, duration, file size, overall bitrate, and for the main video stream: codec, width, height, display aspect ratio, sample aspect ratio, frame rate, variable-frame-rate flag, bit depth, HDR transfer (none, PQ, HLG), interlacing and rotation; attached cover pictures SHALL be ignored.

#### Scenario: HDR movie
- **WHEN** a 4K HEVC 10-bit PQ file is analysed
- **THEN** the record shows 3840×2160, HEVC, 10-bit, HDR PQ

#### Scenario: Cover art
- **WHEN** an MKV contains a video stream and an attached JPEG cover
- **THEN** only the real video stream is recorded as the main video

### Requirement: Audio tracks recorded
Analysis SHALL list every audio track with index, codec, channel count and layout, language, title and default flag.

#### Scenario: Dual audio
- **WHEN** a file has English 5.1 E-AC-3 and Hindi stereo AAC tracks
- **THEN** both are listed with language, codec and channels, and the default track is marked

### Requirement: Embedded subtitle tracks recorded
Analysis SHALL list every embedded subtitle track with index, codec, language, title, default and forced flags, and whether it is text-based (e.g. SubRip, ASS, WebVTT, mov_text) or bitmap-based (PGS, VobSub, DVB).

#### Scenario: Blu-ray rip
- **WHEN** an MKV contains a PGS English track and an SRT Sinhala track
- **THEN** both are listed, the PGS track marked "Image" and the SRT track marked "Text"

### Requirement: Unplayable files rejected
A file that cannot be opened, has no video stream, or has no determinable duration SHALL fail analysis with "This file is not a playable video", and its stored data SHALL be deleted.

#### Scenario: Text file renamed .mkv
- **WHEN** a non-media file is ingested as a video
- **THEN** analysis fails with that message and the file disappears from the Files page

### Requirement: Damaged tail warning
Analysis SHALL test-decode the last seconds of the video and, if decoding fails, keep the video but show the warning "The end of this file looks damaged or incomplete. A burn may stop early."

#### Scenario: Truncated download
- **WHEN** a video's last 20 % is missing
- **THEN** the Video page shows the warning and burning remains possible

### Requirement: Video page
The Video page SHALL show the file name, size, duration and resolution in its header with Download and Delete actions, a Source card with the recorded properties in plain language, and lists of audio tracks and embedded subtitle tracks.

#### Scenario: Pending analysis
- **WHEN** the user opens a video whose analysis is still running
- **THEN** the page shows a loading state that updates automatically when analysis finishes

#### Scenario: Plain-language properties
- **WHEN** the Source card is shown for an interlaced 1080i file
- **THEN** it reads like "1920×1080 · H.264 · 25 fps · Interlaced (will be deinterlaced)"
