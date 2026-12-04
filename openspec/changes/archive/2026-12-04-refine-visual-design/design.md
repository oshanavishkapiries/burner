# Design

## Context

ADR 0011 chose Material 3 via MUI with a single seed colour. The result is
correct but anonymous. Reference: Google Drive's 2025 UI — white / near-black
surfaces, `#0B57D0` primary, light-blue selected pills (`#C2E7FF`), tonal
"surface container" panels, colour-coded file icons and flat, warm empty-state
illustrations.

## Decisions

### Brand mark
- Original mark: a flame (burning subtitles in) with a white play button, split into
  Google blue, red, yellow and green. The owner chose this concept; it must not copy
  an existing Google logo exactly.
- Workflow: Codex image generation produces raster concepts
  (`artifacts/brand/concepts/`); the chosen concept is redrawn as a clean SVG
  (`assets/brand/burner-mark.svg`); `scripts/brand/export.py` (Pillow + CairoSVG)
  renders favicon `.ico`, PNG sizes 16–512, a maskable icon and an Apple touch
  icon into `apps/web/public/`.
- Wordmark: "Burner" set in Google Sans Flex, grey `#444746` / `#E3E3E3`, next to
  the mark — like "Google Drive" in the Drive app bar.

### Colour tokens (light / dark)
| Role | Light | Dark |
|------|-------|------|
| primary | `#0B57D0` | `#A8C7FA` |
| on-primary | `#FFFFFF` | `#062E6F` |
| secondary-container (selected pill) | `#C2E7FF` | `#004A77` |
| surface | `#FFFFFF` | `#131314` |
| surface-container | `#F0F4F9` | `#1E1F20` |
| surface-container-high | `#E9EEF6` | `#282A2C` |
| on-surface | `#1F1F1F` | `#E3E3E3` |
| on-surface-variant | `#444746` | `#C4C7C5` |
| outline-variant | `#C4C7C5` | `#444746` |
| success / warning / error | `#146C2E` / `#B06000` / `#B3261E` | `#6DD58C` / `#FFBA43` / `#F2B8B5` |

Brand accents for icons and illustrations: blue `#4285F4`, red `#EA4335`,
yellow `#FBBC04`, green `#34A853` (same in both schemes).

### File and job icons
Material Symbols glyphs on a colour: video red (`movie`), subtitle blue
(`subtitles`), output green (`movie_edit`), preview yellow (`play_circle`), archive
grey (`folder_zip`). Job kinds reuse the same colours.

### Illustrations
Hand-written SVG React components (no image files) that read colours from the
theme, so they work in light and dark: `EmptyFiles`, `EmptyJobs`, `NotFound`,
`Welcome` (sign-in). ~200 px tall, decorative (`aria-hidden`).

## Risks

- Generated concepts may resemble existing marks → the final SVG is redrawn by
  hand and checked against Google/YouTube marks before use.
- Font weight: Google Sans Flex variable latin subset is ~100 KB; Sinhala still
  falls back to Noto Sans Sinhala.
