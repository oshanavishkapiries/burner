import type {
  AudioChoice,
  EncodingCodec,
  EncodingSpeed,
  MediaInfo,
} from "@burner/shared";
import {
  audioBitrate,
  selectedAudio,
  type EncodingProfile,
} from "./buildCommand.js";

export function outputBytes(
  media: MediaInfo,
  profile: EncodingProfile,
  audio: AudioChoice,
) {
  const audioKbps = selectedAudio(media, audio).reduce(
    (sum, track) => sum + audioBitrate(track),
    0,
  );
  return Math.ceil(
    (((profile.bitrate + audioKbps) * 1000 * media.duration) / 8) * 1.02,
  );
}

export const reservationBytes = (bytes: number) => 2 * bytes + 200_000_000;

export function estimateSeconds(
  media: MediaInfo,
  profile: EncodingProfile,
  fps: number | undefined,
) {
  if (!fps) return null;
  return Math.ceil(
    (media.duration *
      (media.video.frameRate ?? 25) *
      2 *
      profile.width *
      profile.height) /
      (fps * 1920 * 1080),
  );
}

export type EncodingSettings = {
  codec: EncodingCodec;
  audio: AudioChoice;
  speed: EncodingSpeed;
};
