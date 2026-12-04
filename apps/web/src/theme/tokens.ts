// Burner colour tokens — Google-blue Material 3 scheme.
// Documented in docs/design-system.md and ADR 0013.

/** Brand accents for the logo, file icons and illustrations (same in both schemes). */
export const brand = {
  blue: "#4285F4",
  red: "#EA4335",
  yellow: "#FBBC04",
  green: "#34A853",
  grey: "#5F6368",
};

export const light = {
  primary: "#0B57D0",
  onPrimary: "#FFFFFF",
  primaryContainer: "#D3E3FD",
  onPrimaryContainer: "#041E49",
  secondaryContainer: "#C2E7FF",
  onSecondaryContainer: "#001D35",
  surface: "#FFFFFF",
  surfaceDim: "#F8FAFD",
  container: "#F0F4F9",
  containerHigh: "#E9EEF6",
  containerHighest: "#DDE3EA",
  onSurface: "#1F1F1F",
  onSurfaceVariant: "#444746",
  outline: "#747775",
  outlineVariant: "#C4C7C5",
  success: "#146C2E",
  successContainer: "#C4EED0",
  warning: "#8C4A00",
  warningContainer: "#FFEFC9",
  error: "#B3261E",
  errorContainer: "#F9DEDC",
  inverseSurface: "#303030",
  inverseOnSurface: "#F2F2F2",
};

export const dark: typeof light = {
  primary: "#A8C7FA",
  onPrimary: "#062E6F",
  primaryContainer: "#0842A0",
  onPrimaryContainer: "#D3E3FD",
  secondaryContainer: "#004A77",
  onSecondaryContainer: "#C2E7FF",
  surface: "#131314",
  surfaceDim: "#131314",
  container: "#1E1F20",
  containerHigh: "#282A2C",
  containerHighest: "#333537",
  onSurface: "#E3E3E3",
  onSurfaceVariant: "#C4C7C5",
  outline: "#8E918F",
  outlineVariant: "#444746",
  success: "#6DD58C",
  successContainer: "#0F5223",
  warning: "#FFBA43",
  warningContainer: "#5C3B00",
  error: "#F2B8B5",
  errorContainer: "#8C1D18",
  inverseSurface: "#E3E3E3",
  inverseOnSurface: "#303030",
};

export type Tones = typeof light;
