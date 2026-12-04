# visual-design Specification

## Purpose

Defines Burner's visual identity on top of the Material 3 app shell: the brand mark and app icons, the Google-style colour theme, typography, colour-coded icons, illustrations and the look of shared components.

## Requirements

### Requirement: Brand mark and app icons
The web app SHALL show an original Burner brand mark — a flat geometric icon in the Google product-icon style using blue `#4285F4`, red `#EA4335`, yellow `#FBBC04` and green `#34A853` — next to the "Burner" wordmark in the app bar, on Home and on the login screen, and SHALL serve a favicon, PNG app icons (including 192 px, 512 px, a maskable icon and an Apple touch icon) and a web app manifest from the Burner origin.

#### Scenario: Favicon
- **WHEN** any page is opened in a browser
- **THEN** the browser tab shows the Burner mark as the favicon

#### Scenario: Install on a phone
- **WHEN** the page is added to a phone home screen
- **THEN** the Burner mark is used as the app icon and the manifest names the app "Burner"

### Requirement: Google-style colour theme
The web app SHALL use a Google-blue Material 3 colour scheme in light and dark — white / near-black surfaces, tonal surface containers for panels, a light-blue container for selected navigation and filter items — and SHALL use green for success, yellow for waiting or warning and red for errors, with text contrast meeting WCAG 2.1 AA.

#### Scenario: Selected destination
- **WHEN** the user is on the Jobs page
- **THEN** the Jobs navigation item is shown as a filled light-blue pill and the others are not

#### Scenario: Status colours
- **WHEN** jobs in the completed, waiting and failed states are listed
- **THEN** their status chips are green, yellow and red respectively

### Requirement: Typography
The web app SHALL set the wordmark, page titles, navigation and buttons in the self-hosted Google Sans Flex font and body text in Roboto, with Sinhala text rendered in Noto Sans Sinhala.

#### Scenario: Font is self-hosted
- **WHEN** the app loads
- **THEN** Google Sans Flex is loaded from the Burner origin and no request goes to a font CDN

### Requirement: Colour-coded icons
The web app SHALL show each file and job with an icon coloured by its type: videos red, subtitles blue, burned outputs green, previews yellow and archives grey; job kinds use the colour of the file they produce or act on.

#### Scenario: Files list
- **WHEN** the Files page lists a video, a subtitle and a burned output
- **THEN** their icons are red, blue and green respectively

### Requirement: Illustrations
The web app SHALL show an original, decorative illustration in the empty Files list, the empty Jobs list, the page-not-found page and the login screen; illustrations SHALL be hidden from assistive technology and SHALL adapt to the dark scheme.

#### Scenario: Empty Files page
- **WHEN** a user with no files opens Files
- **THEN** an illustration is shown above the "No files yet." message

#### Scenario: Dark scheme
- **WHEN** the operating system is in dark mode
- **THEN** illustrations use the dark surface colours and stay legible

### Requirement: Structure unchanged
The visual refresh SHALL NOT change page structure, navigation destinations, routes, labels used by existing features or behaviour.

#### Scenario: Existing flows
- **WHEN** the existing end-to-end tests run against the restyled app
- **THEN** they pass without changes to their selectors
