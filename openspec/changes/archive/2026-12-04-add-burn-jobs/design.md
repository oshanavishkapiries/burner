# Design

## Context

Builds on every earlier change: job queue (handlers, slots), storage (reservations,
outputs), media analysis (source properties) and the subtitle pipeline
(`buildSubtitleInput`). Binding: ADR 0005 (encoding), ADR 0010 (tuning).

## Goals / Non-Goals

**Goals:** one ffmpeg command builder shared by preview and burn; accurate estimates.
**Non-Goals:** resumable encodes, GPU paths.

## Decisions

### Command builder (`apps/server/src/encode/buildCommand.ts`)
Pure function `(media, preset, codec, audio, subtitleInput, speed, threads, range?) → args[]`.
Video filter chain, in order:
1. `bwdif=mode=send_frame` if interlaced.
2. Rotation is applied automatically by ffmpeg (autorotate on).
3. HDR → SDR: `zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,
   tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`.
4. Square pixels + scale: `scale=w=-2:h=<H>:flags=lanczos` computed from DAR, then `setsar=1`
   (`<H>` = preset height, or source height for Original).
5. Subtitles: text → `subtitles=filename=<ass>:fontsdir=<dirs>` (applied after scaling
   so PlayRes = output size); image → `[sub]scale=<W>:<H>[s];[v][s]overlay=eof_action=pass`.
6. `format=yuv420p`.
Video: `-c:v libx264 -preset <p> -b:v <B>k -maxrate <1.5B>k -bufsize <2B>k
-profile:v high -pass 1|2 -passlogfile <work>/2pass -threads <T>`; pass 1 writes
`-an -f null /dev/null`. x265: `-c:v libx265 -x265-params pass=1|2:stats=<work>/x265.log
-tag:v hvc1`.
Audio: map chosen track(s); `-c:a aac -b:a 192k|384k`, `-ac 6` downmix when > 6 ch,
`-metadata:s:a:i language=…`; `-disposition:a:0 default`.
Container: `-movflags +faststart -fps_mode passthrough -map_metadata -1
-map_chapters 0`.
Subtitles are rendered in both passes: the filter chain must be identical in pass 1
and pass 2 for the 2-pass statistics to match.

### Progress and ETA
`-progress pipe:1 -nostats`; `out_time_us` ÷ duration gives pass progress; overall =
(pass − 1 + p) ÷ 2 (+ a 1 % "Finishing" phase for faststart remux). Speed from
`speed=`. ETA = remaining media time ÷ speed, smoothed (EMA).

### Estimates
- Size = (video kbps + audio kbps × tracks) × duration ÷ 8 × 1.02 (container overhead).
  Reservation = `2 × size + 200 MB`: `+faststart` rewrites the file into a second copy
  during "Finishing", and pass logs need a little room. The surplus is released when
  the job completes.
- Time = frames ÷ benchmark fps(codec, speed, 1080p) × (output pixels ÷ 1080p pixels)
  × 2 passes × concurrency slowdown factor (measured threads scaling, default 1).

### Benchmark
Generated input: `testsrc2=size=1920x1080:rate=24` + a dense ASS file, 10 s, encoded
with each (codec, speed level actually reachable) using the derived thread count;
results stored in `system_benchmark(cpu_count, codec, speed, fps, measured_at)`.
Total budget ≤ 60 s: x265 slow levels are extrapolated from measured ratios if
time runs out.

### Resource detection
CPU: read `/sys/fs/cgroup/cpu.max` (v2) or `cpu.cfs_quota_us/cfs_period_us` (v1);
fallback `os.availableParallelism()`. Memory: `/sys/fs/cgroup/memory.max` or
`memory.limit_in_bytes`; ignore values ≥ host total. Disk: `fs.statfs('/data')`.

### Preview
Same builder with `range = { start, duration: 10 }` using input seeking
(`-ss` before `-i`) and `-copyts`-free timing: the ASS cue times are shifted by
`-start` in the generated ASS for the clip; image subs use `-ss` on the sub input too.
Single pass: `-c:v libx264 -preset veryfast -crf 20`, AAC 128k stereo, MP4 faststart.
Played with a plain `<video>` element from the preview's download link.

### Output verification
`ffprobe` the result: video stream present, `|duration − expected| ≤ 2 s` where
expected = source duration, or the last decodable timestamp when the analysis
flagged a damaged tail.

### Error mapping
Parse ffmpeg stderr ring buffer: "Invalid data found when processing input",
"corrupt", "error while decoding" with last `out_time` → damaged-at message;
libass "fontselect" failures → shaping/font message; else "Encoding failed".

### UI
Output card: preset chips (multi-select), codec segmented button, audio select
(tracks + "Keep all"), Advanced → encoder speed; estimate line; Preview (outlined)
and Burn (filled) buttons. Slow-job dialog per ADR 0010. Preview dialog: start-time
field + slider, player, notice when no cues in range. System panel on Jobs page as
a collapsible card.

## Risks / Trade-offs

- [Benchmark on synthetic content under-/over-estimates real films] → live ETA during
  the job replaces the estimate within the first minute.
- [Disk needs 2 × output during faststart] → reserved explicitly.
- [Tone-mapping parameters may not suit every HDR master] → fixed defaults in v1.
