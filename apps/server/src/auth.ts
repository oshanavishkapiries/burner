import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type Database from "better-sqlite3";
import { loginSchema } from "@burner/shared";
import type { Config } from "./config.js";

const cookie = "burner_session";
const windowMs = 15 * 60_000;
const digest = (value: string) => createHash("sha256").update(value).digest();
const hash = (value: string) => digest(value).toString("hex");

export function registerAuth(
  app: FastifyInstance,
  db: Database.Database,
  config: Config,
  now: () => number,
) {
  const fingerprint = hash(config.BURNER_EMAIL + "\0" + config.BURNER_PASSCODE);
  const passcode = digest(config.BURNER_PASSCODE);
  const session = db.prepare(
    "SELECT 1 FROM sessions WHERE id_hash = ? AND cred_fingerprint = ? AND expires_at > ?",
  );
  const remove = db.prepare("DELETE FROM sessions WHERE id_hash = ?");
  const getFailure = db.prepare("SELECT * FROM login_failures WHERE ip = ?");
  const removeFailure = db.prepare("DELETE FROM login_failures WHERE ip = ?");
  const saveFailure = db.prepare(
    "INSERT OR REPLACE INTO login_failures VALUES (?, ?, ?, ?)",
  );
  const recent: number[] = [];
  let globalUntil = 0;
  db.prepare(
    "DELETE FROM sessions WHERE cred_fingerprint != ? OR expires_at <= ?",
  ).run(fingerprint, now());

  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0];
    const read = request.method === "GET" || request.method === "HEAD";
    if (
      (request.method === "POST" && path === "/api/auth/login") ||
      (read &&
        (path === "/api/health" ||
          path.startsWith("/assets/") ||
          /^\/d\/[^/]+\/.+/.test(path)))
    )
      return;
    if (
      request.is404 &&
      read &&
      !/^\/(?:api|d)(?:\/|$)/.test(path) &&
      request.headers.accept?.includes("text/html")
    )
      return;
    const token = request.cookies[cookie];
    if (!token || !session.get(hash(token), fingerprint, now()))
      return reply.code(401).send({ message: "Sign in required" });
  });

  app.post("/api/auth/login", async (request, reply) => {
    const time = now();
    const failure = getFailure.get(request.ip) as
      { count: number; first_at: number; locked_until: number } | undefined;
    const until = Math.max(globalUntil, failure?.locked_until ?? 0);
    if (until > time) {
      const retryAfter = Math.ceil((until - time) / 1000);
      return reply
        .header("Retry-After", retryAfter)
        .code(429)
        .send({ message: "Too many attempts", retryAfter });
    }

    const input = loginSchema.safeParse(request.body);
    const passcodeMatches = timingSafeEqual(
      passcode,
      digest(input.data?.passcode ?? ""),
    );
    if (
      !input.success ||
      !passcodeMatches ||
      input.data.email.trim().toLowerCase() !== config.BURNER_EMAIL
    ) {
      const active = failure && failure.locked_until === 0;
      const count = active ? failure.count + 1 : 1;
      saveFailure.run(
        request.ip,
        count,
        active ? failure.first_at : time,
        count >= 5 ? time + windowMs : 0,
      );
      while (recent.length && recent[0] <= time - windowMs) recent.shift();
      recent.push(time);
      if (recent.length >= 20) globalUntil = time + windowMs;
      return reply.code(401).send({ message: "Incorrect e-mail or passcode" });
    }

    removeFailure.run(request.ip);
    const token = randomBytes(32).toString("base64url");
    const maxAge = config.SESSION_DAYS * 86_400;
    db.transaction(() => {
      db.prepare(
        "DELETE FROM sessions WHERE expires_at <= ? OR id_hash = ?",
      ).run(time, hash(request.cookies[cookie] ?? ""));
      db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?)").run(
        hash(token),
        fingerprint,
        time,
        time + maxAge * 1000,
        time,
      );
    })();
    return reply
      .setCookie(cookie, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: request.protocol === "https",
        maxAge,
        path: "/",
      })
      .code(204)
      .send();
  });

  app.get("/api/auth/session", async (_, reply) => reply.code(204).send());
  app.post("/api/auth/logout", async (request, reply) => {
    remove.run(hash(request.cookies[cookie] ?? ""));
    return reply.clearCookie(cookie, { path: "/" }).code(204).send();
  });
}
