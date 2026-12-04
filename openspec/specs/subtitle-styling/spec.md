# subtitle-styling Specification

## Purpose

Defines how burned subtitles look and when they appear: sensible Sinhala-ready defaults, optional style controls hidden under Advanced, handling of ASS files' own styles, and timing shift, applied identically to previews and burns.

## Requirements

### Requirement: Readable defaults
Without any changes, text subtitles SHALL render in Noto Sans Sinhala (with Latin fallback), white text, black outline, light shadow, bottom-centred, sized relative to the output height so they look the same at 1080p, 720p and 480p.

#### Scenario: Default look across presets
- **WHEN** the same subtitle is burned at 1080p and at 480p with default style
- **THEN** the text occupies the same proportion of the frame height in both

### Requirement: Style options under Advanced
An "Advanced" panel, collapsed by default, SHALL offer: font (bundled and user-added fonts), size (Small, Medium, Large, Extra large, or a custom value), text colour, outline colour and width, shadow on/off, background box on/off with opacity, bold, position (bottom or top) and vertical margin.

#### Scenario: Background box
- **WHEN** the user enables the background box at 60 % opacity
- **THEN** previews and burns show each line on a semi-transparent dark box

### Requirement: Mixed-script rendering
Lines mixing Sinhala and Latin text SHALL render both scripts correctly, falling back to a font that has the missing glyphs instead of showing empty boxes.

#### Scenario: Font without Sinhala glyphs
- **WHEN** the user chooses Roboto for a Sinhala subtitle
- **THEN** Sinhala characters render via the Sinhala fallback font and Latin characters in Roboto

### Requirement: ASS and SSA styles
ASS/SSA sources SHALL keep their own styles, positioning and effects by default, and an "Override file styles" switch SHALL apply the chosen style instead.

#### Scenario: Positioned signs kept
- **WHEN** an ASS file with positioned signs is used with default settings
- **THEN** the signs appear at their original positions

### Requirement: Timing shift
The user SHALL be able to shift all cues by a signed number of milliseconds between −600000 and +600000; cues shifted before zero SHALL be trimmed or dropped.

#### Scenario: Subtitles late by 1.5 s
- **WHEN** the user sets the shift to −1500 ms
- **THEN** every cue appears 1.5 seconds earlier in previews and burns

### Requirement: Same settings for preview and burn
The subtitle source, style and timing shift SHALL be captured together and applied identically to the preview and to the burn started from the same settings.

#### Scenario: Preview matches output
- **WHEN** the user previews and then burns without changing settings
- **THEN** the corresponding frames of the preview and the output are visually identical apart from encoding differences

### Requirement: Remember last style
The browser SHALL remember the last-used style options for new videos, while timing shift SHALL reset to zero for each video.

#### Scenario: Next video
- **WHEN** the user set Large yellow text for one video and opens another
- **THEN** Large yellow text is preselected and the timing shift is 0 ms
