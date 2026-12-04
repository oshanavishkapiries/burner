import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { openDatabase } from "../db.js";
import { Storage } from "../storage/service.js";
import { day, JobRepository } from "./repository.js";
import { JobScheduler, type JobContext } from "./scheduler.js";
import { JobError } from "./process.js";

const limits = { burn: 2, transfer: 3, preview: 1, analyse: 2, extract: 1 };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup(limit = 1000, canStart?: (kind: keyof typeof limits) => boolean) {
  const root = await mkdtemp(join(tmpdir(), "barner-jobs-"));
  const path = join(root, "jobs.sqlite");
  let time = Date.now();
  const open = () => {
    const db = openDatabase(path);
    const jobs = new JobRepository(db, () => time);
    const storage = new Storage(db, root, limit, 7, {
      now: () => time,
      statfs: () => ({ bavail: (10 * 1024 ** 3) / 4096, bsize: 4096 }),
    });
    const scheduler = new JobScheduler(jobs, storage, limits, undefined, canStart);
    cleanup.push(async () => {
      if (!db.open) return;
      await scheduler.close();
      db.close();
    });
    return { jobs, scheduler, storage, db };
  };
  cleanup.push(() => rm(root, { force: true, recursive: true }));
  return {
    ...open(),
    open,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

const input = {
  kind: "burn",
  title: "Test burn",
  params: { codec: "h264" },
} as const;
const file = { kind: "output", name: "sample.mp4", mime: "video/mp4" } as const;
const finished = (storage: Storage, id: string) =>
  new Promise<void>((resolve) => {
    const handler = (event: string, jobId?: string) => {
      if (event === "job.finished" && jobId === id) {
        storage.events.off("change", handler);
        resolve();
      }
    };
    storage.events.on("change", handler);
  });
const waitForAbort = async ({ signal }: JobContext): Promise<never> => {
  signal.throwIfAborted();
  return new Promise((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    }),
  );
};

it("guards transitions, preserves persistent fields and prunes only old history", async () => {
  const { jobs, advance } = await setup();
  const first = jobs.create({ ...input, inputFileIds: ["source"] });
  expect(() => jobs.transition(first.id, "completed")).toThrow(
    "Invalid job transition",
  );
  jobs.transition(first.id, "running");
  jobs.report(first.id, {
    progress: 60,
    phase: "Pass 1 of 2",
    eta: 30,
    speed: "2×",
  });
  expect(jobs.list("active")).toMatchObject([
    {
      progress: 60,
      etaSeconds: 30,
      params: input.params,
      inputFileIds: ["source"],
    },
  ]);
  jobs.transition(first.id, "completed", { outputs: ["output"] });
  expect(() => jobs.transition(first.id, "running")).toThrow(
    "completed → running",
  );
  advance(31 * day);
  const recent = jobs.create(input);
  const queued = jobs.create(input);
  jobs.transition(recent.id, "cancelled");
  expect(jobs.clearHistory(jobs.now() - 30 * day)).toBe(1);
  expect(jobs.list("history")).toMatchObject([{ id: recent.id }]);
  expect(jobs.list("queued")).toMatchObject([{ id: queued.id }]);
});

it("keeps staged output and follow-up jobs private until success, and cleans failed work", async () => {
  const { jobs, scheduler, storage } = await setup();
  scheduler.register<{ fail: boolean }>({
    kind: "burn",
    resumable: false,
    estimateReservation: async () => 10,
    async run(params, ctx) {
      await writeFile(join(ctx.workDir, "movie.mp4"), "clip");
      await writeFile(join(ctx.workDir, "second.mp4"), "clip");
      const first = await ctx.registerOutput("movie.mp4", file);
      const second = await ctx.registerOutput("second.mp4", {
        ...file,
        name: "second.mp4",
      });
      await ctx.enqueue(
        "analyse",
        { first },
        { title: "Analyse output", inputFileIds: [first] },
      );
      expect(storage.get(first)).toBeUndefined();
      expect(jobs.list("queued")).toHaveLength(0);
      if (params.fail)
        throw new JobError(
          "The video file is damaged or incomplete",
          "ffmpeg log",
        );
      return { outputs: [first, second] };
    },
  });
  const failure = scheduler.enqueue({ ...input, params: { fail: true } });
  const failureDone = finished(storage, failure.id);
  scheduler.start();
  await failureDone;
  expect(jobs.get(failure.id)).toMatchObject({
    state: "failed",
    errorDetail: "ffmpeg log",
    outputFileIds: [],
  });
  expect(storage.list()).toEqual([]);
  expect(existsSync(join(storage.jobsPath, failure.id))).toBe(false);
  const success = scheduler.enqueue({ ...input, params: { fail: false } });
  await finished(storage, success.id);
  expect(jobs.get(success.id)).toMatchObject({
    state: "completed",
    progress: 100,
  });
  expect(storage.list()).toHaveLength(2);
  expect(jobs.list("queued")[0].inputFileIds).toEqual(
    jobs.get(success.id)?.outputFileIds.slice(0, 1),
  );
  expect(existsSync(join(storage.jobsPath, success.id))).toBe(false);
  expect(storage.usage()).toMatchObject({ used: 8, reserved: 0 });
});

it("rolls back the entire publication if a second output cannot be registered", async () => {
  const { jobs, scheduler, storage } = await setup();
  scheduler.register({
    kind: "burn",
    resumable: false,
    estimateReservation: async () => 5,
    async run(_, ctx) {
      await writeFile(join(ctx.workDir, "first"), "123");
      await writeFile(join(ctx.workDir, "second"), "456");
      return {
        outputs: [
          await ctx.registerOutput("first", file),
          await ctx.registerOutput("second", file),
        ],
      };
    },
  });
  const job = scheduler.enqueue(input);
  const done = finished(storage, job.id);
  scheduler.start();
  await done;
  expect(jobs.get(job.id)).toMatchObject({
    state: "failed",
    errorSummary: "Something went wrong",
    outputFileIds: [],
  });
  expect(storage.list()).toHaveLength(0);
  expect(await Array.fromAsync(storage.adapter("local").list())).toEqual([]);
  expect(storage.usage()).toMatchObject({ used: 0, reserved: 0 });
});

it("queues burns during a benchmark while allowing previews to run", async () => {
  let measuring = true;
  const { jobs, scheduler, storage } = await setup(
    1000,
    (kind) => kind !== "burn" || !measuring,
  );
  for (const kind of ["burn", "preview"] as const) {
    scheduler.register({
      kind,
      resumable: false,
      estimateReservation: async () => 10,
      run: async () => ({ outputs: [] }),
    });
  }
  const burn = scheduler.enqueue(input);
  const preview = scheduler.enqueue({ ...input, kind: "preview" });
  const previewDone = finished(storage, preview.id);
  scheduler.start();
  await previewDone;
  expect(jobs.get(burn.id)?.state).toBe("queued");
  measuring = false;
  const burnDone = finished(storage, burn.id);
  scheduler.wake();
  await burnDone;
  expect(jobs.get(burn.id)?.state).toBe("completed");
});

it("starts 2 of 5 burns in FIFO order and admits previews independently", async () => {
  const { jobs, scheduler } = await setup();
  const order: string[] = [];
  for (const kind of ["burn", "preview"] as const) {
    scheduler.register({
      kind,
      resumable: false,
      estimateReservation: async () => 10,
      run: async (_, ctx) => {
        order.push(ctx.jobId);
        return waitForAbort(ctx);
      },
    });
  }
  const burns = Array.from({ length: 5 }, () => scheduler.enqueue(input).id);
  scheduler.start();
  await vi.waitFor(() => expect(order).toEqual(burns.slice(0, 2)));
  expect(
    jobs
      .list("queued")
      .map((job) => [job.id, jobs.queuePositions().get(job.id)]),
  ).toEqual(burns.slice(2).map((id, index) => [id, index + 1]));
  const preview = scheduler.enqueue({ ...input, kind: "preview" });
  await vi.waitFor(() => expect(order[2]).toBe(preview.id));
  await scheduler.cancel(burns[0]);
  await vi.waitFor(() => expect(order[3]).toBe(burns[2]));
});

it("waits for quota, keeps its FIFO position, and wakes immediately after deletion", async () => {
  const { jobs, scheduler, storage } = await setup(100);
  const occupied = await storage.store(
    file,
    Readable.from([Buffer.alloc(70)]),
    70,
  );
  const first = scheduler.enqueue(input);
  const second = scheduler.enqueue(input);
  scheduler.register({
    kind: "burn",
    resumable: false,
    estimateReservation: async () => 60,
    run: (_, ctx) => waitForAbort(ctx),
  });
  scheduler.start();
  await vi.waitFor(() =>
    expect(jobs.get(first.id)).toMatchObject({
      state: "waiting",
      waitReason: "Needs 60 B, 30 B available",
    }),
  );
  expect(jobs.get(second.id)?.state).toBe("queued");
  await storage.delete([occupied.id]);
  await vi.waitFor(() => expect(jobs.get(first.id)?.state).toBe("running"), {
    timeout: 1000,
  });
  await vi.waitFor(() => expect(jobs.get(second.id)?.state).toBe("waiting"));
  expect(await scheduler.cancel(second.id)).toBe(true);
  expect(await scheduler.cancel(first.id)).toBe(true);
  expect(storage.usage().reserved).toBe(0);
});

it("recovers queued and running jobs on reopening the DB, with partials only for resumable work", async () => {
  const system = await setup();
  const queued = system.jobs.create(input);
  const burn = system.jobs.create(input);
  const transfer = system.jobs.create({ ...input, kind: "transfer" });
  system.jobs.transition(burn.id, "running");
  system.jobs.transition(transfer.id, "running");
  for (const job of [burn, transfer]) {
    const dir = join(system.storage.jobsPath, job.id);
    await mkdir(dir);
    await writeFile(join(dir, "partial"), "clip");
    system.storage.reserve(20, job.id);
    system.jobs.report(job.id, { progress: 60, eta: 10 });
  }
  const interruptedKey = "video/pending.mp4";
  const partial = join(system.storage.jobsPath, transfer.id, "partial");
  system.db
    .prepare("INSERT INTO pending_job_outputs VALUES (?, ?)")
    .run(interruptedKey, `${transfer.id}/partial`);
  await system.storage
    .adapter("local")
    .put(interruptedKey, { fromPath: partial });
  expect(existsSync(partial)).toBe(false);
  await system.scheduler.close();
  system.db.close();
  const { jobs, storage, scheduler } = system.open();
  const seen = new Map<string, boolean>();
  for (const kind of ["burn", "transfer"] as const)
    scheduler.register({
      kind,
      resumable: kind === "transfer",
      estimateReservation: async () => 20,
      async run(_, ctx) {
        seen.set(ctx.jobId, existsSync(join(ctx.workDir, "partial")));
        return { outputs: [] };
      },
    });
  scheduler.recover();
  await storage.startup();
  expect(jobs.get(queued.id)).toMatchObject({ state: "queued", note: null });
  for (const job of [burn, transfer])
    expect(jobs.get(job.id)).toMatchObject({
      state: "queued",
      note: "Interrupted by restart",
      progress: 0,
      etaSeconds: null,
    });
  expect(storage.usage()).toMatchObject({ used: 4, reserved: 0 });
  expect(await storage.adapter("local").stat(interruptedKey)).toBeNull();
  scheduler.start();
  await vi.waitFor(() =>
    expect(seen).toEqual(
      new Map([
        [burn.id, false],
        [transfer.id, true],
        [queued.id, false],
      ]),
    ),
  );
});

it("retries into a new attempt with the same parameters and reuses failed transfer data", async () => {
  const { jobs, scheduler, storage } = await setup(12);
  const transfer = scheduler.enqueue({ ...input, kind: "transfer" });
  scheduler.register({
    kind: "transfer",
    resumable: true,
    estimateReservation: async () => 12,
    async run(_, ctx) {
      const partial = join(ctx.workDir, "partial");
      if (ctx.jobId === transfer.id) {
        await writeFile(partial, "part");
        throw new JobError("The transfer was interrupted", "Network timeout");
      }
      expect(await readFile(partial, "utf8")).toBe("part");
      return { outputs: [] };
    },
  });
  const done = finished(storage, transfer.id);
  scheduler.start();
  await done;
  expect(storage.usage()).toMatchObject({ used: 4, reserved: 0 });
  const retry = scheduler.retry(transfer.id)!;
  expect(retry).toMatchObject({
    state: "queued",
    attempt: 2,
    parentJobId: transfer.id,
    params: input.params,
  });
  await finished(storage, retry.id);
  expect(jobs.get(retry.id)?.state).toBe("completed");
  const cancelled = scheduler.enqueue(input);
  expect(await scheduler.cancel(cancelled.id)).toBe(true);
  expect(scheduler.retry(cancelled.id)).toMatchObject({
    state: "queued",
    attempt: 2,
    parentJobId: cancelled.id,
  });
});

it("sweeps failed resumable workspaces after 24 hours and retains active ones", async () => {
  const { jobs, scheduler, storage, advance } = await setup();
  scheduler.register({
    kind: "transfer",
    resumable: true,
    estimateReservation: async () => 20,
    async run(_, ctx) {
      await writeFile(join(ctx.workDir, "partial"), "part");
      throw new Error("failed");
    },
  });
  const transfer = scheduler.enqueue({ ...input, kind: "transfer" });
  const done = finished(storage, transfer.id);
  scheduler.start();
  await done;
  await scheduler.sweep();
  expect(existsSync(join(storage.jobsPath, transfer.id))).toBe(true);
  const queued = jobs.create({ ...input, kind: "transfer" });
  await mkdir(join(storage.jobsPath, queued.id));
  advance(day);
  await scheduler.sweep();
  expect(existsSync(join(storage.jobsPath, transfer.id))).toBe(false);
  expect(existsSync(join(storage.jobsPath, queued.id))).toBe(true);
});
