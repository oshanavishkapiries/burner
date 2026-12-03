# ADR 0009 — Tokenised, login-free download links

- Status: Accepted
- Date: 2026-12-03

## Context

The owner wants every file on the platform to be downloadable through a direct
link that works in `wget`/`curl`, on phones and for sharing, without logging in.

## Decision

- Each file gets a link `GET /d/<token>/<url-encoded-filename>`. The token is 32
  random bytes (base64url). It is looked up by its SHA-256 hash and additionally
  stored AES-256-GCM-encrypted (key derived from a random install secret in
  `/data/db/secret`) so the owner can copy the link at any time. The filename part
  is cosmetic.
- Links never expire by default; the user can set an expiry, revoke, or regenerate
  (which revokes the old token).
- Responses support `HEAD`, `Range`/`206`, `ETag`/`Last-Modified`, and
  `Content-Disposition: attachment`; streams come from the storage adapter, so
  multi-GB files never load into memory.
- Unknown, revoked or expired tokens return `404` (no information leak). Downloads
  are rate-limited per IP for failed lookups to make token guessing pointless.
- `PUBLIC_URL` (optional) sets the origin used when building copyable links;
  otherwise the request's origin is used.

## Consequences

- Anyone holding a link can download the file; the UI says so next to "Copy link".
