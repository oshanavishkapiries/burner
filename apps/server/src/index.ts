import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { checkHealth } from "./health.js";
import { createApp } from "./app.js";

try {
  const config = loadConfig(process.env);
  process.env.TZ = config.TZ;
  const data = "/data";
  for (const directory of ["db", "files", "tmp", "fonts"])
    mkdirSync(join(data, directory), { recursive: true });
  const health = await checkHealth(join(data, "tmp"));
  const app = await createApp(
    config,
    openDatabase(join(data, "db/barner.sqlite")),
    health,
    undefined,
    undefined,
    undefined,
    { benchmark: true },
  );
  await app.listen({ host: "0.0.0.0", port: config.PORT });
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      void app.close();
    });
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Barner failed to start",
  );
  process.exitCode = 1;
}
