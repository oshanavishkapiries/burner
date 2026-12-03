import chardet from "chardet";
import iconv from "iconv-lite";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { extname } from "node:path";
import type { SubtitleCue } from "@barner/shared";

export const noCues = "No subtitles found in this file";
export const unsupported =
  "Supported formats: SRT, WebVTT, ASS, SSA, MicroDVD, SubViewer, SBV, SAMI, TTML/DFXP, PGS and VobSub";
export const missingPair =
  "VobSub needs both the .idx and the .sub file — add both together";
export const subtitleLimit = 20_000_000;
export class InvalidSubtitle extends Error {}

export function imageFormat(bytes: Buffer) {
  if (
    bytes.length >= 13 &&
    bytes.toString("ascii", 0, 2) === "PG" &&
    [0x14, 0x15, 0x16, 0x17, 0x80].includes(bytes[10])
  )
    return "PGS";
  if (/^\s*# VobSub index file/i.test(bytes.toString("utf8", 0, 128)))
    return "VobSub";
}

function decode(bytes: Buffer, override?: string) {
  const bom = bytes.subarray(0, 4).toString("hex");
  let encoding =
    override ??
    (bom.startsWith("fffe0000")
      ? "UTF-32 LE"
      : bom.startsWith("0000feff")
        ? "UTF-32 BE"
        : bom.startsWith("fffe")
          ? "UTF-16 LE"
          : bom.startsWith("feff")
            ? "UTF-16 BE"
            : bom.startsWith("efbbbf") ||
                Buffer.from(bytes.toString("utf8")).equals(bytes)
              ? "UTF-8"
              : (chardet.detect(bytes) ?? "Windows-1252"));
  // Windows supersets are common in legacy subtitle files and retain punctuation.
  if (!override && encoding === "ISO-8859-1") encoding = "Windows-1252";
  if (!iconv.encodingExists(encoding)) {
    if (override) throw new InvalidSubtitle("Unsupported subtitle encoding");
    encoding = "Windows-1252";
  }
  return {
    encoding,
    text: iconv
      .decode(bytes, encoding)
      .replace(/\r\n?/g, "\n")
      .replaceAll("\0", ""),
  };
}

export function timestamp(value = "") {
  const parts = value
    .trim()
    .match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!parts || Number(parts[2]) > 59 || Number(parts[3]) > 59) return NaN;
  return (
    ((Number(parts[1] ?? 0) * 60 + Number(parts[2])) * 60 + Number(parts[3])) *
      1000 +
    Number(parts[4].padEnd(3, "0"))
  );
}

export const assDialogue =
  /^Dialogue:\s*([^,]*),([^,]*),([^,]*),((?:[^,]*,){6})(.*)$/i;

type XmlNode = { [name: string]: XmlNode[] | string | undefined };
function parseTtml(
  text: string,
  add: (start: number, end: number, content: string) => void,
) {
  if (/<!DOCTYPE/i.test(text) || XMLValidator.validate(text) !== true)
    throw new InvalidSubtitle(noCues);
  const nodes = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: false,
  }).parse(text) as XmlNode[];
  const root = nodes.find((node) => Array.isArray(node.tt));
  const attr = (node: XmlNode) => (node[":@"] ?? {}) as Record<string, string>;
  const settings = attr(root ?? {});
  const [numerator = 1, denominator = 1] = (
    settings["@_frameRateMultiplier"] ?? "1 1"
  )
    .split(/\s+/)
    .map(Number);
  const fps = (Number(settings["@_frameRate"] ?? 30) * numerator) / denominator;
  const ticks = Number(settings["@_tickRate"] ?? 1);
  function time(value?: string) {
    if (!value) return NaN;
    if (/^\d+:\d{2}:\d{2}$/.test(value)) return timestamp(value + ".0");
    const frames = value.match(/^(\d+:\d{2}:\d{2}):(\d+)(?:\.(\d+))?$/);
    if (frames)
      return (
        timestamp(frames[1] + ".0") +
        ((Number(frames[2]) + Number("0." + (frames[3] ?? "0"))) * 1000) / fps
      );
    const offset = value.match(/^(\d+(?:\.\d+)?)(ms|h|m|s|f|t)$/);
    if (!offset) return timestamp(value);
    const units: Record<string, number> = {
      ms: 1,
      h: 3600000,
      m: 60000,
      s: 1000,
      f: 1000 / fps,
      t: 1000 / ticks,
    };
    return Number(offset[1]) * units[offset[2]];
  }
  function contents(children: XmlNode[]): string {
    return children
      .map((node) => {
        if (typeof node["#text"] === "string")
          return node["#text"].replace(/\s+/g, " ");
        if (node.br) return "\n";
        return Array.isArray(node.span) ? contents(node.span) : "";
      })
      .join("");
  }
  function walk(children: XmlNode[], base: number, limit: number) {
    for (const node of children) {
      const attributes = attr(node);
      const start =
        base +
        (attributes["@_begin"] === undefined ? 0 : time(attributes["@_begin"]));
      const end = Math.min(
        limit,
        attributes["@_end"] === undefined
          ? Infinity
          : base + time(attributes["@_end"]),
        attributes["@_dur"] === undefined
          ? Infinity
          : start + time(attributes["@_dur"]),
      );
      if (Array.isArray(node.p)) add(start, end, contents(node.p));
      else
        for (const tag of ["tt", "body", "div"]) {
          const descendants = node[tag];
          if (Array.isArray(descendants)) walk(descendants, start, end);
        }
    }
  }
  walk(nodes, 0, Infinity);
}

export function parseSubtitle(
  bytes: Buffer,
  name: string,
  fps?: number | null,
  override?: string,
) {
  const { encoding, text } = decode(bytes, override);
  const extension = extname(name).toLowerCase();
  const cues: SubtitleCue[] = [];
  let skipped = 0;
  let format: string;
  function add(startMs: number, endMs: number, content: string) {
    const text = content.trim();
    if (
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      startMs < 0 ||
      endMs <= startMs ||
      !text
    )
      skipped++;
    else
      cues.push({
        startMs: Math.round(startMs),
        endMs: Math.round(endMs),
        text,
      });
  }
  if (/^\s*WEBVTT(?:\s|$)/.test(text) || extension === ".vtt") {
    format = "WebVTT";
  } else if (
    /^\s*\[Script Info\]/im.test(text) ||
    [".ass", ".ssa"].includes(extension)
  ) {
    format =
      /^\[V4 Styles\]/im.test(text) || extension === ".ssa" ? "SSA" : "ASS";
    for (const line of text
      .split("\n")
      .filter((line) => /^Dialogue:/i.test(line))) {
      const row = line.match(assDialogue);
      add(
        timestamp(row?.[2]),
        timestamp(row?.[3]),
        (row?.[5] ?? "")
          .replace(/\{[^}]*\}/g, "")
          .replace(/\\[Nn]/g, "\n")
          .replaceAll("\\h", " "),
      );
    }
  } else if (
    /<(?:[\w-]+:)?tt[\s>]/i.test(text) ||
    [".ttml", ".dfxp"].includes(extension)
  ) {
    format = extension === ".dfxp" ? "DFXP" : "TTML";
    parseTtml(text, add);
  } else if (
    /<(?:sami|sync)\b/i.test(text) ||
    [".smi", ".sami"].includes(extension)
  ) {
    format = "SAMI";
    const blocks = [
      ...text.matchAll(/<sync\b([^>]*)>([\s\S]*?)(?=<sync\b|<\/body\b|$)/gi),
    ];
    const time = (attrs = "") =>
      Number(attrs.match(/\bstart\s*=\s*["']?(\d+)/i)?.[1]);
    blocks.forEach((block, index) => {
      const caption = block[2]
        .replace(/<br\s*\/?\s*>/gi, "\n")
        .replace(/<[^>]*>/g, "");
      if (caption.replace(/&nbsp;/gi, " ").trim())
        add(
          time(block[1]),
          index + 1 < blocks.length
            ? time(blocks[index + 1][1])
            : time(block[1]) + 2000,
          caption,
        );
    });
  } else if (/^\s*\{\d+\}\{\d*\}/m.test(text)) {
    format = "MicroDVD";
    const lines = text.trim().split("\n");
    const header = lines[0].match(/^\{([01])\}\{\1\}(\d+(?:\.\d+)?)\s*$/);
    const rate = fps ?? Number(header?.[2]);
    if (!(rate > 0))
      throw new InvalidSubtitle("MicroDVD subtitles need the video frame rate");
    for (const line of lines
      .slice(header ? 1 : 0)
      .filter((line) => line.trim())) {
      const row = line.match(/^\{(\d+)\}\{(\d+)\}(.*)$/);
      add(
        (Number(row?.[1]) * 1000) / rate,
        (Number(row?.[2]) * 1000) / rate,
        (row?.[3] ?? "").replaceAll("|", "\n"),
      );
    }
  } else if (
    /^\[(?:INFORMATION|SUBTITLE)\]/im.test(text) ||
    /^\d{2}:\d{2}:\d{2}\.\d{2},\d{2}:\d{2}:\d{2}\.\d{2}/m.test(text)
  ) {
    format = "SubViewer";
  } else if (
    extension === ".sbv" ||
    /^\d+:\d{2}:\d{2}\.\d{3},\d+:\d{2}:\d{2}\.\d{3}/m.test(text)
  ) {
    format = "SBV";
  } else if (extension === ".srt" || /-->/.test(text)) {
    format = "SRT";
  } else if (!text.trim()) {
    throw new InvalidSubtitle(noCues);
  } else {
    throw new InvalidSubtitle(unsupported);
  }
  if (["SRT", "WebVTT", "SubViewer", "SBV"].includes(format)) {
    const blocks = (
      format === "SubViewer"
        ? text.replace(/^[\s\S]*?^\[SUBTITLE\][^\n]*\n/im, "")
        : text
    )
      .trim()
      .split(/\n[ \t]*\n/);
    for (const rawBlock of blocks) {
      const block = rawBlock.trim();
      if (
        !block ||
        (format === "WebVTT" &&
          /^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(block))
      )
        continue;
      const lines = block.split("\n");
      if (format === "SRT" && /^\d+\s*$/.test(lines[0])) lines.shift();
      if (format === "WebVTT" && !lines[0].includes("-->")) lines.shift();
      const timing = lines.shift() ?? "";
      const times =
        format === "SRT" || format === "WebVTT"
          ? timing.match(/^\s*(\S+)\s+-->\s+(\S+)/)?.slice(1)
          : timing.trim().split(",");
      add(
        timestamp(times?.[0]),
        timestamp(times?.[1]),
        lines.join("\n").replace(/\[br\]/gi, "\n"),
      );
    }
  }
  if (!cues.length) throw new InvalidSubtitle(noCues);
  return {
    format,
    encoding,
    cues: cues.sort((a, b) => a.startMs - b.startMs),
    skipped,
    text,
  };
}
