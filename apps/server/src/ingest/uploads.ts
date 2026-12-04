import { createWriteStream, mkdirSync, renameSync, existsSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { FileStore } from "@tus/file-store";
import { ERRORS, EVENTS, Server } from "@tus/server";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { formatBytes } from "@burner/shared";
import { day } from "../jobs/repository.js";
import type { JobScheduler } from "../jobs/scheduler.js";
import { InsufficientStorage, type Storage } from "../storage/service.js";
import { classifyDownload, safeName, sniff, subtitleUploadMessage } from "./classify.js";

type UploadRow = { id: string; reservation_id: string; size: number; offset: number; activity: number };
const uploadPath = "/api/uploads";
const expiredMessage = "Upload was not completed within 24 hours";

export async function registerUploads(app: FastifyInstance, scheduler: JobScheduler, storage: Storage) {
  const { jobs } = scheduler;
  const { db, now } = jobs;
  await mkdir(storage.uploadsPath, { recursive: true });
  const active = new Map<string, number>();
  const row = db.prepare("SELECT * FROM uploads WHERE id = ?");
  const upload = (id: string) => row.get(id) as UploadRow | undefined;
  const update = db.prepare("UPDATE uploads SET activity = ?, offset = ? WHERE id = ?");
  const remove = db.prepare("DELETE FROM uploads WHERE id = ?");
  const pending = db.prepare("SELECT * FROM uploads");
  // @ts-expect-error The base class creates the directory again, asynchronously and unawaited; it already exists.
  class UploadStore extends FileStore {
    checkOrCreateDirectory() {}
    override async write(stream: Readable, id: string, offset: number) {
      const sink = createWriteStream(join(storage.uploadsPath, id), {
        flags: "r+",
        start: offset,
        highWaterMark: 4 * 1024 ** 2,
      });
      try {
        await pipeline(stream, sink);
      } catch {
        throw ERRORS.FILE_WRITE_ERROR;
      }
      const completed = offset + sink.bytesWritten;
      const entry = upload(id);
      if (entry) progress(entry, completed);
      return completed;
    }
  }
  const fileStore = new UploadStore({ directory: storage.uploadsPath });
  fileStore.extensions = ["creation", "termination"];
  const filePath = (id: string) => join(storage.uploadsPath, id);
  const target = (id: string) => join(storage.jobsPath, id, "upload");

  scheduler.registerVariant<{ variant: "upload"; size: number }>("upload", {
    kind: "transfer", resumable: true,
    async estimateReservation({ size }) { return size; },
    async run(_, ctx) {
      return { outputs: await classifyDownload(ctx, target(ctx.jobId), jobs.get(ctx.jobId)!.title) };
    },
  });

  async function cleanup(entry: UploadRow, failure?: string) {
    await rm(filePath(entry.id), { force: true });
    await fileStore.configstore.delete(entry.id);
    db.transaction(() => {
      if (failure && jobs.get(entry.id)?.state === "running")
        jobs.transition(entry.id, "failed", { summary: failure });
      remove.run(entry.id);
      storage.release(entry.reservation_id);
    })();
    storage.events.emit("change", "job.finished", entry.id);
  }

  async function finish(entry: UploadRow) {
    const job = jobs.get(entry.id);
    if (!job || job.state !== "running") return;
    const destination = target(entry.id);
    const source = existsSync(destination) ? destination : filePath(entry.id);
    if ((await sniff(source, job.title)) === "subtitle") {
      await cleanup(entry, subtitleUploadMessage);
      return false;
    }
    const moved = source !== destination;
    if (moved) {
      mkdirSync(join(storage.jobsPath, entry.id), { recursive: true });
      renameSync(source, destination);
    }
    try {
      db.transaction(() => {
        jobs.transition(entry.id, "queued");
        db.prepare("UPDATE jobs SET params_json = ?, note = NULL WHERE id = ?")
          .run(JSON.stringify({ variant: "upload", size: entry.size }), entry.id);
        remove.run(entry.id);
        storage.release(entry.reservation_id);
      })();
    } catch (error) {
      if (moved) renameSync(destination, source);
      throw error;
    }
    await fileStore.configstore.delete(entry.id);
    storage.events.emit("change", "job.updated", entry.id);
    return true;
  }

  function progress(entry: UploadRow, offset: number) {
    const time = now();
    const speed = offset > entry.offset
      ? (offset - entry.offset) / Math.max(0.001, (time - entry.activity) / 1000)
      : 0;
    update.run(time, offset, entry.id);
    jobs.report(entry.id, {
      phase: `${formatBytes(offset)} of ${formatBytes(entry.size)}`,
      progress: entry.size ? offset / entry.size * 100 : 100,
      ...(speed ? { speed: formatBytes(speed) + "/s", eta: (entry.size - offset) / speed } : {}),
    });
    storage.events.emit("change", "job.updated", entry.id);
  }

  async function sweep(recovering = false) {
    for (const entry of pending.all() as UploadRow[]) {
      if (active.has(entry.id)) continue;
      if (jobs.get(entry.id)?.state !== "running") await cleanup(entry);
      else if (recovering && existsSync(target(entry.id))) await finish(entry);
      else if (recovering && existsSync(filePath(entry.id)) && (await stat(filePath(entry.id))).size === entry.size)
        await finish(entry);
      else if (entry.activity <= now() - day) await cleanup(entry, expiredMessage);
    }
  }

  const server = new Server({
    path: uploadPath,
    datastore: fileStore,
    relativeLocation: true,
    namingFunction: () => randomUUID(),
    async onUploadCreate(_, file) {
      const size = file.size;
      if (size === undefined || !Number.isSafeInteger(size) || size < 0)
        throw { status_code: 400, body: "Upload-Length is required" };
      const name = safeName(file.metadata?.filename || "upload");
      try {
        db.transaction(() => {
          jobs.create({ kind: "transfer", title: name, params: { variant: "upload-pending" } }, undefined, file.id);
          const reservation = storage.reserve(size, file.id);
          db.prepare("INSERT INTO uploads (id, reservation_id, size, activity) VALUES (?, ?, ?, ?)")
            .run(file.id, reservation, size, now());
          jobs.transition(file.id, "running");
          jobs.report(file.id, { phase: `0 B of ${formatBytes(size)}` });
        })();
      } catch (error) {
        if (error instanceof InsufficientStorage) throw { status_code: 413, body: error.message };
        throw error;
      }
      storage.events.emit("change", "job.created", file.id);
      return {};
    },
    async onUploadFinish(_, file) {
      const entry = upload(file.id);
      if (entry && await finish(entry) === false)
        return { status_code: 422, body: subtitleUploadMessage };
      return {};
    },
  });

  server.on(EVENTS.POST_TERMINATE, (_req, _res, id) => {
    const entry = upload(id);
    if (!entry) return;
    jobs.transition(id, "cancelled");
    remove.run(id);
    storage.release(entry.reservation_id);
    storage.events.emit("change", "job.finished", id);
  });

  async function handle(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id?: string };
    const entry = id && upload(id);
    if (entry && jobs.get(entry.id)?.state !== "running")
      return reply.code(404).send();
    if (entry) {
      active.set(entry.id, (active.get(entry.id) ?? 0) + 1);
      db.prepare("UPDATE uploads SET activity = ? WHERE id = ?").run(now(), entry.id);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        const count = active.get(entry.id)! - 1;
        if (count) active.set(entry.id, count);
        else active.delete(entry.id);
      };
      reply.raw.once("finish", release);
      reply.raw.once("close", release);
    }
    reply.hijack();
    await server.handle(request.raw, reply.raw);
  }
  app.route({
    method: ["POST", "OPTIONS"], url: uploadPath,
    onRequest: handle, handler: (_, reply) => reply.code(405).send(),
  });
  app.route({
    method: ["HEAD", "PATCH", "DELETE"], url: uploadPath + "/:id",
    onRequest: handle, handler: (_, reply) => reply.code(405).send(),
  });
  await sweep(true);
  let sweeping: Promise<void> | undefined;
  const timer = setInterval(() => {
    sweeping ??= sweep()
      .catch((error) => app.log.error(error, "Upload retention sweep failed"))
      .finally(() => { sweeping = undefined; });
  }, 60_000).unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await sweeping;
  });
}
