# burn-jobs Specification

## Purpose

Lets the owner start burns from the Video page with clear size and time estimates, runs them as background jobs with meaningful progress, verifies the result, and makes the output immediately downloadable.

## Requirements

### Requirement: Output card
The Video page SHALL show an Output card with preset selection (one or more of the offered presets, defaulting to `DEFAULT_PRESET` if offered, else the highest offered), codec (defaulting to `DEFAULT_CODEC`), audio choice, and a primary "Burn" button.

#### Scenario: Default selection
- **WHEN** a 1080p source is opened with default configuration
- **THEN** 1080p and H.264 are preselected

### Requirement: Subtitles required
The Burn button SHALL be disabled with the hint "Choose subtitles first" until a valid subtitle source is selected.

#### Scenario: No subtitle yet
- **WHEN** the user opens a video without selecting subtitles
- **THEN** Burn is disabled and the hint is shown

### Requirement: Estimates before starting
The Output card SHALL show, for the current selection, the estimated output size and the estimated encoding time on this machine, and SHALL state whether the space is available now.

#### Scenario: Estimate shown
- **WHEN** a 2-hour video is set to 1080p H.264
- **THEN** the card shows about "≈ 3.0 GB · ≈ 1 h 40 min on this server" based on the benchmark

### Requirement: One job per preset
Starting a burn SHALL create one burn job per selected preset, each capturing the subtitle render settings, codec, audio choice and encoder speed at that moment.

#### Scenario: Three presets
- **WHEN** the user selects 1080p, 720p and 480p and presses Burn
- **THEN** three burn jobs are queued and later changes to the page do not affect them

### Requirement: Impossible burns refused, others wait
A burn whose estimated size exceeds the whole effective storage budget SHALL be refused immediately; a burn that only lacks currently available space SHALL be queued and wait for storage.

#### Scenario: Larger than budget
- **WHEN** the estimate is 12 GB and the effective budget is 10 GB
- **THEN** the burn is refused with "This output needs 12 GB but the storage limit is 10 GB"

### Requirement: Burn progress
A running burn SHALL show its phase ("Pass 1 of 2", "Pass 2 of 2", "Finishing"), overall percentage across both passes, encoding speed (e.g. "1.8× real-time") and time remaining.

#### Scenario: Second pass
- **WHEN** pass 1 is complete and pass 2 is 50 % done
- **THEN** overall progress shows about 75 %

### Requirement: Output verification and registration
After encoding, the output SHALL be checked to contain a video stream and a duration within 2 seconds of the source (or of the decodable part for damaged sources); a passing output SHALL be stored as an `output` file linked to its source with a download link, and a failing one SHALL fail the job with "The output is incomplete".

#### Scenario: Successful burn
- **WHEN** a burn completes and passes verification
- **THEN** the output appears on the Files page, in the Jobs row with Download and Copy link, and in the Video page's Outputs list

### Requirement: Friendly burn failures
Burn failures SHALL be summarised in plain language, including at least: damaged input ("The video is damaged at 01:12:33"), shaping unavailable ("Subtitle rendering is unavailable — see Health"), and unexpected encoder errors ("Encoding failed"), with tool output under Details.

#### Scenario: Damaged middle of file
- **WHEN** ffmpeg hits undecodable data at 01:12:33 and stops
- **THEN** the job fails with "The video is damaged at 01:12:33"

### Requirement: Outputs list on Video page
The Video page SHALL list all outputs made from that video, and burns in progress for it, with preset, codec, size and download actions.

#### Scenario: Two outputs
- **WHEN** a video has a finished 1080p output and a running 720p burn
- **THEN** the list shows the 1080p output with Download and the 720p burn with progress
