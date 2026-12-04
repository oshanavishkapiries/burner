import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import type {
  EncodingPreset,
  Health,
  MediaInfo,
  SubtitleRenderSpec,
} from "@burner/shared";
import { buildCommand, availablePresets, outputName } from "./buildCommand.js";
import {
  outputBytes,
  reservationBytes,
  type EncodingSettings,
} from "./estimate.js";
import { previewRange, subtitleFiles, subtitleTimings } from "./cues.js";
import { buildSubtitleInput } from "../subtitles/render.js";
import { InvalidSubtitle } from "../subtitles/parse.js";
import { JobError, runProcess } from "../jobs/process.js";
import type { JobContext, JobScheduler } from "../jobs/scheduler.js";
import type { Storage } from "../storage/service.js";

const exec = promisify(execFile);
export const shapingUnavailable =
  "Subtitle rendering is unavailable — see Health";
export const variants = {
  burn: "encode-burn",
  preview: "encode-preview",
} as const;
export type EncodeJob = EncodingSettings & {
  variant: (typeof variants)[keyof typeof variants];
  fileId: string;
  preset: EncodingPreset;
  subtitle: SubtitleRenderSpec;
  start?: number;
};

type File = NonNullable<ReturnType<Storage["get"]>>;
export type EncodingSource = {
  file: File;
  media: MediaInfo;
  damagedTail: boolean;
};

const corrupted =
  /invalid data found when processing input|corrupt|error (?:while )?decoding|invalid nal unit|file ended prematurely|partial file|packet too small/i;

export function encodeFailure(stderr: string, time: number) {
  if (corrupted.test(stderr)) {
    const seconds = Math.round(Math.max(0, time));
    const timestamp = [
      Math.floor(seconds / 3600),
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
    return `The video is damaged at ${timestamp}`;
  }
  if (
    /fontselect.*(?:fail|failed)|error.*(?:libass|subtitles filter)|no usable font/i.test(
      stderr,
    )
  )
    return shapingUnavailable;
  return "Encoding failed";
}

async function decodeVideo(
  source: string,
  media: MediaInfo,
  { signal, workDir }: JobContext,
  strict: boolean,
) {
  let last = 0;
  try {
    await runProcess(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        ...(strict ? ["-xerror"] : []),
        "-stats_period",
        "0.05",
        "-protocol_whitelist",
        "file",
        "-threads",
        "1",
        "-i",
        source,
        "-map",
        `0:${media.video.index}`,
        "-an",
        "-fps_mode",
        "passthrough",
        "-progress",
        "pipe:1",
        "-f",
        "null",
        "-",
      ],
      {
        signal,
        cwd: workDir,
        onStdout(line) {
          const match = /^out_time_us=(\d+)$/.exec(line);
          if (match) last = Number(match[1]) / 1e6;
        },
        errorSummary: (stderr) => encodeFailure(stderr, last),
        errorOnStderr: strict ? (stderr) => corrupted.test(stderr) : undefined,
      },
    );
    return { last };
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof JobError) || !corrupted.test(error.detail))
      throw error;
    return { last, error };
  }
}

async function tailEnd(source: string, media: MediaInfo, context: JobContext) {
  const strict = await decodeVideo(source, media, context, true);
  if (!strict.error) return strict.last || media.duration;
  const tolerant = await decodeVideo(source, media, context, false);
  // A truncation can end early, but a decoding failure with later frames
  // is damage in the middle of the file and must not publish an output.
  if (
    !tolerant.last ||
    tolerant.last >= media.duration - 0.25 ||
    (strict.last && tolerant.last > strict.last + 2)
  )
    throw strict.error;
  return tolerant.last;
}

export async function verifyOutput(
  path: string,
  expected: number,
  signal: AbortSignal,
) {
  try {
    const { stdout } = await exec(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=duration",
        "-of",
        "json",
        path,
      ],
      { signal, timeout: 10_000 },
    );
    const data = JSON.parse(stdout) as {
      streams?: { duration?: string }[];
    };
    const seconds = Number(data.streams?.[0]?.duration);
    if (
      !data.streams?.length ||
      !Number.isFinite(seconds) ||
      seconds <= 0 ||
      Math.abs(seconds - expected) > 2
    )
      throw new Error(
        `Expected ${expected}s of video. ffprobe reported ${stdout}`,
      );
  } catch (error) {
    signal.throwIfAborted();
    throw new JobError("The output is incomplete", String(error));
  }
}

export function registerEncodeWorkers(
  scheduler: JobScheduler,
  storage: Storage,
  lookup: (fileId: string) => EncodingSource | undefined,
  threads: number,
  health: Health,
) {
  const { db } = scheduler.jobs;
  const save = db.prepare("INSERT INTO encoded_files VALUES (?, ?, ?, ?)");
  const names = db.prepare(
    "SELECT name FROM files WHERE kind = 'output' AND id <> ?",
  );
  const rename = db.prepare("UPDATE files SET name = ? WHERE id = ?");
  const priorPreviews = db.prepare(
    "SELECT id FROM files WHERE kind = 'preview' AND source_file_id = ? AND id <> ?",
  );
  function inputs(params: EncodeJob) {
    if (!health.sinhalaShaping)
      throw new JobError(
        shapingUnavailable,
        "Sinhala shaping self-check failed",
      );
    const source = lookup(params.fileId);
    if (!source)
      throw new JobError(
        "The source video is no longer available",
        params.fileId,
      );
    const profile = availablePresets(source.media).find(
      ({ id }) => id === params.preset,
    );
    if (!profile)
      throw new JobError(
        "This quality preset is unavailable for the video",
        params.preset,
      );
    return { ...source, profile };
  }

  for (const kind of ["burn", "preview"] as const) {
    const preview = kind === "preview";
    scheduler.registerVariant<EncodeJob>(variants[kind], {
      kind,
      resumable: false,
      async estimateReservation(params) {
        const { file, media, profile } = inputs(params);
        const files = await subtitleFiles(
          storage,
          file,
          params.subtitle,
          media,
        );
        const staged = files.length === 2 ? files[0].size + files[1].size : 0;
        const bytes = outputBytes(media, profile, params.audio);
        return (
          staged +
          reservationBytes(
            preview
              ? Math.max(
                  12_000_000,
                  Math.ceil(bytes * Math.min(1, 10 / media.duration)),
                )
              : bytes,
          )
        );
      },
      async run(params, context) {
        const { file, media, profile, damagedTail } = inputs(params);
        const { workDir, signal, report } = context;
        const source = storage.localPath(file);
        const output = "output.mp4";
        let time = 0;
        let ema: number | undefined;
        let range: ReturnType<typeof previewRange> | undefined;
        try {
          if (preview) {
            const files = await subtitleFiles(
              storage,
              file,
              params.subtitle,
              media,
            );
            const timings = await subtitleTimings(
              storage,
              file,
              media,
              params.subtitle,
              files,
              signal,
              workDir,
            );
            range = previewRange(
              media,
              timings,
              params.subtitle.shiftMs,
              params.start,
            );
          }
          const subtitle = await buildSubtitleInput(
            params.subtitle,
            {
              storage,
              file,
              media,
              fontsDir: storage.fontsPath,
            },
            profile.height,
            workDir,
            { start: range?.start, width: profile.width, signal },
          );
          const duration =
            range?.duration ??
            (damagedTail
              ? await tailEnd(source, media, context)
              : media.duration);
          for (const pass of preview ? [undefined] : ([1, 2] as const)) {
            const phase = pass ? `Pass ${pass} of 2` : "Rendering preview";
            time = 0;
            report({ phase, progress: pass === 2 ? 50 : 0 });
            await runProcess(
              "ffmpeg",
              buildCommand({
                source,
                media,
                profile,
                codec: params.codec,
                audio: params.audio,
                subtitle,
                speed: params.speed,
                threads: preview ? Math.min(4, threads) : threads,
                pass,
                output,
                range,
                tolerant: damagedTail,
                durationLimit: !preview && damagedTail ? duration : undefined,
              }),
              {
                cwd: workDir,
                signal,
                errorOnStderr: damagedTail
                  ? undefined
                  : (stderr) => corrupted.test(stderr),
                errorSummary: (stderr) =>
                  encodeFailure(stderr, time + (range?.start ?? 0)),
                onStdout(line) {
                  const [key, value] = line.split("=");
                  if (key === "out_time_us" && /^\d+$/.test(value))
                    time = Number(value) / 1e6;
                  if (key !== "speed") return;
                  const speed = parseFloat(value);
                  if (speed > 0)
                    ema = ema === undefined ? speed : 0.3 * speed + 0.7 * ema;
                  const fraction = Math.min(1, time / duration);
                  const progress = pass
                    ? (pass - 1 + fraction) * 50
                    : fraction * 100;
                  const remaining =
                    Math.max(0, duration - time) + (pass === 1 ? duration : 0);
                  report({
                    phase: progress >= 99 ? "Finishing" : phase,
                    progress: Math.min(99, progress),
                    eta: ema ? remaining / ema : undefined,
                    speed:
                      speed > 0
                        ? `${Number(speed.toFixed(2))}× real-time`
                        : undefined,
                  });
                },
              },
            );
          }
          report({ phase: "Finishing", progress: 99, eta: 0 });
          await verifyOutput(join(workDir, output), duration, signal);
        } catch (error) {
          if (error instanceof InvalidSubtitle)
            throw new JobError(error.message, error.message);
          throw error;
        }
        const codec = preview ? "h264" : params.codec;
        const name = preview
          ? outputName(file.name, params.preset, codec, new Set()).replace(
              /\.mp4$/,
              ".preview.mp4",
            )
          : outputName(file.name, params.preset, codec, new Set());
        const id = await context.registerOutput(output, {
          kind: preview ? "preview" : "output",
          name,
          mime: "video/mp4",
          sourceFileId: file.id,
        });
        return {
          outputs: [id],
          commit() {
            if (!preview) {
              const existing = new Set(
                (names.all(id) as { name: string }[]).map((row) => row.name),
              );
              rename.run(
                outputName(file.name, params.preset, codec, existing),
                id,
              );
            }
            save.run(id, params.preset, codec, Number(range?.noCues ?? false));
          },
          async afterPublish() {
            if (preview)
              await storage.delete(
                (priorPreviews.all(file.id, id) as { id: string }[]).map(
                  (row) => row.id,
                ),
              );
          },
        };
      },
    });
  }
}
