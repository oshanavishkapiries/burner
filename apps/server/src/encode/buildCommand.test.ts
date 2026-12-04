import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { MediaInfo } from "@barner/shared";
import { availablePresets, buildCommand, outputName } from "./buildCommand.js";

function media(
  video: Partial<MediaInfo["video"]> = {},
  audio: MediaInfo["audio"] = [],
): MediaInfo {
  return {
    container: "matroska",
    duration: 10,
    size: 2_000_000,
    bitrate: null,
    video: {
      index: 0,
      codec: "h264",
      width: 3840,
      height: 2160,
      displayAspectRatio: "16:9",
      sampleAspectRatio: "1:1",
      frameRate: 24,
      variableFrameRate: false,
      bitDepth: 8,
      hdr: "none",
      interlaced: false,
      rotation: 0,
      ...video,
    },
    audio,
    subtitles: [],
    chapters: 0,
  };
}

const stereo = {
  index: 1,
  codec: "opus",
  language: "eng",
  title: null,
  default: false,
  channels: 2,
  layout: "stereo",
};
const surround = {
  ...stereo,
  index: 2,
  default: true,
  language: "jpn",
  channels: 8,
  layout: "7.1",
};
type Options = Parameters<typeof buildCommand>[0];

const cases: {
  name: string;
  input: MediaInfo;
  options?: Partial<Options>;
}[] = [
  {
    name: "4K HDR to 1080p H.264 pass 1",
    input: media({ hdr: "PQ", bitDepth: 10 }, [stereo]),
    options: { pass: 1 },
  },
  {
    name: "anamorphic 720×576 to 480p",
    input: media({ width: 720, height: 576, sampleAspectRatio: "64:45" }, [
      stereo,
    ]),
  },
  { name: "interlaced source", input: media({ interlaced: true }, [stereo]) },
  {
    name: "H.265 with hvc1",
    input: media({}, [surround]),
    options: { codec: "h265", speed: "quality" },
  },
  {
    name: "keep all audio in default-first order",
    input: media({}, [stereo, surround]),
    options: { audio: "all" },
  },
  { name: "no audio", input: media() },
];

it.each(cases)("$name builds the expected arguments", ({ input, options }) => {
  expect(
    buildCommand({
      source: "/data/input.mkv",
      media: input,
      profile: availablePresets(input)[0],
      codec: "h264",
      audio: "default",
      subtitle: {
        kind: "text",
        assPath: "/work/captions.ass",
        fontsDir: "/fonts",
      },
      speed: "balanced",
      threads: 2,
      pass: 2,
      output: "/work/output.mp4",
      ...options,
    }),
  ).toMatchSnapshot();
});

it("resolves preview settings separately from two-pass burn settings", () => {
  const input = media({}, [surround]);
  const args = buildCommand({
    source: "/data/input.mkv",
    media: input,
    profile: availablePresets(input)[0],
    codec: "h265",
    audio: "default",
    subtitle: {
      kind: "text",
      assPath: "/work/captions.ass",
      fontsDir: "/fonts",
    },
    speed: "quality",
    threads: 2,
    output: "/work/preview.mp4",
    range: { start: 5, duration: 10 },
  });
  expect(args).toMatchSnapshot();
});

it("maps image subtitles from the supplemental input after scaling", () => {
  const input = media({}, [stereo]);
  const args = buildCommand({
    source: "/data/input.mkv",
    media: input,
    profile: availablePresets(input)[0],
    codec: "h264",
    audio: "default",
    subtitle: {
      kind: "image",
      overlay: {
        input: ["-itsoffset", "0.500", "-i", "/data/subs.mkv"],
        map: "s:0",
        filter: (video, index, output) =>
          `[${index}:s:0][${video}]scale2ref=w=iw:h=ih[subtitles_scaled][subtitle_base];[subtitle_base][subtitles_scaled]overlay=eof_action=pass[${output}]`,
      },
    },
    speed: "balanced",
    threads: 2,
    pass: 2,
    output: "/work/output.mp4",
  });
  expect(args).toMatchSnapshot();
});

it.each([
  [3840, 2160, ["1080p", "720p", "480p"]],
  [1280, 720, ["720p", "480p"]],
  [640, 360, ["original"]],
] as const)(
  "offers presets for a %i×%i source without upscaling",
  (width, height, expected) => {
    expect(
      availablePresets(media({ width, height })).map(({ id }) => id),
    ).toEqual(expected);
  },
);

it("computes Original bitrate from source pixel count", () => {
  expect(availablePresets(media({ width: 640, height: 360 }))).toEqual([
    { id: "original", width: 640, height: 360, bitrate: 422 },
  ]);
});

it("uses the displayed aspect and height after rotation", () => {
  expect(
    availablePresets(media({ width: 1920, height: 1080, rotation: -90 }))[0],
  ).toEqual({ id: "1080p", width: 608, height: 1080, bitrate: 3200 });
});

it("preserves the source basename and increments the suffix past collisions", () => {
  expect(
    outputName(
      "Movie.Part1.mkv",
      "1080p",
      "h265",
      new Set(["Movie.Part1.1080p.h265.mp4", "Movie.Part1.1080p.h265 (2).mp4"]),
    ),
  ).toBe("Movie.Part1.1080p.h265 (3).mp4");
});

it("caps both burn passes at the verified playable duration", () => {
  const input = media();
  for (const pass of [1, 2] as const) {
    const args = buildCommand({
      source: "/data/input.mkv",
      media: input,
      profile: availablePresets(input)[0],
      codec: "h264",
      audio: "default",
      subtitle: {
        kind: "text",
        assPath: "/work/captions.ass",
        fontsDir: "/fonts",
      },
      speed: "balanced",
      threads: 2,
      pass,
      output: "/work/output.mp4",
      durationLimit: 7.25,
      tolerant: true,
    });
    expect(args).not.toContain("-xerror");
    expect(args[args.indexOf("-t") + 1]).toBe("7.25");
  }
});

it.each(["embedded PGS", "external PGS", "VobSub"])(
  "preserves %s already active at the start of a seeked preview",
  (format) => {
    const fixtures = new URL(
      "../../../../fixtures/generated/",
      import.meta.url,
    );
    const path = (name: string) => fileURLToPath(new URL(name, fixtures));
    const work = mkdtempSync(join(tmpdir(), "barner-bitmap-seek-"));
    const source = path("pgs.mkv");
    const input = media({ width: 160, height: 90 });
    const map = format === "embedded PGS" ? "2" : "s:0";
    const sourceArgs =
      format === "embedded PGS"
        ? [source]
        : format === "external PGS"
          ? ["-f", "sup", "-i", path("bitmap.sup")]
          : ["-f", "vobsub", "-i", path("bitmap.idx")];
    const supplemental =
      format === "embedded PGS" ? ["-i", ...sourceArgs] : sourceArgs;
    const render = (start: number, shift: number, name: string) => {
      const output = join(work, name + ".mp4");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        ...buildCommand({
          source,
          media: input,
          profile: availablePresets(input)[0],
          codec: "h264",
          audio: "default",
          subtitle: {
            kind: "image",
            overlay: {
              input: [
                "-itsoffset",
                (shift + (format === "external PGS" ? 0.979 : 0)).toFixed(3),
                ...supplemental,
              ],
              map,
              filter: (video, index, out) =>
                `[${index}:${map}][${video}]scale2ref=w=iw:h=ih[s][v];[v][s]overlay=eof_action=pass[${out}]`,
            },
          },
          speed: "fastest",
          threads: 2,
          output,
          range: { start, duration: 3 },
        }),
      ]);
      return output;
    };
    const pixels = (output: string, time: string) =>
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-ss",
        time,
        "-i",
        output,
        "-vf",
        "crop=4:2:20:20,format=gray",
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-f",
        "rawvideo",
        "pipe:1",
      ]);
    const contrast = (a: Buffer, b: Buffer) =>
      a.reduce((sum, pixel, i) => sum + Math.abs(pixel - b[i]), 0);
    try {
      const seeked = render(1.7, 0.3, "seeked");
      const full = render(0, 0.3, "full");
      const blank = render(1.7, 40, "blank");
      expect(
        contrast(pixels(full, "1.9"), pixels(blank, "0.2")),
      ).toBeGreaterThan(100);
      expect(
        contrast(pixels(seeked, "0.2"), pixels(blank, "0.2")),
      ).toBeGreaterThan(100);
      expect(contrast(pixels(seeked, "0.2"), pixels(full, "1.9"))).toBeLessThan(
        80,
      );
      expect(
        contrast(pixels(seeked, "1.9"), pixels(blank, "1.9")),
      ).toBeLessThan(80);
    } finally {
      rmSync(work, { force: true, recursive: true });
    }
  },
  20_000,
);
