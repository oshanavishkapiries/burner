import { z } from "zod";

const count = z.number().int().nonnegative();
const positive = z.number().positive();
const label = z.string().nullable();
const track = z.object({
  index: count,
  codec: z.string().min(1),
  language: label,
  title: label,
  default: z.boolean(),
});

export const mediaInfoSchema = z.object({
  container: z.string().min(1),
  duration: positive,
  size: count,
  bitrate: positive.nullable(),
  video: z.object({
    index: count,
    codec: z.string().min(1),
    width: count.positive(),
    height: count.positive(),
    displayAspectRatio: label,
    sampleAspectRatio: label,
    frameRate: positive.nullable(),
    variableFrameRate: z.boolean(),
    bitDepth: count.positive().nullable(),
    hdr: z.enum(["none", "PQ", "HLG"]),
    interlaced: z.boolean(),
    rotation: z.number(),
  }),
  audio: z.array(track.extend({ channels: count.nullable(), layout: label })),
  subtitles: z.array(
    track.extend({
      forced: z.boolean(),
      type: z.enum(["text", "bitmap", "unknown"]),
    }),
  ),
  chapters: count,
});

export type MediaInfo = z.infer<typeof mediaInfoSchema>;
