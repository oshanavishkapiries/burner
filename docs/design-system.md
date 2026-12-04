# Barner design system

Barner follows Google's Material 3 with a Google-product look (Drive is the
reference). Decisions: [ADR 0011](adr/0011-material-design-system.md),
[ADR 0013](adr/0013-visual-identity.md). Spec: `visual-design`.

![Home](../artifacts/screenshots/refine-visual-design/home.png)

## Where things live

| What | Where |
|------|-------|
| Colour tokens | `apps/web/src/theme/tokens.ts` |
| MUI theme and component overrides | `apps/web/src/theme/theme.ts` |
| Logo / wordmark component | `apps/web/src/brand/Logo.tsx` |
| File and job icons | `apps/web/src/brand/KindIcon.tsx` |
| Illustrations | `apps/web/src/brand/Illustrations.tsx` |
| Brand mark sources (SVG) | `assets/brand/` |
| Generated icons and manifest | `apps/web/public/assets/brand/` |
| Logo concepts (Codex image generation) | `artifacts/brand/concepts/` |
| Icon export / icon font subset scripts | `scripts/brand/export.py`, `scripts/brand/icons.py` |

## Colour

| Role | Light | Dark | Used for |
|------|-------|------|----------|
| primary | `#0B57D0` | `#A8C7FA` | main buttons, links, progress |
| secondary container | `#C2E7FF` | `#004A77` | active navigation pill, selected filter chip |
| surface | `#FFFFFF` | `#131314` | page background, app bar |
| surface container | `#F0F4F9` | `#1E1F20` | cards, panels, search field |
| surface container high | `#E9EEF6` | `#282A2C` | dialogs, menus, hover |
| on surface / variant | `#1F1F1F` / `#444746` | `#E3E3E3` / `#C4C7C5` | text / secondary text, wordmark |
| outline variant | `#C4C7C5` | `#444746` | dividers, card borders |
| success | `#146C2E` on `#C4EED0` | `#6DD58C` on `#0F5223` | Completed |
| warning | `#8C4A00` on `#FFEFC9` | `#FFBA43` on `#5C3B00` | Waiting |
| error | `#B3261E` on `#F9DEDC` | `#F2B8B5` on `#8C1D18` | Failed, destructive actions |

Brand accents (both schemes): blue `#4285F4`, red `#EA4335`, yellow `#FBBC04`,
green `#34A853`, grey `#5F6368`. Only for the logo, kind icons and illustrations,
never for text.

All text/background pairs meet WCAG AA (≥ 4.5 : 1).

## Typography

- **Google Sans Flex** (self-hosted, OFL): wordmark, page titles (`h4`), section
  titles, navigation, chips, buttons, dialog titles.
- **Roboto**: body text, inputs, tables.
- **Noto Sans Sinhala**: Sinhala text everywhere (fallback in both stacks).

## Shape

Buttons and the Home input are fully rounded; cards 20–28 px; chips 8 px;
dialogs 28 px; menus 12 px; snackbars 8 px.

## Logo

- Mark: film frame in the four accents with two subtitle bars. Use
  `<Logo />` (app bar) or `<Logo large />` (Home): mark + wordmark.
- ≤ 48 px (favicons) use `barner-mark-small.svg`: no sprocket holes, thicker bars.
- Keep clear space of ¼ of the mark size; do not recolour, rotate or add effects.
- Regenerate icons after editing the SVG:
  `pip install pillow cairosvg && python scripts/brand/export.py`.

## Icons

Material Symbols Rounded, self-hosted subset (37 icons, `FILL` axis). To add an
icon: add its name to `ICONS` in `scripts/brand/icons.py` and run it with the full
font from the `material-symbols` npm package
(`pip install fonttools brotli`).

Kind colours (`<KindIcon kind=… />`):

| Kind | Icon | Colour |
|------|------|--------|
| video, transfer | `movie`, `download` | red |
| subtitle, analyse | `subtitles`, `frame_inspect` | blue |
| output, burn | `movie_edit`, `local_fire_department` | green |
| preview | `play_circle` | yellow |
| archive, extract | `folder_zip` | grey |

## Illustrations

`EmptyFilesIllustration`, `EmptyJobsIllustration`, `NotFoundIllustration`,
`SignInIllustration` — inline SVG, 240×180 view box, decorative (`aria-hidden`),
neutrals from the theme so they adapt to dark mode. Style: flat shapes, brand
accents, a soft ground shadow, one small sparkle.

## Screenshots

`artifacts/screenshots/refine-visual-design/` — light, dark and phone, generated
by `apps/web/e2e/visual-design.spec.ts`.
