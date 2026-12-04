import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db.js";
import { Storage } from "../storage/service.js";
import { JobError } from "./process.js";
import type { JobScheduler } from "./scheduler.js";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "burner-job-http-"));
  cleanups.push(() => rm(root, { force: true, recursive: true }));
  const db = openDatabase(":memory:");
  const config = loadConfig({
    BURNER_EMAIL: "owner@example.test",
    BURNER_PASSCODE: "fixture-passcode",
    STORAGE_LIMIT: "10GB",
    LOG_LEVEL: "silent",
  });
  const storage = new Storage(db, root, config.STORAGE_LIMIT, 7, {
    statfs: () => ({ bavail: (10 * 1024 ** 3) / 4096, bsize: 4096 }),
  });
  let scheduler!: JobScheduler;
  const app = await createApp(
    config,
    db,
    { status: "ok", sinhalaShaping: true, tools: {} },
    Date.now,
    storage,
    (queue) => {
      scheduler = queue;
      queue.register<{ behavior: "complete" | "fail" | "progress" | "hold" }>({
        kind: "burn",
        resumable: false,
        estimateReservation: async () => 10,
        async run({ behavior }, ctx) {
          if (behavior === "fail")
            throw new JobError(
              "The video file is damaged or incomplete",
              "ffmpeg -i movie.mp4\nmoov atom not found",
            );
          if (behavior === "hold")
            await delay(60_000, undefined, { signal: ctx.signal });
          if (behavior === "progress") {
            const deadline = performance.now() + 2600;
            for (let progress = 1; performance.now() < deadline; progress++) {
              ctx.report({ progress, phase: "Encoding", eta: 30 });
              await delay(100, undefined, { signal: ctx.signal });
            }
            return { outputs: [] };
          }
          await writeFile(join(ctx.workDir, "output"), "clip");
          return {
            outputs: [
              await ctx.registerOutput("output", {
                kind: "output",
                name: "test.mp4",
                mime: "video/mp4",
              }),
            ],
          };
        },
      });
    },
  );
  cleanups.push(() => app.close());
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: config.BURNER_EMAIL, passcode: config.BURNER_PASSCODE },
  });
  expect(login.statusCode).toBe(204);
  const headers = {
    cookie: (login.headers["set-cookie"] as string).split(";")[0],
  };
  return { app, headers, scheduler, storage };
}

it("protects every jobs route and supports lists, get, details, cancel, retry and history deletion", async () => {
  const { app, headers, scheduler, storage } = await fixture();
  const completed = scheduler.enqueue({
    kind: "burn",
    title: "Complete",
    params: { behavior: "complete" },
  });
  const failure = scheduler.enqueue({
    kind: "burn",
    title: "Broken",
    params: { behavior: "fail" },
  });
  const active = scheduler.enqueue({
    kind: "burn",
    title: "Running",
    params: { behavior: "hold" },
  });
  const queued = scheduler.enqueue({
    kind: "burn",
    title: "Queued",
    params: { behavior: "complete" },
  });
  const path = `/api/jobs/${failure.id}`;
  for (const [method, url] of [
    ["GET", "/api/jobs"],
    ["GET", path],
    ["GET", path + "/details"],
    ["POST", path + "/cancel"],
    ["POST", path + "/retry"],
    ["DELETE", "/api/jobs/history"],
  ] as const)
    expect((await app.inject({ method, url })).statusCode).toBe(401);

  const get = (url: string) => app.inject({ url, headers });
  const post = (url: string) => app.inject({ method: "POST", url, headers });
  await vi.waitFor(() => {
    expect(scheduler.jobs.get(active.id)?.state).toBe("running");
    expect(scheduler.jobs.get(failure.id)?.state).toBe("failed");
  });
  expect((await get("/api/jobs")).json()).toMatchObject({
    active: [{ id: active.id, state: "running" }],
    queued: [{ id: queued.id, queuePosition: 1 }],
    history: [{ id: failure.id }, { id: completed.id }],
  });
  expect((await get("/api/jobs?section=queued")).json()).toMatchObject([
    { id: queued.id },
  ]);
  expect((await get("/api/jobs?section=wrong")).statusCode).toBe(400);
  const job = (await get(`/api/jobs/${completed.id}`)).json();
  expect(job).toMatchObject({
    state: "completed",
    outputs: [{ size: 4, link: { url: expect.stringContaining("/d/") } }],
  });
  expect(job).not.toHaveProperty("params");
  expect(job).not.toHaveProperty("errorDetail");
  expect((await get(path + "/details")).json()).toEqual({
    summary: "The video file is damaged or incomplete",
    detail: "ffmpeg -i movie.mp4\nmoov atom not found",
  });
  expect((await get("/api/jobs/no-job")).statusCode).toBe(404);
  expect((await get("/api/jobs/no-job/details")).statusCode).toBe(404);
  expect((await post(path + "/cancel")).statusCode).toBe(409);
  expect((await post(`/api/jobs/${active.id}/retry`)).statusCode).toBe(409);
  expect((await post(`/api/jobs/${queued.id}/cancel`)).statusCode).toBe(204);
  expect((await post(`/api/jobs/${active.id}/cancel`)).statusCode).toBe(204);
  const retry = await post(path + "/retry");
  expect(retry.statusCode).toBe(201);
  expect(retry.json()).toMatchObject({
    parentJobId: failure.id,
    attempt: 2,
    state: "queued",
  });
  await vi.waitFor(() =>
    expect(scheduler.jobs.get(retry.json().id)?.state).toBe("failed"),
  );
  const ongoing = scheduler.enqueue({
    kind: "burn", title: "Ongoing burn", params: { behavior: "hold" },
  });
  await vi.waitFor(() => expect(scheduler.jobs.get(ongoing.id)?.state).toBe("running"));
  const retained = scheduler.enqueue({
    kind: "burn", title: "Next burn", params: { behavior: "hold" },
  });
  expect(
    (
      await app.inject({ method: "DELETE", url: "/api/jobs/history", headers })
    ).json(),
  ).toEqual({ removed: 5 });
  expect((await get("/api/jobs?section=history")).json()).toEqual([]);
  expect(scheduler.jobs.get(retained.id)?.state).toBe("queued");
  expect(storage.get(job.outputs[0].id)?.status).toBe("ready");
});

it("streams job lifecycle and coalesces rapid progress to at most one update per second", async () => {
  const { app, headers, scheduler, storage } = await fixture();
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const controller = new AbortController();
  cleanups.push(async () => controller.abort());
  const response = await fetch(address + "/api/events", {
    headers,
    signal: controller.signal,
  });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .getReader();
  const updateTimes = new Map<string, number[]>();
  storage.events.on("change", (event, id) => {
    if (event === "job.updated" && id) {
      const updates = updateTimes.get(id) ?? [];
      updates.push(performance.now());
      updateTimes.set(id, updates);
    }
  });
  const job = scheduler.enqueue({
    kind: "burn",
    title: "Progress",
    params: { behavior: "progress" },
  });
  const events: string[] = [];
  let data = "";
  try {
    while (!events.includes("job.finished")) {
      const { value, done } = await reader.read();
      if (done) throw new Error("SSE ended before job.finished");
      data += value;
      const messages = data.split("\n\n");
      data = messages.pop()!;
      for (const message of messages) {
        const match = /^event: (job\.\w+)\ndata: (.+)$/.exec(message);
        if (!match) continue;
        expect(JSON.parse(match[2])).toEqual({ id: job.id });
        events.push(match[1]);
      }
    }
  } finally {
    await reader.cancel();
  }
  expect(events).toEqual([
    "job.created",
    "job.updated",
    "job.updated",
    "job.updated",
    "job.finished",
  ]);
  const updates = updateTimes.get(job.id)!;
  for (let i = 1; i < updates.length; i++)
    expect(updates[i] - updates[i - 1]).toBeGreaterThanOrEqual(1000);
  expect(scheduler.jobs.get(job.id)).toMatchObject({
    progress: 100,
    phase: "Encoding",
  });
});
