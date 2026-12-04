import { execFileSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { defaultSubtitleStyle, type MediaInfo } from "@barner/shared";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db.js";
import { inspectVideo } from "../media/inspect.js";
import { detectResources } from "../system/resources.js";
import { Storage } from "../storage/service.js";
import { encodeFailure, verifyOutput } from "./worker.js";

const signal = new AbortController().signal;
const ffmpeg = (...args: string[]) =>
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-filter_threads",
    "1",
    ...args,
  ]);
const probe = (path: string, ...args: string[]) =>
  JSON.parse(
    execFileSync("ffprobe", ["-v", "error", ...args, "-of", "json", path], {
      encoding: "utf8",
    }),
  );
let root: string;
let film: string;
let media: MediaInfo;
const cleanup: (() => Promise<void>)[] = [];
const gib = 1024 ** 3;
let actualFree = 100 * gib;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "barner-encode-fixtures-"));
  film = join(root, "Movie.mp4");
  ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=854x480:r=24",
    "-vf",
    "drawbox=x=0:y=350:w=iw:h=130:color=black:t=fill",
    "-t",
    "10",
    "-c:v",
    "libx264",
    "-g",
    "24",
    "-threads",
    "2",
    "-movflags",
    "+faststart",
    film,
  );
  media = (await inspectVideo(film, (await stat(film)).size, signal)).info;
}, 20_000);
afterAll(async () => rm(root, { force: true, recursive: true }));
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  actualFree = 100 * gib;
});

async function fixture({
  shaped = true,
  source = film,
  info = media,
  damagedTail = false,
}: {
  shaped?: boolean;
  source?: string;
  info?: MediaInfo;
  damagedTail?: boolean;
} = {}) {
  const data = await mkdtemp(join(root, "data-"));
  cleanup.push(() => rm(data, { force: true, recursive: true }));
  const db = openDatabase(":memory:");
  db.prepare("INSERT INTO system_benchmark VALUES (?, ?, ?, ?, ?)").run(
    detectResources().cpus,
    "h264",
    "balanced",
    60,
    Date.now(),
  );
  const config = loadConfig({
    BARNER_EMAIL: "owner@example.test",
    BARNER_PASSCODE: "fixture-passcode",
    STORAGE_LIMIT: "10GB",
    ENCODER_THREADS: "2",
    MAX_CONCURRENT_BURNS: "1",
    ENCODER_SPEED: "balanced",
    LOG_LEVEL: "silent",
  });
  const storage = new Storage(db, data, config.STORAGE_LIMIT, 7, {
    statfs: () => ({ bsize: 4096, bavail: Math.floor(actualFree / 4096) }),
  });
  const app = await createApp(
    config,
    db,
    { status: shaped ? "ok" : "degraded", sinhalaShaping: shaped, tools: {} },
    Date.now,
    storage,
  );
  cleanup.push(() => app.close());
  const video = await storage.store(
    { name: "Movie.mp4", kind: "video", mime: "video/mp4" },
    createReadStream(source),
    (await stat(source)).size,
  );
  db.prepare("INSERT INTO media_info VALUES (?, ?, ?, ?)").run(
    video.id,
    JSON.stringify(info),
    Number(damagedTail),
    Date.now(),
  );
  const text = Buffer.from("1\n00:00:01,000 --> 00:00:03,000\nසිංහල උපසිරැසි\n");
  const sub = await storage.store(
    {
      name: "Sinhala.srt",
      kind: "subtitle",
      mime: "application/x-subrip",
      sourceFileId: video.id,
    },
    Readable.from([text]),
    text.length,
  );
  const subtitle = {
    kind: "text",
    style: defaultSubtitleStyle,
    shiftMs: 200,
    source: { type: "file", fileId: sub.id },
  };
  const path = `/api/videos/${video.id}`;
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: config.BARNER_EMAIL, passcode: config.BARNER_PASSCODE },
  });
  const [cookie] = login.cookies;
  const cookies = { [cookie.name]: cookie.value };
  const get = (url: string) => app.inject({ url, cookies });
  const post = (url: string, payload: object) =>
    app.inject({ method: "POST", url, cookies, payload });
  async function job(id: string, wanted = ["completed", "failed"]) {
    let row;
    for (let attempt = 0; attempt < 400; attempt++) {
      row = (await get(`/api/jobs/${id}`)).json();
      if (wanted.includes(row.state)) return row;
      await delay(50);
    }
    throw new Error(
      "Job did not reach " + wanted.join(" or ") + ": " + JSON.stringify(row),
    );
  }
  return { path, get, post, job, subtitle, db, storage, video };
}

describe("encoding routes and workers", () => {
  it("reports available defaults and measured size/time, and validates required subtitles and upscaling", async () => {
    const f = await fixture({
      info: {
        ...media,
        duration: 7200,
        video: {
          ...media.video,
          height: 1080,
          width: 1920,
          displayAspectRatio: "16:9",
        },
      },
    });
    expect((await f.get(f.path + "/encoding")).json()).toMatchObject({
      presets: ["1080p", "720p", "480p"],
      defaultPreset: "1080p",
      defaultCodec: "h264",
    });
    const estimate = await f.post(f.path + "/estimates", {
      presets: ["1080p"],
      codec: "h264",
    });
    expect(estimate.json().estimates[0]).toMatchObject({
      bytes: 2_937_600_000,
      seconds: 5760,
      available: true,
    });
    const invalid = await f.post(f.path + "/burns", { presets: ["1080p"] });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().message).toBe("Choose subtitles first");
    const wrongVideo = {
      ...f.subtitle,
      source: { type: "embedded", videoFileId: f.video.id, streamIndex: 99 },
    };
    expect(
      (
        await f.post(f.path + "/burns", {
          presets: ["1080p"],
          subtitle: wrongVideo,
        })
      ).statusCode,
    ).toBe(422);
  });

  it("queues a snapshot per preset and waits for space, but refuses an output exceeding the entire budget", async () => {
    const f = await fixture({
      info: {
        ...media,
        duration: 7200,
        video: {
          ...media.video,
          height: 1080,
          width: 1920,
          displayAspectRatio: "16:9",
        },
      },
    });
    actualFree = 6 * gib;
    const queued = await f.post(f.path + "/burns", {
      presets: ["1080p", "720p", "480p"],
      codec: "h265",
      speed: "quality",
      subtitle: f.subtitle,
    });
    expect(queued.statusCode, queued.body).toBe(201);
    const { ids } = queued.json();
    expect(ids).toHaveLength(3);
    await f.job(ids[0], ["waiting"]);
    const state = (await f.get(f.path + "/encoding")).json();
    expect(state.burns).toMatchObject([
      { preset: "1080p", codec: "h265", state: "waiting" },
      { preset: "720p", codec: "h265", state: "queued" },
      { preset: "480p", codec: "h265", state: "queued" },
    ]);
    const snapshots = f.db
      .prepare(
        "SELECT params_json FROM jobs WHERE kind = 'burn' ORDER BY rowid",
      )
      .all() as { params_json: string }[];
    for (const row of snapshots)
      expect(JSON.parse(row.params_json)).toMatchObject({
        speed: "quality",
        subtitle: f.subtitle,
      });
    actualFree = 4 * gib;
    const refused = await f.post(f.path + "/burns", {
      presets: ["1080p"],
      subtitle: f.subtitle,
    });
    expect(refused.statusCode).toBe(507);
    expect(refused.json().message).toMatch(
      /^This output needs .+ but the storage limit is /,
    );
    expect(
      f.db
        .prepare("SELECT count(*) AS count FROM jobs WHERE kind = 'burn'")
        .get(),
    ).toEqual({ count: 3 });
  });

  it("burns a verified 480p MP4, links it everywhere and suffixes a duplicate name", async () => {
    const f = await fixture();
    const burn = async () => {
      const response = await f.post(f.path + "/burns", {
        presets: ["480p"],
        subtitle: f.subtitle,
        speed: "fastest",
      });
      expect(response.statusCode, response.body).toBe(201);
      const {
        ids: [id],
      } = response.json();
      const completed = await f.job(id);
      const details = (await f.get(`/api/jobs/${id}/details`)).body;
      expect(completed.state, details).toBe("completed");
      return completed.outputs[0];
    };
    const first = await burn();
    expect(first).toMatchObject({
      name: "Movie.480p.mp4",
      kind: "output",
      link: { url: expect.stringContaining("/d/") },
    });
    const stored = f.storage.get(first.id)!;
    expect(stored.sourceFileId).toBe(f.video.id);
    const output = probe(
      f.storage.localPath(stored),
      "-show_streams",
      "-show_format",
    );
    expect(output.streams[0]).toMatchObject({
      width: 854,
      height: 480,
      codec_name: "h264",
      pix_fmt: "yuv420p",
      color_space: "bt709",
    });
    expect(Number(output.format.duration)).toBeCloseTo(10, 0);
    // A ten-second clip has only ten GOPs, so allow 12% for rate-control warmup.
    expect(
      Math.abs(Number(output.streams[0].bit_rate) / 750_000 - 1),
    ).toBeLessThan(0.12);
    const mp4 = await readFile(f.storage.localPath(stored));
    expect(mp4.indexOf("moov")).toBeLessThan(mp4.indexOf("mdat"));
    const second = await burn();
    expect(second.name).toBe("Movie.480p (2).mp4");
    expect((await f.get(f.path + "/encoding")).json().outputs).toMatchObject([
      { preset: "480p", codec: "h264", file: { id: second.id } },
      { preset: "480p", codec: "h264", file: { id: first.id } },
    ]);
    expect((await f.get("/api/files")).body).toContain(first.id);
  }, 25_000);

  it("rejects a video that ends early even when its audio runs to the expected duration", async () => {
    const output = join(root, "incomplete-video.mp4");
    ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "color=s=32x32:r=1:d=1",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:d=5",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      output,
    );
    await expect(verifyOutput(output, 5, signal)).rejects.toThrow(
      "The output is incomplete",
    );
  });

  it("renders a ten-second preview, uses shifted cue timing, and replaces the previous file", async () => {
    const f = await fixture();
    expect(
      (
        await f.post(f.path + "/preview/start", { subtitle: f.subtitle })
      ).json(),
    ).toEqual({ start: 1.2 });
    const render = async (start: number) => {
      const response = await f.post(f.path + "/preview", {
        presets: ["480p"],
        codec: "h265",
        subtitle: f.subtitle,
        start,
      });
      expect(response.statusCode, response.body).toBe(201);
      const { id } = response.json();
      const completed = await f.job(id);
      expect(
        completed.state,
        (await f.get(`/api/jobs/${id}/details`)).body,
      ).toBe("completed");
      return (await f.get(f.path + "/encoding")).json().preview;
    };
    const first = await render(0);
    expect(first.noCues).toBe(false);
    const clip = f.storage.localPath(f.storage.get(first.file.id)!);
    const info = probe(clip, "-show_streams", "-show_format");
    expect(info.streams[0].codec_name).toBe("h264");
    expect(Number(info.format.duration)).toBeCloseTo(10, 0);
    const luma = (time: string) =>
      ffmpeg(
        "-ss",
        time,
        "-i",
        clip,
        "-vf",
        "crop=854:100:0:380,format=gray",
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-f",
        "rawvideo",
        "pipe:1",
      ).filter((pixel) => pixel > 160).length;
    expect(luma("1")).toBe(0);
    expect(luma("2")).toBeGreaterThan(100);
    const second = await render(3.5);
    expect(second.noCues).toBe(true);
    expect(second.file.id).not.toBe(first.file.id);
    await expect.poll(() => f.storage.get(first.file.id)).toBeUndefined();
    expect(f.storage.deletesAt(f.storage.get(second.file.id)!)).toBe(
      second.file.createdAt + 86_400_000,
    );
  }, 25_000);

  it("refuses requests when Sinhala shaping is unavailable and maps encoder errors", async () => {
    const f = await fixture({ shaped: false });
    for (const action of ["burns", "preview"]) {
      const res = await f.post(f.path + "/" + action, {
        presets: ["480p"],
        subtitle: f.subtitle,
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().message).toBe(
        "Subtitle rendering is unavailable — see Health",
      );
    }
    expect(encodeFailure("libass fontselect failed", 0)).toBe(
      "Subtitle rendering is unavailable — see Health",
    );
    expect(encodeFailure("Error while decoding stream", 4353)).toBe(
      "The video is damaged at 01:12:33",
    );
    expect(encodeFailure("unknown preset", 0)).toBe("Encoding failed");
    await expect(verifyOutput(film, 30, signal)).rejects.toThrow(
      "The output is incomplete",
    );
  });

  it("fails instead of publishing when a packet in the middle is corrupted", async () => {
    const damaged = join(root, "corrupt-middle.mp4");
    const { packets } = probe(
      film,
      "-show_packets",
      "-select_streams",
      "v:0",
      "-show_entries",
      "packet=pos,size,pts_time",
    );
    const packet = packets.find(
      (p: { pts_time: string; size: string }) =>
        Number(p.pts_time) >= 5 && Number(p.size) >= 100,
    );
    const bytes = await readFile(film);
    bytes.fill(
      0xff,
      Number(packet.pos),
      Number(packet.pos) + Number(packet.size),
    );
    await writeFile(damaged, bytes);
    const f = await fixture({ source: damaged, damagedTail: true });
    const queued = await f.post(f.path + "/burns", {
      presets: ["480p"],
      subtitle: f.subtitle,
    });
    expect(queued.statusCode).toBe(201);
    const failed = await f.job(queued.json().ids[0]);
    expect(failed.state).toBe("failed");
    expect(failed.errorSummary).toMatch(
      /^The video is damaged at 00:00:0[0-5]$/,
    );
    expect(failed.outputs).toEqual([]);
  }, 35_000);
  it("publishes only the decodable portion when a file is truncated at its tail", async () => {
    const damaged = join(root, "truncated-tail.mp4");
    const bytes = await readFile(film);
    await writeFile(
      damaged,
      bytes.subarray(0, Math.floor(bytes.length * 0.62)),
    );
    const f = await fixture({ source: damaged, damagedTail: true });
    const queued = await f.post(f.path + "/burns", {
      presets: ["480p"],
      subtitle: f.subtitle,
    });
    expect(queued.statusCode).toBe(201);
    const id = queued.json().ids[0];
    const complete = await f.job(id);
    expect(complete.state, (await f.get(`/api/jobs/${id}/details`)).body).toBe(
      "completed",
    );
    const path = f.storage.localPath(f.storage.get(complete.outputs[0].id)!);
    const { format } = probe(path, "-show_format");
    expect(Number(format.duration)).toBeGreaterThan(5);
    expect(Number(format.duration)).toBeLessThan(8);
  }, 35_000);
});
