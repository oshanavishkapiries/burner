# Barner

Self-hosted web tool to **burn subtitles into movies and TV series**. Upload, paste
an HTTPS link or a torrent/magnet, pick subtitles (any common format, Sinhala-ready),
preview a 10-second clip, and run parallel burn jobs at 1080p / 720p / 480p.
Every file gets a direct download link.

> The Docker deployment, sign-in, and web shell are available. Media processing is planned in later changes.

- [User guide](docs/user-guide.md) for setup and operation.
- Product overview: [docs/overview.md](docs/overview.md)
- Architecture decisions: [docs/adr/](docs/adr/README.md)
- Specs (OpenSpec): [openspec/changes/](openspec/changes) — implement in the order
  listed in the overview.

Stack: Docker · Node.js + TypeScript (Fastify) · React + Vite (Material 3 via MUI) ·
SQLite · ffmpeg (libass + HarfBuzz) · aria2 · 7-Zip.
