import { z } from "zod";

export const subtitleStyleSchema = z.object({
  font: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[^,\p{Cc}]+$/u),
  size: z.union([z.enum(["S", "M", "L", "XL"]), z.number().min(1).max(25)]),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  outlineColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  outlineWidth: z.number().min(0).max(20),
  shadow: z.boolean(),
  box: z.boolean(),
  boxOpacity: z.number().min(0).max(100),
  bold: z.boolean(),
  position: z.enum(["bottom", "top"]),
  marginPct: z.number().min(0).max(40),
  overrideAss: z.boolean(),
});

export const defaultSubtitleStyle: z.infer<typeof subtitleStyleSchema> = {
  font: "Noto Sans Sinhala",
  size: "M",
  color: "#ffffff",
  outlineColor: "#000000",
  outlineWidth: 2,
  shadow: true,
  box: false,
  boxOpacity: 60,
  bold: false,
  position: "bottom",
  marginPct: 5,
  overrideAss: false,
};

export const subtitleSourceSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("file"),
    fileId: z.string().uuid(),
    encoding: z.string().max(80).optional(),
  }),
  z.object({
    type: z.literal("embedded"),
    videoFileId: z.string().uuid(),
    streamIndex: z.number().int().nonnegative(),
  }),
]);

export const subtitleRenderSpecSchema = z.object({
  source: subtitleSourceSchema,
  kind: z.enum(["text", "image"]),
  shiftMs: z.number().int().min(-600000).max(600000),
  style: subtitleStyleSchema,
});

export type SubtitleRenderSpec = z.infer<typeof subtitleRenderSpecSchema>;
export type SubtitleOption = {
  source: SubtitleRenderSpec["source"];
  kind: SubtitleRenderSpec["kind"];
  origin: "uploaded" | "companion" | "embedded";
  name: string;
};
export type SubtitleCue = { startMs: number; endMs: number; text: string };
export type SubtitleInfo = {
  kind: SubtitleRenderSpec["kind"];
  format: string;
  encoding: string | null;
  cueCount: number;
  skipped: number;
  cues: SubtitleCue[];
  warnings: string[];
};
