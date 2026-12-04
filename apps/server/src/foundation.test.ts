import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { envSchema, loadConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { Storage } from "./storage/service.js";
import { createApp } from "./app.js";
import { checkShaping } from "./health.js";

const env = {
  BARNER_EMAIL: "owner@example.test",
  BARNER_PASSCODE: "fixture-passcode",
  STORAGE_LIMIT: "500gb",
  LOG_LEVEL: "silent",
};
const health = { status: "ok" as const, sinhalaShaping: true, tools: {} };
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

describe("configuration", () => {
  it.each([
    [
      { BARNER_PASSCODE: undefined },
      /Configuration error: BARNER_PASSCODE is required/,
    ],
    [{ BARNER_PASSCODE: "short" }, /at least 8 characters/],
    [
      { DEFAULT_PRESET: "4k", SESSION_DAYS: "abc" },
      /SESSION_DAYS.*abc[\s\S]*DEFAULT_PRESET.*4k/,
    ],
    [{ STORAGE_LIMIT: "2GB" }, /at least 10 GB/],
  ])("validates %o", (overrides, message) => {
    expect(() => loadConfig({ ...env, ...overrides })).toThrow(message);
  });
  it.each([
    ["500gb", 536870912000],
    ["10240 MB", 10737418240],
    ["0.5Tb", 549755813888],
  ])("parses %s", (value, bytes) => {
    expect(loadConfig({ ...env, STORAGE_LIMIT: value }).STORAGE_LIMIT).toBe(
      bytes,
    );
  });
  it("documents exactly the supported settings", () => {
    const sample = readFileSync(".env.example", "utf8");
    expect(
      [...sample.matchAll(/^([A-Z_]+)=/gm)].map((match) => match[1]).sort(),
    ).toEqual(Object.keys(envSchema.shape).sort());
  });
});

it("applies migrations once, enables WAL and foreign keys, and reopens existing state", () => {
  const temp = mkdtempSync(join(tmpdir(), "barner-db-"));
  cleanup.push(() => rmSync(temp, { recursive: true, force: true }));
  const path = join(temp, "db.sqlite");
  const first = openDatabase(path);
  expect(first.pragma("journal_mode", { simple: true })).toBe("wal");
  expect(first.pragma("foreign_keys", { simple: true })).toBe(1);
  first.exec("INSERT INTO login_failures VALUES ('test', 1, 0, 0)");
  first.close();
  const second = openDatabase(path);
  cleanup.push(() => {
    second.close();
  });
  expect(second.prepare("SELECT * FROM schema_migrations").all()).toEqual([
    { version: 1 },
    { version: 2 },
    { version: 3 },
    { version: 4 },
    { version: 5 },
    { version: 6 },
    { version: 7 },
    { version: 8 },
    { version: 9 },
  ]);
  expect(second.prepare("SELECT ip FROM login_failures").get()).toEqual({
    ip: "test",
  });
});

async function fixture(path = ":memory:", overrides = {}) {
  let time = Date.now();
  const config = loadConfig({ ...env, ...overrides });
  const db = openDatabase(path);
  const root = mkdtempSync(join(tmpdir(), "barner-foundation-"));
  cleanup.push(() => rmSync(root, { force: true, recursive: true }));
  const now = () => time;
  const app = await createApp(
    config,
    db,
    health,
    now,
    new Storage(db, root, config.STORAGE_LIMIT, config.RETENTION_DAYS, { now }),
  );
  cleanup.push(() => app.close());
  const login = (passcode = env.BARNER_PASSCODE, remoteAddress = "192.0.2.1") =>
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      remoteAddress,
      payload: { email: " OWNER@example.test ", passcode },
    });
  return {
    app,
    login,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

it("sets a persistent session, rejects wrong credentials, and omits the passcode from system data", async () => {
  const { app, login } = await fixture();
  const wrong = await login("wrong");
  expect(wrong.statusCode).toBe(401);
  expect(wrong.json()).toEqual({ message: "Incorrect e-mail or passcode" });
  const result = await login();
  expect(result.statusCode).toBe(204);
  const cookie = result.cookies[0];
  expect(cookie).toMatchObject({
    httpOnly: true,
    sameSite: "Lax",
    maxAge: 2592000,
  });
  const response = await app.inject({
    url: "/api/system",
    cookies: { [cookie.name]: cookie.value },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    STORAGE_LIMIT: 536870912000,
    SESSION_DAYS: 30,
  });
  expect(response.body).not.toContain(env.BARNER_PASSCODE);
  expect(response.json()).not.toHaveProperty("BARNER_PASSCODE");
});

it("protects API routes and invalidates a logged-out cookie", async () => {
  const { app, login } = await fixture();
  for (const url of [
    "/api/system",
    "/api/auth/session",
    "/api/unknown",
    "/private",
  ]) {
    expect((await app.inject(url)).statusCode).toBe(401);
  }
  expect(
    (await app.inject({ method: "POST", url: "/api/auth/logout" })).statusCode,
  ).toBe(401);
  expect((await app.inject("/api/health")).json()).toEqual(health);
  expect((await app.inject("/d/token/movie.mp4")).statusCode).toBe(404);
  const [cookie] = (await login()).cookies;
  const cookies = { [cookie.name]: cookie.value };
  expect(
    (await app.inject({ method: "POST", url: "/api/auth/logout", cookies }))
      .statusCode,
  ).toBe(204);
  expect(
    (await app.inject({ url: "/api/auth/session", cookies })).statusCode,
  ).toBe(401);
});

it("expires sessions and invalidates sessions on credential rotation", async () => {
  const temp = mkdtempSync(join(tmpdir(), "barner-auth-"));
  cleanup.push(() => rmSync(temp, { recursive: true, force: true }));
  const path = join(temp, "db.sqlite");
  const { app, login, advance } = await fixture(path, { SESSION_DAYS: "1" });
  const [cookie] = (await login()).cookies;
  const request = {
    url: "/api/auth/session",
    cookies: { [cookie.name]: cookie.value },
  };
  expect((await app.inject(request)).statusCode).toBe(204);
  const restarted = await fixture(path);
  expect((await restarted.app.inject(request)).statusCode).toBe(204);
  advance(86400000);
  expect((await app.inject(request)).statusCode).toBe(401);
  const rotated = await fixture(path, {
    BARNER_PASSCODE: "rotated-fixture-passcode",
  });
  expect((await rotated.app.inject(request)).statusCode).toBe(401);
  const [current] = (await rotated.login("rotated-fixture-passcode")).cookies;
  rotated.advance(30 * 86400000);
  expect(
    (
      await rotated.app.inject({
        ...request,
        cookies: { [current.name]: current.value },
      })
    ).statusCode,
  ).toBe(401);
});

it("locks an IP after five failures and unlocks after fifteen minutes", async () => {
  const { login, advance } = await fixture();
  for (let i = 0; i < 5; i++)
    expect((await login("wrong")).statusCode).toBe(401);
  const blocked = await login();
  expect(blocked.statusCode).toBe(429);
  expect(blocked.json().retryAfter).toBe(900);
  expect((await login(env.BARNER_PASSCODE, "192.0.2.2")).statusCode).toBe(204);
  advance(900000);
  expect((await login()).statusCode).toBe(204);
});

it("locks all IPs on the twentieth failure inside the rolling window", async () => {
  const { login, advance } = await fixture();
  expect((await login("wrong", "192.0.2.100")).statusCode).toBe(401);
  advance(900000);
  for (let i = 1; i <= 20; i++)
    expect((await login("wrong", `192.0.2.${i}`)).statusCode).toBe(401);
  expect((await login(env.BARNER_PASSCODE, "192.0.2.100")).statusCode).toBe(
    429,
  );
  advance(900000);
  expect((await login()).statusCode).toBe(204);
});

it("reports shaping failure for identical frames and success for different frames", async () => {
  expect(await checkShaping(async () => Buffer.from([1]))).toBe(false);
  expect(
    await checkShaping(async (mode) =>
      Buffer.from([mode === "simple" ? 1 : 2]),
    ),
  ).toBe(true);
});

it("reports degraded health and refuses authenticated burn and preview requests", async () => {
  const broken = {
    ...health,
    status: "degraded" as const,
    sinhalaShaping: false,
  };
  const config = loadConfig(env);
  const db = openDatabase(":memory:");
  const root = mkdtempSync(join(tmpdir(), "barner-foundation-"));
  cleanup.push(() => rmSync(root, { force: true, recursive: true }));
  const app = await createApp(
    config,
    db,
    broken,
    Date.now,
    new Storage(db, root, config.STORAGE_LIMIT, config.RETENTION_DAYS),
  );
  cleanup.push(() => app.close());
  expect((await app.inject("/api/health")).json()).toEqual(broken);
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: env.BARNER_EMAIL, passcode: env.BARNER_PASSCODE },
  });
  const [cookie] = login.cookies;
  for (const operation of ["burns", "preview"]) {
    const response = await app.inject({
      method: "POST",
      url: `/api/videos/example/${operation}`,
      cookies: { [cookie.name]: cookie.value },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().message).toBe("Subtitle rendering is unavailable — see Health");
  }
});
