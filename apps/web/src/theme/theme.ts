import { alpha, createTheme } from "@mui/material/styles";
import { brand, dark, light, type Tones } from "./tokens.js";

declare module "@mui/material/styles" {
  interface Palette {
    tones: Tones;
    brand: typeof brand;
  }
  interface PaletteOptions {
    tones?: Tones;
    brand?: typeof brand;
  }
}

export const displayFont =
  '"Google Sans Flex Variable", "Google Sans", Roboto, "Noto Sans Sinhala", sans-serif';
const bodyFont = 'Roboto, "Noto Sans Sinhala", sans-serif';

export function barnerTheme(isDark: boolean) {
  const t = isDark ? dark : light;
  const display = { fontFamily: displayFont, fontWeight: 500 };
  return createTheme({
    palette: {
      mode: isDark ? "dark" : "light",
      primary: { main: t.primary, contrastText: t.onPrimary },
      secondary: { main: t.secondaryContainer, contrastText: t.onSecondaryContainer },
      success: { main: t.success },
      warning: { main: t.warning },
      error: { main: t.error },
      info: { main: t.primary },
      background: { default: t.surface, paper: t.container },
      text: { primary: t.onSurface, secondary: t.onSurfaceVariant },
      divider: t.outlineVariant,
      action: {
        hover: alpha(t.onSurface, 0.06),
        selected: alpha(t.primary, 0.1),
      },
      tones: t,
      brand,
    },
    typography: {
      fontFamily: bodyFont,
      h1: display,
      h2: display,
      h3: display,
      h4: { ...display, fontWeight: 400, letterSpacing: 0 },
      h5: { ...display, fontWeight: 400 },
      h6: display,
      button: { fontFamily: displayFont, fontWeight: 500, letterSpacing: 0.1 },
    },
    shape: { borderRadius: 16 },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: { backgroundColor: t.surface },
          "::selection": { backgroundColor: t.primaryContainer, color: t.onPrimaryContainer },
        },
      },
      MuiAppBar: {
        styleOverrides: {
          root: { backgroundColor: t.surface, color: t.onSurface, backgroundImage: "none" },
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
      MuiButton: {
        styleOverrides: {
          root: { textTransform: "none", borderRadius: 100, paddingInline: 18 },
          outlined: { borderColor: t.outline },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: ({ ownerState }) => ({
            fontFamily: displayFont,
            fontWeight: 500,
            borderRadius: 8,
            ...(ownerState.variant === "outlined" &&
              (!ownerState.color || ownerState.color === "default") && {
                borderColor: t.outline,
              }),
            ...(ownerState.variant === "filled" &&
              ownerState.color === "primary" && {
                backgroundColor: t.secondaryContainer,
                color: t.onSecondaryContainer,
                "&:hover, &.MuiChip-clickable:hover": {
                  backgroundColor: alpha(t.secondaryContainer, 0.8),
                },
              }),
            ...(ownerState.variant === "outlined" &&
              ownerState.color !== undefined &&
              ownerState.color !== "default" &&
              ownerState.color !== "primary" && {
                border: 0,
                backgroundColor: {
                  success: t.successContainer,
                  warning: t.warningContainer,
                  error: t.errorContainer,
                }[ownerState.color as "success" | "warning" | "error"],
                color: {
                  success: t.success,
                  warning: t.warning,
                  error: t.error,
                }[ownerState.color as "success" | "warning" | "error"],
              }),
          }),
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 16,
            "& input::placeholder": { color: t.onSurfaceVariant, opacity: 1 },
            "&:not(.Mui-focused):not(.Mui-error) .MuiOutlinedInput-notchedOutline": {
              borderColor: t.outline,
            },
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: { borderRadius: 28, backgroundColor: t.containerHigh },
        },
      },
      MuiDialogTitle: {
        styleOverrides: { root: { fontFamily: displayFont, fontWeight: 400, fontSize: 24 } },
      },
      MuiMenu: {
        styleOverrides: {
          paper: { borderRadius: 12, backgroundColor: t.containerHigh },
        },
      },
      MuiSnackbarContent: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            backgroundColor: t.inverseSurface,
            color: t.inverseOnSurface,
          },
        },
      },
      MuiAlert: { styleOverrides: { root: { borderRadius: 16 } } },
      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: 4, backgroundColor: t.primaryContainer },
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: { backgroundColor: t.inverseSurface, color: t.inverseOnSurface },
        },
      },
    },
  });
}
