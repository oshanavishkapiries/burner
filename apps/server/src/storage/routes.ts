import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ServerResponse } from "node:http";
import {
  deleteFilesSchema,
  fileIdSchema,
  linkExpirySchema,
  pinFileSchema,
  type LibraryFile,
  type LibraryEvent,
  type JobEvent,
} from "@barner/shared";
import { FileInUse, Storage } from "./service.js";

export function registerStorageRoutes(
  app: FastifyInstance,
  storage: Storage,
  publicUrl?: string,
) {
  function describe(
    file: ReturnType<Storage["list"]>[number],
    request: FastifyRequest,
  ): LibraryFile {
    const current =
      file.status === "ready" ? storage.links.current(file.id) : null;
    const origin = publicUrl
      ? new URL(publicUrl).origin
      : `${request.protocol}://${request.host}`;
    return {
      id: file.id,
      kind: file.kind,
      name: file.name,
      size: file.size,
      createdAt: file.createdAt,
      pinned: Boolean(file.pinned),
      status: file.status,
      deletesAt: storage.deletesAt(file),
      link: current
        ? {
            url: `${origin}/d/${current.token}/${encodeURIComponent(file.name)}`,
            expiresAt: current.expiresAt,
          }
        : null,
    };
  }

  app.get("/api/storage", async () => storage.usage());
  app.get("/api/files", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return storage.list().map((file) => describe(file, request));
  });
  app.get<{ Params: { id: string } }>(
    "/api/files/:id",
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const file = storage.get(request.params.id);
      return file
        ? describe(file, request)
        : reply.code(404).send({ message: "File not found" });
    },
  );

  app.get<{ Params: { id: string } }>("/api/videos/:id/subtitles", (request, reply) => {
    const { id } = request.params;
    if (storage.get(id)?.kind !== "video")
      return reply.code(404).send({ message: "Video not found" });
    return storage.subtitles(id).map((file) => describe(file, request));
  });

  app.patch<{ Params: { id: string } }>(
    "/api/files/:id",
    async (request, reply) => {
      const input = pinFileSchema.safeParse(request.body);
      if (!input.success)
        return reply.code(400).send({ message: "Invalid pin state" });
      if (!storage.pin(request.params.id, input.data.pinned))
        return reply.code(404).send({ message: "File not found" });
      return reply.code(204).send();
    },
  );

  app.post("/api/files/delete", async (request, reply) => {
    const input = deleteFilesSchema.safeParse(request.body);
    if (!input.success)
      return reply.code(400).send({ message: "Select files to delete" });
    try {
      await storage.delete(input.data.ids);
      return reply.code(204).send();
    } catch (error) {
      if (!(error instanceof FileInUse)) throw error;
      return reply
        .code(409)
        .send({ message: error.message, jobId: error.jobId });
    }
  });

  app.patch<{ Params: { id: string } }>(
    "/api/files/:id/link",
    async (request, reply) => {
      const input = linkExpirySchema.safeParse(request.body);
      if (!input.success)
        return reply.code(400).send({ message: "Invalid expiry" });
      const { id } = request.params;
      if (
        storage.get(id)?.status !== "ready" ||
        !storage.links.expire(id, input.data.expiresAt)
      )
        return reply.code(404).send({ message: "Link not found" });
      storage.events.emit("change", "file.updated", id);
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/files/:id/link",
    async (request, reply) => {
      const { id } = request.params;
      if (storage.get(id)?.status !== "ready")
        return reply.code(404).send({ message: "File not found" });
      storage.links.revoke(id);
      storage.events.emit("change", "file.updated", id);
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/files/:id/link/regenerate",
    async (request, reply) => {
      const id = fileIdSchema.safeParse(request.params.id);
      const file = id.success ? storage.get(id.data) : undefined;
      if (!file || file.status !== "ready")
        return reply.code(404).send({ message: "File not found" });
      storage.links.regenerate(file.id);
      storage.events.emit("change", "file.updated", file.id);
      reply.header("Cache-Control", "no-store");
      return describe(file, request);
    },
  );

  const clients = new Set<ServerResponse>();
  app.get("/api/events", async (_request, reply) => {
    reply.hijack();
    const stream = reply.raw;
    clients.add(stream);
    stream.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    });
    function write(message: string) {
      // Reconnecting triggers a fresh snapshot in the browser.
      if (!stream.write(message)) stream.destroy();
    }
    const change = (event: LibraryEvent | JobEvent, id?: string) =>
      write(`event: ${event}\ndata: ${JSON.stringify(id ? { id } : {})}\n\n`);
    const heartbeat = setInterval(() => write(": keep-alive\n\n"), 20_000);
    stream.once("close", () => {
      clearInterval(heartbeat);
      storage.events.off("change", change);
      clients.delete(stream);
    });
    storage.events.on("change", change);
    write(": connected\n\n");
  });
  app.addHook("preClose", async () => {
    for (const stream of clients) stream.destroy();
  });
  return describe;
}
