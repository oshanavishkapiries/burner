# torrent-ingest Specification

## Purpose

Lets the owner download chosen files from a `.torrent` file or magnet link onto the platform, stopping as soon as the download completes so the server never seeds.

## Requirements

### Requirement: Start from magnet or torrent file
Pasting a `magnet:?xt=urn:btih:` link into the Home input box, or choosing/dropping a `.torrent` file (via the "Torrent file" chip or the input box), SHALL start a torrent transfer job.

#### Scenario: Magnet pasted
- **WHEN** the user pastes a magnet link and presses Enter
- **THEN** a torrent job starts in the phase "Fetching torrent info"

### Requirement: Metadata fetch with timeout
For magnet links the system SHALL fetch torrent metadata first and SHALL fail with "No peers found for this torrent" if no metadata arrives within 10 minutes.

#### Scenario: Dead magnet
- **WHEN** no peer supplies metadata for 10 minutes
- **THEN** the job fails with that message and can be retried

### Requirement: File selection
Before downloading, the user SHALL see every file in the torrent with its size and SHALL choose which to download; video, subtitle and archive files SHALL be preselected, other files unselected, and the total selected size SHALL be compared with available space.

#### Scenario: Season pack
- **WHEN** a torrent contains 10 episodes, 10 `.srt` files and a `.nfo`
- **THEN** the selection dialog preselects the 20 media files, leaves the `.nfo` unselected and shows "Selected 14.2 GB · 80 GB available"

#### Scenario: Selection exceeds space
- **WHEN** the selected total exceeds available space
- **THEN** the "Download" button is disabled with the message "Not enough storage"

#### Scenario: Single-file torrent
- **WHEN** the torrent contains exactly one file
- **THEN** the download starts without showing the selection dialog

### Requirement: No seeding
The system SHALL stop and remove a torrent from the BitTorrent engine as soon as all selected files are complete and SHALL never continue uploading after completion.

#### Scenario: Download finishes
- **WHEN** all selected files reach 100 %
- **THEN** the torrent is removed from the engine within 10 seconds and no further upload traffic occurs for it

### Requirement: Progress and stall detection
Torrent jobs SHALL show progress, speed, peer count and time remaining, and SHALL fail with "Download stalled — no data for 30 minutes" when no data arrives for 30 minutes.

#### Scenario: Stall
- **WHEN** a torrent receives no data for 30 minutes
- **THEN** the job fails with the stall message, keeps partial data, and a retry resumes it

### Requirement: Classification of torrent files
On completion each selected file SHALL be classified: videos are registered for analysis, archives start extraction, and subtitle files are stored as subtitles linked to the video with the same base name or, failing that, to every video from the same torrent.

#### Scenario: Matching subtitle
- **WHEN** a torrent contains `Show.S01E01.mkv` and `Show.S01E01.si.srt`
- **THEN** the subtitle is stored and offered on the page of `Show.S01E01.mkv`
