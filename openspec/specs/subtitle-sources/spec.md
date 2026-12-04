# subtitle-sources Specification

## Purpose

Defines how a subtitle source is chosen for a video — uploaded file, embedded track or companion file — which formats and encodings are accepted, and how invalid subtitles are reported.

## Requirements

### Requirement: Choose one subtitle source
The Video page Subtitles card SHALL let the user select exactly one subtitle source for the next preview or burn: an uploaded file, an embedded subtitle track, or a subtitle that arrived with the video.

#### Scenario: Companion subtitle offered
- **WHEN** a video arrived from a torrent together with a matching `.srt`
- **THEN** the Subtitles card lists that subtitle as an option

#### Scenario: Embedded track chosen
- **WHEN** the user selects the embedded "Sinhala (Text)" track
- **THEN** it becomes the subtitle source without uploading anything

### Requirement: Upload subtitle files
The user SHALL be able to drop or choose a subtitle file on the Subtitles card; it SHALL be stored as a subtitle linked to that video and become the selected source.

#### Scenario: Upload SRT
- **WHEN** the user drops `movie.si.srt` on the Subtitles card
- **THEN** the file is stored, linked to the video and selected

### Requirement: Supported formats
The system SHALL accept SRT, WebVTT, ASS, SSA, MicroDVD (`.sub`), SubViewer, SBV, SAMI (`.smi`), TTML/DFXP, PGS (`.sup`) and VobSub (`.idx` with its `.sub`), detecting the format by content where extensions are ambiguous.

#### Scenario: MicroDVD frame-based timing
- **WHEN** a MicroDVD file is used with a 23.976 fps video
- **THEN** its frame numbers are converted to times using the video's frame rate

#### Scenario: VobSub needs both files
- **WHEN** the user uploads `movie.idx` without `movie.sub`
- **THEN** the upload is refused with "VobSub needs both the .idx and the .sub file — add both together"

#### Scenario: Unsupported file
- **WHEN** the user uploads a `.docx` file
- **THEN** it is refused with the list of supported formats

### Requirement: Encoding detection and override
Text subtitles SHALL be decoded using the byte-order mark if present, otherwise an automatically detected encoding, converted to UTF-8, and the detected encoding SHALL be shown with an option to choose a different one, which re-decodes the file.

#### Scenario: UTF-16 file
- **WHEN** a UTF-16 LE SRT with BOM is uploaded
- **THEN** it is decoded correctly and shown as "UTF-16 LE"

#### Scenario: Wrong guess corrected
- **WHEN** the cue preview shows garbled text and the user picks "Windows-1252"
- **THEN** the file is re-decoded and the preview updates

### Requirement: Readable cue preview
For text subtitles the card SHALL show the cue count and the first five cues with their times, rendered in a Sinhala-capable font.

#### Scenario: Sinhala cues visible
- **WHEN** a Sinhala SRT is selected
- **THEN** the first five cues display correctly shaped Sinhala text

### Requirement: Validation
Subtitles SHALL be parsed when selected; a source with no usable cues SHALL be rejected with "No subtitles found in this file", malformed entries SHALL be skipped with a count shown, and cues starting after the video ends SHALL produce a warning.

#### Scenario: Some broken entries
- **WHEN** an SRT has 3 malformed blocks among 1,200
- **THEN** it is accepted with the note "3 broken entries were skipped"

#### Scenario: Subtitle for a different video
- **WHEN** most cues start after the video's duration
- **THEN** the card warns "Most subtitles start after the video ends — is this the right file?"

### Requirement: Image subtitles
Image-based sources (PGS, VobSub, embedded bitmap tracks) SHALL be accepted, marked "Image subtitles", and SHALL disable style options other than timing shift.

#### Scenario: PGS selected
- **WHEN** the user selects a PGS track
- **THEN** the style panel shows "Style can't be changed for image subtitles" and only Timing shift remains enabled
