# configuration Specification

## Purpose

Defines every environment variable Burner reads, its default and validation, and how the application behaves when configuration is missing or invalid. Environment variables are the only configuration surface.

## Requirements

### Requirement: Environment variable catalogue
Burner SHALL read its configuration only from environment variables (normally via `.env`) and SHALL document each one in `.env.example` with its default and an example.

#### Scenario: Supported variables
- **WHEN** the application starts
- **THEN** it reads exactly these settings: `BURNER_EMAIL` (required), `BURNER_PASSCODE` (required), `STORAGE_LIMIT` (required), `PORT` (default `8080`), `PUBLIC_URL` (optional), `SESSION_DAYS` (default `30`), `RETENTION_DAYS` (default `7`, `0` = never delete), `DEFAULT_PRESET` (default `1080p`), `DEFAULT_CODEC` (default `h264`), `MAX_CONCURRENT_BURNS` (default `auto`), `MAX_CONCURRENT_TRANSFERS` (default `3`), `ENCODER_SPEED` (default `auto`), `SLOW_JOB_HOURS` (default `6`), `ALLOW_PRIVATE_LINKS` (default `false`), `LOG_LEVEL` (default `info`), `TZ` (default `UTC`)

### Requirement: Startup validation
Burner SHALL validate all variables before serving requests and SHALL exit with a non-zero code and a human-readable message naming each invalid or missing variable.

#### Scenario: Missing required variable
- **WHEN** the container starts without `BURNER_PASSCODE`
- **THEN** the process exits and the container log shows `Configuration error: BURNER_PASSCODE is required`

#### Scenario: Passcode too short
- **WHEN** `BURNER_PASSCODE` has fewer than 8 characters
- **THEN** startup fails with a message stating the minimum length

#### Scenario: Invalid value
- **WHEN** `DEFAULT_PRESET=4k` or `SESSION_DAYS=abc` is set
- **THEN** startup fails listing the variable, the received value and the allowed values or format

### Requirement: Human-readable sizes
`STORAGE_LIMIT` SHALL accept a number with unit `MB`, `GB` or `TB` (case-insensitive, base 1024) and SHALL be at least `10GB`.

#### Scenario: Parse storage limit
- **WHEN** `STORAGE_LIMIT=500GB` is set
- **THEN** the effective limit is 536,870,912,000 bytes

#### Scenario: Limit too small
- **WHEN** `STORAGE_LIMIT=2GB` is set
- **THEN** startup fails stating the 10 GB minimum

### Requirement: Configuration changes apply on restart
Changing any variable SHALL take effect after the container is restarted and SHALL NOT require editing any other file or running any migration by hand.

#### Scenario: Change default preset
- **WHEN** the deployer sets `DEFAULT_PRESET=720p` and runs `docker compose up -d`
- **THEN** new burns preselect 720p

### Requirement: Secrets are not exposed
Burner SHALL never return `BURNER_PASSCODE` through any API, page or log line.

#### Scenario: Effective configuration display
- **WHEN** an authenticated client requests `GET /api/system`
- **THEN** the response contains the effective configuration with the passcode omitted and all other values are shown with their effective (resolved) values
