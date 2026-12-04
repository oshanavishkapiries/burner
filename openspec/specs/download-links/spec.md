# download-links Specification

## Purpose

Provides every stored file with a direct, login-free download URL suitable for browsers, download managers, wget/curl and sharing, with resume support and owner control over expiry and revocation.

## Requirements

### Requirement: Link per file
Every stored file SHALL have a download link of the form `<origin>/d/<token>/<url-encoded file name>` created when the file is stored, where the token is unguessable (at least 256 bits of randomness) and is never stored in plain text.

#### Scenario: Link available immediately
- **WHEN** a file is stored
- **THEN** its download link is shown in the UI without any further action

#### Scenario: Origin
- **WHEN** `PUBLIC_URL=https://subs.example.com` is configured
- **THEN** copied links start with `https://subs.example.com/d/`; otherwise they use the origin of the browser's request

### Requirement: Login-free download
A request to a valid link SHALL stream the file without requiring a session, with `Content-Disposition: attachment`, correct `Content-Type` and `Content-Length`.

#### Scenario: wget download
- **WHEN** `wget <link>` is run from another machine
- **THEN** the complete file is saved with its original name

### Requirement: Resume and partial content
Download responses SHALL support `HEAD`, single-range `Range` requests with `206 Partial Content`, `ETag` and `Last-Modified`, so interrupted downloads can resume and players can seek.

#### Scenario: Resume
- **WHEN** a download is interrupted at 2 GB and the client requests `Range: bytes=2147483648-`
- **THEN** the server returns `206` with the remaining bytes

#### Scenario: Invalid range
- **WHEN** the requested range starts beyond the file size
- **THEN** the server returns `416` with `Content-Range: bytes */<size>`

### Requirement: Expiry, revoke and regenerate
The user SHALL be able to set or clear an expiry date on a file's link, revoke it, or regenerate it (which revokes the previous token).

#### Scenario: Regenerate
- **WHEN** the user regenerates a link
- **THEN** the old URL stops working and a new URL is shown

#### Scenario: Expired link
- **WHEN** a link with an expiry in the past is requested
- **THEN** the response is `404`

### Requirement: Non-revealing failures
Unknown, revoked or expired tokens and deleted files SHALL return `404` with no detail, and an IP that requests more than 30 unknown tokens within 10 minutes SHALL receive `429` for 10 minutes.

#### Scenario: Token guessing
- **WHEN** an IP requests 31 random tokens within 10 minutes
- **THEN** the 31st and later requests receive `429`

### Requirement: Large files stream without buffering
Downloads SHALL stream from the storage adapter with back-pressure so that serving multi-gigabyte files does not grow server memory proportionally to file size.

#### Scenario: Parallel large downloads
- **WHEN** three 8 GB files are downloaded at the same time
- **THEN** server memory stays within 200 MB of its idle level
