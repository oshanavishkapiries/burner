# ADR 0013 — Visual identity: Google-style colours, brand mark, icons and illustrations

- Status: Accepted
- Date: 2026-12-04
- Amends: [ADR 0011](0011-material-design-system.md)

## Context

ADR 0011 gave Barner Material 3 components themed from one green seed colour.
The result was correct but anonymous: a placeholder logo, one colour everywhere,
identical icons for every file and empty states without visual cues. The owner
wants the app to feel like a Google product (Drive is the reference) without
changing its structure.

## Decision

- **Colour scheme:** hand-specified Google-blue Material 3 tokens (primary
  `#0B57D0` / `#A8C7FA`, white / `#131314` surfaces, `#F0F4F9` / `#1E1F20`
  surface containers, light-blue `#C2E7FF` / `#004A77` selected pills) replace the
  seed-generated scheme; `generate-theme.mjs` and
  `@material/material-color-utilities` are removed. Every text/background pair
  meets WCAG AA (≥ 4.5 : 1, checked on 13 pairs per scheme).
- **Semantic colours:** green = success, yellow = waiting/warning, red = error,
  shown as tonal status chips.
- **Brand accents:** Google blue `#4285F4`, red `#EA4335`, yellow `#FBBC04`, green
  `#34A853` are used only for the logo, file/job icons and illustrations.
- **Brand mark:** an original flame-and-play mark (burning subtitles into video)
  in the four accents, chosen by the owner from Codex image-generation concepts and
  redrawn as SVG
  (`assets/brand/`). A variant with a larger play button is used ≤ 48 px. `scripts/brand/export.py`
  renders the favicon, PNG, maskable and Apple touch icons.
- **Typography:** Google Sans Flex (OFL, `@fontsource-variable/google-sans-flex`)
  for the wordmark, headings, navigation, chips and buttons; Roboto for body;
  Noto Sans Sinhala for Sinhala.
- **Icons:** Material Symbols Rounded subset rebuilt by `scripts/brand/icons.py`
  with the `FILL` axis kept (filled icons for active navigation and file kinds).
  Files and jobs are colour-coded by kind.
- **Illustrations:** original inline SVG React components whose neutrals come from
  the theme, used for empty Files, empty Jobs, page not found and sign-in.

## Alternatives considered

- Keep the seed-generated scheme with a blue seed — tonal output does not match
  Google's product colours (no white surfaces, wrong selected-pill colour).
- Raster illustrations — would need separate dark-mode versions.
- Use Google's own logos or product icons — not allowed; the mark only follows
  the style.
