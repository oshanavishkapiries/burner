# ADR 0008 — Subtitle rendering with libass + HarfBuzz, normalise to ASS

- Status: Accepted
- Date: 2026-12-03

## Context

Most subtitles are Sinhala or English. Sinhala requires complex text shaping
(conjuncts such as ්‍ර, ්‍ය, vowel signs); renderers without HarfBuzz break them.
Users bring many formats, sometimes in legacy encodings.

## Decision

- The image ships an ffmpeg built with **libass + HarfBuzz + fontconfig + FriBidi**.
  A startup self-check renders a Sinhala test string; if shaping is unavailable the
  app reports it on `/api/health` and refuses burn jobs.
- **Bundled fonts:** Noto Sans Sinhala, Noto Serif Sinhala, Abhaya Libre, Yaldevi,
  Noto Sans, Roboto (all OFL/Apache). Users may add `.ttf/.otf` files to
  `/data/fonts`. Fontconfig fallback is configured so missing glyphs fall back to
  Noto Sans / Noto Sans Sinhala instead of rendering boxes.
- **Pipeline for text subtitles:** detect encoding (BOM, then statistical detection)
  → decode to UTF-8 → parse → apply timing shift → write a normalised **ASS** file
  with the chosen style → burn with the `subtitles` filter (`fontsdir` set).
  ASS/SSA inputs keep their own styles unless "override styles" is chosen.
- **Bitmap subtitles** (PGS `.sup`, VobSub `.idx/.sub`, embedded `hdmv_pgs_subtitle`,
  `dvd_subtitle`, `dvb_subtitle`): burned with the `overlay` filter, scaled with the
  video; style options do not apply, timing shift does.
- Formats ffmpeg cannot decode (SBV, TTML/DFXP) are converted to SRT in-app first.

## Consequences

- Correct Sinhala rendering is guaranteed by the image, not by the host OS.
- Legacy font-encoded Sinhala (FM fonts) is not supported in v1.
