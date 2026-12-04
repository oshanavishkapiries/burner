// Colour-coded file and job icons (docs/design-system.md).
import { Box } from "@mui/material";
import type { FileKind, JobKind } from "@burner/shared";
import { brand } from "../theme/tokens.js";

type Kind = FileKind | JobKind | "archive";

const kinds: Record<Kind, [glyph: string, colour: string]> = {
  video: ["movie", brand.red],
  subtitle: ["subtitles", brand.blue],
  output: ["movie_edit", brand.green],
  preview: ["play_circle", brand.yellow],
  archive: ["folder_zip", brand.grey],
  transfer: ["download", brand.red],
  extract: ["folder_zip", brand.grey],
  analyse: ["frame_inspect", brand.blue],
  burn: ["local_fire_department", brand.green],
};

/** A file or job glyph on a tinted rounded square, coloured by kind. */
export function KindIcon({ kind, size = 40 }: { kind: Kind; size?: number }) {
  const [glyph, colour] = kinds[kind];
  return (
    <Box
      aria-hidden
      data-kind={kind}
      sx={{
        display: "grid",
        placeItems: "center",
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: `${Math.round(size * 0.3)}px`,
        bgcolor: colour + "1F",
        color: colour,
        "& span": { fontSize: Math.round(size * 0.6), fontVariationSettings: '"FILL" 1' },
      }}
    >
      <span className="material-symbols-rounded">{glyph}</span>
    </Box>
  );
}
