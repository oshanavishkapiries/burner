// Original decorative illustrations (Google illustration style: flat shapes,
// brand accents, soft ground shadow). Neutrals come from the theme so they
// work in light and dark schemes. Documented in docs/design-system.md.
import { Box, useTheme } from "@mui/material";
import type { ReactNode } from "react";

function Frame({ children, height }: { children: ReactNode; height: number }) {
  return (
    <Box
      component="svg"
      viewBox="0 0 240 180"
      aria-hidden="true"
      focusable="false"
      data-illustration
      sx={{ display: "block", height, width: (height * 240) / 180, maxWidth: "100%" }}
    >
      {children}
    </Box>
  );
}

function usePalette() {
  const { tones, brand, mode } = useTheme().palette;
  return {
    ...brand,
    lightBlue: mode === "dark" ? "#7FA6E8" : "#8AB4F8",
    paper: mode === "dark" ? tones.containerHighest : "#FFFFFF",
    line: tones.outlineVariant,
    shade: tones.containerHigh,
    ink: tones.onSurfaceVariant,
  };
}

function Sparkle({ x, y, colour }: { x: number; y: number; colour: string }) {
  return (
    <g stroke={colour} strokeWidth="3" strokeLinecap="round">
      <line x1={x} y1={y - 10} x2={x} y2={y - 4} />
      <line x1={x + 6} y1={y - 2} x2={x + 12} y2={y - 6} />
      <line x1={x + 4} y1={y + 6} x2={x + 10} y2={y + 8} />
    </g>
  );
}

/** Empty Files list: a folder with a video and a subtitle sheet. */
export function EmptyFilesIllustration({ height = 168 }: { height?: number }) {
  const c = usePalette();
  return (
    <Frame height={height}>
      <ellipse cx="120" cy="162" rx="86" ry="7" fill={c.shade} />
      <path d="M46 60a10 10 0 0 1 10-10h34l12 12h72a10 10 0 0 1 10 10v84H46z" fill={c.blue} />
      <g transform="rotate(-9 104 70)">
        <rect x="66" y="40" width="74" height="54" rx="9" fill={c.red} />
        <path d="M96 56v22l18-11z" fill="#FFFFFF" strokeLinejoin="round" stroke="#FFFFFF" strokeWidth="3" />
      </g>
      <g transform="rotate(7 150 64)">
        <rect x="122" y="30" width="58" height="72" rx="7" fill={c.paper} stroke={c.line} strokeWidth="2" />
        <rect x="132" y="70" width="22" height="7" rx="3.5" fill={c.blue} />
        <rect x="156" y="70" width="14" height="7" rx="3.5" fill={c.red} />
        <rect x="132" y="82" width="16" height="7" rx="3.5" fill={c.green} />
        <rect x="150" y="82" width="20" height="7" rx="3.5" fill={c.yellow} />
        <rect x="132" y="44" width="38" height="5" rx="2.5" fill={c.line} />
        <rect x="132" y="55" width="28" height="5" rx="2.5" fill={c.line} />
      </g>
      <path
        d="M40 92h160l-12 64H52z"
        fill={c.lightBlue}
        stroke={c.lightBlue}
        strokeWidth="8"
        strokeLinejoin="round"
      />
      <rect x="84" y="118" width="72" height="8" rx="4" fill="#FFFFFF" opacity="0.7" />
      <Sparkle x={190} y={40} colour={c.yellow} />
    </Frame>
  );
}

/** Empty Jobs list: a calm checklist and a clock. */
export function EmptyJobsIllustration({ height = 168 }: { height?: number }) {
  const c = usePalette();
  const rows = [
    [62, c.green],
    [92, c.blue],
    [122, c.yellow],
  ] as const;
  return (
    <Frame height={height}>
      <ellipse cx="120" cy="164" rx="86" ry="7" fill={c.shade} />
      <rect x="58" y="30" width="118" height="128" rx="16" fill={c.paper} stroke={c.line} strokeWidth="2" />
      <rect x="94" y="22" width="46" height="16" rx="8" fill={c.lightBlue} />
      {rows.map(([y, colour]) => (
        <g key={y}>
          <circle cx="84" cy={y + 4} r="10" fill={colour} />
          <path
            d={`M79 ${y + 4}l3.5 3.5 6.5-7`}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="102" y={y - 2} width="58" height="7" rx="3.5" fill={c.line} />
          <rect x="102" y={y + 9} width="36" height="5" rx="2.5" fill={c.shade} />
        </g>
      ))}
      <circle cx="182" cy="128" r="28" fill={c.red} />
      <circle cx="182" cy="128" r="20" fill={c.paper} />
      <path d="M182 115v13l9 6" fill="none" stroke={c.ink} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <Sparkle x={40} y={56} colour={c.yellow} />
    </Frame>
  );
}

/** Page not found: a magnifier over an empty screen. */
export function NotFoundIllustration({ height = 168 }: { height?: number }) {
  const c = usePalette();
  return (
    <Frame height={height}>
      <ellipse cx="120" cy="164" rx="86" ry="7" fill={c.shade} />
      <rect x="36" y="30" width="136" height="100" rx="14" fill={c.yellow} />
      <rect x="48" y="42" width="112" height="76" rx="8" fill={c.paper} />
      <rect x="66" y="94" width="40" height="8" rx="4" fill={c.line} />
      <rect x="110" y="94" width="32" height="8" rx="4" fill={c.line} />
      <rect x="78" y="106" width="52" height="6" rx="3" fill={c.shade} />
      <rect x="92" y="130" width="24" height="18" fill={c.line} />
      <rect x="74" y="146" width="60" height="8" rx="4" fill={c.line} />
      <line x1="184" y1="122" x2="206" y2="146" stroke={c.red} strokeWidth="12" strokeLinecap="round" />
      <circle cx="166" cy="102" r="30" fill={c.lightBlue} opacity="0.45" />
      <circle cx="166" cy="102" r="30" fill="none" stroke={c.blue} strokeWidth="9" />
      <path
        d="M158 94a8 8 0 1 1 11 7.4c-2 .8-3 2.4-3 4.6v1"
        fill="none"
        stroke={c.blue}
        strokeWidth="5"
        strokeLinecap="round"
      />
      <circle cx="166" cy="115" r="3.2" fill={c.blue} />
      <Sparkle x={34} y={22} colour={c.green} />
    </Frame>
  );
}

/** Sign-in: a monitor playing a subtitled video and a padlock. */
export function SignInIllustration({ height = 140 }: { height?: number }) {
  const c = usePalette();
  return (
    <Frame height={height}>
      <ellipse cx="120" cy="164" rx="86" ry="7" fill={c.shade} />
      <rect x="40" y="24" width="152" height="106" rx="14" fill={c.blue} />
      <rect x="51" y="35" width="130" height="84" rx="7" fill={c.paper} />
      <path d="M106 54v26l22-13z" fill={c.yellow} stroke={c.yellow} strokeWidth="5" strokeLinejoin="round" />
      <rect x="80" y="92" width="40" height="8" rx="4" fill={c.blue} />
      <rect x="123" y="92" width="28" height="8" rx="4" fill={c.red} />
      <rect x="72" y="104" width="44" height="8" rx="4" fill={c.green} />
      <rect x="119" y="104" width="40" height="8" rx="4" fill={c.yellow} />
      <rect x="104" y="130" width="24" height="18" fill={c.line} />
      <rect x="84" y="146" width="64" height="8" rx="4" fill={c.line} />
      <circle cx="194" cy="128" r="24" fill={c.green} />
      <path d="M186 124v-6a8 8 0 0 1 16 0v6" fill="none" stroke="#FFFFFF" strokeWidth="4" />
      <rect x="182" y="123" width="24" height="18" rx="4" fill="#FFFFFF" />
      <circle cx="194" cy="132" r="2.6" fill={c.green} />
      <Sparkle x={30} y={30} colour={c.red} />
    </Frame>
  );
}
