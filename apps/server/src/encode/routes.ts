import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  audioChoiceSchema,
  encodingCodecSchema,
  encodingPresetSchema,
  encodingPresetLabels,
  encodingSpeedSchema,
  encodingSpeeds,
  formatBytes,
  mediaInfoSchema,
  subtitleRenderSpecSchema,
  type Health,
  type LibraryFile,
} from "@barner/shared";
import type { Config } from "../config.js";
import type { JobScheduler } from "../jobs/scheduler.js";
import { InsufficientStorage, type Storage } from "../storage/service.js";
import { InvalidSubtitle } from "../subtitles/parse.js";
import type { ResourceTuning } from "../system/resources.js";
import type { SystemBenchmark } from "../system/benchmark.js";
import { availablePresets } from "./buildCommand.js";
import { previewRange, subtitleFiles, subtitleTimings } from "./cues.js";
import {
  estimateSeconds,
  outputBytes,
  reservationBytes,
  type EncodingSettings,
} from "./estimate.js";
import {
  registerEncodeWorkers,
  shapingUnavailable,
  variants,
  type EncodeJob,
  type EncodingSource,
} from "./worker.js";

const selection = z.object({
  presets: z
    .array(encodingPresetSchema)
    .min(1)
    .max(3)
    .refine((presets) => new Set(presets).size === presets.length),
  codec: encodingCodecSchema.optional(),
  audio: audioChoiceSchema.default("default"),
  speed: encodingSpeedSchema.optional(),
});
const burn = selection.extend({
  subtitle: subtitleRenderSpecSchema,
  confirmed: z.boolean().optional(),
});
const preview = selection.extend({
  subtitle: subtitleRenderSpecSchema,
  start: z.number().nonnegative().optional(),
});
const previewStart = z.object({ subtitle: subtitleRenderSpecSchema });

type Request = FastifyRequest<{ Params: { id: string } }>;
type File = NonNullable<ReturnType<Storage["get"]>>;

export function registerEncoding(
  app: FastifyInstance,
  scheduler: JobScheduler,
  storage: Storage,
  describeFile: (file: File, request: FastifyRequest) => LibraryFile,
  config: Config,
  tuning: ResourceTuning,
  benchmark: SystemBenchmark,
  health: Health,
) {
  const { db } = scheduler.jobs;
  const inventory = db.prepare(
    "SELECT json, damaged_tail FROM media_info WHERE file_id = ?",
  );
  const files =
    db.prepare(`SELECT files.id, files.kind, preset, codec, no_cues AS noCues
    FROM files JOIN encoded_files ON files.id = encoded_files.file_id
    WHERE source_file_id = ? ORDER BY files.rowid DESC`);
  const active =
    db.prepare(`SELECT id FROM jobs WHERE kind = 'burn' AND finished_at IS NULL
    AND json_extract(params_json, '$.variant') = ? AND json_extract(params_json, '$.fileId') = ?
    ORDER BY created_at, rowid`);
  function lookup(id: string): EncodingSource | undefined {
    const file = storage.get(id);
    if (file?.kind !== "video" || file.status !== "ready") return;
    const row = inventory.get(id) as
      { json: string; damaged_tail: number } | undefined;
    if (row)
      return {
        file,
        media: mediaInfoSchema.parse(JSON.parse(row.json)),
        damagedTail: Boolean(row.damaged_tail),
      };
  }

  registerEncodeWorkers(scheduler, storage, lookup, tuning.threads, health);

  function settings(value: z.output<typeof selection>): EncodingSettings {
    const codec = value.codec ?? config.DEFAULT_CODEC;
    return {
      codec,
      audio: value.audio,
      speed: value.speed ?? tuning.speeds[codec],
    };
  }
  function estimates(
    source: EncodingSource,
    value: z.output<typeof selection>,
    chosen: EncodingSettings,
    companionBytes = 0,
  ) {
    const profiles = availablePresets(source.media);
    const { available } = storage.usage();
    if (
      typeof chosen.audio === "number" &&
      !source.media.audio.some(({ index }) => index === chosen.audio)
    )
      throw new InvalidSubtitle("Audio track not found");
    return value.presets.map((preset) => {
      const profile = profiles.find(({ id }) => id === preset);
      if (!profile)
        throw new InvalidSubtitle(
          "This quality preset is unavailable for the video",
        );
      const bytes = outputBytes(source.media, profile, chosen.audio);
      return {
        preset,
        bytes,
        seconds: estimateSeconds(
          source.media,
          profile,
          benchmark.fps(chosen.codec, chosen.speed),
        ),
        available: reservationBytes(bytes) + companionBytes <= available,
      };
    });
  }
  function requireSource(request: Request, reply: FastifyReply) {
    reply.header("Cache-Control", "no-store");
    const id = request.params.id;
    if (storage.get(id)?.kind !== "video") {
      void reply.code(404).send({ message: "Video not found" });
      return;
    }
    const source = lookup(id);
    if (!source)
      void reply.code(409).send({ message: "Video analysis is not ready" });
    return source;
  }
  function failure(reply: FastifyReply, error: unknown) {
    if (error instanceof InvalidSubtitle)
      return reply.code(422).send({ message: error.message });
    if (error instanceof InsufficientStorage)
      return reply.code(507).send({ message: error.message });
    throw error;
  }

  app.get<{ Params: { id: string } }>(
    "/api/videos/:id/encoding",
    (request, reply) => {
      const source = requireSource(request, reply);
      if (!source) return;
      const presets = availablePresets(source.media).map(({ id }) => id);
      const records = files.all(source.file.id) as {
        id: string;
        kind: "output" | "preview";
        preset: string;
        codec: string;
        noCues: number;
      }[];
      const recent = records.find(
        ({ kind, id }) => kind === "preview" && storage.isAvailable(id),
      );
      const burns = (
        active.all(variants.burn, source.file.id) as { id: string }[]
      ).flatMap(({ id }) => {
        const job = scheduler.jobs.get(id);
        const params = job?.params as EncodeJob | undefined;
        const profile = availablePresets(source.media).find(
          ({ id }) => id === params?.preset,
        );
        if (!job || !params || !profile) return [];
        const { state, progress, phase, speed, etaSeconds, waitReason } = job;
        return [
          {
            id,
            preset: params.preset,
            codec: params.codec,
            state,
            progress,
            phase,
            speed,
            etaSeconds,
            waitReason,
            bytes: outputBytes(source.media, profile, params.audio),
          },
        ];
      });
      return {
        presets,
        defaultPreset: presets.includes(config.DEFAULT_PRESET)
          ? config.DEFAULT_PRESET
          : presets[0],
        defaultCodec: config.DEFAULT_CODEC,
        speeds: tuning.speeds,
        slowJobHours: config.SLOW_JOB_HOURS,
        outputs: records
          .filter(({ kind }) => kind === "output")
          .map(({ id, preset, codec }) => ({
            preset,
            codec,
            file: describeFile(storage.get(id)!, request),
          })),
        burns,
        preview: recent
          ? {
              file: describeFile(storage.get(recent.id)!, request),
              noCues: Boolean(recent.noCues),
            }
          : null,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/videos/:id/estimates",
    async (request, reply) => {
      const source = requireSource(request, reply);
      if (!source) return;
      const parsed = selection
        .extend({ subtitle: subtitleRenderSpecSchema.optional() })
        .safeParse(request.body);
      if (!parsed.success)
        return reply
          .code(400)
          .send({ message: "Choose valid output settings" });
      const value = parsed.data;
      const chosen = settings(value);
      const fasterSpeed =
        encodingSpeeds[encodingSpeeds.indexOf(chosen.speed) - 1] ?? null;
      try {
        const related = value.subtitle
          ? await subtitleFiles(
              storage,
              source.file,
              value.subtitle,
              source.media,
            )
          : [];
        const staged =
          related.length === 2 ? related[0].size + related[1].size : 0;
        return {
          estimates: estimates(source, value, chosen, staged),
          faster: fasterSpeed
            ? estimates(
                source,
                value,
                { ...chosen, speed: fasterSpeed },
                staged,
              )
            : null,
          fasterSpeed,
          measuring: benchmark.status === "measuring",
        };
      } catch (error) {
        return failure(reply, error);
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/videos/:id/preview/start",
    async (request, reply) => {
      const source = requireSource(request, reply);
      if (!source) return;
      const parsed = previewStart.safeParse(request.body);
      if (!parsed.success)
        return reply.code(400).send({ message: "Choose subtitles first" });
      const { subtitle } = parsed.data;
      try {
        const related = await subtitleFiles(
          storage,
          source.file,
          subtitle,
          source.media,
        );
        const timings = await subtitleTimings(
          storage,
          source.file,
          source.media,
          subtitle,
          related,
        );
        return {
          start: previewRange(source.media, timings, subtitle.shiftMs).start,
        };
      } catch (error) {
        return failure(reply, error);
      }
    },
  );

  for (const kind of ["burn", "preview"] as const) {
    app.post<{ Params: { id: string } }>(
      `/api/videos/:id/${kind === "burn" ? "burns" : "preview"}`,
      async (request, reply) => {
        if (!health.sinhalaShaping)
          return reply.code(503).send({ message: shapingUnavailable });
        const source = requireSource(request, reply);
        if (!source) return;
        const parsed = (kind === "burn" ? burn : preview).safeParse(
          request.body,
        );
        if (!parsed.success)
          return reply.code(400).send({
            message: parsed.error.issues.some(
              (issue) => issue.path[0] === "subtitle",
            )
              ? "Choose subtitles first"
              : "Choose valid output settings",
          });
        const value = parsed.data;
        const chosen = settings(value);
        try {
          const related = await subtitleFiles(
            storage,
            source.file,
            value.subtitle,
            source.media,
          );
          // Validate even direct API submissions before queuing a job.
          await subtitleTimings(
            storage,
            source.file,
            source.media,
            value.subtitle,
            related,
          );
          const inputFileIds = [source.file.id, ...related.map(({ id }) => id)];
          if (inputFileIds.some((id) => !storage.isAvailable(id)))
            throw new InvalidSubtitle(
              "The source video or subtitles are no longer available",
            );
          const staged =
            related.length === 2 ? related[0].size + related[1].size : 0;
          const batch = estimates(source, value, chosen, staged);
          const { budget } = storage.usage();
          if (kind === "burn") {
            const impossible = batch.find(({ bytes }) => bytes > budget);
            if (impossible)
              return reply.code(507).send({
                message: `This output needs ${formatBytes(impossible.bytes)} but the storage limit is ${formatBytes(budget)}`,
              });
            const confirmed = "confirmed" in value && value.confirmed;
            if (
              !confirmed &&
              batch.some(
                ({ seconds }) =>
                  seconds !== null && seconds > config.SLOW_JOB_HOURS * 3600,
              )
            )
              return reply
                .code(409)
                .send({ message: "Confirm the estimated encoding time first" });
          }
          const queued = scheduler.enqueueMany<EncodeJob>(
            (kind === "preview" ? batch.slice(0, 1) : batch).map(
              ({ preset }) => ({
                kind,
                title: `${source.file.name} · ${encodingPresetLabels[preset]}`,
                params: {
                  ...chosen,
                  variant: variants[kind],
                  fileId: source.file.id,
                  preset,
                  subtitle: value.subtitle,
                  start: "start" in value ? value.start : undefined,
                },
                inputFileIds,
              }),
            ),
          );
          return reply
            .code(201)
            .send(
              kind === "burn"
                ? { ids: queued.map(({ id }) => id) }
                : { id: queued[0].id },
            );
        } catch (error) {
          return failure(reply, error);
        }
      },
    );
  }
}
