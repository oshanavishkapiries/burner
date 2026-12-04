import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createApp } from "../app.js";
import { openDatabase } from "../db.js";
import { loadConfig } from "../config.js";
import { inspectVideo } from "../media/inspect.js";
import { Storage } from "../storage/service.js";

const fixtures = new URL("../../../../fixtures/generated/", import.meta.url);
const fixture = (name: string) => readFile(new URL(name, fixtures));
let root: string;
let app: FastifyInstance;
let storage: Storage;
let videoId: string;
let cookie: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "burner-subtitles-api-"));
  const db = openDatabase(":memory:");
  const config = loadConfig({
    BURNER_EMAIL: "owner@example.test",
    BURNER_PASSCODE: "fixture-passcode",
    STORAGE_LIMIT: "10GB",
    LOG_LEVEL: "silent",
  });
  storage = new Storage(db, root, config.STORAGE_LIMIT, 0);
  const bytes = await fixture("dual-audio.mkv");
  const video = await storage.store(
    { kind: "video", name: "movie.mkv", mime: "video/x-matroska" },
    Readable.from([bytes]),
    bytes.length,
  );
  const { info } = await inspectVideo(
    storage.localPath(video),
    bytes.length,
    new AbortController().signal,
  );
  videoId = video.id;
  db.prepare(
    "INSERT INTO media_info (file_id, json, damaged_tail, analysed_at) VALUES (?, ?, 0, ?)",
  ).run(videoId, JSON.stringify(info), Date.now());
  app = await createApp(
    config,
    db,
    { status: "ok", sinhalaShaping: true, tools: {} },
    Date.now,
    storage,
  );
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: config.BURNER_EMAIL, passcode: config.BURNER_PASSCODE },
  });
  cookie = String(login.headers["set-cookie"]).split(";")[0];
});
afterEach(async () => {
  await app?.close();
  await rm(root, { force: true, recursive: true });
});

const url = () => `/api/videos/${videoId}/subtitles`;
async function upload(...parts: { name: string; bytes: Buffer }[]) {
  const boundary = "burner-fixture-boundary";
  const payload = Buffer.concat([
    ...parts.flatMap(({ name, bytes }) => [
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      bytes,
      Buffer.from("\r\n"),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  return app.inject({
    method: "POST",
    url: url(),
    headers: {
      cookie,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload,
  });
}
const file = async (name: string) => ({ name, bytes: await fixture(name) });
const get = (url: string) => app.inject({ url, headers: { cookie } });

it("stores the original SRT, returns its decoded cues, and distinguishes companion and embedded tracks", async () => {
  const bytes = await fixture("sinhala.srt");
  await storage.store(
    {
      kind: "subtitle",
      name: "movie.si.srt",
      mime: "text/plain",
      sourceFileId: videoId,
    },
    Readable.from([bytes]),
    bytes.length,
  );
  const response = await upload(await file("sinhala-utf16.srt"));
  expect(response.statusCode).toBe(201);
  const { option, details } = response.json();
  expect(details).toMatchObject({
    format: "SRT",
    encoding: "UTF-16 LE",
    cueCount: 1,
    cues: [{ text: "සිංහල උපසිරැසි", startMs: 1000, endMs: 3000 }],
  });
  expect(storage.get(option.source.fileId)).toMatchObject({
    kind: "subtitle",
    sourceFileId: videoId,
  });
  const result = await get(url());
  expect(result.json()).toEqual(
    expect.arrayContaining([
      {
        name: "movie.si.srt",
        origin: "companion",
        kind: "text",
        source: expect.any(Object),
      },
      option,
      expect.objectContaining({ origin: "embedded", kind: "text" }),
      expect.objectContaining({ origin: "embedded", kind: "image" }),
    ]),
  );
  const embedded = result
    .json()
    .find(
      (item: { origin: string; kind: string }) =>
        item.origin === "embedded" && item.kind === "text",
    );
  expect(
    (await get(`${url()}/${embedded.source.streamIndex}`)).json().cues[0].text,
  ).toBe("සිංහල උපසිරැසි");
});

it("stores a VobSub pair together and hides its data file from the library", async () => {
  const response = await upload(
    await file("bitmap.sub"),
    await file("bitmap.idx"),
  );
  expect(response.statusCode).toBe(201);
  const id = response.json().option.source.fileId as string;
  expect(storage.subtitleCompanion(storage.get(id)!)).toMatchObject({
    name: "bitmap.sub",
    sourceFileId: id,
  });
  expect(storage.list().map(({ name }) => name)).not.toContain("bitmap.sub");
  expect((await get("/api/subtitles/" + id)).json()).toMatchObject({
    kind: "image",
    format: "VobSub",
  });
  await storage.delete([id]);
  expect(storage.list(true).map(({ name }) => name)).not.toContain(
    "bitmap.sub",
  );
});

it.each([
  ["bitmap.idx", /VobSub needs both/],
  ["empty.srt", /No subtitles found in this file/],
  ["movie.docx", /Supported formats: SRT/],
])("rejects %s without writing any files", async (name, message) => {
  const response = await upload(
    name.endsWith(".docx")
      ? { name, bytes: Buffer.from("PK document") }
      : await file(name),
  );
  expect(response.statusCode).toBe(422);
  expect(response.json().message).toMatch(message);
  expect(storage.list()).toHaveLength(1);
  expect(storage.usage().reserved).toBe(0);
});

it("shows warnings for the wrong video and re-decodes an encoding override", async () => {
  const bytes = Buffer.from(
    "1\n00:00:11,000 --> 00:00:12,000\nCafé déjà vu\n",
    "latin1",
  );
  const response = await upload({ name: "late.srt", bytes });
  expect(response.statusCode).toBe(201);
  const id = response.json().option.source.fileId;
  expect((await get(`/api/subtitles/${id}`)).json().warnings).toEqual([
    "Most subtitles start after the video ends — is this the right file?",
  ]);
  expect(
    (await get(`/api/subtitles/${id}?encoding=UTF-8`)).json().cues[0].text,
  ).toContain("�");
  expect(
    (await get(`/api/subtitles/${id}?encoding=Windows-1252`)).json().cues[0]
      .text,
  ).toBe("Café déjà vu");
});

it("requires a session to list and upload subtitles", async () => {
  expect((await app.inject({ url: url() })).statusCode).toBe(401);
  expect((await app.inject({ method: "POST", url: url() })).statusCode).toBe(
    401,
  );
});
