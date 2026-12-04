# Tasks

## 1. Brand
- [x] 1.1 Generate logo concepts with Codex image generation into `artifacts/brand/concepts/`
- [x] 1.2 Redraw the chosen concept as `assets/brand/barner-mark.svg`
- [x] 1.3 `scripts/brand/export.py` renders favicon.ico, PNG icons (16–512), maskable and Apple touch icons
- [x] 1.4 `index.html` links favicon, icons, `manifest.webmanifest` and `theme-color` for light and dark
- [x] 1.5 `BrandMark` / `Logo` components replace the placeholder logo

## 2. Theme
- [x] 2.1 Colour tokens for light and dark in `apps/web/src/theme/tokens.ts`
- [x] 2.2 Google Sans Flex self-hosted and used for headings, navigation and buttons
- [x] 2.3 MUI component overrides: app bar, nav pills, buttons, inputs, cards, chips, dialogs, menus, snackbars
- [x] 2.4 Contrast check of text roles in both schemes (WCAG AA)

## 3. Icons and illustrations
- [x] 3.1 Colour-coded file-type icons on the Files page and Video page
- [x] 3.2 Colour-coded job-kind icons on Jobs and recent jobs
- [x] 3.3 Illustrations: empty files, empty jobs, page not found, sign-in
- [x] 3.4 Illustrations adapt to dark mode

## 4. Verification
- [x] 4.1 Build, lint, unit tests and Playwright e2e pass
- [x] 4.2 Screenshots (light, dark, mobile) in `artifacts/screenshots/refine-visual-design/`
- [x] 4.3 No external requests (fonts and icons self-hosted)

## 5. Documentation
- [x] 5.1 ADR 0013 visual identity; ADR index updated
- [x] 5.2 `docs/design-system.md`
