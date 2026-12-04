# file-library Specification

## Purpose

Gives the user one page to see and manage every file on the platform, with storage usage, search and filtering, pinning, deletion and quick access to download links.

## Requirements

### Requirement: Files page lists every file
The Files page SHALL list all stored files, newest first, showing name, kind, size, creation date, pin state and time until automatic deletion.

#### Scenario: Expiry shown
- **WHEN** an unpinned output was created 5 days ago and `RETENTION_DAYS=7`
- **THEN** its row shows "Deletes in 2 days"

#### Scenario: Empty library
- **WHEN** no files exist
- **THEN** the page shows an empty state with a link to Home to add a video

### Requirement: Filter and search
The Files page SHALL filter by kind (All, Videos, Subtitles, Outputs, Previews) and SHALL search by case-insensitive substring of the file name, including Sinhala names.

#### Scenario: Search outputs
- **WHEN** the user selects "Outputs" and types "s01e02"
- **THEN** only outputs whose names contain "s01e02" are listed

### Requirement: Storage usage meter
The Files page SHALL show a meter of used, reserved and available space against the effective budget, updated live.

#### Scenario: Usage updates after delete
- **WHEN** the user deletes a 4 GB file
- **THEN** the meter's used value drops by 4 GB without a page reload

### Requirement: Pin and unpin
The user SHALL be able to pin a file to exclude it from automatic deletion and unpin it to restore the retention countdown from its creation date.

#### Scenario: Pin
- **WHEN** the user pins a file
- **THEN** its row shows "Pinned" instead of a deletion countdown

### Requirement: Delete files
The user SHALL be able to delete one or several selected files after a confirmation that states the total size freed; files used by queued, waiting or running jobs SHALL NOT be deletable until those jobs end or are cancelled.

#### Scenario: Multi-delete
- **WHEN** the user selects three files and confirms "Delete 3 files (12.4 GB)"
- **THEN** the files, their records and their download links are removed

#### Scenario: File in use
- **WHEN** the user tries to delete a video used by a running burn
- **THEN** deletion is refused with "Used by an active job" and a link to that job

### Requirement: Quick download actions
Each file row SHALL offer Download, Copy link, and Link settings actions.

#### Scenario: Copy link
- **WHEN** the user chooses "Copy link"
- **THEN** the file's full download URL is copied to the clipboard and a snackbar confirms it, noting that anyone with the link can download the file

### Requirement: Open videos
Selecting a file of kind `video` SHALL open that video's page.

#### Scenario: Open video
- **WHEN** the user clicks a video row
- **THEN** the app navigates to `/videos/<id>`
