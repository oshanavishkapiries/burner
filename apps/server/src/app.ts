import Fastify from "fastify";
import cookies from "@fastify/cookie";
import staticFiles from "@fastify/static";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import type { Health } from "@barner/shared";
import { subtitleFonts } from "./health.js";
import { registerAuth } from "./auth.js";
import type { Config } from "./config.js";

export async function createApp(
  config: Config,
  db: Database.Database,
  health: Health,
  now = Date.now,
) {
  const app = Fastify({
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
  app.get("/api/health", async () => health);
  app.get("/api/fonts", async () => ({ families: await subtitleFonts() }));
  app.addHook("onRequest", async (request, reply) => {
    if (
      !health.sinhalaShaping &&
      request.method === "POST" &&
      /^\/api\/videos\/[^/]+\/(?:burns|preview)(?:\?|$)/.test(request.url)
    ) {
      return reply
        .code(503)
        .send({
          message:
            "Sinhala shaping is unavailable. Burn and preview require a working media toolchain.",
        });
    }
  });
  app.get("/api/system", async () => {
    const { BARNER_PASSCODE, ...visible } = config;
    void BARNER_PASSCODE;
    return { ...visible, PUBLIC_URL: visible.PUBLIC_URL ?? null };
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
    db.close();
  });
  return app;
}
