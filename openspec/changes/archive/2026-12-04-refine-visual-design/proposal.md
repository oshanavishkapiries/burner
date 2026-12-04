# Proposal

## Why

v1 works end to end, but the UI still looks like a generic MUI app: a single green
seed colour, a placeholder logo (the `subtitles` symbol in a square), plain icons
for every file and empty states that are just an icon and a sentence. The owner
wants it to feel like a Google product (Drive, Photos): the same page structure,
but a Google-style colour theme, a proper brand mark, colour-coded file icons and
friendly illustrations.

## What Changes

- **Brand:** an original Burner logo mark in the Google product-icon style
  (flat, geometric, four Google colours), a wordmark, favicon, app icons and a web
  manifest. Concepts are generated with Codex image generation and finished
  (cleaned, vectorised, exported to every size) with Python tooling.
- **Colour theme:** replace the green seed with a Google-blue Material 3 scheme
  (light and dark), tonal surface containers and the four brand accents used for
  meaning (blue = primary, green = success, yellow = waiting/warning, red = error).
- **Typography:** Google Sans Flex (OFL, self-hosted) for the wordmark, headings,
  navigation and buttons; Roboto and Noto Sans Sinhala stay for body text.
- **Icons:** colour-coded file-type icons (video, subtitle, output, preview,
  archive) and job-kind icons, plus consistent icon sizes.
- **Illustrations:** original theme-aware SVG illustrations for empty and
  not-found states (no files, no jobs, page not found, sign-in) in the Google
  illustration style.
- **Components:** app bar, navigation pills, search fields, cards, chips and
  status chips restyled to the new tokens. Page structure and behaviour do not
  change.
- **Documentation:** ADR 0013 records the visual identity; `docs/design-system.md`
  lists tokens, icons, illustrations and logo usage.

## Capabilities

### New Capabilities
- `visual-design`: Brand mark and app icons, colour theme, typography, file and job icons, illustrations and the restyled shared components.

### Modified Capabilities
- None. (`app-shell` keeps its structure; its Material 3 requirement is refined by `visual-design`.)

## Impact

- `apps/web` only: theme tokens, a `brand/` component folder, SVG illustrations,
  `public/` icons and manifest, `index.html` head tags, the pages' styling.
- New dependency `@fontsource-variable/google-sans-flex`.
- Brand source files under `assets/brand/` and the Python export script under
  `scripts/brand/`.
- No server or API changes.

## Out of scope

- A theme switcher or user-selectable accent colours (the OS setting still decides light/dark).
- New pages, navigation changes or layout restructuring.
- Animated illustrations.
