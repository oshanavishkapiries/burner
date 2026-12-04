# app-shell Specification

## Purpose

Defines the shared web UI frame every page uses: the Google Material 3–style visual language, navigation, responsive layout, the login screen, and global loading, error and offline states.

## Requirements

### Requirement: Material 3 visual language
The web app SHALL follow Google's Material Design 3 visual language — colour roles from one seed colour, Material type and shape scales, state layers and Material Symbols icons — using self-hosted fonts and icons with no third-party CDN requests.

#### Scenario: No external requests
- **WHEN** the app is loaded with browser devtools recording network traffic
- **THEN** every request goes to the Barner origin

#### Scenario: Sinhala text renders
- **WHEN** a file name or subtitle text containing Sinhala (e.g. "ශ්‍රී ලංකාව") is displayed anywhere in the UI
- **THEN** it renders with correct conjuncts using the bundled Noto Sans Sinhala font

### Requirement: Light and dark schemes
The web app SHALL use the light or dark colour scheme according to the operating system preference, with text contrast meeting WCAG 2.1 AA in both.

#### Scenario: Dark mode
- **WHEN** the operating system is set to dark mode
- **THEN** the app renders the dark scheme without a reload

### Requirement: Minimal navigation
The app SHALL provide exactly three top-level destinations — Home, Jobs, Files — in a top app bar with the Barner logo (linking Home) and an account menu containing "Log out".

#### Scenario: Navigate to Jobs
- **WHEN** the user selects "Jobs" in the app bar
- **THEN** the Jobs page opens at `/jobs` and the Jobs item shows as active

### Requirement: Google-like Home page
The Home page SHALL centre the Barner logo and a single large, fully rounded input box that accepts a dropped file, a pasted link or a pasted magnet, with secondary chips for "Upload file" and "Torrent file" beneath it, and nothing else above the fold except a compact recent-jobs list once jobs exist.

#### Scenario: First visit
- **WHEN** a logged-in user with no jobs opens Home
- **THEN** only the logo, the input box and the two chips are visible

### Requirement: Responsive layout
Every page SHALL be usable from 360 px wide phones to desktop widths; below 600 px the app-bar destinations move into a navigation drawer.

#### Scenario: Phone width
- **WHEN** the viewport is 360 px wide
- **THEN** no page scrolls horizontally and all actions remain reachable

### Requirement: Login screen
The login screen SHALL show the logo, an e-mail field, a passcode field with a show/hide toggle, and one "Sign in" button, and SHALL display lockout time remaining when login is locked.

#### Scenario: Locked out
- **WHEN** the server answers a login with `429`
- **THEN** the screen shows "Too many attempts. Try again in N minutes." and disables the button until then

### Requirement: Global states
The app SHALL show a progress indicator while loading, a snackbar for transient errors, a full-page message for unknown routes, and a banner when the server is unreachable that disappears automatically when the connection returns.

#### Scenario: Server unreachable
- **WHEN** API requests fail with network errors for more than 5 seconds
- **THEN** a banner "Can't reach the server — retrying…" is shown until a request succeeds

#### Scenario: Unknown route
- **WHEN** the user opens `/does-not-exist`
- **THEN** a "Page not found" message with a link to Home is shown
