# Barner

Self-hosted web tool to **burn subtitles into movies and TV series**. Upload, paste
an HTTPS link or a torrent/magnet, pick subtitles (any common format, Sinhala-ready),
preview a 10-second clip, and run parallel burn jobs at 1080p / 720p / 480p.
Every file gets a direct download link.

> v1 is implemented: ingest, analysis, subtitles, preview, burn jobs and download links.
> Specs of finished changes live in [openspec/specs/](openspec/specs); `setup-foundation`
> stays open until its fresh-VM install check (task 7.1).

- [User guide](docs/user-guide.md) for setup and operation.
- Product overview: [docs/overview.md](docs/overview.md)
- Architecture decisions: [docs/adr/](docs/adr/README.md)
- Design system (colours, logo, icons, illustrations): [docs/design-system.md](docs/design-system.md)
- Specs (OpenSpec): [openspec/specs/](openspec/specs) (current behaviour) and
  [openspec/changes/](openspec/changes) (open changes).

Stack: Docker · Node.js + TypeScript (Fastify) · React + Vite (Material 3 via MUI) ·
SQLite · ffmpeg (libass + HarfBuzz) · aria2 · 7-Zip.
