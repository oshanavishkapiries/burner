import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { VideoDetails } from "@barner/shared";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db.js";
import type { JobScheduler } from "../jobs/scheduler.js";
import { Storage } from "../storage/service.js";

const fixtures = new URL("../../../../fixtures/generated/", import.meta.url);
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup(legacy = false) {
  const root = await mkdtemp(join(tmpdir(), "barner-analysis-"));
  cleanups.push(() => rm(root, { force: true, recursive: true }));
  const db = openDatabase(":memory:");
  const config = loadConfig({
    BARNER_EMAIL: "owner@example.test",
    BARNER_PASSCODE: "fixture-passcode",
    STORAGE_LIMIT: "10GB",
    LOG_LEVEL: "silent",
  });
  const storage = new Storage(db, root, config.STORAGE_LIMIT, 0);
  let existing: string | undefined;
  if (legacy) {
    const bytes = await readFile(new URL("stereo.mp4", fixtures));
    existing = (
      await storage.store(
        {
          kind: "video",
          name: "Older ingest.mp4",
          mime: "video/mp4",
          originJobId: "older-upload",
        },
        Readable.from([bytes]),
        bytes.length,
      )
    ).id;
  }
  let scheduler!: JobScheduler;
  const app = await createApp(
    config,
    db,
    { status: "ok", sinhalaShaping: true, tools: {} },
    Date.now,
    storage,
    (value) => {
      scheduler = value;
    },
  );
  cleanups.push(() => app.close());
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: config.BARNER_EMAIL, passcode: config.BARNER_PASSCODE },
  });
  const headers = {
    cookie: (login.headers["set-cookie"] as string).split(";")[0],
  };
  const upload = async (name: string) => {
    const data = await readFile(new URL(name, fixtures));
    const tus = { ...headers, "tus-resumable": "1.0.0" };
    const start = await app.inject({
      method: "POST",
      url: "/api/uploads",
      headers: {
        ...tus,
        "upload-length": String(data.length),
        "upload-metadata": "filename " + Buffer.from(name).toString("base64"),
      },
    });
    expect(start.statusCode).toBe(201);
    const complete = await app.inject({
      method: "PATCH",
      url: start.headers.location as string,
      headers: {
        ...tus,
        "upload-offset": "0",
        "content-type": "application/offset+octet-stream",
      },
      payload: data,
    });
    expect(complete.statusCode).toBe(204);
    return vi.waitFor(
      () => {
        const job = scheduler.jobs
          .list("history")
          .find(({ kind }) => kind === "analyse");
        expect(job).toBeDefined();
        return job!;
      },
      { timeout: 15_000 },
    );
  };
  return { app, headers, storage, upload, existing };
}

it.each([
  [
    "stereo.mp4",
    {
      container: expect.stringContaining("mp4"),
      duration: 10,
      size: expect.any(Number),
      bitrate: expect.any(Number),
      chapters: 0,
      video: {
        index: 0,
        codec: "h264",
        width: 160,
        height: 90,
        frameRate: 25,
        displayAspectRatio: "16:9",
        sampleAspectRatio: "1:1",
        bitDepth: 8,
        hdr: "none",
        interlaced: false,
        variableFrameRate: false,
        rotation: 0,
      },
      audio: [
        {
          index: 1,
          codec: "aac",
          channels: 2,
          layout: "stereo",
          default: true,
        },
      ],
      subtitles: [],
    },
    false,
  ],
  [
    "dual-audio.mkv",
    {
      container: "matroska,webm",
      chapters: 1,
      video: { index: 0, width: 160, height: 90 },
      audio: [
        {
          index: 1,
          codec: "eac3",
          channels: 6,
          layout: "5.1(side)",
          language: "eng",
          title: "Surround",
          default: true,
        },
        {
          index: 2,
          codec: "aac",
          channels: 2,
          layout: "stereo",
          language: "hin",
          title: "Stereo",
          default: false,
        },
      ],
      subtitles: [
        {
          index: 3,
          codec: "subrip",
          language: "sin",
          title: "Sinhala",
          default: true,
          forced: false,
          type: "text",
        },
        {
          index: 4,
          codec: "dvd_subtitle",
          language: "eng",
          title: "Signs",
          default: false,
          forced: true,
          type: "bitmap",
        },
      ],
    },
    false,
  ],
  [
    "hdr.mkv",
    {
      video: {
        width: 3840,
        height: 2160,
        codec: "hevc",
        bitDepth: 10,
        hdr: "PQ",
      },
    },
    false,
  ],
  ["hlg.mkv", { video: { bitDepth: 10, hdr: "HLG" } }, false],
  ["variable.mp4", { video: { variableFrameRate: true } }, false],
  [
    "interlaced-known.mkv",
    { video: { codec: "mpeg2video", interlaced: true } },
    false,
  ],
  [
    "interlaced.mkv",
    { video: { codec: "mpeg2video", interlaced: true } },
    false,
  ],
  ["rotated.mp4", { video: { rotation: 90 } }, false],
  [
    "pgs.mkv",
    {
      subtitles: [
        { codec: "subrip", language: "sin", type: "text" },
        { codec: "hdmv_pgs_subtitle", language: "eng", type: "bitmap" },
      ],
    },
    false,
  ],
  ["truncated.mp4", { duration: 10 }, true],
] as const)(
  "stores and serves the inventory for %s",
  async (name, expected, damagedTail) => {
    if (name === "interlaced.mkv") {
      const field = execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=field_order",
          "-of",
          "csv=p=0",
          new URL(name, fixtures).pathname,
        ],
        { encoding: "utf8" },
      );
      expect(field.trim()).toBe("unknown");
    }
    const { app, headers, upload, storage } = await setup();
    const job = await upload(name);
    expect(job.state, job.errorDetail ?? "").toBe("completed");
    const [id] = job.inputFileIds;
    const response = await app.inject({ url: "/api/videos/" + id, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json<VideoDetails>()).toMatchObject({
      file: { id, name, size: storage.get(id)?.size, kind: "video" },
      mediaInfo: expected,
      analysisState: "ready",
      damagedTail,
    });
  },
  20_000,
);

it.each([
  "non-media.mkv",
  "audio-only.mp4",
  "cover-only.mp4",
  "no-duration.h264",
])(
  "rejects %s, deletes its stored bytes and keeps the original title on the job",
  async (name) => {
    const { app, headers, storage, upload } = await setup();
    const job = await upload(name);
    expect(job).toMatchObject({
      state: "failed",
      errorSummary: "This file is not a playable video",
      title: name,
    });
    expect(storage.list()).toEqual([]);
    expect(storage.usage().used).toBe(0);
    const keys = [];
    for await (const key of storage.adapter("local").list()) keys.push(key);
    expect(keys).toEqual([]);
    expect(
      (await app.inject({ url: "/api/videos/" + job.inputFileIds[0], headers }))
        .statusCode,
    ).toBe(404);
  },
  20_000,
);

it("does not expose subtitles as videos or allow anonymous video requests", async () => {
  const { app, headers, storage } = await setup();
  const file = await storage.store(
    { name: "test.srt", kind: "subtitle", mime: "text/plain" },
    Readable.from(["subtitle"]),
    8,
  );
  expect((await app.inject({ url: "/api/videos/" + file.id })).statusCode).toBe(
    401,
  );
  expect(
    (await app.inject({ url: "/api/videos/" + file.id, headers })).statusCode,
  ).toBe(404);
});

it("automatically analyzes an older ingest whose job history is absent", async () => {
  const { app, headers, existing } = await setup(true);
  await vi.waitFor(
    async () => {
      const response = await app.inject({
        url: "/api/videos/" + existing,
        headers,
      });
      expect(response.json<VideoDetails>()).toMatchObject({
        analysisState: "ready",
        mediaInfo: { duration: 10 },
      });
    },
    { timeout: 10_000 },
  );
});
