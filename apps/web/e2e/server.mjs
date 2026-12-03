import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
);
await app.listen({ host: "127.0.0.1", port: 18435 });
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void app.close();
  });
