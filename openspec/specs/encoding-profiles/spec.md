# encoding-profiles Specification

## Purpose

Specifies the exact outputs Barner produces — quality presets, codecs, bitrates, audio handling and container — and how unusual sources are normalised so every output plays on common TVs, phones and PCs.

## Requirements

### Requirement: Quality presets
The system SHALL offer exactly three presets: 1080p (max height 1080, 3200 kbps), 720p (max height 720, 1600 kbps) and 480p (max height 480, 750 kbps), each scaling the video to the preset height with the source aspect ratio and an even width.

#### Scenario: 1080p from 4K
- **WHEN** a 3840×2160 source is burned with the 1080p preset
- **THEN** the output is 1920×1080 with an average video bitrate within ±5 % of 3200 kbps

### Requirement: No upscaling
Presets taller than the source SHALL NOT be offered; if the source is shorter than 480 pixels, a single "Original" preset at source height with a bitrate of 750 kbps × (source pixels ÷ 854×480) SHALL be offered instead.

#### Scenario: 720p source
- **WHEN** the source is 1280×720
- **THEN** only 720p and 480p are offered

### Requirement: Video codecs
H.264 SHALL be the default codec, encoded in two passes to the preset's average bitrate with peak rate limited to 1.5× the target; H.265 SHALL be selectable with the same bitrates and SHALL be tagged for Apple player compatibility.

#### Scenario: H.265 output plays on Apple devices
- **WHEN** a burn uses H.265
- **THEN** the MP4's video sample entry is `hvc1`

### Requirement: Compatible pixel format
Outputs SHALL be 8-bit 4:2:0 with square pixels and BT.709 SDR colour; HDR (PQ or HLG) sources SHALL be tone-mapped to SDR and 10-bit SDR sources converted to 8-bit.

#### Scenario: HDR source
- **WHEN** an HDR PQ source is burned
- **THEN** the output is SDR BT.709 8-bit and does not look washed out or grey

#### Scenario: Anamorphic DVD
- **WHEN** a 720×576 source has a 16:9 display aspect ratio
- **THEN** the 480p output is 854×480 (square pixels)

### Requirement: Source normalisation
Interlaced sources SHALL be deinterlaced, rotation metadata SHALL be applied to the picture, and variable-frame-rate timing SHALL be preserved so audio and subtitles stay in sync.

#### Scenario: Phone video
- **WHEN** a portrait phone video with 90° rotation metadata is burned
- **THEN** the output is upright and subtitles are at the bottom of the upright frame

### Requirement: Audio handling
By default the source's default audio track (or the first track) SHALL be encoded to AAC — mono/stereo at 192 kbps, 5.1 at 384 kbps, more than six channels downmixed to 5.1 — and the user SHALL be able to choose another track or keep all tracks with their language tags; a source without audio SHALL produce an output without audio.

#### Scenario: Keep all tracks
- **WHEN** the user chooses "Keep all audio tracks" for a dual-audio source
- **THEN** the output has two AAC tracks with their original language tags, the original default first

### Requirement: MP4 container
Outputs SHALL be MP4 files with the index at the start of the file (fast start) named `<source base name>.<preset>.mp4`, with `.h265` inserted before `.mp4` for H.265, and a numeric suffix when the name already exists.

#### Scenario: Name collision
- **WHEN** `Movie.1080p.mp4` already exists and the same burn runs again
- **THEN** the new output is named `Movie.1080p (2).mp4`

### Requirement: Encoder speed
The encoder speed SHALL default to the tuned value and SHALL be overridable per burn under Advanced as Fastest, Faster, Balanced or Better quality, mapping to the encoder presets `veryfast`, `faster`, `medium` and `slow`.

#### Scenario: Override speed
- **WHEN** the tuned default is Balanced and the user picks "Better quality"
- **THEN** the burn uses a slower encoder preset than the tuned default and the time estimate increases accordingly
