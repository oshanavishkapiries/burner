import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { JobError } from "../../server/dist/jobs/process.js";
import { Readable } from "node:stream";
import { createApp } from "../../server/dist/app.js";
import { loadConfig } from "../../server/dist/config.js";
import { openDatabase } from "../../server/dist/db.js";
import { Storage } from "../../server/dist/storage/service.js";

const config = loadConfig({
  BARNER_EMAIL: "owner@example.test",
  BARNER_PASSCODE: "fixture-passcode",
  STORAGE_LIMIT: "10GB",
  LOG_LEVEL: "silent",
});
const root = mkdtempSync(join(tmpdir(), "barner-e2e-"));
process.on("exit", () => rmSync(root, { force: true, recursive: true }));
const fontConfig = join(root, "fonts.conf");
const fonts = fileURLToPath(new URL("../../../fonts/", import.meta.url));
writeFileSync(fontConfig, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${fonts}</dir><cachedir>${root}</cachedir></fontconfig>`);
process.env.FONTCONFIG_FILE = fontConfig;
const db = openDatabase(":memory:");
const GiB = 1024 ** 3;
let seededAt = Date.now() - 5 * 86_400_000;
const storage = new Storage(
  db,
  root,
  config.STORAGE_LIMIT,
  config.RETENTION_DAYS,
  {
    now: () => seededAt,
    statfs: () => ({ bavail: (100 * GiB) / 4096, bsize: 4096 }),
  },
);
const store = (kind, name, mime) =>
  storage.store({ kind, name, mime }, Readable.from(["sample"]), 6);
await store("output", "s01e02.1080p.mp4", "video/mp4");
seededAt = Date.now();
await store("output", "s01e03.720p.mp4", "video/mp4");
await store("video", "සිංහල s01e02.mkv", "video/x-matroska");
await store("subtitle", "Episode 02.srt", "application/x-subrip");
await store("preview", "s01e02.preview.mp4", "video/mp4");
const active = await store("video", "active-source.mkv", "video/x-matroska");
storage.registerFileUse((id) =>
  id === active.id ? "running-burn" : undefined,
);
const large = join(root, "large");
writeFileSync(large, "");
truncateSync(large, 4 * GiB);
await storage.store(
  { name: "archive-output.mp4", kind: "output", mime: "video/mp4" },
  { fromPath: large },
  4 * GiB,
);
const missing = await store("subtitle", "missing.srt", "application/x-subrip");
await storage.adapter(missing.adapter).delete(missing.key);
let jobs;
const app = await createApp(
  config,
  db,
  {
    status: "ok",
    sinhalaShaping: true,
    tools: {},
  },
  Date.now,
  storage,
  (scheduler) => {
    jobs = scheduler;
    for (const kind of ["burn", "transfer", "preview"])
      scheduler.register({
        kind,
        resumable: kind === "transfer",
        async estimateReservation({ behavior }) {
          return behavior === "wait" ? 9 * GiB : 1024;
        },
        async run({ behavior }, ctx) {
          if (behavior === "fail")
            throw new JobError(
              "The video file is damaged or incomplete",
              "ffmpeg -i episode.mkv\nInvalid data found when processing input",
            );
          if (behavior === "complete") {
            await delay(1100, undefined, { signal: ctx.signal });
            await writeFile(join(ctx.workDir, "output"), Buffer.alloc(512));
            return {
              outputs: [
                await ctx.registerOutput("output", {
                  kind: "output",
                  name: "episode-job.720p.mp4",
                  mime: "video/mp4",
                  sourceFileId: active.id,
                }),
              ],
            };
          }
          let tick = 0;
          while (true) {
            ctx.report({
              progress: 28 + (tick % 60),
              phase:
                kind === "burn"
                  ? tick < 5
                    ? "Pass 1 of 2"
                    : "Pass 2 of 2"
                  : "Downloading video",
              eta: 88 - (tick % 60),
              speed: kind === "burn" ? "1.5×" : "24 MB/s",
            });
            tick++;
            await delay(250, undefined, { signal: ctx.signal });
          }
        },
      });
  },
);
app.post("/api/test/jobs", async (request, reply) => {
  const { kind, title, behavior } = request.body;
  return reply.code(201).send(
    jobs.enqueue({
      kind,
      title,
      params: { behavior },
      inputFileIds: [active.id],
    }),
  );
});
app.post("/api/test/videos", async (_request, reply) => {
  const name = "truncated.mp4";
  const bytes = await readFile(new URL("../../../fixtures/generated/" + name, import.meta.url));
  const file = await storage.store({ name, mime: "video/mp4", kind: "video" }, Readable.from([bytes]), bytes.length);
  return reply.code(201).send({ id: file.id });
});
app.post("/api/test/videos/:id/analyse", async (request, reply) => {
  const file = storage.get(request.params.id);
  if (!file) return reply.code(404).send();
  return reply.code(201).send(jobs.enqueue({
    kind: "analyse", title: file.name, params: { fileId: file.id }, inputFileIds: [file.id],
  }));
});
await app.listen({ host: "127.0.0.1", port: 18435 });
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void app.close();
  });
