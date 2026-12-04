# storage Specification

## Purpose

Stores every file Barner keeps behind a storage-adapter abstraction, enforces one global storage budget with up-front reservations so operations never run out of space midway, and removes files according to retention rules.

## Requirements

### Requirement: Adapter-backed file storage
Every stored file SHALL be recorded with a storage adapter identifier and an adapter-specific key rather than a filesystem path; v1 SHALL provide only the Local adapter, rooted at `/data/files`.

#### Scenario: File registered with adapter
- **WHEN** any feature stores a file
- **THEN** its record contains `adapter = "local"`, an opaque key, kind, display name, size in bytes and creation time

#### Scenario: Cross-adapter copy is supported internally
- **WHEN** an internal test copies a file between two Local adapter instances rooted at different directories
- **THEN** the copy has identical bytes and its record references the destination adapter

### Requirement: File kinds
Each stored file SHALL have exactly one kind: `video`, `subtitle`, `preview` or `output`.

#### Scenario: Output linked to its source
- **WHEN** a burn produces an output file
- **THEN** the output record references the source video it was made from

### Requirement: Single storage budget
The effective budget SHALL be the smaller of `STORAGE_LIMIT` and (bytes currently used by Barner + real free bytes on the `/data` filesystem − 2 GiB), and SHALL count all stored files, temporary job data, partial downloads and active reservations.

#### Scenario: Disk smaller than limit
- **WHEN** `STORAGE_LIMIT=500GB` but the disk has only 100 GiB free and Barner uses nothing
- **THEN** the reported available space is 98 GiB

#### Scenario: Usage report
- **WHEN** an authenticated client requests `GET /api/storage`
- **THEN** it receives used bytes, reserved bytes, available bytes, the effective budget and the configured limit

### Requirement: Space reservation before writing
Any operation that writes data of known or estimated size SHALL first reserve that many bytes; if the reservation does not fit in available space it SHALL NOT start, and the caller SHALL receive the required and available amounts.

#### Scenario: Reservation refused
- **WHEN** an operation needs 40 GiB and 25 GiB are available
- **THEN** the operation is not started and the error states "Needs 40 GB, 25 GB available"

#### Scenario: Reservation released
- **WHEN** an operation finishes, fails or is cancelled
- **THEN** its reservation is released and replaced by the actual size of any file it stored

#### Scenario: Concurrent reservations
- **WHEN** two operations each need 30 GiB and 50 GiB are available
- **THEN** exactly one reservation succeeds

### Requirement: Retention
Unpinned files of kind `video`, `subtitle` and `output` SHALL be deleted `RETENTION_DAYS` days after creation (never when `RETENTION_DAYS=0`), and previews SHALL be deleted 24 hours after creation; a file referenced by a queued, waiting or running job SHALL NOT be deleted.

#### Scenario: Expired file removed
- **WHEN** an unpinned output is older than `RETENTION_DAYS` and the hourly sweep runs
- **THEN** the file, its record and its download links are removed

#### Scenario: Pinned file kept
- **WHEN** a pinned file is older than `RETENTION_DAYS`
- **THEN** it is not deleted

#### Scenario: File in use kept
- **WHEN** an expired source video is the input of a running burn
- **THEN** it is kept until no active job references it, then deleted on the next sweep

### Requirement: No eviction when full
When storage is full the system SHALL NOT delete files automatically to make room.

#### Scenario: Full storage
- **WHEN** available space is too small for a new operation
- **THEN** existing files remain untouched and the user is told how much space is needed

### Requirement: Startup cleanup and consistency
At startup the system SHALL delete orphaned temporary data that belongs to no active job, and SHALL mark records whose underlying data is missing as `missing` and exclude them from usage.

#### Scenario: Leftover temp folder
- **WHEN** the container restarts and `/data/tmp/jobs/<id>` exists for a job that is completed
- **THEN** the folder is deleted during startup

#### Scenario: Data deleted outside Barner
- **WHEN** a stored file was removed from disk manually
- **THEN** the Files page shows it as "Missing" with only a Delete action
