# Tasks

## 1. Parsing and encoding

- [ ] 1.1 Add subtitle fixtures: Sinhala SRT (UTF-8, UTF-8 BOM, UTF-16 LE), English SRT in Windows-1252, VTT, ASS with positioned signs, SSA, MicroDVD, SubViewer, SBV, SAMI, TTML, DFXP, SRT with 3 malformed blocks, empty SRT, `.sup` and `.idx/.sub` generated from a fixture video; verify they are produced by `npm run fixtures`
- [ ] 1.2 Implement encoding detection (BOM, chardet), decoding to UTF-8 and override re-decode; verify tests for each encoding fixture
- [ ] 1.3 Implement format detection and parsing to a common cue model with malformed-count, MicroDVD fps conversion, TTML/DFXP and SubViewer parsers; verify one test per format asserting cue count and first cue text/time

## 2. Sources API

- [ ] 2.1 Implement subtitle upload on a video (store as `subtitle` linked to the video; VobSub pair handling; unsupported-format refusal); verify integration tests for SRT, VobSub pair, VobSub missing `.sub`, `.docx`
- [ ] 2.2 Implement `GET /api/videos/:id/subtitles` (uploaded, companion, embedded tracks with text/image kind) and `GET /api/subtitles/:id` (format, encoding, cue count, skipped count, first five cues, warnings incl. after-end check); verify integration tests for the "different video" warning and the empty-file rejection

## 3. Render spec

- [ ] 3.1 Implement the `SubtitleRenderSpec` schema and `buildSubtitleInput` for text sources (ASS generation with PlayRes scaling, size presets, box style, tag mapping, escaping, shift trimming) and ASS passthrough with shift; verify unit tests on generated ASS text for shift −1500 ms, box style and tag mapping
- [ ] 3.2 Implement embedded text track extraction and image sources (sup, idx/sub, embedded bitmap) with `-itsoffset` shift and overlay description; verify tests that render one frame per source with ffmpeg and assert non-empty subtitle pixels at the expected time
- [ ] 3.3 Verify Sinhala rendering: render frames for the Sinhala fixture with Noto Sans Sinhala and with Roboto (fallback) and compare against approved reference PNGs (perceptual diff threshold), and assert the default style yields the same relative text height at 1080 and 480

## 4. UI

- [ ] 4.1 Implement `GET /api/fonts` and the Subtitles card (source radio list, drop zone, info row with encoding change, first five cues, warnings, image-subtitle notice); verify Playwright tests for upload, embedded selection and encoding override
- [ ] 4.2 Implement the Advanced accordion (all style controls, override-ASS switch, timing shift) with localStorage persistence of style (not shift) and disabled controls for image sources; verify Playwright tests for persistence across videos and disabled state for PGS
- [ ] 4.3 Update `docs/user-guide.md` with "Adding subtitles" (formats, encodings, embedded tracks, style options, timing shift, adding your own fonts via `/data/fonts`); verify labels match the UI
