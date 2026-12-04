import { basename, extname } from "node:path";
import {
  encoderPresets,
  type AudioChoice,
  type EncodingCodec,
  type EncodingPreset,
  type EncodingSpeed,
  type MediaInfo,
} from "@barner/shared";
import type { buildSubtitleInput } from "../subtitles/render.js";

export interface EncodingProfile {
  id: EncodingPreset;
  width: number;
  height: number;
  bitrate: number;
}

const profiles = [
  { id: "1080p", height: 1080, bitrate: 3200 },
  { id: "720p", height: 720, bitrate: 1600 },
  { id: "480p", height: 480, bitrate: 750 },
] as const;

function aspectRatio(ratio: string | null) {
  const [width, height] = (ratio ?? "").split(":").map(Number);
  return width > 0 && height > 0 ? width / height : null;
}

export function availablePresets({ video }: MediaInfo): EncodingProfile[] {
  const turned = Math.abs(video.rotation % 180) === 90;
  const sourceHeight = turned ? video.width : video.height;
  const codedAspect = video.width / video.height;
  const displayAspect =
    aspectRatio(video.displayAspectRatio) ??
    codedAspect * (aspectRatio(video.sampleAspectRatio) ?? 1);
  const aspect = turned ? 1 / displayAspect : displayAspect;
  const widthAt = (height: number) =>
    Math.max(2, 2 * Math.round((height * aspect) / 2));
  const offered = profiles
    .filter(({ height }) => height <= sourceHeight)
    .map((profile) => ({ ...profile, width: widthAt(profile.height) }));
  if (offered.length) return offered;

  // YUV 4:2:0 requires both dimensions to be even. Round down to avoid upscaling.
  const height = Math.max(2, sourceHeight - (sourceHeight % 2));
  return [
    {
      id: "original",
      height,
      width: widthAt(height),
      bitrate: Math.max(
        1,
        Math.round((750 * video.width * video.height) / (854 * 480)),
      ),
    },
  ];
}

type AudioTrack = MediaInfo["audio"][number];

export function selectedAudio(
  { audio }: MediaInfo,
  choice: AudioChoice,
): AudioTrack[] {
  if (typeof choice === "number")
    return audio.filter(({ index }) => index === choice);
  const first = audio.find((track) => track.default) ?? audio[0];
  if (!first) return [];
  return choice === "all"
    ? [first, ...audio.filter((track) => track !== first)]
    : [first];
}

export function audioBitrate(track: AudioTrack) {
  return (track.channels ?? 2) > 2 ? 384 : 192;
}

export function outputName(
  sourceName: string,
  preset: EncodingPreset,
  codec: EncodingCodec,
  existing: ReadonlySet<string>,
) {
  const stem = `${basename(sourceName, extname(sourceName))}.${preset}${codec === "h265" ? ".h265" : ""}`;
  let name = `${stem}.mp4`;
  for (let suffix = 2; existing.has(name); suffix++)
    name = `${stem} (${suffix}).mp4`;
  return name;
}

interface BuildCommandOptions {
  source: string;
  media: MediaInfo;
  profile: EncodingProfile;
  codec: EncodingCodec;
  audio: AudioChoice;
  subtitle: Awaited<ReturnType<typeof buildSubtitleInput>>;
  speed: EncodingSpeed;
  threads: number;
  pass?: 1 | 2;
  output: string;
  range?: { start: number; duration: number };
  durationLimit?: number;
  tolerant?: boolean;
}

function filterValue(value: string) {
  // FFmpeg parses filter options first, then the graph containing the options.
  return value.replace(/[\\:']/g, "\\$&").replace(/[\\'\[\];,]/g, "\\$&");
}

function videoFilters(
  { interlaced, hdr }: MediaInfo["video"],
  { width, height }: EncodingProfile,
) {
  const filters = [];
  if (interlaced) filters.push("bwdif=mode=send_frame");
  if (hdr !== "none") {
    filters.push(
      "zscale=t=linear:npl=100",
      "format=gbrpf32le",
      "zscale=p=bt709",
      "tonemap=hable:desat=0",
      "zscale=t=bt709:m=bt709:r=tv",
      "format=yuv420p",
    );
  }
  filters.push(
    `scale=w=${width}:h=${height}:flags=lanczos:out_color_matrix=bt709:out_range=tv`,
    "setsar=1",
  );
  return filters;
}

function audioArgs(tracks: AudioTrack[], preview: boolean) {
  if (!tracks.length) return ["-an"];
  return tracks.flatMap((track, i) => [
    "-map",
    `0:${track.index}`,
    `-c:a:${i}`,
    "aac",
    `-b:a:${i}`,
    `${preview ? 128 : audioBitrate(track)}k`,
    ...(preview || (track.channels ?? 0) > 6
      ? [`-ac:a:${i}`, preview ? "2" : "6"]
      : []),
    ...(track.language
      ? [`-metadata:s:a:${i}`, `language=${track.language}`]
      : []),
    `-disposition:a:${i}`,
    i === 0 ? "default" : "0",
  ]);
}

export function buildCommand({
  source,
  media,
  profile,
  codec,
  audio,
  subtitle,
  speed,
  threads,
  pass,
  output,
  range,
  durationLimit,
  tolerant,
}: BuildCommandOptions): string[] {
  const args = [
    "-nostdin",
    "-hide_banner",
    "-y",
    "-progress",
    "pipe:1",
    "-nostats",
    "-stats_period",
    "0.25",
    "-filter_threads",
    String(threads),
    "-filter_complex_threads",
    String(threads),
  ];
  if (!tolerant) args.push("-xerror");
  args.push("-threads", String(threads), "-protocol_whitelist", "file");
  if (range?.start) args.push("-ss", String(range.start));
  args.push("-i", source);

  const filters = videoFilters(media.video, profile);
  const videoInput = `[0:${media.video.index}]`;
  if (subtitle.kind === "text") {
    const { assPath, fontsDir } = subtitle;
    filters.push(
      `subtitles=filename=${filterValue(assPath)}:fontsdir=${filterValue(fontsDir)}`,
    );
    filters.push("format=yuv420p");
    args.push("-filter_complex", `${videoInput}${filters.join(",")}[picture]`);
  } else {
    const { overlay } = subtitle;
    args.push("-protocol_whitelist", "file");
    // Read bitmap packets before the clip start too so an already active
    // subtitle can be composited on the first frame, even for raw PGS.
    const bitmapInput = [...overlay.input];
    if (range?.start) {
      const offset = bitmapInput.indexOf("-itsoffset") + 1;
      bitmapInput[offset] = (Number(bitmapInput[offset]) - range.start).toFixed(
        3,
      );
    }
    args.push(...bitmapInput);
    args.push(
      "-filter_complex",
      [
        `${videoInput}${filters.join(",")}[base]`,
        overlay.filter("base", 1, "burned"),
        "[burned]format=yuv420p[picture]",
      ].join(";"),
    );
  }
  args.push(
    "-map",
    "[picture]",
    "-fps_mode",
    "passthrough",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-colorspace",
    "bt709",
    "-color_range",
    "tv",
    "-threads:v",
    String(threads),
  );

  if (range) {
    args.push(
      "-t",
      String(range.duration),
      "-c:v",
      "libx264",
      "-preset",
      encoderPresets.fastest,
      "-crf",
      "20",
      "-profile:v",
      "high",
    );
  } else {
    const { bitrate } = profile;
    if (durationLimit !== undefined) args.push("-t", String(durationLimit));
    const encodePass = pass ?? 2;
    args.push(
      "-preset",
      encoderPresets[speed],
      "-b:v",
      `${bitrate}k`,
      "-maxrate",
      `${bitrate * 1.5}k`,
      "-bufsize",
      `${bitrate * 2}k`,
    );
    if (codec === "h264") {
      args.push(
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-pass",
        String(encodePass),
        "-passlogfile",
        "2pass",
      );
    } else {
      args.push(
        "-c:v",
        "libx265",
        "-x265-params",
        `pass=${encodePass}:stats=x265.log:pools=${threads}:frame-threads=1`,
        "-tag:v",
        "hvc1",
      );
    }
    if (encodePass === 1) return [...args, "-an", "-f", "null", "/dev/null"];
  }

  const tracks = selectedAudio(media, audio);
  args.push(
    ...audioArgs(range ? tracks.slice(0, 1) : tracks, Boolean(range)),
    "-map_metadata",
    "-1",
    "-map_chapters",
    range ? "-1" : "0",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    output,
  );
  return args;
}
