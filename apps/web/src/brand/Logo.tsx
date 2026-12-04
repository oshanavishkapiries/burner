import { Box, Stack } from "@mui/material";
import { displayFont } from "../theme/theme.js";

/** The Burner mark (assets/brand/burner-mark.svg, exported to public/). */
function BrandMark({ size }: { size: number }) {
  return (
    <Box
      component="img"
      src="/assets/brand/burner-mark.svg"
      alt=""
      width={size}
      height={size}
      sx={{ display: "block", flexShrink: 0 }}
    />
  );
}

/** Mark + "Burner" wordmark, like "Google Drive" in the Drive app bar. */
export function Logo({ large = false }: { large?: boolean }) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={large ? 1.5 : 1}
      aria-label="Burner"
      role="img"
    >
      <BrandMark size={large ? 72 : 36} />
      <Box
        component="span"
        aria-hidden
        sx={{
          fontFamily: displayFont,
          fontSize: large ? 56 : 22,
          fontWeight: 400,
          lineHeight: 1,
          letterSpacing: large ? "-1.5px" : "-0.2px",
          color: "text.secondary",
        }}
      >
        Burner
      </Box>
    </Stack>
  );
}
