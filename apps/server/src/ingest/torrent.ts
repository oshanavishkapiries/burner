import { randomBytes } from "node:crypto";
import { readFile, readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { formatBytes } from "@burner/shared";
import { JobError } from "../jobs/process.js";
import type { JobContext, JobScheduler } from "../jobs/scheduler.js";
import { InsufficientStorage, type Storage } from "../storage/service.js";
import {
  Aria2Interrupted,
  AriaRpcError,
  type Aria2,
  type AriaFile,
} from "./aria2.js";
import { publishMedia, sniff, stageArchive } from "./classify.js";

const metadataTimeout = 600_000;
const stallTimeout = 1_800_000;
const noPeers = "No peers found for this torrent";
const stalled = "Download stalled — no data for 30 minutes";
const badTorrent = "This torrent could not be opened";
const mediaExtension =
  /\.(?:mp4|m4v|mkv|mov|avi|wmv|flv|webm|mpeg|mpg|mts|m2ts|ts|ogv|vob|3gp|srt|vtt|ass|ssa|sub|idx|sup|sbv|smi|sami|ttml|dfxp|xml|zip|7z|rar|r\d{2,})$/i;
const metadataFile = /^[\da-f]{40}\.torrent$/i;
const torrentInput = z.union([
  z.object({
    magnet: z
      .string()
      .max(8192)
      .regex(/^magnet:\?xt=urn:btih:(?:[\da-f]{40}|[a-z2-7]{32})(?:&|$)/i),
  }),
  z.object({
    name: z
      .string()
      .max(255)
      .regex(/\.torrent$/i),
    torrent: z.base64().min(4).max(1_400_000),
  }),
]);
const selectionInput = z.object({
  indices: z.array(z.number().int().positive()).min(1),
});
type TorrentParams = z.infer<typeof torrentInput> & {
  variant: "torrent";
  gid?: string;
  selection?: { indices: number[]; bytes: number };
};
type TorrentFile = {
  index: number;
  path: string;
  size: number;
  selected: boolean;
};
type Media = { path: string; name: string };
type Pending = {
  files: TorrentFile[];
  confirm(indices: number[]): Promise<void>;
};

function fileList(workspace: string, files: AriaFile[]) {
  const entries = files.map(({ index, path, length }) => {
    const local = relative(workspace, path);
    if (
      !local ||
      isAbsolute(local) ||
      local === ".." ||
      local.startsWith(".." + sep)
    )
      throw new JobError(
        badTorrent,
        "Torrent payload path escaped its workspace",
      );
    const size = Number(length);
    if (!Number.isSafeInteger(size) || size < 0)
      throw new JobError(badTorrent, "Invalid torrent file size");
    return {
      index: Number(index),
      path: local,
      size,
      selected: mediaExtension.test(local),
    };
  });
  if (
    !entries.length ||
    !Number.isSafeInteger(
      entries.reduce((sum, entry) => sum + entry.size, 0),
    ) ||
    new Set(entries.map(({ path }) => path)).size !== entries.length
  )
    throw new JobError(
      badTorrent,
      "Torrent file list is empty, oversized, or contains duplicate paths",
    );
  return entries;
}

function downloadBytes(
  files: TorrentFile[],
  indices: number[],
  pieceSize: number,
) {
  // A selected file can share its first and last pieces with unselected files.
  // Reserve those boundary bytes as well, merging adjacent piece ranges.
  const selected = new Set(indices);
  const total = files.reduce((bytes, file) => bytes + file.size, 0);
  let offset = 0;
  let previousEnd = 0;
  let bytes = 0;
  for (const file of files) {
    const start = offset;
    offset += file.size;
    if (!selected.has(file.index) || file.size === 0) continue;
    const pieceStart = Math.floor(start / pieceSize) * pieceSize;
    const pieceEnd = Math.min(total, Math.ceil(offset / pieceSize) * pieceSize);
    bytes += Math.max(0, pieceEnd - Math.max(previousEnd, pieceStart));
    previousEnd = pieceEnd;
  }
  return bytes;
}

async function descriptor(
  engine: Aria2,
  params: TorrentParams,
  ctx: JobContext,
) {
  if ("torrent" in params) return params.torrent;
  ctx.report({ phase: "Fetching torrent info" });
  const dir = ctx.workDir;
  let saved = (await readdir(dir)).find((name) => metadataFile.test(name));
  if (!saved) {
    const timeout = AbortSignal.timeout(metadataTimeout);
    const signal = AbortSignal.any([ctx.signal, timeout]);
    const gid = await engine.call<string>("addUri", [params.magnet], {
      dir,
      "bt-metadata-only": "true",
      "bt-save-metadata": "true",
    });
    try {
      for await (const status of engine.watch(gid, signal)) {
        if (status.status === "complete") {
          saved = (await readdir(dir)).find((name) => metadataFile.test(name));
          break;
        }
        if (status.status === "error" || status.status === "removed")
          throw new JobError(noPeers, status.errorMessage ?? status.status);
      }
    } catch (error) {
      if (timeout.aborted && !ctx.signal.aborted)
        throw new JobError(
          noPeers,
          "Torrent metadata was unavailable for 10 minutes",
        );
      throw error;
    } finally {
      await removeTorrent(engine, gid);
    }
  }
  if (!saved)
    throw new JobError(noPeers, "aria2 did not save torrent metadata");
  return (await readFile(join(dir, saved))).toString("base64");
}

async function removeTorrent(engine: Aria2, gid: string) {
  try {
    await engine.remove(gid);
  } catch (error) {
    if (!(error instanceof Aria2Interrupted)) throw error;
  }
}

function awaitSelection(
  pending: Map<string, Pending>,
  files: TorrentFile[],
  choose: (indices: number[]) => Promise<void>,
  ctx: JobContext,
) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      pending.delete(ctx.jobId);
      reject(ctx.signal.reason);
    };
    let choosing = false;
    pending.set(ctx.jobId, {
      files,
      async confirm(indices) {
        if (choosing)
          throw new JobError("Torrent selection is being saved", "");
        choosing = true;
        try {
          ctx.signal.throwIfAborted();
          await choose(indices);
          ctx.signal.removeEventListener("abort", abort);
          pending.delete(ctx.jobId);
          resolve();
        } finally {
          choosing = false;
        }
      },
    });
    ctx.signal.addEventListener("abort", abort, { once: true });
    if (ctx.signal.aborted) abort();
  });
}

async function collect(
  engine: Aria2,
  gid: string,
  ctx: JobContext,
  size: number,
) {
  let lastBytes = 0;
  let lastData = performance.now();
  for await (const status of engine.watch(gid, ctx.signal)) {
    const speed = Number(status.downloadSpeed);
    const peers = Number(status.connections);
    const completed = status.files.reduce(
      (bytes, file) =>
        file.selected === "true" ? bytes + Number(file.completedLength) : bytes,
      0,
    );
    if (completed > lastBytes) {
      lastBytes = completed;
      lastData = performance.now();
    }
    ctx.report({
      phase: `${formatBytes(completed)} of ${formatBytes(size)} · ${peers} ${peers === 1 ? "peer" : "peers"}`,
      progress: size ? (100 * completed) / size : 0,
      speed: `${formatBytes(speed)}/s`,
      ...(speed > 0 ? { eta: (size - completed) / speed } : {}),
    });
    if (
      performance.now() - lastData >= stallTimeout ||
      // aria2 reports an unfinished torrent on bt-stop-timeout.
      status.errorCode === "7" ||
      /download speed.*0|stop timeout|no data/i.test(
        status.errorMessage ?? "",
      )
    )
      throw new JobError(
        stalled,
        status.errorMessage || "No torrent payload received",
      );
    // aria2 counts per-file completedLength by whole pieces, so a finished
    // torrent can report fewer bytes than the selected files' sizes (shared
    // boundary pieces, tiny files). Trust aria2's own "complete" state.
    if (status.status === "complete") {
      ctx.report({
        phase: `${formatBytes(size)} of ${formatBytes(size)}`,
        progress: 100,
      });
      return;
    }
    if (status.status === "error" || status.status === "removed")
      throw new JobError(
        "Torrent download failed",
        status.errorMessage ?? status.status,
      );
  }
  throw new JobError(
    "Torrent download failed",
    "aria2 stopped reporting progress",
  );
}

function rarVolume(file: Media) {
  const part = /^(.*)\.part(\d+)\.rar$/i.exec(file.name);
  if (part)
    return {
      key: join(dirname(file.path), part[1] + ".part"),
      index: Number(part[2]),
    };
  const legacy = /^(.*)\.(rar|r\d{2,})$/i.exec(file.name);
  if (legacy) {
    const index =
      legacy[2].toLowerCase() === "rar" ? 1 : Number(legacy[2].slice(1)) + 2;
    return { key: join(dirname(file.path), legacy[1]), index };
  }
}

async function publishTorrent(files: Media[], ctx: JobContext) {
  const videos: Media[] = [];
  const subtitles: Media[] = [];
  const archives: Media[] = [];
  const volumes = new Map<string, (Media & { index: number })[]>();
  const root = await realpath(ctx.workDir);
  for (const file of files) {
    if (
      (await realpath(file.path)) !==
      join(root, relative(ctx.workDir, file.path))
    )
      throw new JobError(
        badTorrent,
        "Torrent output was redirected through a symbolic link",
      );
    const type = await sniff(file.path, file.name);
    const volume = rarVolume(file);
    if (volume) {
      const group = volumes.get(volume.key) ?? [];
      group.push({ ...file, index: volume.index });
      volumes.set(volume.key, group);
    } else if (type === "archive") archives.push(file);
    else if (type === "subtitle") subtitles.push(file);
    else videos.push(file);
  }
  for (const archive of archives) await stageArchive(ctx, archive);
  for (const group of volumes.values()) {
    group.sort((a, b) => a.index - b.index);
    const [first, ...others] = group;
    if ((await sniff(first.path, first.name)) === "archive")
      await stageArchive(ctx, first, others);
    else videos.push(...group);
  }
  return publishMedia(ctx, videos, subtitles);
}

export function registerTorrent(
  app: FastifyInstance,
  scheduler: JobScheduler,
  engine: Aria2,
  storage: Storage,
) {
  const pending = new Map<string, Pending>();
  const updateParams = scheduler.jobs.db.prepare(
    "UPDATE jobs SET params_json = ? WHERE id = ?",
  );
  scheduler.registerVariant<TorrentParams>("torrent", {
    kind: "transfer",
    resumable: true,
    estimateReservation: async (params) => params.selection?.bytes ?? 0,
    async run(params, ctx) {
      let selection = params.selection;
      const run = async () => {
        const torrent = await descriptor(engine, params, ctx);
        const gid = randomBytes(8).toString("hex");
        let removed = false;
        try {
          try {
            await engine.call("addTorrent", torrent, [], {
              gid,
              dir: ctx.workDir,
              pause: "true",
              "seed-time": "0",
              "max-upload-limit": "50K",
              "bt-stop-timeout": String(stallTimeout / 1000),
              "bt-remove-unselected-file": "true",
              "file-allocation": "none",
              "check-integrity": "true",
            });
          } catch (error) {
            if (!(error instanceof AriaRpcError)) throw error;
            throw new JobError(badTorrent, error.message);
          }
          const pid = engine.pid;
          updateParams.run(
            JSON.stringify({ ...params, gid, selection }),
            ctx.jobId,
          );
          const files = fileList(
            ctx.workDir,
            await engine.call<AriaFile[]>("getFiles", gid),
          );
          const status = await engine.call<{ pieceLength: string }>(
            "tellStatus",
            gid,
            ["pieceLength"],
          );
          const pieceSize = Number(status.pieceLength);
          if (!Number.isSafeInteger(pieceSize) || pieceSize <= 0)
            throw new JobError(badTorrent, "Invalid torrent piece length");
          const choose = async (indices: number[]) => {
            const bytes = downloadBytes(files, indices, pieceSize);
            await ctx.growReservation(bytes);
            selection = { indices, bytes };
            updateParams.run(
              JSON.stringify({ ...params, gid, selection }),
              ctx.jobId,
            );
          };
          if (!selection && files.length === 1) {
            try {
              await choose([files[0].index]);
            } catch (error) {
              if (error instanceof InsufficientStorage)
                throw new JobError(
                  error.message,
                  "The single torrent file exceeds available storage",
                );
              throw error;
            }
          }
          if (!selection) {
            ctx.report({ phase: "Choose files to download" });
            await awaitSelection(pending, files, choose, ctx);
          }
          ctx.signal.throwIfAborted();
          if (pid !== engine.pid) throw new Aria2Interrupted();
          const indices = selection!.indices;
          const chosen = files.filter(({ index }) => indices.includes(index));
          await engine.call("changeOption", gid, {
            "select-file": indices.join(","),
          });
          await engine.call("unpause", gid);
          await collect(
            engine,
            gid,
            ctx,
            chosen.reduce((bytes, file) => bytes + file.size, 0),
          );
          await removeTorrent(engine, gid);
          removed = true;
          return {
            outputs: await publishTorrent(
              chosen.map(({ path }) => ({
                path: join(ctx.workDir, path),
                name: basename(path),
              })),
              ctx,
            ),
          };
        } finally {
          if (!removed) await removeTorrent(engine, gid);
        }
      };
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof Aria2Interrupted) || ctx.signal.aborted)
          throw error;
        return run();
      }
    },
  });
  app.post(
    "/api/ingest/torrent",
    { bodyLimit: 1_450_000 },
    (request, reply) => {
      const input = torrentInput.safeParse(request.body);
      if (!input.success)
        return reply
          .code(400)
          .send({ message: "Invalid torrent file or magnet link" });
      const data = input.data;
      const title =
        "magnet" in data
          ? new URL(data.magnet).searchParams.get("dn")?.slice(0, 255) ||
            "Torrent"
          : basename(data.name);
      const job = scheduler.enqueue<TorrentParams>({
        kind: "transfer",
        title,
        params: { ...data, variant: "torrent" },
      });
      return reply.code(202).send({ jobId: job.id });
    },
  );
  const url = "/api/ingest/torrent/:jobId/selection";
  app.get<{ Params: { jobId: string } }>(url, (request, reply) => {
    const entry = pending.get(request.params.jobId);
    reply.header("Cache-Control", "no-store");
    if (!entry) return reply.code(204).send();
    return { files: entry.files, available: storage.usage().available };
  });
  app.post<{ Params: { jobId: string } }>(url, async (request, reply) => {
    const entry = pending.get(request.params.jobId);
    if (!entry)
      return reply.code(409).send({
        message: "This torrent is no longer waiting for file selection",
      });
    const selection = selectionInput.safeParse(request.body);
    if (
      !selection.success ||
      selection.data.indices.some(
        (index) => !entry.files.some((file) => file.index === index),
      )
    )
      return reply
        .code(400)
        .send({ message: "Choose at least one valid torrent file" });
    try {
      await entry.confirm([...new Set(selection.data.indices)]);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof InsufficientStorage || error instanceof JobError)
        return reply.code(409).send({ message: error.message });
      throw error;
    }
  });
}
