import { describe, expect, it } from "vitest";
import { mediaInfoSchema } from "./index.js";

const info = {
  container: "matroska,webm",
  duration: 10,
  size: 1024,
  bitrate: 819,
  video: {
    index: 0,
    codec: "hevc",
    width: 3840,
    height: 2160,
    displayAspectRatio: "16:9",
    sampleAspectRatio: "1:1",
    frameRate: 25,
    variableFrameRate: false,
    bitDepth: 10,
    hdr: "PQ",
    interlaced: false,
    rotation: 0,
  },
  audio: [
    {
      index: 1,
      codec: "aac",
      channels: 2,
      layout: "stereo",
      language: null,
      title: null,
      default: true,
    },
  ],
  subtitles: [
    {
      index: 2,
      codec: "subrip",
      language: "sin",
      title: "Sinhala",
      default: false,
      forced: true,
      type: "text",
    },
  ],
  chapters: 1,
};

describe("media info schema", () => {
  it("round-trips an inventory with tracks and chapter count", () => {
    expect(mediaInfoSchema.parse(JSON.parse(JSON.stringify(info)))).toEqual(
      info,
    );
  });
  it.each([
    { duration: 0 },
    { duration: Infinity },
    { size: -1 },
    { chapters: 1.5 },
    { video: { ...info.video, hdr: "HDR" } },
    { subtitles: [{ ...info.subtitles[0], type: "audio" }] },
  ])("rejects invalid properties %j", (change) => {
    expect(mediaInfoSchema.safeParse({ ...info, ...change }).success).toBe(
      false,
    );
  });
});
