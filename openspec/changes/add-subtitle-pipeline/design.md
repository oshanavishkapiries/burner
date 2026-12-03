# Design

## Context

Builds on media analysis (embedded tracks, fps, duration) and ingest (companion
subtitles linked via `source_file_id`). Binding: ADR 0008.

## Goals / Non-Goals

**Goals:** one normalised "render spec" for preview and burn; correct Sinhala.
**Non-Goals:** encoding video (next change).

## Decisions

### Render spec (shared zod type)
```ts
type SubtitleRenderSpec = {
  source: { type: 'file'; fileId: string; encoding?: string }
        | { type: 'embedded'; videoFileId: string; streamIndex: number };
  kind: 'text' | 'image';
  shiftMs: number;
  style: { font: string; size: 'S'|'M'|'L'|'XL'|number; color: string;
           outlineColor: string; outlineWidth: number; shadow: boolean;
           box: boolean; boxOpacity: number; bold: boolean;
           position: 'bottom'|'top'; marginPct: number; overrideAss: boolean };
};
```
A `buildSubtitleInput(spec, video, outHeight, workDir)` function produces what the
encoder needs: either `{ assPath, fontsDir }` (text) or `{ overlay: { input, map } }`
(image). Both preview and burn call it; this guarantees identical output.

### Text pipeline
1. Bytes → encoding: BOM sniff; else `chardet` (top candidate); user override wins.
   Decode with `iconv-lite` → UTF-8, normalise line endings, strip NULs.
2. Parse: `subsrt-ts` covers SRT, VTT, SBV, SUB (MicroDVD, needs fps), SMI, LRC, ASS/SSA
   (for cue counting/validation); TTML/DFXP via a small `fast-xml-parser` mapper;
   SubViewer via a small parser. Malformed blocks are counted and skipped.
3. For non-ASS sources (or ASS with override), generate a fresh ASS file:
   `PlayResY = outHeight`, `PlayResX = round(outHeight × DAR)`, `WrapStyle: 0`,
   one `Default` style from `style` (size presets = 4.5 %, 5.5 %, 6.5 %, 7.5 % of
   PlayResY; `BorderStyle 3` for box with `BackColour` alpha from opacity);
   cue text escaped (`{`, `}` → `\{`, `\}`), SRT `<i>/<b>/<u>` mapped to ASS tags,
   `<font color>` mapped, other tags stripped; `\N` for line breaks.
4. ASS without override: keep file, apply shift by rewriting Dialogue times; scale
   handled by libass via the file's own PlayRes.
5. Shift: `start += shift`; if `end <= 0` drop cue; if `start < 0` set `start = 0`.
6. Embedded text track: `ffmpeg -i video -map 0:<idx> -c:s ass track.ass` then the same steps.

### Image pipeline
- `.sup` and `.idx/.sub` are probed with ffprobe (they are valid ffmpeg inputs);
  embedded bitmap tracks map directly. Shift via `-itsoffset` on the subtitle input.
  Scaled with `scale2ref` to the output frame then `overlay`.
- VobSub pair upload: client sends both files in one request; server stores the
  `.sub` as a hidden companion (`files.source_file_id` → the `.idx` record).

### Fonts
`GET /api/fonts` returns families from `fc-list : family` restricted to the bundled
dir and `/data/fonts`. Fontconfig fallback config (from `setup-foundation`) handles
mixed scripts; the ASS uses the chosen family and libass falls back per glyph.

### UI
Subtitles card: list of options (uploaded, companion, embedded) as radio list;
drop zone; for text sources an info row (format · encoding [change] · N cues ·
skipped count) and first five cues; warnings as MUI `Alert`. "Advanced" is an MUI
`Accordion` with the style controls and timing-shift field (ms with ± buttons).
Last style stored in `localStorage` key `barner.style.v1`.

## Risks / Trade-offs

- [chardet misdetects short files] → manual override + visible preview.
- [subsrt-ts gaps] → each format has a fixture test; small dedicated parsers where needed.
