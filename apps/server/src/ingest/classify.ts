import { open } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { JobError } from "../jobs/process.js";
import type { JobContext } from "../jobs/scheduler.js";

const archiveHeaders = ["504b0304", "504b0506", "526172211a07", "377abcaf271c"];
export const subtitleExtensions = new Set(
  ".srt .vtt .ass .ssa .sub .idx .sup .sbv .smi .sami .ttml .dfxp .xml".split(" "),
);
export const subtitleUploadMessage = "Add subtitles from a video's page";

export function safeName(name: string) {
  const clean = basename(name.replaceAll("\\", "/"))
    .replace(/[\x00-\x1f\x7f]/g, "_")
    .replace(/^\.+/, "");
  return Array.from(clean).slice(0, 60).join("") || "file";
}

export async function sniff(path: string, name = basename(path)) {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(6);
    await file.read(header);
    if (archiveHeaders.some((magic) => header.toString("hex").startsWith(magic)))
      return "archive";

    const extension = extname(name).toLowerCase();
    if (subtitleExtensions.has(extension) && (await file.stat()).size < 20_000_000) {
      if (extension !== ".xml") return "subtitle";
      const prefix = Buffer.alloc(4096);
      await file.read(prefix, 0, prefix.length, 0);
      if (/<(?:[\w-]+:)?tt[\s>]/i.test(prefix.toString())) return "subtitle";
    }
    return "video";
  } finally {
    await file.close();
  }
}

type Media = { path: string; name: string };

export async function publishMedia(ctx: JobContext, videos: Media[], subtitles: Media[]) {
  const sources = [];
  for (const { path, name } of videos) {
    const id = await ctx.registerOutput(path, { kind: "video", name, mime: "application/octet-stream" });
    await ctx.enqueue("analyse", { fileId: id }, { title: name, inputFileIds: [id] });
    sources.push({ id, stem: basename(name, extname(name)).toLowerCase() });
  }
  const outputs = sources.map(({ id }) => id);
  for (const { path, name } of subtitles) {
    const stem = basename(name, extname(name)).toLowerCase();
    const matches = sources.filter((source) =>
      stem === source.stem ||
      (stem.startsWith(source.stem + ".") &&
        /^(?:[a-z]{2,3}(?:-[a-z]{2})?|sinhala|english)$/i.test(stem.slice(source.stem.length + 1))),
    );
    const [sourceFileId, ...additionalSourceIds] = (matches.length ? matches : sources).map(({ id }) => id);
    outputs.push(await ctx.registerOutput(path, {
      kind: "subtitle", name, mime: "application/octet-stream", sourceFileId, additionalSourceIds,
    }));
  }
  return outputs;
}

export async function stageArchive(ctx: JobContext, first: Media, volumes: Media[] = []) {
  const name = safeName(first.name);
  await ctx.enqueue("extract", { name }, {
    title: name,
    files: [first, ...volumes].map((item) => ({
      from: item.path,
      to: join("archive", safeName(item.name)),
    })),
  });
}

export async function classifyDownload(ctx: JobContext, path: string, name: string) {
  const kind = await sniff(path, name);
  if (kind === "subtitle") throw new JobError(subtitleUploadMessage, subtitleUploadMessage);
  if (kind === "archive") {
    await stageArchive(ctx, { path, name });
    return [];
  }
  return publishMedia(ctx, [{ path, name }], []);
}
