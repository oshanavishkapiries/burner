# ADR 0002 — Single user, credentials from environment variables

- Status: Accepted
- Date: 2026-12-03

## Context

Barner has exactly one user, the person who deployed it. Earlier ideas (first-run
sign-up, security-question password recovery) were rejected: sign-up on a public
VPS can be hijacked by whoever opens the page first, and security questions with
fuzzy matching are both weak and require storing answers reversibly.

## Decision

- Credentials are `BARNER_EMAIL` and `BARNER_PASSCODE` in `.env`. The app refuses to
  start if either is missing or the passcode is shorter than 8 characters.
- No sign-up, no password reset, no user management. To change credentials, edit
  `.env` and restart. A credential change invalidates every existing session.
- Sessions: random session ID in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` when
  the request arrived over HTTPS), lifetime `SESSION_DAYS` (default 30), stored in
  SQLite together with a fingerprint (hash) of the credentials that created it.
- Passcode comparison is constant-time.
- Brute-force protection: 5 failed attempts from one IP → that IP is locked for
  15 minutes; additionally, more than 20 failures across all IPs within 15 minutes
  locks login globally for 15 minutes.
- Everything except `/api/auth/login`, `/api/health`, static SPA assets and
  `/d/<token>/...` download links requires a valid session.

## Consequences

- Recovery is "edit `.env`, restart" — trivial for the owner, impossible for others.
- Data model still stores no user table; if multi-user is ever needed it is a new ADR.

## Alternatives considered

- First-run sign-up + security questions — rejected (see Context).
- Recovery codes / e-mail reset — unnecessary given env-based credentials.
