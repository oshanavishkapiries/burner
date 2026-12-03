import { createApp } from "../../server/dist/app.js";
import { loadConfig } from "../../server/dist/config.js";
import { openDatabase } from "../../server/dist/db.js";

const config = loadConfig({
  BARNER_EMAIL: "owner@example.test",
  BARNER_PASSCODE: "fixture-passcode",
  STORAGE_LIMIT: "10GB",
  LOG_LEVEL: "silent",
});
const app = await createApp(config, openDatabase(":memory:"), {
  status: "ok",
  sinhalaShaping: true,
  tools: {},
});
await app.listen({ host: "127.0.0.1", port: 18435 });
