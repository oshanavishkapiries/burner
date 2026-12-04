import Fastify, { LogController, type FastifyRequest } from "fastify";
import cookies from "@fastify/cookie";
import staticFiles from "@fastify/static";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import type { Health } from "@burner/shared";
import { subtitleFonts } from "./health.js";
import { registerAuth } from "./auth.js";
import { Storage } from "./storage/service.js";
import { registerDownloads } from "./storage/download.js";
import { registerStorageRoutes } from "./storage/routes.js";
import { registerJobRoutes } from "./jobs/routes.js";
import { JobRepository } from "./jobs/repository.js";
import { JobScheduler } from "./jobs/scheduler.js";
import { registerArchive } from "./ingest/archive.js";
import { Aria2 } from "./ingest/aria2.js";
import { registerLink } from "./ingest/link.js";
import { registerTorrent } from "./ingest/torrent.js";
import { registerUploads } from "./ingest/uploads.js";
import { registerAnalysis, registerVideoRoutes } from "./media/routes.js";
import { registerSubtitleRoutes } from "./subtitles/routes.js";
import { registerEncoding } from "./encode/routes.js";
import { deriveTuning, detectResources, readDisk } from "./system/resources.js";
import { SystemBenchmark } from "./system/benchmark.js";
import type { Config } from "./config.js";

class RequestLogging extends LogController {
  override isLogDisabled(request: FastifyRequest) {
    return request.url.startsWith("/d/") || super.isLogDisabled(request);
  }
}

export async function createApp(
  config: Config,
  db: Database.Database,
  health: Health,
  now = Date.now,
  storage = new Storage(
    db,
    "/data",
    config.STORAGE_LIMIT,
    config.RETENTION_DAYS,
    { now },
  ),
  configureJobs?: (scheduler: JobScheduler) => void,
  options: { benchmark?: boolean } = {},
) {
  const app = Fastify({
    logController: new RequestLogging(),
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        "req.headers.cookie",
        "req.headers.authorization",
        'res.headers["set-cookie"]',
      ],
    },
  });
  await app.register(cookies);
  registerAuth(app, db, config, now);
  const tuning = deriveTuning(detectResources(), config);
  const benchmark = new SystemBenchmark(db, tuning);
  const jobs = new JobScheduler(
    new JobRepository(db, now),
    storage,
    {
      burn: tuning.burnConcurrency,
      transfer: config.MAX_CONCURRENT_TRANSFERS,
      extract: 1,
      analyse: 2,
      preview: 1,
    },
    (error) => app.log.error(error, "Job scheduler failed"),
    (kind) => kind !== "burn" || benchmark.status !== "measuring",
  );
  configureJobs?.(jobs);
  registerArchive(jobs);
  const aria2 = new Aria2(storage.jobsPath);
  registerLink(app, jobs, aria2, config.ALLOW_PRIVATE_LINKS);
  registerTorrent(app, jobs, aria2, storage);
  await registerUploads(app, jobs, storage);
  jobs.recover();
  await storage.startup();
  registerAnalysis(jobs, storage);
  await jobs.sweep();
  const describeFile = registerStorageRoutes(app, storage, config.PUBLIC_URL);
  registerJobRoutes(app, jobs, storage, describeFile);
  registerVideoRoutes(app, jobs, storage, describeFile);
  await registerSubtitleRoutes(app, db, storage);
  registerEncoding(
    app,
    jobs,
    storage,
    describeFile,
    config,
    tuning,
    benchmark,
    health,
  );
  const temp = dirname(storage.jobsPath);
  if (options.benchmark) {
    void benchmark
      .start(temp, (error) => app.log.error(error, "Server benchmark failed"))
      ?.then(() => jobs.wake());
  }
  jobs.start();
  registerDownloads(app, storage, now);
  let sweeping: Promise<void> | undefined;
  const sweep = setInterval(() => {
    sweeping ??= storage
      .sweep()
      .catch((error) => app.log.error(error, "Storage retention sweep failed"))
      .finally(() => {
        sweeping = undefined;
      });
  }, 3_600_000).unref();
  app.get("/api/health", async () => health);
  app.get("/api/fonts", async () => ({
    families: await subtitleFonts(storage.fontsPath),
  }));
  app.get("/api/system", async () => {
    const { BURNER_PASSCODE, ...visible } = config;
    void BURNER_PASSCODE;
    return {
      ...visible,
      PUBLIC_URL: visible.PUBLIC_URL ?? null,
      tuning,
      benchmark: benchmark.snapshot(),
      storage: { ...readDisk(dirname(temp)), ...storage.usage() },
      health,
    };
  });
  const root = fileURLToPath(new URL("../../web/dist/", import.meta.url));
  if (existsSync(root)) {
    await app.register(staticFiles, { root, prefix: "/assets/", serve: false });
    await app.register(staticFiles, {
      root: fileURLToPath(new URL("../../web/dist/assets/", import.meta.url)),
      prefix: "/assets/",
      decorateReply: false,
      index: false,
    });
    app.setNotFoundHandler((request, reply) => {
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        request.headers.accept?.includes("text/html") &&
        !/^\/(?:api|d|assets)(?:\/|\?|$)/.test(request.url)
      ) {
        return reply.header("Cache-Control", "no-store").sendFile("index.html");
      }
      return reply.code(404).send({ message: "Not found" });
    });
  }
  app.addHook("onClose", async () => {
    clearInterval(sweep);
    await jobs.close();
    await benchmark.close();
    await aria2.close();
    await sweeping;
    db.close();
  });
  return app;
}
