# authentication Specification

## Purpose

Protects the platform with a single owner account whose e-mail and passcode come from configuration, including sessions, logout, brute-force lockout and the list of public routes.

## Requirements

### Requirement: Login with configured credentials
The system SHALL authenticate a login request only when the e-mail matches `BARNER_EMAIL` (case-insensitive, trimmed) and the passcode matches `BARNER_PASSCODE` exactly, using a constant-time comparison.

#### Scenario: Correct credentials
- **WHEN** the user submits the configured e-mail and passcode
- **THEN** a session cookie is set and the user lands on the page they originally requested, or Home

#### Scenario: Wrong credentials
- **WHEN** either value does not match
- **THEN** the response is `401` with the message "Incorrect e-mail or passcode" without revealing which field was wrong

### Requirement: Sessions
A successful login SHALL create a server-side session referenced by a random identifier in an `HttpOnly`, `SameSite=Lax` cookie, marked `Secure` when the request arrived over HTTPS, valid for `SESSION_DAYS` days.

#### Scenario: Session persists across browser restarts
- **WHEN** the user closes and reopens the browser within the session lifetime
- **THEN** they are still logged in

#### Scenario: Session expiry
- **WHEN** a request carries a session older than `SESSION_DAYS`
- **THEN** it is treated as unauthenticated and the UI redirects to login

### Requirement: Credential change invalidates sessions
Sessions SHALL be bound to the credentials that created them, so that changing `BARNER_EMAIL` or `BARNER_PASSCODE` and restarting invalidates all existing sessions.

#### Scenario: Passcode rotated
- **WHEN** the deployer changes `BARNER_PASSCODE` and restarts the container
- **THEN** every previously logged-in browser is sent to the login page on its next request

### Requirement: Logout
The system SHALL let the user log out, deleting the server-side session and clearing the cookie.

#### Scenario: Logout
- **WHEN** the user chooses "Log out"
- **THEN** the session is deleted and any further API call with the old cookie returns `401`

### Requirement: Brute-force lockout
The system SHALL lock login for an IP address for 15 minutes after 5 consecutive failures from that IP, and SHALL lock login globally for 15 minutes after 20 failures from any IPs within 15 minutes.

#### Scenario: Per-IP lockout
- **WHEN** an IP submits 5 wrong logins in a row and then a sixth attempt (even with correct credentials)
- **THEN** the response is `429` with the remaining lock time, and the attempt is not evaluated

#### Scenario: Lockout expiry
- **WHEN** 15 minutes have passed since the lock started
- **THEN** that IP can attempt to log in again

### Requirement: Protected and public routes
Every API route and page SHALL require a valid session except: the login endpoint, `GET /api/health`, static web assets and the login page, and `/d/<token>/...` download links.

#### Scenario: Unauthenticated API call
- **WHEN** a request without a valid session calls any protected API route
- **THEN** the response is `401` and no data is returned

#### Scenario: Unauthenticated page visit
- **WHEN** a logged-out user opens `/jobs`
- **THEN** the login page is shown and after login the user is returned to `/jobs`
