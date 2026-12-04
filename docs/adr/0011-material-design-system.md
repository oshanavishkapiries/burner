# ADR 0011 — Google Material 3–style design system

- Status: Accepted (colours, logo, icons and illustrations amended by [ADR 0013](0013-visual-identity.md))
- Date: 2026-12-03

## Context

The owner wants a UI that feels like Google products: very simple surfaces,
one obvious action, nothing hidden that matters.

## Decision

- Follow **Material Design 3** (Google's design system) for tokens and patterns.
- Implementation: **MUI (Material UI)** components with a custom theme that maps
  Material 3 tokens — colour roles generated from one seed colour (tonal palette),
  shape scale (fully rounded search-style input, 12–28 px radii), type scale,
  elevation and state layers — so we get accessible, tested components without
  hand-building them. Theme tokens live in one file in `apps/web/src/theme/`.
- Typography: **Roboto** for Latin UI text, **Noto Sans Sinhala** for Sinhala
  file names and subtitle text, self-hosted (no Google Fonts CDN calls).
- Icons: Material Symbols (Rounded), self-hosted subset.
- Light and dark schemes follow the OS setting; contrast meets WCAG AA.
- Layout patterns:
  - **Home:** logo + one large rounded input ("Drop a video, paste a link or a
    magnet") with secondary chips (Upload file, Torrent file); recent jobs below.
  - **Video:** cards for Source info, Subtitles, Output; primary "Burn" button;
    "Advanced" expanders; Preview in a dialog/player.
  - **Jobs** and **Files:** simple lists with progress indicators, overflow menus
    for secondary actions.
  - Navigation: top app bar with Home / Jobs / Files; on narrow screens the same
    items in a navigation drawer.
- Responsive from 360 px phones to desktop.

## Alternatives considered

- `@material/web` (Google's Lit components) — in maintenance mode and awkward in React.
- Hand-written components on Material tokens — more code to maintain.
