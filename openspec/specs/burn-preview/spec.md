# burn-preview Specification

## Purpose

Lets the owner check subtitle rendering, style and timing on a short burned clip in the browser before committing to a long full burn.

## Requirements

### Requirement: Preview from the Video page
A "Preview" action next to Burn SHALL render a 10-second clip (shorter if the video ends sooner) with the current subtitle source, style, timing shift and the first selected preset, and play it in the browser.

#### Scenario: Preview plays
- **WHEN** the user presses Preview with a Sinhala SRT selected
- **THEN** a player opens and plays the clip with the burned Sinhala subtitles

### Requirement: Start time selection
The preview start time SHALL default to the start of the first subtitle cue (after timing shift) and SHALL be changeable by entering a time or using a slider over the video duration.

#### Scenario: Choose a scene
- **WHEN** the user sets the start time to 00:45:10
- **THEN** the clip covers 00:45:10 to 00:45:20 of the source

### Requirement: Fast turnaround
Previews SHALL use a fast single-pass encode in a browser-playable format regardless of the selected codec, SHALL run in the dedicated preview slot, and on a 4-CPU machine SHALL finish within 60 seconds for a 1080p source.

#### Scenario: Busy server
- **WHEN** two burns are running and the user requests a preview
- **THEN** the preview starts immediately and completes without waiting for the burns

### Requirement: Faithful rendering
Previews SHALL apply the same subtitle rendering, scaling, tone-mapping and deinterlacing as the final burn for the selected preset.

#### Scenario: HDR source preview
- **WHEN** previewing an HDR source
- **THEN** the clip is tone-mapped exactly as the final output will be

### Requirement: Preview lifecycle
Each new preview of a video SHALL replace that video's previous preview; previews SHALL be downloadable and SHALL be deleted automatically after 24 hours.

#### Scenario: Second preview
- **WHEN** the user previews again after changing the font
- **THEN** the old preview file is deleted and the new one plays

### Requirement: Preview when nothing to show
If no subtitle cue falls within the chosen 10 seconds, the preview SHALL still be produced and the player SHALL show "No subtitles in this part — try another start time".

#### Scenario: Silent section
- **WHEN** the chosen start time is in a section without cues
- **THEN** the clip plays with that notice above the player
