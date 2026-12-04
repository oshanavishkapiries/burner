import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { MediaInfo, SubtitleRenderSpec } from "@barner/shared";
import { InsufficientStorage, type Storage } from "../storage/service.js";
import {
  pairedSubtitle,
  readImageFormat,
  readTextSource,
  stagePair,
} from "../subtitles/media.js";
import { InvalidSubtitle, missingPair, noCues } from "../subtitles/parse.js";

const exec = promisify(execFile);
type File = NonNullable<ReturnType<Storage["get"]>>;
export type Timing = { startMs: number; endMs: number };

export async function subtitleFiles(
  storage: Storage,
  video: File,
  spec: SubtitleRenderSpec,
  media: MediaInfo,
) {
  if (spec.source.type === "embedded") {
    const { videoFileId, streamIndex } = spec.source;
    const type = spec.kind === "image" ? "bitmap" : "text";
    if (
      videoFileId !== video.id ||
      !media.subtitles.some(
        (track) => track.index === streamIndex && track.type === type,
      )
    )
      throw new InvalidSubtitle("Subtitle track not found");
    return [];
  }
  const { fileId } = spec.source;
  const file = storage.subtitles(video.id).find(({ id }) => id === fileId);
  if (!file) throw new InvalidSubtitle("Subtitle file not found");
  const format = await readImageFormat(storage, file);
  if (Boolean(format) !== (spec.kind === "image"))
    throw new InvalidSubtitle(
      "The selected subtitle type does not match the file",
    );
  if (format !== "VobSub") return [file];
  const companion = pairedSubtitle(storage, file, video.id);
  if (!companion) throw new InvalidSubtitle(missingPair);
  return [file, companion];
}

export async function subtitleTimings(
  storage: Storage,
  video: File,
  media: MediaInfo,
  spec: SubtitleRenderSpec,
  files: File[],
  signal?: AbortSignal,
  workDir?: string,
): Promise<Timing[]> {
  if (spec.kind === "text") {
    const { cues } = await readTextSource(
      storage,
      video,
      media,
      spec.source,
      signal,
    );
    return cues;
  }

  const selector =
    spec.source.type === "embedded" ? String(spec.source.streamIndex) : "s:0";
  const probe = (source: string, demuxer: string[] = []) =>
    exec(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        ...demuxer,
        "-select_streams",
        selector,
        "-show_frames",
        "-show_format",
        "-show_entries",
        "format=start_time:subtitle=pts_time,start_display_time,end_display_time,num_rects",
        "-of",
        "json",
        source,
      ],
      { signal, timeout: 15_000, maxBuffer: 8 * 1024 * 1024 },
    );
  async function readFrames() {
    try {
      if (files.length !== 2)
        return await probe(
          storage.localPath(files[0] ?? video),
          files.length ? ["-f", "sup"] : [],
        );
      if (workDir)
        return await probe(
          await stagePair(storage, files[0], video.id, workDir),
          ["-f", "vobsub"],
        );
      const owner = randomUUID();
      const reservation = storage.reserve(files[0].size + files[1].size, owner);
      const dir = join(storage.jobsPath, owner);
      try {
        await mkdir(dir);
        return await probe(await stagePair(storage, files[0], video.id, dir), [
          "-f",
          "vobsub",
        ]);
      } finally {
        await rm(dir, { recursive: true, force: true });
        storage.release(reservation);
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof InsufficientStorage) throw error;
      throw new InvalidSubtitle("Could not read the image subtitle track");
    }
  }
  const { stdout } = await readFrames();
  const result = JSON.parse(stdout) as {
    format?: { start_time?: string };
    frames?: {
      pts_time: string;
      start_display_time: number;
      end_display_time: number;
      num_rects: number;
    }[];
  };
  const origin = files.length
    ? 0
    : (Number(result.format?.start_time) || 0) * 1000;
  const frames = result.frames ?? [];
  const timings = frames.flatMap((frame, i) => {
    const pts = Number(frame.pts_time) * 1000 - origin;
    if (!frame.num_rects || !Number.isFinite(pts)) return [];
    const next = Number(frames[i + 1]?.pts_time) * 1000 - origin;
    return [
      {
        startMs: pts + frame.start_display_time,
        endMs: Math.min(
          pts + frame.end_display_time,
          Number.isFinite(next) ? next : media.duration * 1000,
        ),
      },
    ];
  });
  if (!timings.length) throw new InvalidSubtitle(noCues);
  return timings;
}

export function previewRange(
  media: MediaInfo,
  timings: Timing[],
  shiftMs: number,
  requested?: number,
) {
  const first = timings.reduce(
    (min, cue) =>
      cue.endMs + shiftMs > 0 ? Math.min(min, cue.startMs + shiftMs) : min,
    Infinity,
  );
  const lastFrame = Math.max(
    0,
    media.duration - 1 / (media.video.frameRate ?? 25),
  );
  const start = Math.max(
    0,
    Math.min(
      lastFrame,
      requested ?? (Number.isFinite(first) ? first / 1000 : 0),
    ),
  );
  const duration = Math.min(10, media.duration - start);
  const noCues = !timings.some(
    ({ startMs, endMs }) =>
      endMs + shiftMs > start * 1000 &&
      startMs + shiftMs < (start + duration) * 1000,
  );
  return { start, duration, noCues };
}
