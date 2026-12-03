import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { rm, stat } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
} from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { formatBytes } from "@barner/shared";
import { JobError } from "../jobs/process.js";
import type { JobContext, JobScheduler } from "../jobs/scheduler.js";
import { InsufficientStorage } from "../storage/service.js";
import { Aria2Interrupted, type Aria2 } from "./aria2.js";
import { classifyDownload } from "./classify.js";

const step = 1024 ** 3;
const privateMessage = "Links to private network addresses are disabled";
const htmlMessage =
  "This link opens a web page, not a file. Use the direct download link.";
const noResume = "Server does not support resuming";
const inputMessage = "Paste a video link, a magnet link, or drop a file";
const blocked = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(prefix, bits, "ipv4");
blocked.addAddress("::", "ipv6");
blocked.addAddress("::1", "ipv6");
blocked.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");

function error(message: string, detail = message) {
  return new JobError(message, detail);
}

function asLink(input: string) {
  const url = /^https?:\/\//i.test(input) ? URL.parse(input) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password)
    throw error(inputMessage);
  url.hash = "";
  return url;
}

function statusError(code: number) {
  const detail = `HTTP ${code}`;
  if (code === 401 || code === 403)
    return error("The link requires permission or has expired", detail);
  if (code === 404) return error("Nothing found at this link", detail);
  if (code >= 500) return error("The remote server had an error", detail);
  return error(`The link returned HTTP ${code}`, detail);
}

const identity = { "Accept-Encoding": "identity" };

async function openRemote(
  input: string,
  allowPrivate: boolean,
  method: string,
  range: string | undefined,
  signal: AbortSignal,
): Promise<{ url: URL; response: IncomingMessage }> {
  let url = asLink(input);
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const literalFamily = isIP(host);
    const addresses = literalFamily
      ? [{ address: host, family: literalFamily }]
      : await lookup(host, { all: true });
    if (
      !allowPrivate &&
      addresses.some(({ address, family }) =>
        blocked.check(address, family === 4 ? "ipv4" : "ipv6"),
      )
    )
      throw error(privateMessage);
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const http = url.protocol === "https:" ? httpsRequest : httpRequest;
      const request = http(
        url,
        {
          method,
          signal,
          agent: false,
          headers: range ? { ...identity, Range: range } : identity,
          // Keep TLS hostname verification while connecting to the checked addresses.
          lookup: (_hostname, options, callback) => {
            if (options.all) callback(null, addresses);
            else callback(null, addresses[0].address, addresses[0].family);
          },
        },
        resolve,
      );
      request.on("error", reject);
      request.setTimeout(20_000, () =>
        request.destroy(new Error("Remote connection timed out")),
      );
      request.end();
    });
    if (
      ![301, 302, 303, 307, 308].includes(response.statusCode ?? 0) ||
      !response.headers.location
    )
      return { url, response };
    response.destroy();
    if (redirects === 10) throw error("The link redirects too many times");
    url = asLink(new URL(response.headers.location, url).href);
  }
}

function fileName(url: URL, disposition?: string) {
  const encoded = /;\s*filename\*=utf-8'[^']*'([^;\s]+)/i.exec(
    disposition ?? "",
  )?.[1];
  const plain = /;\s*filename=(?:"((?:[^"\\]|\\.)*)"|([^;]*))/i.exec(
    disposition ?? "",
  );
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  const last = url.pathname.split("/").pop() ?? "";
  const value = encoded
    ? decode(encoded)
    : (plain?.[1]?.replace(/\\(.)/g, "$1") ?? plain?.[2] ?? decode(last));
  const name = value
    .split(/[\\/]/)
    .pop()
    ?.replace(/[\x00-\x1f\x7f]/g, "")
    .trim();
  return name && name !== "." && name !== ".." ? name : "Download";
}

function isHtml(response: IncomingMessage) {
  return /^text\/html\s*(;|$)/i.test(response.headers["content-type"] ?? "");
}

function contentLength(header: string | undefined) {
  if (!header || !/^\d+$/.test(header)) return undefined;
  const length = Number(header);
  return Number.isSafeInteger(length) ? length : undefined;
}

type LinkInfo = Awaited<ReturnType<typeof preflightLink>>;
export async function preflightLink(
  source: string,
  allowPrivate: boolean,
  signal = AbortSignal.timeout(20_000),
) {
  let { url, response } = await openRemote(
    source,
    allowPrivate,
    "HEAD",
    undefined,
    signal,
  );
  let method = "HEAD";
  if ([400, 403, 405, 501].includes(response.statusCode ?? 0)) {
    response.destroy();
    method = "GET";
    ({ url, response } = await openRemote(
      url.href,
      allowPrivate,
      "GET",
      "bytes=0-0",
      signal,
    ));
  }
  try {
    const status = response.statusCode ?? 502;
    const range = response.headers["content-range"];
    const empty = status === 416 && range === "bytes */0";
    if (status >= 300 && !empty) throw statusError(status);
    if (isHtml(response)) throw error(htmlMessage);
    return {
      url: url.href,
      name: fileName(url, response.headers["content-disposition"]),
      bytes:
        status === 206 || empty
          ? contentLength(/\/(\d+)$/.exec(range ?? "")?.[1])
          : contentLength(response.headers["content-length"]),
      ranges:
        status === 206 ||
        /\bbytes\b/i.test(response.headers["accept-ranges"] ?? "")
          ? true
          : /^none$/i.test(response.headers["accept-ranges"] ?? "") ||
              method === "GET"
            ? false
            : undefined,
    };
  } finally {
    response.destroy();
  }
}

async function linkGateway(
  info: LinkInfo,
  budget: number,
  state: { failure?: JobError; fatal?: boolean; noRange: boolean },
  allowPrivate: boolean,
  context: JobContext,
) {
  const key = `/${randomBytes(24).toString("hex")}`;
  const server = createServer((request, outgoing) => {
    if (
      request.url !== key ||
      !["GET", "HEAD"].includes(request.method ?? "")
    ) {
      outgoing.writeHead(404).end();
      return;
    }
    if (state.fatal) {
      outgoing.destroy();
      return;
    }
    const controller = new AbortController();
    outgoing.on("close", () => controller.abort());
    const signal = AbortSignal.any([controller.signal, context.signal]);
    void (async () => {
      const { response } = await openRemote(
        info.url,
        allowPrivate,
        request.method!,
        request.headers.range,
        signal,
      );
      const status = response.statusCode ?? 502;
      if (isHtml(response) && status < 300) {
        response.destroy();
        throw error(htmlMessage);
      }
      if (status >= 400) state.failure = statusError(status);
      else {
        state.failure = undefined;
        if (request.headers.range && status === 200) {
          state.noRange = true;
          context.report({ note: noResume });
        }
      }
      for (const header of [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "content-encoding",
      ]) {
        const value = response.headers[header];
        if (value) outgoing.setHeader(header, value);
      }
      outgoing.statusCode = status;
      if (request.method === "HEAD" || status >= 300) {
        outgoing.end();
        response.destroy();
        return;
      }
      let position = Number(
        /^bytes (\d+)-/.exec(response.headers["content-range"] ?? "")?.[1] ?? 0,
      );
      async function* bounded() {
        for await (const chunk of response as AsyncIterable<Buffer>) {
          position += chunk.length;
          if (position > budget) {
            if (info.bytes !== undefined)
              throw error(
                "The file is larger than reported by the remote server",
              );
            const extra = Math.ceil((position - budget) / step) * step;
            await context.growReservation(extra);
            budget += extra;
          }
          yield chunk;
        }
      }
      await pipeline(Readable.from(bounded()), outgoing);
    })().catch((cause: unknown) => {
      if (cause instanceof InsufficientStorage)
        state.failure = error(cause.message);
      else if (cause instanceof JobError) state.failure = cause;
      state.fatal = state.fatal || cause instanceof InsufficientStorage || cause instanceof JobError;
      // A broken source connection must reach aria2 as a failed transfer.
      outgoing.destroy();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}${key}`,
    async close() {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

type LinkParams = {
  variant: "link";
  url: string;
  gid?: string;
  info?: LinkInfo;
  budget?: number;
};

async function partialSize(path: string) {
  try {
    return (await stat(path)).size;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw cause;
  }
}

export function registerLink(
  app: FastifyInstance,
  scheduler: JobScheduler,
  engine: Aria2,
  allowPrivate: boolean,
) {
  const saveParams = scheduler.jobs.db.prepare(
    "UPDATE jobs SET params_json = ? WHERE id = ?",
  );
  scheduler.registerVariant<LinkParams>("link", {
    kind: "transfer",
    resumable: true,
    waitForStorage: false,
    async estimateReservation(params, { workDir, signal }) {
      params.info = await preflightLink(
        params.url,
        allowPrivate,
        AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      );
      params.budget =
        params.info.bytes ??
        (Math.floor((await partialSize(join(workDir, "download"))) / step) +
          1) *
          step;
      return params.budget;
    },
    async run({ info, budget, url }, context) {
      if (!info || budget === undefined)
        throw error("Link information is unavailable");
      const { workDir, signal } = context;
      const file = join(workDir, "download");
      const state = {
        noRange: info.ranges === false,
        failure: undefined as JobError | undefined,
      };
      const gateway = await linkGateway(
        info,
        budget,
        state,
        allowPrivate,
        context,
      );
      try {
        for (let attempt = 0; ; attempt++) {
          signal.throwIfAborted();
          if (state.noRange && (await partialSize(file))) {
            context.report({ note: noResume, progress: 0 });
            await Promise.all([
              rm(file, { force: true }),
              rm(`${file}.aria2`, { force: true }),
            ]);
          }
          let gid: string | undefined;
          try {
            gid = await engine.call<string>("addUri", [gateway.url], {
              dir: workDir,
              out: "download",
              continue: "true",
              "auto-file-renaming": "false",
              "allow-overwrite": "true",
              "file-allocation": "none",
              "always-resume": state.noRange ? "false" : "true",
              "max-tries": state.noRange ? "1" : "5",
              split: info.bytes === undefined || state.noRange ? "1" : "8",
              "follow-torrent": "false",
            });
            saveParams.run(
              JSON.stringify({ variant: "link", url, gid }),
              context.jobId,
            );
            for await (const status of engine.watch(gid, signal)) {
              if (
                state.failure &&
                /^HTTP 5\d\d$/.test(state.failure.detail) === false
              )
                throw state.failure;
              const received = Number(status.completedLength);
              const total = Number(status.totalLength) || info.bytes;
              const speed = Number(status.downloadSpeed);
              context.report({
                phase:
                  total === undefined
                    ? formatBytes(received)
                    : `${formatBytes(received)} of ${formatBytes(total)}`,
                speed: `${formatBytes(speed)}/s`,
                progress: total ? (100 * received) / total : undefined,
                eta: total && speed ? (total - received) / speed : undefined,
              });
              if (status.status === "complete") {
                await engine.remove(gid);
                gid = undefined;
                return {
                  outputs: await classifyDownload(context, file, info.name),
                };
              }
              if (status.status === "removed" || status.status === "error") {
                if (state.failure) throw state.failure;
                if (state.noRange && attempt < 4) break;
                throw error(
                  "The link download was interrupted",
                  status.errorMessage,
                );
              }
            }
          } catch (cause) {
            if (!(cause instanceof Aria2Interrupted) || attempt >= 4)
              throw cause;
          } finally {
            if (gid) {
              await engine.remove(gid).catch((cause: unknown) => {
                if (!(cause instanceof Aria2Interrupted)) throw cause;
              });
            }
          }
        }
      } finally {
        await gateway.close();
      }
    },
  });
  app.post<{ Body: { url?: unknown } }>(
    "/api/ingest/link",
    async (request, reply) => {
      let source: URL;
      try {
        source = asLink(
          typeof request.body?.url === "string" ? request.body.url : "",
        );
      } catch {
        return reply.code(400).send({ message: inputMessage });
      }
      let title = fileName(source);
      try {
        title = (await preflightLink(source.href, allowPrivate)).name;
      } catch (cause) {
        if (cause instanceof JobError && cause.summary === privateMessage)
          return reply.code(400).send({ message: cause.summary });
      }
      const job = scheduler.enqueue<LinkParams>({
        kind: "transfer",
        title,
        params: { variant: "link", url: source.href },
      });
      return reply.code(202).send({ id: job.id });
    },
  );
}
