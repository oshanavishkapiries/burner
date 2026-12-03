import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  mediaInfoSchema,
  type LibraryFile,
  type VideoDetails,
} from "@barner/shared";
import type { JobScheduler } from "../jobs/scheduler.js";
import type { Storage } from "../storage/service.js";
import { inspectVideo, UnplayableVideo } from "./inspect.js";

export function registerAnalysis(scheduler: JobScheduler, storage: Storage) {
  const { jobs } = scheduler;
  const save = jobs.db
    .prepare(`INSERT INTO media_info (file_id, json, damaged_tail, analysed_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(file_id) DO UPDATE SET
    json = excluded.json, damaged_tail = excluded.damaged_tail, analysed_at = excluded.analysed_at`);
  scheduler.register<{ fileId: string }>({
    kind: "analyse",
    resumable: false,
    async estimateReservation() {
      return 0;
    },
    async run({ fileId }, { jobId, signal }) {
      const file = storage.get(fileId);
      if (file?.kind !== "video" || file.status !== "ready")
        throw new UnplayableVideo("The source video is no longer available.");
      try {
        const { info, damagedTail } = await inspectVideo(
          storage.localPath(file),
          file.size,
          signal,
        );
        return {
          outputs: [],
          commit: () => {
            save.run(
              file.id,
              JSON.stringify(info),
              Number(damagedTail),
              jobs.now(),
            );
          },
        };
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof UnplayableVideo)
          await storage.delete([file.id], jobId);
        throw error;
      }
    },
  });

  // Older ingests may have outlived their analysis job history.
  jobs.db
    .transaction(() => {
      const unanalysed = jobs.db
        .prepare(
          `SELECT files.id, files.name FROM files
      WHERE kind = 'video' AND status = 'ready' AND origin_job_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM media_info WHERE file_id = files.id)
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'analyse'
        AND json_extract(params_json, '$.fileId') = files.id)`,
        )
        .all() as { id: string; name: string }[];
      for (const { id, name } of unanalysed)
        jobs.create({
          kind: "analyse",
          title: name,
          params: { fileId: id },
          inputFileIds: [id],
        });
    })
    .immediate();
}

export function registerVideoRoutes(
  app: FastifyInstance,
  scheduler: JobScheduler,
  storage: Storage,
  describeFile: (
    file: NonNullable<ReturnType<Storage["get"]>>,
    request: FastifyRequest,
  ) => LibraryFile,
) {
  const db = scheduler.jobs.db;
  const inventory = db.prepare(
    "SELECT json, damaged_tail AS damagedTail FROM media_info WHERE file_id = ?",
  );
  const latest =
    db.prepare(`SELECT state, error_summary AS errorSummary FROM jobs
    WHERE kind = 'analyse' AND json_extract(params_json, '$.fileId') = ?
    ORDER BY rowid DESC LIMIT 1`);
  app.get<{ Params: { id: string } }>("/api/videos/:id", (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const file = storage.get(request.params.id);
    if (file?.kind !== "video")
      return reply.code(404).send({ message: "Video not found" });
    const row = inventory.get(file.id) as
      { json: string; damagedTail: number } | undefined;
    const job = latest.get(file.id) as
      { state: string; errorSummary: string | null } | undefined;
    const result: VideoDetails = {
      file: describeFile(file, request),
      mediaInfo: row ? mediaInfoSchema.parse(JSON.parse(row.json)) : null,
      damagedTail: Boolean(row?.damagedTail),
      analysisState: row
        ? "ready"
        : job?.state === "failed" || job?.state === "cancelled"
          ? job.state
          : "pending",
      analysisError: row ? null : (job?.errorSummary ?? null),
    };
    return result;
  });
}
