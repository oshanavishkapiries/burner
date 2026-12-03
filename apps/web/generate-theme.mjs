import {
  argbFromHex,
  hexFromArgb,
  themeFromSourceColor,
} from "@material/material-color-utilities";
import { writeFileSync } from "node:fs";

const { palettes, schemes } = themeFromSourceColor(argbFromHex("#3b604b"));
const roles = (mode) => {
  const scheme = schemes[mode];
  return Object.fromEntries(
    [
      ["primary", scheme.primary],
      ["onPrimary", scheme.onPrimary],
      ["surface", scheme.surface],
      ["onSurface", scheme.onSurface],
      ["onSurfaceVariant", scheme.onSurfaceVariant],
      ["outline", scheme.outline],
      ["container", palettes.neutral.tone(mode === "light" ? 94 : 12)],
    ].map(([name, value]) => [name, hexFromArgb(value)]),
  );
};
writeFileSync(
  new URL("./src/theme/tokens.ts", import.meta.url),
  ["light", "dark"]
    .map(
      (mode) =>
        `export const ${mode} = ${JSON.stringify(roles(mode), null, 2)};\n`,
    )
    .join("\n"),
);
