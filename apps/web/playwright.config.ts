import { defineConfig } from "@playwright/test";

const external = process.env.BARNER_E2E_URL;
const baseURL = external ?? "http://127.0.0.1:18435";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  use: {
    baseURL,
    browserName: "chromium",
    colorScheme: "light",
    viewport: { width: 1280, height: 800 },
    launchOptions: { executablePath: process.env.BARNER_CHROMIUM },
  },
  webServer: external
    ? undefined
    : {
        command: "node e2e/server.mjs",
        gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
        url: baseURL + "/api/health",
      },
});
