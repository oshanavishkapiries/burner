import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type Database from "better-sqlite3";
import {
  encoderPresets,
  encodingCodecs,
  encodingSpeeds,
  type EncodingCodec,
  type EncodingSpeed,
} from "@burner/shared";
import type { ResourceTuning } from "./resources.js";

const execute = promisify(execFile);
const samples = encodingCodecs.flatMap((codec) =>
  encodingSpeeds.map((speed) => ({ codec, speed })),
);
const budgetMs = 57_000;
const frames = 24 * 10;
const subtitleHeader = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans Sinhala,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,1,2,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
const subtitleLines = Array.from({ length: 10 }, (_, second) =>
  Array.from(
    { length: 4 },
    (_, line) =>
      `Dialogue: 0,0:00:0${second}.00,0:00:${String(second + 1).padStart(2, "0")}.00,Default,,0,0,0,,{\\pos(960,${780 + line * 60})}ශ්‍රී ලංකා — ${second} ${"ආයුබෝවන් ".repeat(7)}`,
  ).join("\n"),
).join("\n");

type Status = "measuring" | "ready" | "failed" | "disabled";

interface Result {
  codec: EncodingCodec;
  speed: EncodingSpeed;
  fps: number;
  measuredAt: number;
}

async function measure(
  cwd: string,
  codec: EncodingCodec,
  speed: EncodingSpeed,
  threads: number,
  timeout: number,
  signal: AbortSignal,
) {
  const started = performance.now();
  let encodedFrames = frames;
  try {
    await execute(
      "ffmpeg",
      [
        "-v",
        "error",
        "-filter_threads",
        "1",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=1920x1080:rate=24",
        "-vf",
        "ass=benchmark.ass",
        "-t",
        "10",
        "-c:v",
        codec === "h264" ? "libx264" : "libx265",
        "-preset",
        encoderPresets[speed],
        "-threads",
        String(threads),
        ...(codec === "h265"
          ? ["-x265-params", `pools=${threads}:log-level=error`]
          : []),
        "-pix_fmt",
        "yuv420p",
        "-b:v",
        "3200k",
        "-progress",
        "pipe:1",
        "-nostats",
        "-f",
        "null",
        "-",
      ],
      { cwd, timeout, signal, killSignal: "SIGKILL" },
    );
  } catch (error) {
    signal.throwIfAborted();
    const failure = error as { killed?: boolean; stdout?: string };
    if (!failure.killed) throw error;
    const reports = [...(failure.stdout ?? "").matchAll(/^frame=\s*(\d+)$/gm)];
    encodedFrames = Number(reports.at(-1)?.[1] ?? 0);
  }
  return encodedFrames > 0
    ? (encodedFrames * 1000) / (performance.now() - started)
    : undefined;
}

export class SystemBenchmark {
  status: Status = "disabled";
  private results: Result[] = [];
  private readonly controller = new AbortController();
  private task?: Promise<void>;

  constructor(
    private readonly db: Database.Database,
    private readonly tuning: ResourceTuning,
  ) {
    const cached =
      db.prepare(`SELECT codec, speed, fps, measured_at AS measuredAt
      FROM system_benchmark WHERE cpu_count = ?`);
    this.results = cached.all(tuning.cpus) as Result[];
    if (this.results.length === samples.length) this.status = "ready";
  }

  snapshot() {
    return { status: this.status, results: this.results };
  }

  fps(codec: EncodingCodec, speed: EncodingSpeed) {
    return this.results.find(
      (sample) => sample.codec === codec && sample.speed === speed,
    )?.fps;
  }

  start(temp: string, onError: (error: unknown) => void) {
    if (this.status === "ready" || this.task) return this.task;
    this.status = "measuring";
    this.task = this.run(temp).catch((error) => {
      this.status = "failed";
      if (!this.controller.signal.aborted) onError(error);
    });
    return this.task;
  }

  async close() {
    this.controller.abort();
    await this.task;
  }

  private async run(temp: string) {
    const started = performance.now();
    const signal = this.controller.signal;
    this.db
      .prepare("DELETE FROM system_benchmark WHERE cpu_count <> ?")
      .run(this.tuning.cpus);
    const cwd = await mkdtemp(join(temp, "benchmark-"));
    const results: Result[] = [];
    try {
      await writeFile(
        join(cwd, "benchmark.ass"),
        subtitleHeader + subtitleLines + "\n",
      );
      for (const [index, sample] of samples.entries()) {
        signal.throwIfAborted();
        const remaining = budgetMs - (performance.now() - started);
        const timeout = Math.floor(remaining / (samples.length - index));
        const fps =
          timeout > 0
            ? await measure(
                cwd,
                sample.codec,
                sample.speed,
                this.tuning.threads,
                timeout,
                signal,
              )
            : undefined;
        const preceding = results.findLast(
          (result) => result.codec === sample.codec,
        );
        // A time-limited sample can be skewed by encoder startup or competing work.
        // Use the preceding preset to estimate missing or inverted measurements.
        const estimate =
          preceding && (!fps || fps >= preceding.fps)
            ? preceding.fps * 0.85
            : fps;
        if (!estimate)
          throw new Error(`No benchmark frames encoded for ${sample.codec}`);
        results.push({
          ...sample,
          fps: estimate,
          measuredAt: Date.now(),
        });
      }
    } finally {
      await rm(cwd, { force: true, recursive: true });
    }
    signal.throwIfAborted();
    const save = this.db.prepare(
      "INSERT INTO system_benchmark VALUES (?, ?, ?, ?, ?)",
    );
    this.db
      .transaction(() => {
        this.db.prepare("DELETE FROM system_benchmark").run();
        for (const result of results)
          save.run(
            this.tuning.cpus,
            result.codec,
            result.speed,
            result.fps,
            result.measuredAt,
          );
      })
      .immediate();
    this.results = results;
    this.status = "ready";
  }
}
