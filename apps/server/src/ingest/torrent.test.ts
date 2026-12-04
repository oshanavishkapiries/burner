import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createConnection, createServer as createSocket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import Fastify from "fastify";
import { afterEach, expect, it, vi } from "vitest";
import { openDatabase } from "../db.js";
import { JobRepository } from "../jobs/repository.js";
import { JobScheduler } from "../jobs/scheduler.js";
import { Storage } from "../storage/service.js";
import { Aria2, type AriaStatus } from "./aria2.js";
import { registerTorrent } from "./torrent.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "burner-torrent-"));
  cleanups.push(() => rm(root, { force: true, recursive: true }));
  const db = openDatabase(":memory:");
  cleanups.push(() => db.close());
  const storage = new Storage(db, root, 1024 ** 3, 0, {
    statfs: () => ({ bsize: 4096, bavail: 1024 ** 2 }),
  });
  const jobs = new JobScheduler(new JobRepository(db), storage, {
    burn: 1,
    transfer: 1,
    extract: 1,
    analyse: 1,
    preview: 1,
  });
  const engine = new Aria2(join(root, "tmp", "aria2"));
  cleanups.push(() => engine.close());
  const app = Fastify();
  cleanups.push(
    () => app.close(),
    () => jobs.close(),
  );
  registerTorrent(app, jobs, engine, storage);
  jobs.start();
  return { root, storage, jobs, engine, app };
}

function bencode(value: Packet): Buffer {
  if (typeof value === "number") return Buffer.from(`i${value}e`);
  if (typeof value === "string") return bencode(Buffer.from(value));
  if (Buffer.isBuffer(value))
    return Buffer.concat([Buffer.from(`${value.length}:`), value]);
  if (Array.isArray(value))
    return Buffer.concat([
      Buffer.from("l"),
      ...value.map(bencode),
      Buffer.from("e"),
    ]);
  return Buffer.concat([
    Buffer.from("d"),
    ...Object.keys(value)
      .sort()
      .flatMap((key) => [bencode(key), bencode(value[key])]),
    Buffer.from("e"),
  ]);
}
type Packet = number | string | Buffer | Packet[] | { [key: string]: Packet };

async function seed(root: string, names: string[], start = true) {
  const portSocket = createSocket().listen(0, "127.0.0.1");
  await once(portSocket, "listening");
  const port = (portSocket.address() as { port: number }).port;
  await new Promise<void>((done) => portSocket.close(() => done()));
  const peer = Buffer.from([127, 0, 0, 1, port >> 8, port & 255]);
  const announces: URLSearchParams[] = [];
  const tracker = createServer((request, reply) => {
    const params = new URL(request.url!, "http://127.0.0.1").searchParams;
    announces.push(params);
    reply.end(bencode({ interval: 1, peers: peer }));
  }).listen(0, "127.0.0.1");
  cleanups.push(() => new Promise<void>((done) => tracker.close(() => done())));
  await once(tracker, "listening");
  const trackerPort = (tracker.address() as { port: number }).port;
  const announce = `http://127.0.0.1:${trackerPort}/announce`;
  const pieceLength = 16_384;
  const contents = names.map(() => randomBytes(pieceLength));
  const pieces = Buffer.concat(
    contents.map((data) => createHash("sha1").update(data).digest()),
  );
  const archive = names.length > 1 ? "season" : names[0];
  const info: Packet = {
    name: archive,
    "piece length": pieceLength,
    pieces,
    ...(names.length === 1
      ? { length: pieceLength }
      : {
          files: names.map((name) => ({ length: pieceLength, path: [name] })),
        }),
  };
  const torrent = bencode({ announce, info });
  const hash = createHash("sha1").update(bencode(info)).digest("hex");
  const source = join(root, "seed");
  const sourceFiles = names.length === 1 ? source : join(source, archive);
  await mkdir(sourceFiles, { recursive: true });
  await Promise.all(
    names.map((name, i) => writeFile(join(sourceFiles, name), contents[i])),
  );
  const descriptor = join(root, "seed.torrent");
  await writeFile(descriptor, torrent);
  if (start) {
    const seeder = spawn(
      "aria2c",
      [
        "--enable-dht=false",
        "--enable-dht6=false",
        "--seed-time=5",
        "--seed-ratio=0",
        "--check-integrity=true",
        `--listen-port=${port}`,
        `--dir=${source}`,
        descriptor,
      ],
      { stdio: "ignore" },
    );
    const closed = once(seeder, "close");
    cleanups.push(async () => {
      seeder.kill("SIGTERM");
      await closed;
    });
    await vi.waitFor(() => expect(announces.length).toBeGreaterThan(0), {
      timeout: 10_000,
    });
  }
  return { torrent, hash, announce, announces, pieceLength };
}

it("fetches magnet metadata from a local seeder, lets the user choose files, and links a selected subtitle", async () => {
  const { root, app, jobs, storage } = await fixture();
  const { hash, announce, pieceLength } = await seed(root, [
    "episode.mkv",
    "episode.si.srt",
    "info.nfo",
  ]);
  const start = await app.inject({
    method: "POST",
    url: "/api/ingest/torrent",
    payload: {
      magnet: `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent(announce)}`,
    },
  });
  expect(start.statusCode).toBe(202);
  const { jobId } = start.json<{ jobId: string }>();
  const url = `/api/ingest/torrent/${jobId}/selection`;
  await vi.waitFor(
    async () => {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        files: [
          {
            index: 1,
            path: "season/episode.mkv",
            size: pieceLength,
            selected: true,
          },
          {
            index: 2,
            path: "season/episode.si.srt",
            size: pieceLength,
            selected: true,
          },
          {
            index: 3,
            path: "season/info.nfo",
            size: pieceLength,
            selected: false,
          },
        ],
      });
    },
    { timeout: 15_000 },
  );
  expect(storage.list()).toHaveLength(0);
  expect(
    (await app.inject({ method: "POST", url, payload: { indices: [1, 2] } }))
      .statusCode,
  ).toBe(204);
  await vi.waitFor(
    () => expect(jobs.jobs.get(jobId)?.state).toBe("completed"),
    { timeout: 15_000 },
  );
  const files = storage.list();
  const video = files.find((file) => file.kind === "video");
  expect(video?.name).toBe("episode.mkv");
  expect(files.filter((file) => file.kind === "subtitle")).toMatchObject([
    { name: "episode.si.srt", sourceFileId: video?.id },
  ]);
  expect(files).toHaveLength(2);
}, 45_000);

it("automatically starts a single-file torrent and stops uploading for its info-hash within ten seconds of completion", async () => {
  const { root, app, engine, jobs } = await fixture();
  const { torrent, hash, announces } = await seed(root, ["movie.mp4"]);
  const start = await app.inject({
    method: "POST",
    url: "/api/ingest/torrent",
    payload: { name: "movie.torrent", torrent: torrent.toString("base64") },
  });
  expect(start.statusCode).toBe(202);
  const { jobId } = start.json<{ jobId: string }>();
  await vi.waitFor(
    () => expect(jobs.jobs.get(jobId)?.state).toBe("completed"),
    { timeout: 15_000 },
  );
  const finishedAt = jobs.jobs.get(jobId)?.finishedAt ?? 0;
  await vi.waitFor(
    async () => {
      const active = await engine.call<AriaStatus[]>("tellActive", [
        "infoHash",
        "uploadSpeed",
      ]);
      const waiting = await engine.call<AriaStatus[]>("tellWaiting", 0, 20, [
        "infoHash",
      ]);
      expect(
        [...active, ...waiting].filter(
          (download) => download.infoHash === hash,
        ),
      ).toHaveLength(0);
      const stopped = await engine.call<AriaStatus[]>("tellStopped", 0, 20, [
        "infoHash",
      ]);
      expect(
        stopped.filter((download) => download.infoHash === hash),
      ).toHaveLength(0);
      expect(
        announces.filter(
          (announce) =>
            announce.get("event") === "stopped" && announce.get("left") === "0",
        ).length,
      ).toBeGreaterThan(0);
    },
    { timeout: 10_000 },
  );
  const last = announces.find(
    (announce) =>
      announce.get("event") === "stopped" && announce.get("left") === "0",
  )!;
  const port = Number(last.get("port"));
  expect(port).toBeGreaterThan(0);
  const bytes = await new Promise<number>((resolve, reject) => {
    const peer = createConnection({ host: "127.0.0.1", port });
    let count = 0;
    peer.once("connect", () => {
      peer.write(
        Buffer.concat([
          Buffer.from("\x13BitTorrent protocol"),
          Buffer.alloc(8),
          Buffer.from(hash, "hex"),
          randomBytes(20),
        ]),
      );
    });
    peer.on("data", (chunk: Buffer) => {
      count += chunk.length;
      peer.destroy();
    });
    peer.setTimeout(1500, () => peer.destroy());
    peer.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "ECONNREFUSED" && error.code !== "ECONNRESET")
        reject(error);
    });
    peer.once("close", () => resolve(count));
  });
  expect(bytes).toBe(0);
  expect(Date.now() - finishedAt).toBeLessThan(10_000);
}, 40_000);

it("maps the native stall timeout to a retryable failure", async () => {
  const { root, app, engine, jobs } = await fixture();
  const { torrent } = await seed(root, ["movie.mp4"], false);
  const call = engine.call.bind(engine);
  const spy = vi.spyOn(engine, "call");
  spy.mockImplementation((method, ...params) => {
    if (method === "addTorrent") {
      const options = params[2] as Record<string, string>;
      expect(options["bt-stop-timeout"]).toBe("1800");
      return call(method, params[0], params[1], {
        ...options,
        "bt-stop-timeout": "2",
      });
    }
    return call(method, ...params);
  });
  const start = await app.inject({
    method: "POST",
    url: "/api/ingest/torrent",
    payload: { name: "movie.torrent", torrent: torrent.toString("base64") },
  });
  expect(start.statusCode).toBe(202);
  const { jobId } = start.json<{ jobId: string }>();
  await vi.waitFor(
    () => {
      expect(jobs.jobs.get(jobId)).toMatchObject({
        state: "failed",
        errorSummary: "Download stalled — no data for 30 minutes",
      });
    },
    { timeout: 10_000 },
  );
  const retry = jobs.retry(jobId);
  expect(retry).toMatchObject({ attempt: 2, parentJobId: jobId });
}, 20_000);

it("fails a magnet with no metadata at its ten-minute deadline", async () => {
  const { root, app, jobs } = await fixture();
  const { hash, announce } = await seed(root, ["movie.mp4"], false);
  const deadline = new AbortController();
  const timeouts = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValueOnce(deadline.signal);
  cleanups.push(() => timeouts.mockRestore());
  const start = await app.inject({
    method: "POST",
    url: "/api/ingest/torrent",
    payload: {
      magnet: `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent(announce)}`,
    },
  });
  expect(start.statusCode).toBe(202);
  const { jobId } = start.json<{ jobId: string }>();
  await vi.waitFor(() => {
    expect(jobs.jobs.get(jobId)?.phase).toBe("Fetching torrent info");
    expect(timeouts).toHaveBeenCalledWith(600_000);
  });
  deadline.abort();
  await vi.waitFor(
    () => {
      expect(jobs.jobs.get(jobId)).toMatchObject({
        state: "failed",
        errorSummary: "No peers found for this torrent",
      });
    },
    { timeout: 10_000 },
  );
}, 20_000);
