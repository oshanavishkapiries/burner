import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db.js";
import { Storage } from "../storage/service.js";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.useRealTimers();
});
async function fixture() {
  let time = Date.now();
  const now = () => time;
  const root = await mkdtemp(join(tmpdir(), "burner-uploads-"));
  cleanups.push(() => rm(root, { force: true, recursive: true }));
  const db = openDatabase(":memory:");
  const config = loadConfig({
    BURNER_EMAIL: "owner@example.test", BURNER_PASSCODE: "fixture-passcode",
    STORAGE_LIMIT: "10GB", LOG_LEVEL: "error",
  });
  const storage = new Storage(db, root, config.STORAGE_LIMIT, 7, {
    now, statfs: () => ({ bavail: 10 * 1024 ** 3 / 4096, bsize: 4096 }),
  });
  const app = await createApp(config, db, { status: "ok", sinhalaShaping: true, tools: {} }, now, storage);
  cleanups.push(() => app.close());
  const login = await app.inject({
    method: "POST", url: "/api/auth/login",
    payload: { email: config.BURNER_EMAIL, passcode: config.BURNER_PASSCODE },
  });
  const cookie = (login.headers["set-cookie"] as string).split(";")[0];
  const headers = { cookie, "tus-resumable": "1.0.0" };
  const create = (size: number, authenticated = true) => app.inject({
    method: "POST", url: "/api/uploads",
    headers: {
      ...(authenticated ? headers : { "tus-resumable": "1.0.0" }),
      "upload-length": String(size),
      "upload-metadata": "filename " + Buffer.from("movie.mkv").toString("base64"),
    },
  });
  return { app, storage, create, headers, advance: (ms: number) => { time += ms; } };
}

it("streams a completed upload into the library and runs analysis", async () => {
  const { app, storage, create, headers } = await fixture();
  const data = await readFile(new URL("../../../../fixtures/generated/stereo.mp4", import.meta.url));
  const start = await create(data.length);
  expect(start.statusCode).toBe(201);
  expect(storage.usage().reserved).toBe(data.length);
  const completed = await app.inject({
    method: "PATCH", url: start.headers.location as string,
    headers: { ...headers, "upload-offset": "0", "content-type": "application/offset+octet-stream" },
    payload: data,
  });
  expect(completed.statusCode, completed.body).toBe(204);
  await vi.waitFor(async () => {
    const jobs = await app.inject({ url: "/api/jobs?section=history", headers });
    expect(jobs.json()).toContainEqual(expect.objectContaining({
      kind: "analyse", state: "completed", inputFileIds: [storage.list()[0]?.id],
    }));
  }, { timeout: 10_000 });
  expect(storage.list()[0]?.name).toBe("movie.mkv");
  expect(storage.usage().reserved).toBe(0);
});

it("refuses oversized uploads before accepting bytes", async () => {
  const { storage, create } = await fixture();
  const response = await create(11 * 1024 ** 3);
  expect(response.statusCode).toBe(413);
  expect(response.body).toContain("Needs");
  expect(storage.usage().reserved).toBe(0);
});

it("authenticates upload creation", async () => {
  const { create } = await fixture();
  expect((await create(4, false)).statusCode).toBe(401);
});

it("expires an abandoned upload after 24 hours of inactivity", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { app, storage, create, advance, headers } = await fixture();
  const start = await create(8);
  expect(start.statusCode).toBe(201);
  const partial = await app.inject({
    method: "PATCH", url: start.headers.location as string,
    headers: { ...headers, "upload-offset": "0", "content-type": "application/offset+octet-stream" },
    payload: "data",
  });
  expect(partial.statusCode).toBe(204);
  advance(24 * 60 * 60 * 1000 + 1);
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.waitFor(() => expect(storage.usage().reserved).toBe(0));
  const jobs = await app.inject({ url: "/api/jobs?section=history", headers });
  expect(jobs.json()[0]).toMatchObject({
    state: "failed", errorSummary: "Upload was not completed within 24 hours",
  });
  expect(storage.usage().used).toBe(0);
});
