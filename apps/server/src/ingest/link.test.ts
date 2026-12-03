import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import Fastify from "fastify";
import { afterEach, expect, it } from "vitest";
import { openDatabase } from "../db.js";
import { JobRepository } from "../jobs/repository.js";
import { JobScheduler } from "../jobs/scheduler.js";
import { Storage } from "../storage/service.js";
import { Aria2 } from "./aria2.js";
import { preflightLink, registerLink } from "./link.js";

const cleanup: Array<() => Promise<unknown>> = [];
const GB = 1024 ** 3;
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function serve(listener: RequestListener) {
  const server = createServer(listener).listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanup.push(async () => {
    server.closeAllConnections();
    if (server.listening) {
      server.close();
      await once(server, "close");
    }
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing address");
  return `http://127.0.0.1:${address.port}`;
}

async function fixture(limit = 40 * GB) {
  const root = await mkdtemp(join(tmpdir(), "barner-link-"));
  const db = openDatabase(join(root, "db.sqlite"));
  const storage = new Storage(db, root, limit, 0, {
    statfs: () => ({ bavail: 100 * GB, bsize: 1 }),
  });
  const jobs = new JobRepository(db);
  const scheduler = new JobScheduler(jobs, storage, {
    transfer: 1,
    extract: 1,
    analyse: 1,
    preview: 1,
    burn: 1,
  });
  const engine = new Aria2(storage.jobsPath);
  const app = Fastify();
  cleanup.push(async () => {
    await app.close();
    await scheduler.close();
    await engine.close();
    db.close();
    await rm(root, { force: true, recursive: true });
  });
  registerLink(app, scheduler, engine, true);
  scheduler.start();
  async function add(url: string) {
    const response = await app.inject({
      method: "POST",
      url: "/api/ingest/link",
      payload: { url },
    });
    expect(response.statusCode).toBe(202);
    return response.json<{ id: string }>().id;
  }
  async function finished(id: string, timeout = 22_000) {
    await expect
      .poll(() => jobs.get(id)?.finishedAt, { timeout })
      .not.toBeNull();
    return jobs.get(id)!;
  }
  return { add, finished, jobs, storage };
}

it("takes the file name and length from a ranged GET after HEAD is rejected", async () => {
  const base = await serve((request, response) => {
    if (request.url === "/start") {
      response.writeHead(302, { Location: "/path/fallback.mkv" }).end();
    } else if (request.method === "HEAD") {
      response.writeHead(405).end();
    } else {
      expect(request.headers.range).toBe("bytes=0-0");
      response
        .writeHead(206, {
          "Content-Range": "bytes 0-0/1234",
          "Content-Length": "1",
          "Content-Disposition":
            "attachment; filename*=UTF-8''Movie%202024.mkv",
        })
        .end("x");
    }
  });
  await expect(preflightLink(`${base}/start`, true)).resolves.toMatchObject({
    name: "Movie 2024.mkv",
    bytes: 1234,
    ranges: true,
    url: `${base}/path/fallback.mkv`,
  });
});

it("blocks a private address by default", async () => {
  const base = await serve((_request, response) => response.end());
  await expect(preflightLink(`${base}/video.mp4`, false)).rejects.toThrow(
    "Links to private network addresses are disabled",
  );
});

it.each([
  [401, "The link requires permission or has expired"],
  [403, "The link requires permission or has expired"],
  [404, "Nothing found at this link"],
  [503, "The remote server had an error"],
])("reports HTTP %s as a failed transfer job", async (code, message) => {
  const base = await serve((_request, response) =>
    response.writeHead(code).end(),
  );
  const { add, finished, storage } = await fixture();
  const job = await finished(await add(`${base}/movie.mkv`));
  expect(job).toMatchObject({ state: "failed", errorSummary: message });
  expect(storage.list()).toEqual([]);
});

it("fails HTML share pages before downloading them", async () => {
  let downloaded = false;
  const base = await serve((request, response) => {
    if (request.method === "GET") downloaded = true;
    response
      .writeHead(200, { "Content-Type": "text/html; charset=UTF-8" })
      .end();
  });
  const { add, finished } = await fixture();
  const job = await finished(await add(`${base}/share`));
  expect(job.errorSummary).toBe(
    "This link opens a web page, not a file. Use the direct download link.",
  );
  expect(downloaded).toBe(false);
});

it.each([30 * GB, undefined])(
  "reserves storage before GET for Content-Length %s",
  async (bytes) => {
    let downloaded = false;
    const base = await serve((request, response) => {
      if (request.method === "GET" && !request.headers.range) downloaded = true;
      if (bytes) response.setHeader("Content-Length", bytes);
      response.end();
    });
    const { add, finished, storage } = await fixture(bytes ? 10 * GB : 10 ** 8);
    const job = await finished(await add(`${base}/Movie.2024.mkv`));
    expect(job.title).toBe("Movie.2024.mkv");
    expect(job.state).toBe("failed");
    expect(job.errorSummary).toMatch(
      bytes
        ? /^Needs 30(?:\.0)? GB, 10(?:\.0)? GB available$/
        : /^Needs 1(?:\.0)? GB,/,
    );
    expect(downloaded).toBe(false);
    expect(storage.usage().reserved).toBe(0);
  },
);

it("stops a streaming download before crossing an unavailable storage step", async () => {
  const block = Buffer.alloc(1024 ** 2, 0x7d);
  let sent = 0;
  const base = await serve((request, response) => {
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    function* source() {
      while (sent < 2 * GB) {
        sent += block.length;
        yield block;
      }
    }
    void pipeline(Readable.from(source()), response).catch(() => undefined);
  });
  const { add, finished, storage } = await fixture(1.5 * GB);
  const job = await finished(await add(`${base}/stream.mkv`), 55_000);
  expect(job.state).toBe("failed");
  expect(job.errorSummary).toMatch(/^Needs 1 GB,/);
  expect(sent).toBeGreaterThan(GB);
  expect(sent).toBeLessThan(2 * GB);
  expect(storage.usage().used).toBeLessThan(GB + block.length);
  expect(storage.usage().reserved).toBe(0);
  expect(storage.list()).toEqual([]);
}, 60_000);

it.each([true, false])(
  "finishes a connection reset with Range support %s",
  async (ranges) => {
    const file = Buffer.alloc(512 * 1024, 0x7d);
    const requests: number[] = [];
    const base = await serve((request, response) => {
      const start = ranges
        ? Number(/^bytes=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0)
        : 0;
      if (ranges) response.setHeader("Accept-Ranges", "bytes");
      response.setHeader("Content-Type", "application/octet-stream");
      if (request.method === "HEAD") {
        response.setHeader("Content-Length", file.length).end();
        return;
      }
      const limited = ranges && Boolean(request.headers.range);
      const stop = limited
        ? Number(
            /-(\d+)$/.exec(request.headers.range ?? "")?.[1] ?? file.length - 1,
          ) + 1
        : file.length;
      response.setHeader("Content-Length", stop - start);
      if (limited) {
        response.statusCode = 206;
        response.setHeader(
          "Content-Range",
          `bytes ${start}-${stop - 1}/${file.length}`,
        );
      }
      requests.push(start);
      if (requests.length === 1) {
        response.write(file.subarray(0, 256 * 1024), () => {
          setTimeout(() => response.destroy(), 100);
        });
      } else response.end(file.subarray(start, stop));
    });
    const { add, finished, jobs, storage } = await fixture();
    const job = await finished(await add(`${base}/Movie.2024.mkv`));
    expect(job).toMatchObject({ state: "completed", title: "Movie.2024.mkv" });
    expect(requests.length).toBeGreaterThan(1);
    if (ranges) expect(requests.some((start) => start > 0)).toBe(true);
    else {
      expect(requests.every((start) => start === 0)).toBe(true);
      expect(job.note).toBe("Server does not support resuming");
    }
    expect(storage.list()).toHaveLength(1);
    expect(storage.list()[0]).toMatchObject({
      name: "Movie.2024.mkv",
      size: file.length,
    });
    expect(jobs.next("analyse")?.inputFileIds).toEqual([storage.list()[0].id]);
  },
  25_000,
);

it("enqueues extraction for a downloaded RAR signature", async () => {
  const file = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
  const base = await serve((request, response) => {
    response.setHeader("Content-Length", file.length);
    response.end(request.method === "GET" ? file : undefined);
  });
  const { add, finished, jobs, storage } = await fixture();
  const job = await finished(await add(`${base}/pack.rar`));
  expect(job.state).toBe("completed");
  expect(jobs.next("extract")?.title).toBe("pack.rar");
  expect(storage.list()).toEqual([]);
});
