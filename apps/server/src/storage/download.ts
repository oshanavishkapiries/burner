import type { FastifyInstance } from "fastify";
import { hasCode, type ByteRange } from "./adapter.js";
import type { Storage } from "./service.js";

const windowMs = 10 * 60_000;

export class FailedLookups {
  private readonly clients = new Map<
    string,
    { failures: number[]; until: number }
  >();
  private nextCleanup = 0;
  constructor(private readonly now: () => number) {}

  check(ip: string, failed = false) {
    const time = this.now();
    if (time >= this.nextCleanup) {
      this.nextCleanup = time + windowMs;
      for (const [address, state] of this.clients) {
        if (
          state.until <= time &&
          (state.failures.at(-1) ?? -Infinity) <= time - windowMs
        )
          this.clients.delete(address);
      }
    }
    const state = this.clients.get(ip) ?? { failures: [], until: 0 };
    if (state.until > time) return Math.ceil((state.until - time) / 1000);
    if (!failed) return 0;
    state.failures = state.failures.filter(
      (failure) => failure > time - windowMs,
    );
    state.failures.push(time);
    if (state.failures.length > 30) {
      state.until = time + windowMs;
      state.failures = [];
    }
    this.clients.set(ip, state);
    return state.until > time ? 600 : 0;
  }
}

function parseRange(header: string, size: number): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return suffix > 0
      ? { start: Math.max(0, size - suffix), end: size - 1 }
      : null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

function attachment(name: string) {
  const fallback = name.replace(/[^\x20-\x7e]|["\\/%]/g, "_") || "file";
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function registerDownloads(
  app: FastifyInstance,
  storage: Storage,
  now: () => number,
) {
  const limits = new FailedLookups(now);
  app.get<{ Params: { token: string } }>(
    "/d/:token/:name",
    async (request, reply) => {
      const blocked = limits.check(request.ip);
      reply
        .header("Cache-Control", "private, no-store")
        .header("Referrer-Policy", "no-referrer");
      if (blocked) return reply.header("Retry-After", blocked).code(429).send();
      const missing = () => {
        const wait = limits.check(request.ip, true);
        return wait
          ? reply.header("Retry-After", wait).code(429).send()
          : reply.code(404).send();
      };
      const id = storage.links.lookup(request.params.token);
      const file = id ? storage.get(id) : undefined;
      if (!file || file.status !== "ready") return missing();
      const adapter = storage.adapter(file.adapter);
      const info = await adapter.stat(file.key);
      if (!info) {
        storage.markMissing(file.id);
        return missing();
      }

      const etag = `"${file.id}-${info.size}"`;
      const modified = info.mtime.toUTCString();
      const { range, "if-range": ifRange } = request.headers;
      const requested =
        range && (!ifRange || ifRange === etag || ifRange === modified);
      const span = requested ? parseRange(range, info.size) : null;
      reply.headers({
        "Accept-Ranges": "bytes",
        ETag: etag,
        "Last-Modified": modified,
      });
      if (requested && !span)
        return reply
          .header("Content-Range", `bytes */${info.size}`)
          .code(416)
          .send();

      let stream;
      if (request.method !== "HEAD") {
        try {
          stream = await adapter.openRead(file.key, span ?? undefined);
        } catch (error) {
          if (!hasCode(error, "ENOENT")) throw error;
          storage.markMissing(file.id);
          return missing();
        }
      }
      if (span)
        reply
          .code(206)
          .header(
            "Content-Range",
            `bytes ${span.start}-${span.end}/${info.size}`,
          );
      reply
        .header("Content-Length", span ? span.end - span.start + 1 : info.size)
        .header("Content-Disposition", attachment(file.name))
        .type(file.mime)
        .header("X-Content-Type-Options", "nosniff");
      if (request.method === "HEAD") {
        reply.hijack();
        for (const [name, value] of Object.entries(reply.getHeaders())) {
          if (value !== undefined) reply.raw.setHeader(name, value);
        }
        reply.raw.statusCode = reply.statusCode;
        return reply.raw.end();
      }
      return reply.send(stream);
    },
  );
}
