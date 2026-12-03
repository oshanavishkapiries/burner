import { createTheme } from "@mui/material/styles";
import { light, dark } from "./tokens.js";

export function barnerTheme(isDark: boolean) {
  const tones = isDark ? dark : light;
  return createTheme({
    palette: {
      mode: isDark ? "dark" : "light",
      primary: { main: tones.primary, contrastText: tones.onPrimary },
      background: { default: tones.surface, paper: tones.container },
      text: { primary: tones.onSurface, secondary: tones.onSurfaceVariant },
      divider: tones.outline,
    },
    typography: { fontFamily: 'Roboto, "Noto Sans Sinhala", sans-serif' },
    shape: { borderRadius: 16 },
    components: {
      MuiButton: {
        styleOverrides: { root: { textTransform: "none", borderRadius: 100 } },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 16,
            "& input::placeholder": { color: tones.onSurfaceVariant, opacity: 1 },
          },
        },
      },
    },
  });
}
