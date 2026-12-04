import { defineConfig } from "@playwright/test";

const external = process.env.BURNER_E2E_URL;
const baseURL = external ?? "http://127.0.0.1:18435";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  projects: [
    { name: "app", testIgnore: "**/login-lockout.spec.ts" },
    {
      name: "lockout",
      testMatch: "**/login-lockout.spec.ts",
      dependencies: ["app"],
    },
  ],
  use: {
    baseURL,
    browserName: "chromium",
    colorScheme: "light",
    viewport: { width: 1280, height: 800 },
    launchOptions: { executablePath: process.env.BURNER_CHROMIUM },
  },
  webServer: external
    ? undefined
    : {
        command: "node e2e/server.mjs",
        gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
        url: baseURL + "/api/health",
      },
});
