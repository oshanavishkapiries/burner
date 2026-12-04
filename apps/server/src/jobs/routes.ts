import type { FastifyInstance, FastifyRequest } from "fastify";
import { jobSections, type JobSummary, type LibraryFile } from "@burner/shared";
import { z } from "zod";
import type { Storage } from "../storage/service.js";
import type { Job } from "./repository.js";
import type { JobScheduler } from "./scheduler.js";

export function registerJobRoutes(
  app: FastifyInstance,
  scheduler: JobScheduler,
  storage: Storage,
  describeFile: (
    file: NonNullable<ReturnType<Storage["get"]>>,
    request: FastifyRequest,
  ) => LibraryFile,
) {
  const { jobs } = scheduler;
  function describe(
    job: Job,
    request: FastifyRequest,
    positions = jobs.queuePositions(),
  ): JobSummary {
    const { params, errorDetail, ...summary } = job;
    void params;
    void errorDetail;
    const outputs = job.outputFileIds.flatMap((id) => {
      const file = storage.get(id);
      return file ? [describeFile(file, request)] : [];
    });
    const videoFileId =
      (job.state === "completed" || job.kind === "analyse")
        ? [
            ...outputs.map((file) => file.id),
            ...job.inputFileIds,
            ...job.outputFileIds.flatMap(
              (id) => storage.get(id)?.sourceFileId ?? [],
            ),
          ].find((id) => {
            const file = storage.get(id);
            return file?.kind === "video" && file.status === "ready";
          })
        : undefined;
    return {
      ...summary,
      queuePosition: positions.get(job.id) ?? null,
      videoFileId: videoFileId ?? null,
      outputs,
    };
  }
  app.get<{ Querystring: { section?: string } }>(
    "/api/jobs",
    (request, reply) => {
      const section = z
        .enum(jobSections)
        .optional()
        .safeParse(request.query.section);
      if (!section.success)
        return reply.code(400).send({ message: "Invalid job section" });
      reply.header("Cache-Control", "no-store");
      const positions = jobs.queuePositions();
      const list = (name: (typeof jobSections)[number]) =>
        jobs.list(name).map((job) => describe(job, request, positions));
      return section.data
        ? list(section.data)
        : {
            active: list("active"),
            queued: list("queued"),
            history: list("history"),
          };
    },
  );
  app.get<{ Params: { id: string } }>("/api/jobs/:id", (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const job = jobs.get(request.params.id);
    return job
      ? describe(job, request)
      : reply.code(404).send({ message: "Job not found" });
  });
  app.get<{ Params: { id: string } }>(
    "/api/jobs/:id/details",
    (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const job = jobs.get(request.params.id);
      return job
        ? { summary: job.errorSummary, detail: job.errorDetail ?? job.note }
        : reply.code(404).send({ message: "Job not found" });
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/jobs/:id/cancel",
    async (request, reply) => {
      const { id } = request.params;
      if (!jobs.get(id))
        return reply.code(404).send({ message: "Job not found" });
      if (!(await scheduler.cancel(id)))
        return reply
          .code(409)
          .send({ message: "Job can no longer be cancelled" });
      return reply.code(204).send();
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/jobs/:id/retry",
    (request, reply) => {
      const { id } = request.params;
      if (!jobs.get(id))
        return reply.code(404).send({ message: "Job not found" });
      const job = scheduler.retry(id);
      if (!job)
        return reply.code(409).send({ message: "Job cannot be retried" });
      return reply
        .header("Cache-Control", "no-store")
        .code(201)
        .send(describe(job, request));
    },
  );
  app.delete("/api/jobs/history", async () => ({
    removed: scheduler.clearHistory(),
  }));
}
