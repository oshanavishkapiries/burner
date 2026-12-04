import { z } from "zod";

export const encodingPresets = ["1080p", "720p", "480p", "original"] as const;
export const encodingCodecs = ["h264", "h265"] as const;
export const encodingSpeeds = [
  "fastest",
  "faster",
  "balanced",
  "quality",
] as const;

export const encodingPresetSchema = z.enum(encodingPresets);
export const encodingCodecSchema = z.enum(encodingCodecs);
export const encodingSpeedSchema = z.enum(encodingSpeeds);
export const audioChoiceSchema = z.union([
  z.literal("default"),
  z.literal("all"),
  z.number().int().nonnegative(),
]);

export type EncodingPreset = z.infer<typeof encodingPresetSchema>;
export type EncodingCodec = z.infer<typeof encodingCodecSchema>;
export type EncodingSpeed = z.infer<typeof encodingSpeedSchema>;
export type AudioChoice = z.infer<typeof audioChoiceSchema>;

export const encodingPresetLabels = {
  "1080p": "1080p",
  "720p": "720p",
  "480p": "480p",
  original: "Original",
} satisfies Record<EncodingPreset, string>;

export const encodingCodecLabels = {
  h264: "H.264",
  h265: "H.265",
} satisfies Record<EncodingCodec, string>;

export const encodingSpeedLabels = {
  fastest: "Fastest",
  faster: "Faster",
  balanced: "Balanced",
  quality: "Better quality",
} satisfies Record<EncodingSpeed, string>;

export const encoderPresets = {
  fastest: "veryfast",
  faster: "faster",
  balanced: "medium",
  quality: "slow",
} satisfies Record<EncodingSpeed, string>;
