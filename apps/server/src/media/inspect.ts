import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mediaInfoSchema } from "@barner/shared";
import { JobError } from "../jobs/process.js";

const exec = promisify(execFile);
const interlacedOrders = new Set(["tt", "bb", "tb", "bt"]);
const textCodecs = new Set([
  "subrip",
  "ass",
  "ssa",
  "webvtt",
  "mov_text",
  "text",
  "microdvd",
  "srt",
  "subviewer",
  "subviewer1",
  "sami",
  "jacosub",
  "realtext",
  "mpl2",
  "pjs",
  "vplayer",
  "eia_608",
  "ttml",
  "arib_caption",
  "hdmv_text_subtitle",
  "stl",
]);
const bitmapCodecs = new Set([
  "hdmv_pgs_subtitle",
  "dvd_subtitle",
  "dvb_subtitle",
  "xsub",
  "dvb_teletext",
]);

type Stream = {
  index: number;
  codec_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  display_aspect_ratio?: string;
  sample_aspect_ratio?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  bits_per_raw_sample?: string;
  pix_fmt?: string;
  color_transfer?: string;
  field_order?: string;
  duration?: string;
  start_time?: string;
  channels?: number;
  channel_layout?: string;
  tags?: Record<string, string>;
  disposition?: { attached_pic?: number; default?: number; forced?: number };
  side_data_list?: { rotation?: number }[];
};

type Probe = {
  streams?: Stream[];
  format?: {
    format_name?: string;
    duration?: string;
    bit_rate?: string;
    start_time?: string;
  };
  chapters?: unknown[];
  pixel_formats?: { name: string; components?: { bit_depth: number }[] }[];
};

export class UnplayableVideo extends JobError {
  constructor(detail: string) {
    super("This file is not a playable video", detail);
  }
}

function positive(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function frameRate(value = "") {
  const [numerator, denominator] = value.split("/").map(Number);
  return positive(numerator / denominator);
}

function ratio(value = "") {
  return /^[1-9]\d*:[1-9]\d*$/.test(value) ? value : null;
}

function tag(stream: Stream, key: string) {
  return (
    Object.entries(stream.tags ?? {}).find(
      ([name]) => name.toLowerCase() === key,
    )?.[1] || null
  );
}

function track(stream: Stream) {
  const language = tag(stream, "language");
  return {
    index: stream.index,
    codec: stream.codec_name ?? "unknown",
    language: language === "und" ? null : language,
    title: tag(stream, "title"),
    default: stream.disposition?.default === 1,
  };
}

function toolOptions(signal: AbortSignal, timeout: number) {
  return {
    signal,
    timeout,
    killSignal: "SIGKILL" as const,
    maxBuffer: 8 * 1024 * 1024,
  };
}

function toolExit(error: unknown): error is Error & { code: number } {
  return (
    error instanceof Error && "code" in error && typeof error.code === "number"
  );
}

async function probeVideo(path: string, signal: AbortSignal): Promise<Probe> {
  const { stdout } = await exec(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      "-show_chapters",
      "-show_pixel_formats",
      path,
    ],
    toolOptions(signal, 10_000),
  ).catch((error: unknown) => {
    signal.throwIfAborted();
    if (toolExit(error)) throw new UnplayableVideo(error.message);
    throw error;
  });
  return JSON.parse(stdout) as Probe;
}

async function checkInterlacing(
  input: (level: string, start: number) => string[],
  duration: number,
  signal: AbortSignal,
) {
  try {
    const { stderr } = await exec(
      "ffmpeg",
      [
        ...input("info", duration / 2),
        "-vf",
        "idet",
        "-frames:v",
        "300",
        "-f",
        "null",
        "-",
      ],
      toolOptions(signal, 12_000),
    );
    // FFmpeg can initialize an empty filter graph before decoding the first frame.
    const counts = [
      ...stderr.matchAll(
        /Multi frame detection:\s+TFF:\s*(\d+)\s+BFF:\s*(\d+)\s+Progressive:\s*(\d+)\s+Undetermined:\s*(\d+)/g,
      ),
    ].at(-1);
    if (!counts) return false;
    const [, top, bottom, progressive, unknown] = counts.map(Number);
    return top + bottom > progressive + unknown;
  } catch (error) {
    signal.throwIfAborted();
    if (toolExit(error)) return false;
    throw error;
  }
}

async function checkTail(
  input: (level: string, start: number) => string[],
  duration: number,
  fps: number | null,
  signal: AbortSignal,
) {
  const length = Math.min(duration, 10);
  try {
    const { stdout, stderr } = await exec(
      "ffmpeg",
      [
        ...input("error", Math.max(0, duration - length)),
        "-xerror",
        "-t",
        String(length),
        "-progress",
        "pipe:1",
        "-f",
        "null",
        "-",
      ],
      toolOptions(signal, 12_000),
    );
    const frames = Number(
      [...stdout.matchAll(/^frame=(\d+)$/gm)].at(-1)?.[1] ?? 0,
    );
    const decoded =
      Number([...stdout.matchAll(/^out_time_us=(\d+)$/gm)].at(-1)?.[1] ?? 0) /
      1e6;
    return (
      Boolean(stderr.trim()) ||
      !frames ||
      decoded < length - Math.max(0.25, 2 / (fps ?? 25))
    );
  } catch (error) {
    signal.throwIfAborted();
    if (toolExit(error)) return true;
    throw error;
  }
}

export async function inspectVideo(
  path: string,
  size: number,
  signal: AbortSignal,
) {
  const {
    streams = [],
    format,
    chapters = [],
    pixel_formats: formats = [],
  } = await probeVideo(path, signal);
  const video = streams.find(
    (stream) =>
      stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
  );
  const duration = positive(format?.duration) ?? positive(video?.duration);
  if (!video?.width || !video.height || !duration || !format?.format_name)
    throw new UnplayableVideo("No usable video stream or duration was found.");

  const average = frameRate(video.avg_frame_rate);
  const nominal = frameRate(video.r_frame_rate);
  const fps = average ?? nominal;
  const rotation = Number(
    video.side_data_list?.find((data) => data.rotation !== undefined)
      ?.rotation ??
      tag(video, "rotate") ??
      0,
  );
  const input = (level: string, start: number) => [
    "-nostdin",
    "-v",
    level,
    "-protocol_whitelist",
    "file",
    "-threads",
    "4",
    "-filter_threads",
    "2",
    "-noautorotate",
    "-ss",
    String(start),
    "-i",
    path,
    "-map",
    "0:" + video.index,
    "-fps_mode",
    "passthrough",
  ];
  const interlaced =
    !video.field_order || video.field_order === "unknown"
      ? await checkInterlacing(input, duration, signal)
      : interlacedOrders.has(video.field_order);

  const components =
    formats.find(({ name }) => name === video.pix_fmt)?.components ?? [];
  const info = mediaInfoSchema.parse({
    container: format.format_name,
    duration,
    size,
    bitrate: positive(format.bit_rate) ?? positive((size * 8) / duration),
    video: {
      index: video.index,
      codec: video.codec_name ?? "unknown",
      width: video.width,
      height: video.height,
      displayAspectRatio: ratio(video.display_aspect_ratio),
      sampleAspectRatio: ratio(video.sample_aspect_ratio),
      frameRate: fps,
      variableFrameRate:
        average !== null &&
        nominal !== null &&
        Math.abs(average - nominal) / nominal > 0.01,
      bitDepth:
        positive(video.bits_per_raw_sample) ??
        positive(Math.max(...components.map(({ bit_depth }) => bit_depth))),
      hdr:
        video.color_transfer === "smpte2084"
          ? "PQ"
          : video.color_transfer === "arib-std-b67"
            ? "HLG"
            : "none",
      interlaced,
      rotation: Number.isFinite(rotation) ? rotation : 0,
    },
    audio: streams
      .filter(({ codec_type }) => codec_type === "audio")
      .map((stream) => ({
        ...track(stream),
        channels: stream.channels ?? null,
        layout: stream.channel_layout ?? null,
      })),
    subtitles: streams
      .filter(({ codec_type }) => codec_type === "subtitle")
      .map((stream) => ({
        ...track(stream),
        forced: stream.disposition?.forced === 1,
        type: bitmapCodecs.has(stream.codec_name ?? "")
          ? "bitmap"
          : textCodecs.has(stream.codec_name ?? "")
            ? "text"
            : "unknown",
      })),
    chapters: chapters.length,
  });
  const start = Number(video.start_time) - Number(format.start_time);
  const end =
    (positive(video.duration) ?? duration) +
    (Number.isFinite(start) ? Math.max(0, start) : 0);
  return {
    info,
    damagedTail: await checkTail(input, Math.min(end, duration), fps, signal),
  };
}
