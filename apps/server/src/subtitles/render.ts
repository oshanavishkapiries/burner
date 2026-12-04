import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  subtitleRenderSpecSchema,
  type MediaInfo,
  type SubtitleCue,
  type SubtitleRenderSpec,
} from "@burner/shared";
import {
  readTextSource,
  stagePair,
  subtitleBytes,
  verifyBitmap,
} from "./media.js";
import {
  assDialogue,
  imageFormat,
  InvalidSubtitle,
  timestamp,
} from "./parse.js";
import type { Storage } from "../storage/service.js";

const sizes = { S: 4.5, M: 5.5, L: 6.5, XL: 7.5 };

function assTime(ms: number) {
  const ticks = Math.round(ms / 10);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(ticks / 360000)}:${two(Math.floor(ticks / 6000) % 60)}:${two(Math.floor(ticks / 100) % 60)}.${two(ticks % 100)}`;
}

function times(start: number, end: number, shift: number) {
  const first = Math.max(0, start + shift);
  const last = end + shift;
  if (
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    Math.round(last / 10) <= Math.round(first / 10)
  )
    return;
  return `${assTime(first)},${assTime(last)}`;
}

function assColor(hex: string, alpha = 0) {
  const bgr = hex.slice(1).match(/../g)!.reverse().join("");
  return `&H${alpha.toString(16).padStart(2, "0")}${bgr}`.toUpperCase();
}

const htmlTags = /<\/?[a-z][^>]*>/gi;
const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: " ",
  quot: '"',
  apos: "'",
};

function decodeEntities(value: string) {
  return value.replace(
    /&(#x[\da-f]+|#\d+|amp|lt|gt|nbsp|quot|apos);/gi,
    (whole, entity: string) => {
      if (!entity.startsWith("#"))
        return entities[entity.toLowerCase()] ?? whole;
      const hex = entity[1].toLowerCase() === "x";
      const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

export function previewCue(text: string) {
  return decodeEntities(
    text.replace(/<br\s*\/?\s*>/gi, "\n").replace(htmlTags, ""),
  );
}

function assText(text: string) {
  let index = 0;
  let result = "";
  const escape = (value: string) =>
    decodeEntities(value)
      // A word joiner prevents user-provided backslash sequences becoming ASS codes.
      .replaceAll("\\", "\\\u2060")
      .replace(/[{}]/g, "\\$&")
      .replaceAll("\n", "\\N");
  for (const match of text.matchAll(htmlTags)) {
    result += escape(text.slice(index, match.index));
    index = match.index + match[0].length;
    const tag = match[0].toLowerCase();
    const emphasis = tag.match(/^<(\/?)([ibu])>$/);
    const color = tag.match(
      /^<font\b[^>]*\bcolor\s*=\s*["']?(#[0-9a-f]{6})(?=["'\s>])/,
    );
    if (emphasis) result += `{\\${emphasis[2]}${emphasis[1] ? 0 : 1}}`;
    else if (color)
      result += `{\\c${assColor(color[1]).replace("&H00", "&H")}&}`;
    else if (tag === "</font>") result += "{\\c}";
    else if (/^<br\s*\/?\s*>$/.test(tag)) result += "\\N";
  }
  return result + escape(text.slice(index));
}

export function generateAss(
  parsed: { format: string; text: string; cues: SubtitleCue[] },
  { style, shiftMs }: Pick<SubtitleRenderSpec, "style" | "shiftMs">,
  outputWidth: number,
  outputHeight: number,
) {
  if (["ASS", "SSA"].includes(parsed.format) && !style.overrideAss) {
    return parsed.text
      .split("\n")
      .flatMap((line) => {
        if (!/^Dialogue:/i.test(line)) return [line];
        const row = line.match(assDialogue);
        if (!row) return [];
        const timing = times(timestamp(row[2]), timestamp(row[3]), shiftMs);
        return timing
          ? [`Dialogue: ${row[1]},${timing},${row[4]}${row[5]}`]
          : [];
      })
      .join("\n");
  }
  const pct = typeof style.size === "number" ? style.size : sizes[style.size];
  const pixels = (percentage: number) =>
    ((percentage * outputHeight) / 100).toFixed(2);
  const outline = ((style.outlineWidth * outputHeight) / 480).toFixed(2);
  const back = assColor(
    "#000000",
    style.box ? Math.round((100 - style.boxOpacity) * 2.55) : 0,
  );
  // libass uses the outline colour for BorderStyle 3's opaque box.
  const border = style.box ? back : assColor(style.outlineColor);
  const events = parsed.cues.flatMap(({ startMs, endMs, text }) => {
    const timing = times(startMs, endMs, shiftMs);
    return timing
      ? [`Dialogue: 0,${timing},Default,,0,0,0,,${assText(text)}`]
      : [];
  });
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${outputWidth}
PlayResY: ${outputHeight}
WrapStyle: 0
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${style.font},${pixels(pct)},${assColor(style.color)},&H000000FF,${border},${back},${style.bold ? -1 : 0},0,0,0,100,100,0,0,${style.box ? 3 : 1},${outline},${style.shadow && !style.box ? pixels(0.18) : 0},${style.position === "bottom" ? 2 : 8},${pixels(2)},${pixels(2)},${pixels(style.marginPct)},1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join("\n")}
`;
}

type Video = {
  storage: Storage;
  file: NonNullable<ReturnType<Storage["get"]>>;
  media: MediaInfo;
  fontsDir: string;
};

/** The encoder supplies the output dimensions and a reserved job workspace. */
export async function buildSubtitleInput(
  input: SubtitleRenderSpec,
  { storage, file: video, media, fontsDir }: Video,
  outHeight: number,
  workDir: string,
  options: { start?: number; width?: number; signal?: AbortSignal } = {},
) {
  const spec = subtitleRenderSpecSchema.parse(input);
  const { source } = spec;
  if (spec.kind === "text") {
    const parsed = await readTextSource(storage, video, media, source, options.signal);
    const [width, height] = (media.video.displayAspectRatio ?? "")
      .split(":")
      .map(Number);
    const aspect =
      width > 0 && height > 0
        ? width / height
        : media.video.width / media.video.height;
    const assPath = join(workDir, "subtitle.ass");
    await writeFile(
      assPath,
      generateAss(
        parsed,
        { ...spec, shiftMs: spec.shiftMs - (options.start ?? 0) * 1000 },
        options.width ?? Math.max(1, Math.round(outHeight * aspect)),
        outHeight,
      ),
    );
    return { kind: "text" as const, assPath, fontsDir };
  }

  let path: string;
  let map: string;
  let demuxer: string[] = [];
  let inputOffset = spec.shiftMs / 1000;
  if (source.type === "embedded") {
    const track = media.subtitles.find(
      ({ index }) => index === source.streamIndex,
    );
    if (source.videoFileId !== video.id || track?.type !== "bitmap")
      throw new InvalidSubtitle("Image subtitle track not found");
    path = storage.localPath(video);
    map = String(track.index);
  } else {
    const file = storage
      .subtitles(video.id)
      .find(({ id }) => id === source.fileId);
    if (!file) throw new InvalidSubtitle("Subtitle file not found");
    const format = imageFormat(await subtitleBytes(storage, file));
    if (!format)
      throw new InvalidSubtitle("This source does not contain image subtitles");
    path =
      format === "PGS"
        ? storage.localPath(file)
        : await stagePair(storage, file, video.id, workDir);
    // FFmpeg rebases a raw subtitle input to its first packet by default.
    inputOffset += await verifyBitmap(path, format);
    demuxer = ["-f", format === "PGS" ? "sup" : "vobsub"];
    map = "s:0";
  }
  return {
    kind: "image" as const,
    overlay: {
      input: ["-itsoffset", inputOffset.toFixed(3), ...demuxer, "-i", path],
      map,
      // Pass the existing video-filter output and the subtitle input labels
      // without brackets. Keep the original video running after subtitles end.
      filter(
        videoLabel: string,
        subtitleInputIndex: number,
        outputLabel: string,
      ) {
        return `[${subtitleInputIndex}:${map}][${videoLabel}]scale2ref=w=iw:h=ih[subtitles_scaled][subtitle_base];[subtitle_base][subtitles_scaled]overlay=eof_action=pass[${outputLabel}]`;
      },
    },
  };
}
