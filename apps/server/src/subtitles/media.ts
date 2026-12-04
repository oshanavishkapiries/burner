import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, open, readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import type { MediaInfo, SubtitleRenderSpec } from "@barner/shared";
import type { Storage } from "../storage/service.js";
import {
  imageFormat,
  InvalidSubtitle,
  missingPair,
  noCues,
  parseSubtitle,
  subtitleLimit,
} from "./parse.js";

const execute = promisify(execFile);
type File = NonNullable<ReturnType<Storage["get"]>>;

export function matchingSub(indexName: string, subName: string) {
  return (
    extname(subName).toLowerCase() === ".sub" &&
    indexName.slice(0, -extname(indexName).length).toLowerCase() ===
      subName.slice(0, -4).toLowerCase()
  );
}

export async function subtitleBytes(storage: Storage, file: File) {
  const path = storage.localPath(file);
  if ((await stat(path)).size > subtitleLimit)
    throw new InvalidSubtitle("Subtitle file is too large");
  return readFile(path);
}

export async function readImageFormat(storage: Storage, file: File) {
  const handle = await open(storage.localPath(file), "r");
  try {
    const bytes = Buffer.alloc(128);
    const { bytesRead } = await handle.read(bytes);
    return imageFormat(bytes.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

export function pairedSubtitle(storage: Storage, file: File, videoId: string) {
  return (
    storage.subtitleCompanion(file) ??
    storage
      .subtitles(videoId)
      .find(
        (candidate) =>
          candidate.originJobId === file.originJobId &&
          matchingSub(file.name, candidate.name),
      )
  );
}

export async function verifyBitmap(path: string, format: "PGS" | "VobSub") {
  try {
    const { stdout } = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-f",
        format === "PGS" ? "sup" : "vobsub",
        "-select_streams",
        "s:0",
        "-count_packets",
        "-show_entries",
        "stream=codec_name,nb_read_packets:format=start_time",
        "-of",
        "json",
        path,
      ],
      { timeout: 10000 },
    );
    const data = JSON.parse(stdout) as {
      streams?: { codec_name: string; nb_read_packets: string }[];
      format?: { start_time?: string };
    };
    const stream = data.streams?.[0];
    if (
      stream?.codec_name ===
        (format === "PGS" ? "hdmv_pgs_subtitle" : "dvd_subtitle") &&
      Number(stream.nb_read_packets) > 0
    )
      return Number(data.format?.start_time) || 0;
  } catch {
    // Invalid bitmap inputs get the same validation message as empty text.
  }
  throw new InvalidSubtitle(noCues);
}

export async function stagePair(
  storage: Storage,
  file: File,
  videoId: string,
  directory: string,
) {
  const companion = pairedSubtitle(storage, file, videoId);
  if (companion?.status !== "ready") throw new InvalidSubtitle(missingPair);
  const index = join(directory, "subtitle.idx");
  await Promise.all([
    copyFile(storage.localPath(file), index),
    copyFile(storage.localPath(companion), join(directory, "subtitle.sub")),
  ]);
  return index;
}

export async function extractText(
  path: string,
  streamIndex: number,
  media: MediaInfo,
  signal?: AbortSignal,
) {
  const track = media.subtitles.find(({ index }) => index === streamIndex);
  if (track?.type !== "text")
    throw new InvalidSubtitle("Text subtitle track not found");
  try {
    const { stdout } = await execute(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-i",
        path,
        "-map",
        `0:${streamIndex}`,
        "-c:s",
        ["ass", "ssa"].includes(track.codec) ? "copy" : "ass",
        "-f",
        "ass",
        "pipe:1",
      ],
      { encoding: "buffer", maxBuffer: subtitleLimit, timeout: 60000, signal },
    );
    const parsed = parseSubtitle(stdout, "track.ass");
    // A converted text stream has generated styles. Only original ASS/SSA styles
    // should take precedence over the requested style.
    return {
      ...parsed,
      format:
        track.codec === "ass"
          ? "ASS"
          : track.codec === "ssa"
            ? "SSA"
            : track.codec === "subrip"
              ? "SRT"
              : track.codec,
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof InvalidSubtitle) throw error;
    throw new InvalidSubtitle("Could not read the embedded subtitle track");
  }
}

export async function readTextSource(
  storage: Storage,
  video: File,
  media: MediaInfo,
  source: SubtitleRenderSpec["source"],
  signal?: AbortSignal,
) {
  if (source.type === "embedded") {
    if (source.videoFileId !== video.id)
      throw new InvalidSubtitle("Subtitle track belongs to another video");
    return extractText(storage.localPath(video), source.streamIndex, media, signal);
  }
  const file = storage
    .subtitles(video.id)
    .find(({ id }) => id === source.fileId);
  if (!file) throw new InvalidSubtitle("Subtitle file not found");
  const bytes = await subtitleBytes(storage, file);
  if (imageFormat(bytes))
    throw new InvalidSubtitle("This source contains image subtitles");
  return parseSubtitle(
    bytes,
    file.name,
    media.video.frameRate,
    source.encoding,
  );
}
