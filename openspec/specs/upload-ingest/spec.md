# upload-ingest Specification

## Purpose

Lets the owner upload large video files and archives from their own computer through the browser, with progress and the ability to resume after interruptions.

## Requirements

### Requirement: Start an upload from Home
The user SHALL be able to start an upload by dropping one or more files on the Home input box or choosing them with the "Upload file" chip; each file becomes its own transfer job.

#### Scenario: Drop two files
- **WHEN** the user drops `movie.mkv` and `episode.mp4` on the input box
- **THEN** two uploads start and both appear in the recent-jobs list with progress

### Requirement: Space reserved before upload
The declared file size SHALL be reserved before any bytes are accepted, and an upload larger than the available space SHALL be refused before it starts.

#### Scenario: Too large
- **WHEN** the user drops a 60 GB file and 40 GB is available
- **THEN** the upload does not start and the user sees "Needs 60 GB, 40 GB available"

### Requirement: Resumable, chunked transfer
Uploads SHALL be sent in chunks and SHALL resume from the last confirmed byte after a network interruption, and after a page reload when the user selects the same file again.

#### Scenario: Network drop
- **WHEN** the connection drops at 3.2 GB of a 7 GB upload and returns
- **THEN** the upload continues from about 3.2 GB without restarting

#### Scenario: Page reload
- **WHEN** the browser tab is reloaded during an upload and the user drops the same file again
- **THEN** the upload resumes from the server's confirmed offset

### Requirement: Upload progress
Each upload SHALL show percentage, transferred and total size, speed and time remaining on Home and on the Jobs page.

#### Scenario: Progress shown
- **WHEN** an upload is in progress
- **THEN** its row shows for example "2.1 GB of 7.0 GB · 18 MB/s · 4 min left"

### Requirement: Abandoned uploads expire
Incomplete uploads with no activity for 24 hours SHALL be deleted and their reservations released.

#### Scenario: Abandoned
- **WHEN** an upload stops at 40 % and nothing resumes it for 24 hours
- **THEN** its partial data is removed and the job is marked failed with "Upload was not completed within 24 hours"

### Requirement: Classification after upload
A completed upload SHALL be classified: an archive starts an extraction job, a subtitle file is rejected with "Add subtitles from a video's page", and any other file is registered as a video and handed to media analysis.

#### Scenario: Archive uploaded
- **WHEN** the user uploads `pack.zip`
- **THEN** an extraction job starts automatically after the upload completes
