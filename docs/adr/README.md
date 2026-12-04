# Architecture Decision Records

Each ADR records one decision, the context that forced it, and the alternatives
that were rejected. Status values: `Accepted`, `Superseded by NNNN`, `Deprecated`.

| ADR | Title | Status |
|-----|-------|--------|
| [0001](0001-docker-only-deployment.md) | Docker-only deployment, no reverse proxy, no install scripts | Accepted |
| [0002](0002-single-user-env-auth.md) | Single user, credentials from environment variables | Accepted |
| [0003](0003-tech-stack.md) | TypeScript monorepo: Fastify + React/Vite + SQLite | Accepted |
| [0004](0004-persistent-job-queue.md) | In-process, SQLite-backed job queue with child processes | Accepted |
| [0005](0005-encoding-defaults.md) | Encoding defaults: H.264 2-pass ABR, AAC, MP4 | Accepted |
| [0006](0006-storage-adapters-and-quota.md) | Storage adapters, single storage limit and reservations | Accepted |
| [0007](0007-ingest-engines.md) | Ingest: tus uploads, aria2 for links and torrents, 7-Zip for archives | Accepted |
| [0008](0008-subtitle-rendering.md) | Subtitle rendering with libass + HarfBuzz, normalise to ASS | Accepted |
| [0009](0009-tokenised-download-links.md) | Tokenised, login-free download links | Accepted |
| [0010](0010-resource-auto-tuning.md) | Resource detection and auto-tuning | Accepted |
| [0011](0011-material-design-system.md) | Google Material 3–style design system | Accepted (amended by 0013) |
| [0012](0012-language-and-documentation.md) | English for code, specs and docs | Accepted |
| [0013](0013-visual-identity.md) | Visual identity: Google-style colours, brand mark, icons and illustrations | Accepted |

New ADRs: copy the structure of an existing one, take the next number, add it here.
