import multipart from "@fastify/multipart";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type Database from "better-sqlite3";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  mediaInfoSchema,
  type MediaInfo,
  type SubtitleInfo,
  type SubtitleOption,
} from "@burner/shared";
import { safeName } from "../ingest/classify.js";
import {
  InsufficientStorage,
  type FileInput,
  type Storage,
} from "../storage/service.js";
import {
  extractText,
  matchingSub,
  pairedSubtitle,
  readImageFormat,
  stagePair,
  subtitleBytes,
  verifyBitmap,
} from "./media.js";
import { previewCue } from "./render.js";
import {
  imageFormat,
  InvalidSubtitle,
  missingPair,
  parseSubtitle,
  subtitleLimit,
  unsupported,
} from "./parse.js";

type Params = { id: string };
type Upload = { name: string; bytes: Buffer };
const displayLanguages = new Intl.DisplayNames(["en"], { type: "language" });

function summarize(
  parsed: ReturnType<typeof parseSubtitle>,
  duration?: number,
): SubtitleInfo {
  const { format, encoding, cues, skipped } = parsed;
  const late =
    duration === undefined
      ? 0
      : cues.filter(({ startMs }) => startMs > duration * 1000).length;
  return {
    kind: "text",
    format,
    encoding,
    cueCount: cues.length,
    skipped,
    cues: cues
      .slice(0, 5)
      .map((cue) => ({ ...cue, text: previewCue(cue.text) })),
    warnings:
      late > cues.length / 2
        ? [
            "Most subtitles start after the video ends — is this the right file?",
          ]
        : late
          ? ["Some subtitles start after the video ends"]
          : [],
  };
}

function bitmap(format: string): SubtitleInfo {
  return {
    kind: "image",
    format,
    encoding: null,
    cueCount: 0,
    skipped: 0,
    cues: [],
    warnings: [],
  };
}

export function failure(reply: FastifyReply, error: unknown) {
  if (error instanceof InvalidSubtitle)
    return reply.code(422).send({ message: error.message });
  if (error instanceof InsufficientStorage)
    return reply.code(507).send({ message: error.message });
  throw error;
}

export async function registerSubtitleRoutes(
  app: FastifyInstance,
  db: Database.Database,
  storage: Storage,
) {
  const inventory = db.prepare("SELECT json FROM media_info WHERE file_id = ?");
  function analysis(id: string): MediaInfo | undefined {
    const row = inventory.get(id) as { json: string } | undefined;
    return row && mediaInfoSchema.parse(JSON.parse(row.json));
  }

  app.get<{ Params: Params }>(
    "/api/videos/:id/subtitles",
    async ({ params: { id } }, reply) => {
      reply.header("Cache-Control", "no-store");
      if (storage.get(id)?.kind !== "video")
        return reply.code(404).send({ message: "Video not found" });
      const files = storage.subtitles(id);
      const options = await Promise.all(
        files.map(async (file): Promise<SubtitleOption | undefined> => {
          if (
            files.some(
              (other) =>
                extname(other.name).toLowerCase() === ".idx" &&
                matchingSub(other.name, file.name) &&
                other.originJobId === file.originJobId,
            )
          )
            return;
          try {
            return {
              source: { type: "file", fileId: file.id },
              name: file.name,
              origin: file.subtitleUploaded ? "uploaded" : "companion",
              kind: (await readImageFormat(storage, file)) ? "image" : "text",
            };
          } catch {
            // Keep unavailable companions out of the list.
          }
        }),
      );
      const embedded =
        analysis(id)?.subtitles.flatMap((track): SubtitleOption[] => {
          if (track.type === "unknown") return [];
          let language = track.language ?? "Unknown language";
          if (track.language) {
            try {
              language = displayLanguages.of(track.language) ?? language;
            } catch {
              /* use the tag */
            }
          }
          const kind = track.type === "text" ? "text" : "image";
          const title =
            track.title && track.title !== language ? ` · ${track.title}` : "";
          return [
            {
              source: {
                type: "embedded",
                videoFileId: id,
                streamIndex: track.index,
              },
              origin: "embedded",
              kind,
              name: `${language}${title} (${kind === "text" ? "Text" : "Image"})`,
            },
          ];
        }) ?? [];
      return [...options.filter((option) => option !== undefined), ...embedded];
    },
  );

  app.get<{
    Params: Params;
    Querystring: { videoId?: string; encoding?: string };
  }>("/api/subtitles/:id", async ({ params, query }, reply) => {
    reply.header("Cache-Control", "no-store");
    const file = storage.get(params.id);
    if (
      file?.kind !== "subtitle" ||
      file.status !== "ready" ||
      file.subtitleCompanion ||
      (query.videoId &&
        !storage.subtitles(query.videoId).some(({ id }) => id === file.id))
    )
      return reply.code(404).send({ message: "Subtitle not found" });
    const videoId = query.videoId ?? file.sourceFileId ?? "";
    const info = analysis(videoId);
    try {
      const bytes = await subtitleBytes(storage, file);
      const format = imageFormat(bytes);
      if (format === "PGS") await verifyBitmap(storage.localPath(file), format);
      if (format === "VobSub") {
        const companion = pairedSubtitle(storage, file, videoId);
        if (!companion) throw new InvalidSubtitle(missingPair);
        const owner = randomUUID();
        const reservation = storage.reserve(file.size + companion.size, owner);
        const directory = join(storage.jobsPath, owner);
        try {
          await mkdir(directory);
          await verifyBitmap(
            await stagePair(storage, file, videoId, directory),
            format,
          );
        } finally {
          await rm(directory, { recursive: true, force: true });
          storage.release(reservation);
        }
      }
      if (format) return bitmap(format);
      if (
        query.encoding !== undefined &&
        (typeof query.encoding !== "string" || query.encoding.length > 80)
      )
        throw new InvalidSubtitle("Unsupported subtitle encoding");
      return summarize(
        parseSubtitle(bytes, file.name, info?.video.frameRate, query.encoding),
        info?.duration,
      );
    } catch (error) {
      return failure(reply, error);
    }
  });

  app.get<{ Params: Params & { stream: string } }>(
    "/api/videos/:id/subtitles/:stream",
    async ({ params }, reply) => {
      reply.header("Cache-Control", "no-store");
      const file = storage.get(params.id);
      const info = analysis(params.id);
      const index = Number(params.stream);
      const track = info?.subtitles.find((track) => track.index === index);
      if (
        file?.kind !== "video" ||
        file.status !== "ready" ||
        !info ||
        !track ||
        track.type === "unknown"
      )
        return reply.code(404).send({ message: "Subtitle track not found" });
      try {
        const label = {
          hdmv_pgs_subtitle: "PGS",
          dvd_subtitle: "VobSub",
          dvb_subtitle: "DVB",
        }[track.codec];
        return track.type === "bitmap"
          ? bitmap(label ?? track.codec)
          : summarize(
              await extractText(storage.localPath(file), index, info),
              info.duration,
            );
      } catch (error) {
        return failure(reply, error);
      }
    },
  );

  await app.register(async (scope) => {
    await scope.register(multipart, {
      limits: { fileSize: subtitleLimit, files: 2, fields: 0, parts: 3 },
    });
    scope.post<{ Params: Params }>(
      "/api/videos/:id/subtitles",
      async (request, reply) => {
        const video = storage.get(request.params.id);
        if (video?.kind !== "video" || video.status !== "ready")
          return reply.code(404).send({ message: "Video not found" });
        if (!request.isMultipart())
          return reply.code(415).send({ message: "Choose a subtitle file" });
        try {
          const uploads: Upload[] = [];
          for await (const part of request.files())
            uploads.push({
              name: safeName(part.filename),
              bytes: await part.toBuffer(),
            });
          const primary =
            uploads.find((item) => imageFormat(item.bytes) === "VobSub") ??
            uploads[0];
          if (!primary) throw new InvalidSubtitle(unsupported);
          const format = imageFormat(primary.bytes);
          const companion = uploads.find((item) => item !== primary);
          if (
            format === "VobSub" &&
            (!companion ||
              !matchingSub(primary.name, companion.name) ||
              companion.bytes.subarray(0, 4).toString("hex") !== "000001ba")
          )
            throw new InvalidSubtitle(missingPair);
          if (format !== "VobSub" && companion)
            throw new InvalidSubtitle(
              "Choose one subtitle file or a VobSub pair",
            );
          const info = analysis(video.id);
          const details = format
            ? bitmap(format)
            : summarize(
                parseSubtitle(
                  primary.bytes,
                  primary.name,
                  info?.video.frameRate,
                ),
                info?.duration,
              );
          const id = randomUUID();
          const owner = randomUUID();
          const reservation = storage.reserve(
            primary.bytes.length + (companion?.bytes.length ?? 0),
            owner,
          );
          const directory = join(storage.jobsPath, owner);
          const signal = new AbortController().signal;
          try {
            await mkdir(directory);
            const path = join(
              directory,
              format === "VobSub"
                ? "subtitle.idx"
                : format === "PGS"
                  ? "subtitle.sup"
                  : "subtitle",
            );
            await writeFile(path, primary.bytes);
            const outputs: { id: string; path: string; input: FileInput }[] = [
              {
                id,
                path,
                input: {
                  kind: "subtitle",
                  mime: "application/octet-stream",
                  name: primary.name,
                  sourceFileId: video.id,
                  subtitleUploaded: true,
                },
              },
            ];
            if (companion) {
              const path = join(directory, "subtitle.sub");
              await writeFile(path, companion.bytes);
              outputs.push({
                id: randomUUID(),
                path,
                input: {
                  kind: "subtitle",
                  mime: "application/octet-stream",
                  name: companion.name,
                  sourceFileId: id,
                  subtitleCompanion: true,
                },
              });
            }
            if (format) await verifyBitmap(path, format);
            await storage.publishJobOutputs(
              outputs,
              reservation,
              signal,
              () => undefined,
            );
          } finally {
            await rm(directory, { recursive: true, force: true });
            storage.release(reservation);
          }
          const option: SubtitleOption = {
            source: { type: "file", fileId: id },
            kind: details.kind,
            name: primary.name,
            origin: "uploaded",
          };
          return reply.code(201).send({ option, details });
        } catch (error) {
          return failure(reply, error);
        }
      },
    );
  });
}
