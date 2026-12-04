# archive-extraction Specification

## Purpose

Extracts archives that arrive through any ingest path and keeps only the video and subtitle files inside, safely and without exceeding storage.

## Requirements

### Requirement: Supported archive formats
The system SHALL extract `.zip`, `.7z` and `.rar` archives, including multi-volume RAR sets (`.partN.rar` or `.rar` + `.r00`…) when all volumes are present, detecting archives by content rather than file extension.

#### Scenario: Multi-volume RAR from a torrent
- **WHEN** a torrent delivers `movie.part1.rar` to `movie.part4.rar`
- **THEN** one extraction job extracts the set using the first volume

#### Scenario: Missing volume
- **WHEN** a volume of a multi-volume set is missing
- **THEN** the job fails with "Archive is incomplete — volume 3 is missing"

### Requirement: Space reserved for extraction
The total uncompressed size SHALL be reserved before extraction starts, and extraction SHALL NOT start if it does not fit.

#### Scenario: Not enough space
- **WHEN** the archive expands to 25 GB and 20 GB is available
- **THEN** the job waits for storage with "Needs 25 GB, 20 GB available"

### Requirement: Safe extraction
Entries with absolute paths, `..` segments or links pointing outside the extraction folder SHALL be skipped, and extraction SHALL never write outside the job's workspace.

#### Scenario: Path traversal entry
- **WHEN** an archive contains `../../etc/passwd`
- **THEN** that entry is skipped, logged in the job details, and other files are extracted

### Requirement: Encrypted archives rejected
Password-protected archives SHALL fail with "This archive is password-protected, which is not supported".

#### Scenario: Encrypted zip
- **WHEN** the archive requires a password
- **THEN** the job fails with that message and no files are stored

### Requirement: Keep only videos and subtitles
After extraction every file SHALL be inspected; files containing a video stream SHALL be registered as videos, subtitle files as subtitles (linked by base name as for torrents), and all other files SHALL be discarded; archives nested inside SHALL be ignored and listed in the job result.

#### Scenario: Mixed contents
- **WHEN** an archive contains `movie.mkv`, `movie.srt`, `cover.jpg` and `extras.zip`
- **THEN** the video and subtitle are stored, `cover.jpg` is discarded and the result notes "Skipped nested archive: extras.zip"

#### Scenario: No video inside
- **WHEN** an archive contains no file with a video stream
- **THEN** the job fails with "No video files found in the archive"

### Requirement: Archives are transient
Archives SHALL NOT be registered as stored files; they SHALL stay in temporary job data (counted toward storage) until extraction ends, and SHALL be deleted after a successful extraction or 24 hours after a failure.

#### Scenario: Cleanup after success
- **WHEN** extraction completes successfully
- **THEN** the archive and all its volumes are deleted and their space is freed

#### Scenario: Failed extraction can be retried
- **WHEN** extraction fails because of a missing volume and the user retries within 24 hours
- **THEN** the retry uses the archive data that is still present
