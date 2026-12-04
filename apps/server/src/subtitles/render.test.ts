import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it } from "vitest";
import { defaultSubtitleStyle, type SubtitleRenderSpec } from "@burner/shared";
import { openDatabase } from "../db.js";
import { Storage } from "../storage/service.js";
import { inspectVideo } from "../media/inspect.js";
import { buildSubtitleInput, generateAss } from "./render.js";

const fixtures = new URL("../../../../fixtures/generated/", import.meta.url);
const fixture = (name: string) => readFile(new URL(name, fixtures));
const fonts = fileURLToPath(new URL("../../../../fonts/", import.meta.url));
const references = fileURLToPath(new URL("./references/", import.meta.url));
const base = { shiftMs: 0, style: defaultSubtitleStyle };
let root: string;
let work: string;
let fontConfig: string;
let db: ReturnType<typeof openDatabase>;
let storage: Storage;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "burner-render-"));
  work = join(root, "render");
  await mkdir(work);
  fontConfig = join(root, "fonts.conf");
  await writeFile(
    fontConfig,
    `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${fonts}</dir><cachedir>${root}</cachedir><include>${fileURLToPath(new URL("../../../../fonts.conf", import.meta.url))}</include></fontconfig>`,
  );
  db = openDatabase(":memory:");
  storage = new Storage(db, root, 10 ** 9, 0);
});

afterEach(async () => {
  db?.close();
  await rm(root, { force: true, recursive: true });
});

function ffmpeg(...args: string[]) {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-y",
      "-filter_threads",
      "1",
      "-filter_complex_threads",
      "1",
      ...args,
    ],
    {
      cwd: work,
      maxBuffer: 8 * 1024 ** 2,
      env: { ...process.env, FONTCONFIG_FILE: fontConfig },
    },
  );
}

async function store(
  name: string,
  kind: "video" | "subtitle",
  sourceFileId?: string,
  subtitleCompanion = false,
  data?: Buffer,
) {
  const bytes = data ?? (await fixture(name));
  return storage.store(
    {
      name,
      kind,
      mime: "application/octet-stream",
      sourceFileId,
      subtitleCompanion,
    },
    Readable.from([bytes]),
    bytes.length,
  );
}

async function video(name = "dual-audio.mkv") {
  const file = await store(name, "video");
  const { info } = await inspectVideo(
    storage.localPath(file),
    file.size,
    new AbortController().signal,
  );
  return { file, media: info, storage, fontsDir: fonts };
}

it("trims and drops shifted cues, scales the style, and maps text tags", () => {
  const ass = generateAss(
    {
      format: "SRT",
      text: "",
      cues: [
        { startMs: 0, endMs: 1000, text: "drop" },
        {
          startMs: 1000,
          endMs: 3000,
          text: '<i>Italic</i> <b>Bold</b> <u>Underlined</u> <font color="#ff0000">Red</font>\n<x>Text</x>{literal}',
        },
      ],
    },
    {
      shiftMs: -1500,
      style: { ...defaultSubtitleStyle, box: true, boxOpacity: 60 },
    },
    854,
    480,
  );
  expect(ass).toContain("PlayResX: 854\nPlayResY: 480");
  expect(ass).toContain(
    "Noto Sans Sinhala,26.40,&H00FFFFFF,&H000000FF,&H66000000,&H66000000",
  );
  expect(ass).toContain(",3,2.00,0,2,");
  expect(ass).not.toContain("drop");
  expect(ass).toContain("0:00:00.00,0:00:01.50");
  expect(ass).toContain(
    "{\\i1}Italic{\\i0} {\\b1}Bold{\\b0} {\\u1}Underlined{\\u0} {\\c&H0000FF&}Red{\\c}\\NText\\{literal\\}",
  );
});

it("preserves positioned ASS signs and preserves or overrides styles on request", async () => {
  const text = (await fixture("sign.ass")).toString();
  const cue = { startMs: 1000, endMs: 3000, text: "Hello" };
  const input = { format: "ASS", text, cues: [cue] };
  expect(generateAss(input, { ...base, shiftMs: -1500 }, 854, 480)).toContain(
    "Dialogue: 0,0:00:00.00,0:00:01.50,Default,,0,0,0,,{\\pos(50,20)}Hello",
  );
  expect(
    generateAss(
      input,
      { ...base, style: { ...base.style, overrideAss: true } },
      854,
      480,
    ),
  ).not.toContain("\\pos");
});

function mask(frame: Buffer) {
  return frame.reduce((count, pixel) => count + Number(pixel > 24), 0);
}

it("renders an extracted embedded text cue at its shifted time", async () => {
  const input = await video();
  const track = input.media.subtitles.find(({ type }) => type === "text")!;
  const descriptor = await buildSubtitleInput(
    {
      ...base,
      shiftMs: -500,
      kind: "text",
      source: {
        type: "embedded",
        videoFileId: input.file.id,
        streamIndex: track.index,
      },
    },
    input,
    180,
    work,
  );
  expect(descriptor.kind).toBe("text");
  const render = (time: string) =>
    ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "color=black:s=320x180:r=25",
      "-vf",
      "subtitles=subtitle.ass",
      "-ss",
      time,
      "-frames:v",
      "1",
      "-threads",
      "1",
      "-pix_fmt",
      "gray",
      "-f",
      "rawvideo",
      "pipe:1",
    );
  expect(mask(render("0.24"))).toBe(0);
  expect(mask(render("0.72"))).toBeGreaterThan(20);
});

it.each(["PGS", "VobSub", "embedded DVD", "embedded PGS"])(
  "renders %s with shifted and scaled overlay",
  async (format) => {
    const input = await video(
      format === "embedded PGS" ? "pgs.mkv" : undefined,
    );
    let source: SubtitleRenderSpec["source"];
    if (format.startsWith("embedded")) {
      source = {
        type: "embedded",
        videoFileId: input.file.id,
        streamIndex: input.media.subtitles.find(
          ({ type }) => type === "bitmap",
        )!.index,
      };
    } else {
      const file = await store(
        format === "PGS" ? "bitmap.sup" : "bitmap.idx",
        "subtitle",
        input.file.id,
      );
      if (format === "VobSub")
        await store("bitmap.sub", "subtitle", file.id, true);
      source = { type: "file", fileId: file.id };
    }
    const descriptor = await buildSubtitleInput(
      { ...base, source, kind: "image", shiftMs: 500 },
      input,
      180,
      work,
    );
    if (descriptor.kind !== "image") throw new Error("Missing overlay");
    const { overlay } = descriptor;
    const render = (time: string) =>
      ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "color=black:s=320x180:r=25",
        ...overlay.input,
        "-filter_complex",
        overlay.filter("0:v", 1, "out"),
        "-map",
        "[out]",
        "-ss",
        time,
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
        "pipe:1",
      );
    expect(mask(render("1.2"))).toBe(0);
    expect(mask(render("1.72"))).toBeGreaterThan(16);
  },
);

function extent(frame: Buffer, width: number) {
  let top = frame.length;
  let bottom = 0;
  frame.forEach((value, index) => {
    if (value <= 24) return;
    const row = Math.floor(index / width);
    top = Math.min(row, top);
    bottom = Math.max(row, bottom);
  });
  return bottom - top + 1;
}

async function sinhala(font: string, height: number) {
  const input = await video("stereo.mp4");
  const original = (await fixture("sinhala.srt")).toString().trimEnd();
  const sub = await store(
    "sinhala.srt",
    "subtitle",
    input.file.id,
    false,
    Buffer.from(original + " · Sri Lanka\n"),
  );
  const spec = {
    ...base,
    style: { ...base.style, font },
    kind: "text" as const,
    source: { type: "file" as const, fileId: sub.id },
  };
  const width = Math.round((height * 16) / 9 / 2) * 2;
  await buildSubtitleInput(spec, input, height, work);
  const output = join(work, "frame.png");
  ffmpeg(
    "-f",
    "lavfi",
    "-i",
    `color=black:s=${width}x${height}:r=25`,
    "-vf",
    "subtitles=subtitle.ass",
    "-ss",
    "1.5",
    "-frames:v",
    "1",
    "-threads",
    "1",
    "-update",
    "1",
    output,
  );
  return { output, width };
}

function grayscale(path: string) {
  return ffmpeg(
    "-i",
    path,
    "-frames:v",
    "1",
    "-threads",
    "1",
    "-pix_fmt",
    "gray",
    "-f",
    "rawvideo",
    "pipe:1",
  );
}

it.each([
  ["Noto Sans Sinhala", "noto"],
  ["Roboto", "roboto"],
])("renders mixed Sinhala and Latin with %s", async (font, name) => {
  const { output } = await sinhala(font, 480);
  const reference = join(references, name + ".png");
  const actual = grayscale(output);
  const score = ffmpeg(
    "-i",
    output,
    "-i",
    reference,
    "-filter_complex",
    "[0:v]crop=400:45:(iw-400)/2:ih-55[actual];[1:v]crop=400:45:(iw-400)/2:ih-55[reference];[actual][reference]ssim=stats_file=-",
    "-frames:v",
    "1",
    "-f",
    "null",
    "-",
  ).toString();
  expect(mask(actual)).toBeGreaterThan(300);
  expect(Number(score.match(/All:([\d.]+)/)?.[1])).toBeGreaterThan(0.98);
});

it("keeps relative text height at 1080p and 480p", async () => {
  const small = await sinhala(defaultSubtitleStyle.font, 480);
  const smallHeight = extent(grayscale(small.output), small.width);
  const large = await sinhala(defaultSubtitleStyle.font, 1080);
  const largeHeight = extent(grayscale(large.output), large.width);
  expect(smallHeight).toBeGreaterThan(10);
  expect(Math.abs(smallHeight / 480 - largeHeight / 1080)).toBeLessThan(0.005);
}, 20_000);
