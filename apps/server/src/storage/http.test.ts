import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vitest";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db.js";
import { FailedLookups } from "./download.js";
import { Storage } from "./service.js";

const curl = promisify(execFile);
const GiB = 1024 ** 3;
const credentials = {
  email: "owner@example.test",
  passcode: "fixture-passcode",
};
const input = {
  name: "සිංහල video.mp4",
  kind: "video" as const,
  mime: "video/mp4",
};
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "barner-http-"));
  const path = join(root, "db", "barner.sqlite");
  cleanup.push(() => rmSync(root, { force: true, recursive: true }));
  let time = Date.UTC(2026, 11, 3);
  const now = () => time;
  async function start(
    overrides: NodeJS.ProcessEnv = {},
    before?: (storage: Storage) => void,
  ) {
    const config = loadConfig({
      BARNER_EMAIL: credentials.email,
      BARNER_PASSCODE: credentials.passcode,
      STORAGE_LIMIT: "500GB",
      LOG_LEVEL: "silent",
      ...overrides,
    });
    const db = openDatabase(path);
    const storage = new Storage(
      db,
      root,
      config.STORAGE_LIMIT,
      config.RETENTION_DAYS,
      {
        now,
        statfs: () => ({ bavail: (100 * GiB) / 4096, bsize: 4096 }),
      },
    );
    before?.(storage);
    const app = await createApp(
      config,
      db,
      { status: "ok", sinhalaShaping: true, tools: {} },
      now,
      storage,
    );
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        ...credentials,
        passcode: config.BARNER_PASSCODE,
      },
    });
    expect(login.statusCode).toBe(204);
    const cookie = (login.headers["set-cookie"] as string).split(";")[0];
    const headers = { cookie, host: "browser.example.test:8080" };
    cleanup.push(async () => {
      if (db.open) await app.close();
    });
    const library = async () =>
      (await app.inject({ url: "/api/files", headers })).json<
        import("@barner/shared").LibraryFile[]
      >();
    return { app, db, storage, headers, library };
  }
  return {
    root,
    path,
    start,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

it("reports authenticated storage usage capped by statfs", async () => {
  const { app, headers } = await fixture().start();
  expect((await app.inject("/api/storage")).statusCode).toBe(401);
  expect((await app.inject({ url: "/api/storage", headers })).json()).toEqual({
    used: 0,
    reserved: 0,
    available: 98 * GiB,
    budget: 98 * GiB,
    limit: 500 * GiB,
  });
});

it("cleans orphan job data at restart and marks externally deleted bytes missing", async () => {
  const context = fixture();
  const first = await context.start();
  const missing = await first.storage.store(input, Readable.from(["lost"]), 4);
  await first.storage.adapter(missing.adapter).delete(missing.key);
  for (const id of ["completed", "active"]) {
    const path = join(context.root, "tmp/jobs", id);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "partial"), "temp");
    first.storage.reserve(10, id);
  }
  await first.app.close();
  const second = await context.start({}, (storage) => {
    storage.registerActiveJob((id) => id === "active");
  });
  expect(existsSync(join(context.root, "tmp/jobs/completed"))).toBe(false);
  expect(existsSync(join(context.root, "tmp/jobs/active/partial"))).toBe(true);
  expect(await second.library()).toMatchObject([
    { id: missing.id, status: "missing", link: null },
  ]);
  expect(second.storage.usage()).toMatchObject({ used: 4, reserved: 6 });
});

it("uses the configured origin and preserves encrypted random links across passcode rotation", async () => {
  const context = fixture();
  const options = { PUBLIC_URL: "https://subs.example.com" };
  const first = await context.start(options);
  await first.storage.store(input, Readable.from(["movie"]), 5);
  const url = (await first.library())[0].link!.url!;
  expect(url).toMatch(/^https:\/\/subs\.example\.com\/d\/[^/]+\//);
  const token = new URL(url).pathname.split("/")[2];
  expect(Buffer.from(token, "base64url").length).toBeGreaterThanOrEqual(32);
  expect(
    first.db.prepare("SELECT token_hash, token_enc FROM download_links").get(),
  ).toMatchObject({
    token_hash: createHash("sha256").update(token).digest("hex"),
    token_enc: expect.any(Buffer),
  });
  await first.app.close();
  expect(readFileSync(context.path).includes(token)).toBe(false);
  const second = await context.start({
    ...options,
    BARNER_PASSCODE: "new-fixture-passcode",
  });
  expect((await second.library())[0].link!.url).toBe(url);
  expect((await second.app.inject(new URL(url).pathname)).body).toBe("movie");
});

it("serves login-free GET, HEAD, ranges, and generic misses using the request origin", async () => {
  const { app, storage, library } = await fixture().start();
  await storage.store(input, Readable.from(["0123456789"]), 10);
  const url = (await library())[0].link!.url!;
  expect(new URL(url).origin).toBe("http://browser.example.test:8080");
  const path = new URL(url).pathname;
  const get = await app.inject(path);
  expect(get.statusCode).toBe(200);
  expect(get.body).toBe("0123456789");
  expect(get.headers).toMatchObject({
    "content-type": "video/mp4",
    "content-length": "10",
    "accept-ranges": "bytes",
    "content-disposition": expect.stringContaining(
      encodeURIComponent(input.name),
    ),
    "last-modified": expect.stringContaining("GMT"),
    etag: expect.stringMatching(/^".+-10"$/),
  });
  const head = await app.inject({ method: "HEAD", url: path });
  expect(head.statusCode).toBe(200);
  expect(head.body).toBe("");
  expect(head.headers["content-length"]).toBe("10");
  for (const [range, content, span] of [
    ["bytes=2-5", "2345", "2-5"],
    ["bytes=7-", "789", "7-9"],
    ["bytes=-2", "89", "8-9"],
  ]) {
    const response = await app.inject({ url: path, headers: { range } });
    expect(response.statusCode).toBe(206);
    expect(response.body).toBe(content);
    expect(response.headers["content-range"]).toBe(`bytes ${span}/10`);
  }
  for (const range of ["bytes=10-", "bytes=3-2", "bytes=1-2,3-4"]) {
    const response = await app.inject({ url: path, headers: { range } });
    expect(response.statusCode).toBe(416);
    expect(response.headers["content-range"]).toBe("bytes */10");
  }
  const unknown = await app.inject("/d/unlisted/cosmetic.mp4");
  expect(unknown.statusCode).toBe(404);
  expect(unknown.body).toBe("");
});

it("updates expiry, regenerates, revokes, and removes links when their file is deleted", async () => {
  const context = fixture();
  const { app, storage, library, headers, db } = await context.start();
  const file = await storage.store(input, Readable.from(["movie"]), 5);
  const first = new URL((await library())[0].link!.url!).pathname;
  const api = "/api/files/" + file.id + "/link";
  const expiry = async (expiresAt: number | null) =>
    app.inject({ method: "PATCH", url: api, headers, payload: { expiresAt } });
  expect((await expiry(Date.UTC(2026, 11, 3) + 1000)).statusCode).toBe(204);
  context.advance(1000);
  expect((await app.inject(first)).statusCode).toBe(404);
  expect((await expiry(null)).statusCode).toBe(204);
  expect((await app.inject(first)).statusCode).toBe(200);
  expect(
    (await app.inject({ method: "POST", url: api + "/regenerate", headers }))
      .statusCode,
  ).toBe(200);
  const second = new URL((await library())[0].link!.url!).pathname;
  expect(second).not.toBe(first);
  expect((await app.inject(first)).statusCode).toBe(404);
  expect((await app.inject(second)).statusCode).toBe(200);
  expect(
    (await app.inject({ method: "DELETE", url: api, headers })).statusCode,
  ).toBe(204);
  expect((await app.inject(second)).statusCode).toBe(404);
  expect((await library())[0].link).toBeNull();
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/api/files/delete",
        headers,
        payload: { ids: [file.id] },
      })
    ).statusCode,
  ).toBe(204);
  expect(
    db.prepare("SELECT count(*) AS count FROM download_links").get(),
  ).toEqual({ count: 0 });
});

it("uses a sliding 10 minute failure window and locks the 31st lookup for 10 minutes per IP", async () => {
  let time = 0;
  const limiter = new FailedLookups(() => time);
  for (let i = 0; i < 10; i++) expect(limiter.check("ip", true)).toBe(0);
  time += 60_000;
  for (let i = 0; i < 20; i++) expect(limiter.check("ip", true)).toBe(0);
  time += 9 * 60_000;
  for (let i = 0; i < 10; i++) expect(limiter.check("ip", true)).toBe(0);
  expect(limiter.check("ip", true)).toBe(600);
  expect(limiter.check("other", true)).toBe(0);
  time += 599_000;
  expect(limiter.check("ip")).toBe(1);
  time += 1000;
  expect(limiter.check("ip", true)).toBe(0);

  const { app } = await fixture().start();
  for (let i = 1; i <= 31; i++) {
    const result = await app.inject("/d/missing" + i + "/filename");
    expect(result.statusCode).toBe(i < 31 ? 404 : 429);
    if (i === 31) expect(result.headers["retry-after"]).toBe("600");
  }
});

it("receives file and storage events on an authenticated live connection after deletion", async () => {
  const { app, storage, headers } = await fixture().start();
  const file = await storage.store(input, Readable.from(["movie"]), 5);
  expect((await app.inject("/api/events")).statusCode).toBe(401);
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const response = await fetch(origin + "/api/events", {
    headers: { cookie: headers.cookie },
  });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .getReader();
  try {
    expect((await reader.read()).value).toContain(": connected");
    await storage.delete([file.id]);
    let received = "";
    while (!received.includes("event: storage.changed")) {
      const result = await reader.read();
      if (result.done) throw new Error("Event stream ended");
      received += result.value;
    }
    expect(received).toContain(
      `event: file.deleted\ndata: {"id":"${file.id}"}`,
    );
  } finally {
    await reader.cancel();
  }
});

async function hashFile(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
it("resumes a generated 50 MB file with curl -C - and produces identical bytes", async () => {
  const context = fixture();
  const { app, storage } = await context.start();
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const source = join(context.root, "source");
  const target = join(context.root, "target");
  const size = 50 * 1024 ** 2;
  const fd = await open(source, "w");
  try {
    await fd.truncate(size);
    await fd.write(Buffer.from("first bytes"), 0, 11, 0);
    await fd.write(Buffer.from("last bytes"), 0, 10, size - 10);
  } finally {
    await fd.close();
  }
  const hash = await hashFile(source);
  const file = await storage.store(input, { fromPath: source }, size);
  const url =
    origin + "/d/" + storage.links.current(file.id)!.token + "/video.mp4";
  await curl("curl", ["-fsS", "-r", "0-1048575", "-o", target, url]);
  const { stdout } = await curl("curl", [
    "-fsS",
    "-C",
    "-",
    "-o",
    target,
    "-w",
    "%{http_code}",
    url,
  ]);
  expect(stdout).toBe("206");
  expect(await hashFile(target)).toBe(hash);
}, 20_000);

it("streams three 2 GB sparse files in parallel within a 200 MB RSS increase", async () => {
  const context = fixture();
  const { app, storage } = await context.start();
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const size = 2 * GiB;
  const urls = [];
  for (let i = 0; i < 3; i++) {
    const path = join(context.root, "sparse-" + i);
    writeFileSync(path, "");
    truncateSync(path, size);
    const file = await storage.store(
      { ...input, name: "sparse-" + i },
      { fromPath: path },
      size,
    );
    urls.push(
      origin + "/d/" + storage.links.current(file.id)!.token + "/video.mp4",
    );
  }
  const baseline = process.memoryUsage.rss();
  let peak = baseline;
  const sample = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage.rss());
  }, 10);
  try {
    const results = await Promise.all(
      urls.map((url) =>
        curl(
          "curl",
          ["-fsS", "-o", "/dev/null", "-w", "%{size_download}", url],
          { timeout: 170_000 },
        ),
      ),
    );
    for (const result of results) expect(Number(result.stdout)).toBe(size);
  } finally {
    clearInterval(sample);
  }
  expect(peak - baseline).toBeLessThan(200_000_000);
}, 180_000);
