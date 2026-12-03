# ADR 0005 — Encoding defaults: H.264 2-pass ABR, AAC, MP4

- Status: Accepted
- Date: 2026-12-03

## Context

The owner fixed the target bitrates: 1080p → 3200 kbps, 720p → 1600 kbps,
480p → 750 kbps. Outputs are watched on TVs, phones and PCs, so compatibility
matters most. VPS machines have no GPU.

## Decision

- **Video codec:** `libx264` by default, **2-pass average bitrate** at the preset
  bitrate, `-maxrate` = 1.5 × target, `-bufsize` = 2 × target, profile `high`,
  `yuv420p`. Optional `libx265` (2-pass, same bitrates, `hvc1` tag for Apple players).
- **Encoder speed preset:** chosen by the resource tuner (ADR 0010), overridable per job.
- **Scaling:** scale to the preset height keeping aspect ratio (`-2` width), after
  converting non-square pixels to square. Presets taller than the source are not
  offered; if the source is shorter than every preset, an "Original" option encodes
  at source height with the 480p bitrate scaled by pixel count.
- **HDR / 10-bit:** tone-map to SDR BT.709 8-bit (zscale + tonemap) when the source
  is HDR (PQ/HLG); plain 10-bit SDR is converted to 8-bit.
- **Interlaced:** deinterlace with `bwdif` when ffprobe reports interlaced field order.
- **Frame rate:** keep the source timing (VFR is passed through, not forced to CFR).
- **Rotation:** honour rotation metadata.
- **Audio:** AAC-LC; stereo/mono → 192 kbps, 5.1 → 384 kbps, > 6 channels → downmix
  to 5.1. One selected track by default (the default-flagged or first track);
  option to keep all tracks with their language tags.
- **Container:** MP4 with `+faststart`. Output name:
  `<source-basename>.<preset>[.h265].mp4`.

## Consequences

- 3200 kbps 1080p H.264 is "good, not transparent". H.265 gives better quality at
  the same size at roughly 3–5× the encode time.
- 2-pass doubles analysis time but gives predictable file sizes, which the storage
  reservation (ADR 0006) relies on.

## Container implementation

The image uses Debian Bookworm's packaged ffmpeg and ffprobe. The deployment
check verifies the required subtitle, overlay, zscale and tonemap filters and
the application checks Sinhala shaping at startup.
