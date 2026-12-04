import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { mkdir, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { type JobKind } from "@barner/shared";
import {
  InsufficientStorage,
  Storage,
  type FileInput,
} from "../storage/service.js";
import { day, JobRepository, type Job, type JobInput } from "./repository.js";
import { JobError } from "./process.js";

export interface JobContext {
  jobId: string;
  workDir: string;
  signal: AbortSignal;
  report(values: {
    progress?: number;
    phase?: string;
    eta?: number;
    speed?: string;
    note?: string;
  }): void;
  growReservation(bytes: number): Promise<void>;
  registerOutput(
    path: string,
    meta: Omit<FileInput, "originJobId">,
  ): Promise<string>;
  enqueue<P>(
    kind: JobKind,
    params: P,
    options?: { title?: string; inputFileIds?: string[]; files?: { from: string; to: string }[] },
  ): Promise<string>;
}
type EstimateContext = Pick<JobContext, "jobId" | "workDir" | "signal">;
export interface JobHandler<P = unknown> {
  kind: JobKind;
  resumable: boolean;
  waitForStorage?: boolean;
  estimateReservation(params: P, context: EstimateContext): Promise<number>;
  run(params: P, context: JobContext): Promise<{ outputs: string[]; commit?: () => void; afterPublish?: () => Promise<void> }>;
}

const priority: JobKind[] = [
  "preview",
  "transfer",
  "extract",
  "analyse",
  "burn",
];
type Execution = {
  controller: AbortController;
  kind: JobKind;
  done: Promise<void>;
};
export class JobScheduler {
  private readonly handlers = new Map<JobKind, JobHandler>();
  private readonly variants = new Map<string, JobHandler>();
  private readonly executions = new Map<string, Execution>();
  private readonly pumping = new Map<JobKind, Promise<void>>();
  private readonly dirty = new Set<JobKind>();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private running = false;
  private maintenance?: Promise<void>;
  private nextPrune = 0;
  private readonly detach: (() => unknown)[];

  constructor(
    readonly jobs: JobRepository,
    private readonly storage: Storage,
    private readonly limits: Record<JobKind, number>,
    private readonly onError: (error: unknown) => void = console.error,
    private readonly canStart: (kind: JobKind) => boolean = () => true,
  ) {
    this.detach = [
      storage.registerFileUse((id, exceptJobId) => jobs.usingFile(id, exceptJobId)),
      storage.registerActiveJob(
        (id) => this.executions.has(id) || this.keepWorkspace(jobs.get(id)),
      ),
    ];
  }

  register<P>(handler: JobHandler<P>) {
    if (this.running || this.handlers.has(handler.kind))
      throw new Error("Cannot register job handler");
    this.handlers.set(handler.kind, handler);
  }

  registerVariant<P>(variant: string, handler: JobHandler<P>) {
    if (this.running || this.variants.has(variant))
      throw new Error("Cannot register job handler");
    this.variants.set(variant, handler);
  }

  private handler(job: Job) {
    const variant = (job.params as { variant?: string } | null)?.variant;
    return (variant && this.variants.get(variant)) || this.handlers.get(job.kind);
  }

  private workDir(id: string) {
    return join(this.storage.jobsPath, id);
  }

  private keepWorkspace(job: Job | undefined) {
    if (!job) return false;
    if (job.state === "running") return true;
    return Boolean(
      this.handler(job)?.resumable &&
      (job.state === "queued" ||
        job.state === "waiting" ||
        (job.state === "failed" && job.finishedAt! > this.jobs.now() - day)),
    );
  }

  recover() {
    this.jobs.db
      .transaction(() => {
        for (const job of this.jobs.list("active"))
          if (job.state === "running" && !this.jobs.db.prepare("SELECT 1 FROM uploads WHERE id = ?").get(job.id))
            this.jobs.transition(job.id, "queued");
        this.storage.releaseJobReservations();
      })
      .immediate();
  }

  async sweep() {
    await this.storage.sweepJobWorkspaces();
    const now = this.jobs.now();
    if (now >= this.nextPrune) {
      if (this.jobs.clearHistory(now - 30 * day))
        this.storage.events.emit("change", "job.updated");
      this.nextPrune = now + day;
    }
  }

  start() {
    this.running = true;
    this.storage.events.on("change", this.onStorage);
    this.timer = setInterval(() => {
      this.wake();
      this.maintenance ??= this.sweep()
        .catch(this.onError)
        .finally(() => {
          this.maintenance = undefined;
        });
    }, 5000).unref();
    this.wake();
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    this.storage.events.off("change", this.onStorage);
    for (const { controller } of this.executions.values()) controller.abort();
    await Promise.allSettled([
      ...this.pumping.values(),
      ...Array.from(this.executions.values(), ({ done }) => done),
      this.maintenance,
    ]);
    for (const detach of this.detach) detach();
  }

  private readonly onStorage = (event: string) => {
    if (event === "storage.changed") this.wake();
  };

  wake() {
    if (!this.running || this.closed) return;
    for (const kind of priority) {
      if (!this.handlers.has(kind) && ![...this.variants.values()].some((handler) => handler.kind === kind)) continue;
      this.dirty.add(kind);
      if (this.pumping.has(kind)) continue;
      const pump = Promise.resolve()
        .then(async () => {
          while (!this.closed && this.dirty.delete(kind))
            await this.fill(kind);
        })
        .catch(this.onError)
        .finally(() => {
          this.pumping.delete(kind);
          if (this.dirty.has(kind)) this.wake();
        });
      this.pumping.set(kind, pump);
    }
  }

  private async fill(kind: JobKind) {
    while (
      !this.closed &&
      this.canStart(kind) &&
      [...this.executions.values()].filter((run) => run.kind === kind).length <
        this.limits[kind]
    ) {
      const candidates = [...this.variants]
        .filter(([, handler]) => handler.kind === kind)
        .map(([variant]) => this.jobs.next(kind, variant));
      if (this.handlers.has(kind)) candidates.push(this.jobs.next(kind, undefined, this.variants.size === 0));
      const job = candidates.filter((item): item is Job => Boolean(item))
        .sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!job || this.executions.has(job.id)) return;
      const handler = this.handler(job);
      if (!handler) return;
      const controller = new AbortController();
      let started!: (result: boolean) => void;
      const admitted = new Promise<boolean>((resolve) => {
        started = resolve;
      });
      const done = Promise.resolve()
        .then(() => this.execute(job, handler, controller.signal, started))
        .catch(this.onError)
        .finally(() => {
          started(false);
          this.executions.delete(job.id);
          // A denied reservation has its own next wake-up (storage change or safety tick).
          if (this.jobs.get(job.id)?.state !== "waiting") this.wake();
        });
      this.executions.set(job.id, { controller, kind, done });
      if (!(await admitted)) return;
    }
  }

  private async removeWorkspace(id: string) {
    const path = this.workDir(id);
    if (!existsSync(path)) return;
    await rm(path, { recursive: true, force: true });
    this.storage.workspaceChanged();
  }

  private async execute(
    job: Job,
    handler: JobHandler,
    signal: AbortSignal,
    started: (result: boolean) => void,
  ) {
    const { id } = job;
    const workDir = this.workDir(id);
    const base = { jobId: id, workDir, signal };
    let reservation: string | undefined;
    let lastProgressEvent = -Infinity;
    let progressEvent: ReturnType<typeof setTimeout> | undefined;
    const outputs = new Map<
      string,
      { id: string; path: string; input: FileInput }
    >();
    const followUps: { id: string; input: JobInput; files: { from: string; to: string }[] }[] = [];
    const moved: { from: string; to: string }[] = [];
    let terminal: Job | undefined;
    try {
      const estimate = await handler.estimateReservation(job.params, base);
      signal.throwIfAborted();
      try {
        reservation = this.storage.reserve(estimate, id, handler.resumable);
      } catch (error) {
        if (!(error instanceof InsufficientStorage)) throw error;
        if (handler.waitForStorage === false) throw new JobError(error.message, error.message);
        if (job.state !== "waiting")
          this.jobs.transition(id, "waiting", { waitReason: error.message });
        else if (job.waitReason !== error.message)
          this.jobs.updateWaitReason(id, error.message);
        if (job.waitReason !== error.message)
          this.storage.events.emit("change", "job.updated", id);
        return;
      }
      this.jobs.transition(id, "running");
      const emitProgress = () => {
        const remaining = 1000 - (performance.now() - lastProgressEvent);
        if (remaining > 0) {
          progressEvent = setTimeout(
            emitProgress,
            Math.ceil(remaining),
          ).unref();
          return;
        }
        progressEvent = undefined;
        this.storage.events.emit("change", "job.updated", id);
        lastProgressEvent = performance.now();
      };
      emitProgress();
      await mkdir(workDir, { recursive: true });
      signal.throwIfAborted();
      const root = await realpath(workDir);
      const reservationId = reservation;
      started(true);
      const result = await handler.run(job.params, {
        ...base,
        report: (values) => {
          if (signal.aborted || this.jobs.get(id)?.state !== "running") return;
          this.jobs.report(id, values);
          if (!progressEvent) emitProgress();
        },
        growReservation: async (bytes) => {
          signal.throwIfAborted();
          this.storage.grow(reservationId, bytes);
        },
        registerOutput: async (path, meta) => {
          signal.throwIfAborted();
          const source = await realpath(resolve(workDir, path));
          const local = relative(root, source);
          if (
            !local ||
            isAbsolute(local) ||
            local === ".." ||
            local.startsWith(".." + sep) ||
            !(await stat(source)).isFile() ||
            [...outputs.values()].some((output) => output.path === source)
          )
            throw new Error(
              "Output must be a distinct file inside the job workspace",
            );
          const fileId = randomUUID();
          outputs.set(fileId, {
            id: fileId,
            path: source,
            input: { ...meta, originJobId: id },
          });
          return fileId;
        },
        enqueue: async (kind, params, options) => {
          signal.throwIfAborted();
          const nextId = randomUUID();
          followUps.push({
            id: nextId,
            files: options?.files ?? [],
            input: {
              kind,
              title: options?.title ?? job.title,
              params,
              inputFileIds: options?.inputFileIds,
            },
          });
          return nextId;
        },
      });
      clearTimeout(progressEvent);
      if (
        new Set(result.outputs).size !== result.outputs.length ||
        result.outputs.some((id) => !outputs.has(id))
      )
        throw new Error("Handler returned invalid outputs");
      await this.storage.publishJobOutputs(
        result.outputs.map((id) => outputs.get(id)!),
        reservationId,
        signal,
        () => {
          for (const next of followUps) {
            for (const file of next.files) {
              const from = resolve(workDir, file.from);
              const directory = this.workDir(next.id);
              const to = resolve(directory, file.to);
              if (!from.startsWith(workDir + sep) || !to.startsWith(directory + sep) || existsSync(to))
                throw new Error("Invalid follow-up workspace file");
              mkdirSync(resolve(to, ".."), { recursive: true });
              renameSync(from, to);
              moved.push({ from, to });
            }
            this.jobs.create(next.input, undefined, next.id);
          }
          result.commit?.();
          this.jobs.transition(id, "completed", { outputs: result.outputs });
        },
      );
      terminal = this.jobs.get(id);
      await result.afterPublish?.().catch(this.onError);
      for (const next of followUps)
        this.storage.events.emit("change", "job.created", next.id);
    } catch (error) {
      for (const { from, to } of moved.reverse()) renameSync(to, from);
      if (signal.aborted && this.closed) {
        if (!handler.resumable) await this.removeWorkspace(id);
        if (this.jobs.get(id)?.state === "running")
          this.jobs.transition(id, "queued");
      } else {
        const { summary, detail } = JobError.from(error);
        terminal = signal.aborted
          ? this.jobs.transition(id, "cancelled")
          : this.jobs.transition(id, "failed", { summary, detail });
      }
    } finally {
      clearTimeout(progressEvent);
      try {
        if (terminal && (terminal.state !== "failed" || !handler.resumable))
          await this.removeWorkspace(id);
      } finally {
        if (reservation) this.storage.release(reservation);
        if (terminal) this.storage.events.emit("change", "job.finished", id);
      }
    }
  }

  enqueue<P>(input: JobInput<P>) {
    const job = this.jobs.create(input);
    this.storage.events.emit("change", "job.created", job.id);
    this.wake();
    return job;
  }

  enqueueMany<P>(inputs: JobInput<P>[]) {
    const jobs = this.jobs.db.transaction(() => inputs.map((input) => this.jobs.create(input))).immediate();
    for (const job of jobs) this.storage.events.emit("change", "job.created", job.id);
    this.wake();
    return jobs;
  }

  async cancel(id: string) {
    const job = this.jobs.get(id);
    if (!job || job.finishedAt !== null) return false;
    const execution = this.executions.get(id);
    if (execution) {
      execution.controller.abort();
      await execution.done;
      if (this.jobs.get(id)?.finishedAt !== null)
        return this.jobs.get(id)?.state === "cancelled";
    }
    this.jobs.transition(id, "cancelled");
    await this.removeWorkspace(id);
    this.storage.events.emit("change", "job.finished", id);
    this.wake();
    return true;
  }

  retry(id: string) {
    const job = this.jobs.get(id);
    if (!job || (job.params as { variant?: string } | null)?.variant === "upload-pending" || (job.state !== "failed" && job.state !== "cancelled")) return;
    const nextId = randomUUID();
    const from = this.workDir(id);
    const to = this.workDir(nextId);
    const reuse =
      job.state === "failed" && this.keepWorkspace(job) && existsSync(from);
    if (reuse) renameSync(from, to);
    try {
      const next = this.jobs.create(job, job, nextId);
      this.storage.events.emit("change", "job.created", next.id);
      this.wake();
      return next;
    } catch (error) {
      if (reuse) renameSync(to, from);
      throw error;
    }
  }

  clearHistory() {
    const count = this.jobs.clearHistory();
    this.storage.events.emit("change", "job.updated");
    return count;
  }
}
