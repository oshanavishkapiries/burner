import type {
  AudioChoice,
  EncodingCodec,
  EncodingPreset,
  EncodingSpeed,
  JobState,
  LibraryFile,
  SubtitleRenderSpec,
} from "@barner/shared";
import type { Api } from "./FilesPage.js";

export type EncodingRequest = {
  presets: EncodingPreset[];
  codec: EncodingCodec;
  audio: AudioChoice;
  speed: EncodingSpeed;
  subtitle?: SubtitleRenderSpec;
};
export type PreviewResult = { file: LibraryFile; noCues: boolean };
export type EncodingDetails = {
  presets: EncodingPreset[];
  defaultPreset: EncodingPreset;
  defaultCodec: EncodingCodec;
  speeds: Record<EncodingCodec, EncodingSpeed>;
  slowJobHours: number;
  outputs: {
    preset: EncodingPreset;
    codec: EncodingCodec;
    file: LibraryFile;
  }[];
  burns: {
    id: string;
    preset: EncodingPreset;
    codec: EncodingCodec;
    state: JobState;
    progress: number;
    bytes: number;
    phase?: string | null;
    speed?: string | null;
    etaSeconds?: number | null;
    waitReason?: string | null;
  }[];
  preview: PreviewResult | null;
};
export type Estimate = {
  preset: EncodingPreset;
  bytes: number;
  seconds: number | null;
  available: boolean;
};
export type Estimates = {
  estimates: Estimate[];
  faster: Estimate[] | null;
  fasterSpeed: EncodingSpeed | null;
  measuring: boolean;
};

export async function encodingJson<T>(
  api: Api,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await api(
    path,
    body === undefined
      ? { signal }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        },
  );
  const result = (await response.json().catch(() => undefined)) as
    (T & { message?: string }) | undefined;
  if (!response.ok || result === undefined)
    throw new Error(
      result?.message || "Could not contact the encoding service.",
    );
  return result;
}

export function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Try again.";
}

export function downloadUrl(file: LibraryFile) {
  return file.status === "ready" &&
    file.link?.url &&
    (file.link.expiresAt === null || file.link.expiresAt > Date.now())
    ? file.link.url
    : undefined;
}
