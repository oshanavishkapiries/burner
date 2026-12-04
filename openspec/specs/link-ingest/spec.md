# link-ingest Specification

## Purpose

Lets the owner bring a file onto the platform by pasting a plain HTTP or HTTPS link, downloading it server-side with resume, retries and clear errors.

## Requirements

### Requirement: Paste a link
Pasting or typing an `http://` or `https://` URL into the Home input box and pressing Enter SHALL start a link transfer job; any other text SHALL show "Paste a video link, a magnet link, or drop a file".

#### Scenario: Valid link
- **WHEN** the user pastes `https://example.com/files/Movie.2024.mkv` and presses Enter
- **THEN** a transfer job named `Movie.2024.mkv` starts

### Requirement: File name and size detection
The file name SHALL be taken from `Content-Disposition`, otherwise from the final URL path, and the size from `Content-Length` when present; the known size SHALL be reserved before downloading.

#### Scenario: Size known and too large
- **WHEN** the server reports 30 GB and 10 GB is available
- **THEN** the job fails before downloading with "Needs 30 GB, 10 GB available"

#### Scenario: Size unknown
- **WHEN** the server does not send a size
- **THEN** space is reserved progressively in 1 GB steps and the job fails with a storage message if a step cannot be reserved

### Requirement: Web pages are not files
A response whose content type is `text/html` SHALL fail the job with "This link opens a web page, not a file. Use the direct download link."

#### Scenario: Share page pasted
- **WHEN** the user pastes a file-hosting share page URL that returns HTML
- **THEN** the job fails with that message and nothing is stored

### Requirement: Resume and retry
Link downloads SHALL resume from partial data when the server supports range requests and SHALL retry network errors automatically up to 5 times before failing; a manual retry SHALL also resume.

#### Scenario: Temporary outage
- **WHEN** the connection resets at 60 % and the server supports ranges
- **THEN** the download continues from about 60 % automatically

#### Scenario: Server without range support
- **WHEN** the connection resets and the server ignores range requests
- **THEN** the download restarts from zero and the job notes "Server does not support resuming"

### Requirement: Clear HTTP errors
HTTP errors SHALL be reported in plain language: 401/403 as "The link requires permission or has expired", 404 as "Nothing found at this link", 5xx as "The remote server had an error".

#### Scenario: Expired signed URL
- **WHEN** the link returns 403
- **THEN** the job fails with "The link requires permission or has expired"

### Requirement: Private addresses blocked by default
Links whose host resolves to a loopback, private, link-local or unspecified address SHALL be rejected unless `ALLOW_PRIVATE_LINKS=true`.

#### Scenario: Local address
- **WHEN** the user pastes `http://192.168.1.10/movie.mkv` with default configuration
- **THEN** the job is refused with "Links to private network addresses are disabled"

### Requirement: Classification after download
A completed link download SHALL be classified like an upload: archives start extraction, subtitle files are rejected with guidance, other files are registered as videos for analysis.

#### Scenario: Archive link
- **WHEN** the downloaded file is a `.rar` archive
- **THEN** an extraction job starts automatically
