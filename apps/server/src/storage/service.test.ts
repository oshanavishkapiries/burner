import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { LocalAdapter, copyBetween } from "./adapter.js";
import { afterEach, expect, it } from "vitest";
import { openDatabase } from "../db.js";
import { Storage } from "./service.js";
import { JobRepository } from "../jobs/repository.js";
import { JobScheduler } from "../jobs/scheduler.js";

const GiB = 1024 ** 3;
const day = 86_400_000;
const cleanup: Array<() => void> = [];
afterEach(() =>
  cleanup
    .splice(0)
    .reverse()
    .forEach((fn) => fn()),
);
function setup({ limit = 500 * GiB, free = 100 * GiB, retention = 7 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "barner-storage-"));
  const path = join(root, "db", "test.sqlite");
  const db = openDatabase(path);
  cleanup.push(() => {
    if (db.open) db.close();
    rmSync(root, { force: true, recursive: true });
  });
  let time = Date.UTC(2026, 11, 3);
  const open = (connection = db) =>
    new Storage(connection, root, limit, retention, {
      now: () => time,
      statfs: () => ({ bavail: free / 4096, bsize: 4096 }),
    });
  const storage = open();
  return {
    storage,
    db,
    root,
    path,
    open,
    advance: (ms: number) => {
      time += ms;
    },
  };
}
const store = (
  storage: Storage,
  kind: "video" | "subtitle" | "preview" | "output",
  sourceFileId?: string,
) =>
  storage.store(
    {
      name: "සිංහල " + kind,
      kind,
      mime: "application/octet-stream",
      sourceFileId,
    },
    Readable.from(["hello"]),
    5,
  );

it("registers every file kind and keeps the source association", async () => {
  const { storage } = setup();
  const video = await store(storage, "video");
  const subtitle = await store(storage, "subtitle", video.id);
  const preview = await store(storage, "preview", video.id);
  const output = await store(storage, "output", video.id);
  expect(storage.list().map((file) => file.kind)).toEqual([
    "output",
    "preview",
    "subtitle",
    "video",
  ]);
  expect(storage.get(output.id)).toMatchObject({
    adapter: "local",
    key: expect.stringMatching(/^output\/2026\/12\//),
    size: 5,
    sourceFileId: video.id,
  });
  expect(storage.usage().used).toBe(20);
  await storage.delete([subtitle.id]);
  expect(await storage.adapter(subtitle.adapter).stat(subtitle.key)).toBeNull();
  expect(storage.get(subtitle.id)).toBeUndefined();
  expect(preview.sourceFileId).toBe(video.id);
});

it("registers an internal cross-adapter copy against its destination", async () => {
  const { db, root } = setup();
  const destination = new LocalAdapter(join(root, "destination"), "second");
  const storage = new Storage(db, root, 50 * GiB, 7, {
    statfs: () => ({ bavail: (100 * GiB) / 4096, bsize: 4096 }),
    adapters: [destination],
  });
  const video = await store(storage, "video");
  const reservation = storage.reserve(video.size);
  const copy = await copyBetween(
    storage.adapter(video.adapter),
    destination,
    video.key,
  );
  const file = storage.convertToFile(
    { kind: "video", name: video.name, mime: video.mime },
    copy,
    reservation,
  );
  expect(storage.get(file.id)).toMatchObject({
    adapter: "second",
    key: video.key,
  });
  expect(
    await buffer(await storage.adapter(file.adapter).openRead(file.key)),
  ).toEqual(Buffer.from("hello"));
});

it("caps the budget at disk capacity minus 2 GiB and counts temp bytes once", () => {
  const { root, storage } = setup();
  expect(storage.usage()).toEqual({
    used: 0,
    reserved: 0,
    available: 98 * GiB,
    budget: 98 * GiB,
    limit: 500 * GiB,
  });
  const reservation = storage.reserve(100, "job");
  const dir = join(root, "tmp/jobs/job");
  mkdirSync(dir, { recursive: true });
  const partial = join(dir, "partial");
  writeFileSync(partial, "");
  truncateSync(partial, 40);
  expect(storage.usage()).toMatchObject({ used: 40, reserved: 60 });
  storage.grow(reservation, 30);
  expect(storage.usage().reserved).toBe(90);
  storage.release(reservation);
  expect(storage.usage()).toMatchObject({ used: 40, reserved: 0 });
});

it("serializes concurrent reservations across SQLite connections without evicting files", async () => {
  const { storage, path, open } = setup({ limit: 50 * GiB });
  const video = await store(storage, "video");
  const second = openDatabase(path);
  cleanup.push(() => second.close());
  const attempts = await Promise.allSettled(
    [storage, open(second)].map((service) =>
      Promise.resolve().then(() => service.reserve(30 * GiB)),
    ),
  );
  expect(attempts.map((result) => result.status)).toEqual([
    "fulfilled",
    "rejected",
  ]);
  expect(() => storage.reserve(40 * GiB)).toThrow(
    "Needs 40 GB, 20 GB available",
  );
  expect(storage.get(video.id)?.status).toBe("ready");
});

it("releases a reservation on writer failure, cancellation, and successful conversion", async () => {
  const { storage } = setup();
  const input = { name: "video", kind: "video" as const, mime: "video/mp4" };
  const broken = Readable.from(
    (async function* () {
      yield "x";
      await Promise.resolve();
      throw new Error("failed");
    })(),
  );
  await expect(storage.store(input, broken, 10)).rejects.toThrow("failed");
  expect(storage.usage()).toMatchObject({ used: 0, reserved: 0 });
  const cancelled = Readable.from(
    (async function* () {
      yield "x";
      await Promise.resolve();
      throw new DOMException("cancelled", "AbortError");
    })(),
  );
  await expect(storage.store(input, cancelled, 10)).rejects.toThrow(
    "cancelled",
  );
  expect(storage.usage()).toMatchObject({ used: 0, reserved: 0 });
  await expect(
    storage.store(input, Readable.from(["too much"]), 3),
  ).rejects.toThrow("reservation");
  await storage.store(input, Readable.from(["small"]), 10);
  expect(storage.usage()).toMatchObject({ used: 5, reserved: 0 });
});

it("keeps pinned and referenced files and expires a preview after 24 hours", async () => {
  const { storage, advance, db } = setup();
  const pinned = await store(storage, "subtitle");
  const used = await store(storage, "video");
  const preview = await store(storage, "preview");
  const output = await store(storage, "output");
  storage.pin(pinned.id, true);
  const jobs = new JobRepository(db);
  const scheduler = new JobScheduler(jobs, storage, {
    burn: 1,
    transfer: 3,
    extract: 1,
    analyse: 2,
    preview: 1,
  });
  const active = scheduler.enqueue({
    kind: "burn",
    title: "Burn",
    params: {},
    inputFileIds: [used.id],
  });
  jobs.transition(active.id, "waiting", { waitReason: "Waiting for storage" });
  advance(day);
  await storage.sweep();
  expect(storage.get(preview.id)).toBeUndefined();
  expect(storage.get(output.id)).toBeDefined();
  advance(6 * day);
  await storage.sweep();
  expect(storage.list().map((file) => file.id)).toEqual([used.id, pinned.id]);
  await expect(storage.delete([pinned.id, used.id])).rejects.toMatchObject({
    jobId: active.id,
  });
  await scheduler.cancel(active.id);
  await scheduler.close();
  storage.pin(pinned.id, false);
  await storage.sweep();
  expect(storage.list()).toEqual([]);
});

it("honors disabled retention while expiring unpinned previews", async () => {
  const { storage, advance } = setup({ retention: 0 });
  const video = await store(storage, "video");
  await store(storage, "preview");
  advance(10 * day);
  await storage.sweep();
  expect(storage.list().map((file) => file.id)).toEqual([video.id]);
});
