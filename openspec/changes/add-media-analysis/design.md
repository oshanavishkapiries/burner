# Design

## Context

Builds on the job queue and ingest (which enqueues `analyse` for each video
candidate). Facts recorded here drive ADR 0005 decisions (presets offered,
tone-mapping, deinterlacing) and ADR 0008 (text vs bitmap subtitles).

## Goals / Non-Goals

**Goals:** fast (< 30 s for a 2-hour file), accurate inventory; clear rejection.
**Non-Goals:** full decode verification of whole files (too slow for multi-GB inputs).

## Decisions

- **Probe:** `ffprobe -v error -print_format json -show_format -show_streams
  -show_chapters <file>`. Main video = first stream with `codec_type=video` and
  `disposition.attached_pic=0`.
- **Derived fields:**
  - HDR: `color_transfer` `smpte2084` → PQ, `arib-std-b67` → HLG.
  - Bit depth: `bits_per_raw_sample` or parsed from `pix_fmt` (`*10le` → 10).
  - Interlaced: `field_order` in `tt|bb|tb|bt`; if `unknown`, run
    `idet` on 300 frames from the middle (`-ss 50% -frames:v 300 -vf idet`) and mark
    interlaced if interlaced frames > 50 %.
  - VFR: `r_frame_rate` ≠ `avg_frame_rate` by > 1 %.
  - Rotation: `side_data_list[].rotation` or `tags.rotate`.
  - Text vs bitmap subtitles by codec allow-lists
    (text: `subrip, ass, ssa, webvtt, mov_text, text, microdvd`;
     bitmap: `hdmv_pgs_subtitle, dvd_subtitle, dvb_subtitle, xsub`).
- **Tail check:** `ffmpeg -v error -ss <duration−15s> -i <file> -t 10 -f null -`;
  any error lines or zero decoded frames → `damaged_tail = true`.
- **Storage:** `media_info(file_id PK, json, damaged_tail, analysed_at)`; the JSON is
  validated by a shared zod schema so the web app gets typed data.
- **Failure:** rejected files are deleted via the storage service in the same job;
  the job summary names the original file.
- **Video page:** `/videos/:id` built from MUI cards; header actions use the
  download-link and file-delete APIs from storage. Subscribes to `job.*` / `file.*`
  SSE to refresh when analysis completes. Later changes add the Subtitles card,
  Output card, Preview and Burn button to this page.
- "Ready" snackbar: global listener on `job.finished` for `analyse` jobs.

## Risks / Trade-offs

- [idet heuristic misdetects telecined content] → only used when `field_order` is unknown.
- [Tail check misses damage in the middle] → acceptable; burn failures are reported
  with the friendly "damaged" message by the burn handler.
