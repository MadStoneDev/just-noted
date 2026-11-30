// The redesign tokens (src/app/globals.css, docs/redesign/PLAN.md "Mockup
// colour → existing token"), light and dark values copied as they are. Keep
// these in step with globals.css; names drop the `--color-` prefix and use
// camelCase.

export interface ThemeColors {
  canvas: string;
  panel: string;
  raised: string;
  raisedSoft: string;
  hairline: string;
  borderControl: string;
  borderControlStrong: string;
  ink: string;
  ink2: string;
  ink3: string;
  ink4: string;
  ink5: string;
  ink6: string;
  accentFill: string;
  accentOnFill: string;
  accentText: string;
  accentTextSoft: string;
  accentTint: string;
  accentTintBorder: string;
  warn: string;
  warnTint: string;
  dangerStrong: string;
  dangerTint: string;
  dangerTintBorder: string;
}

export const light: ThemeColors = {
  canvas: "#FBFCFB",
  panel: "#F2F5F4",
  raised: "#FFFFFF",
  raisedSoft: "#EFF2F1",
  hairline: "#DFE4E2",
  borderControl: "#D2D8D6",
  borderControlStrong: "#C5CCCA",
  ink: "#131817",
  ink2: "#333B39",
  ink3: "#5C6664",
  ink4: "#5F6A68",
  ink5: "#656F6D",
  ink6: "#7C8785",
  accentFill: "#07736E",
  accentOnFill: "#FFFFFF",
  accentText: "#066661",
  accentTextSoft: "#066661",
  accentTint: "#E2F3F1",
  accentTintBorder: "#B4DEDA",
  warn: "#8A6608",
  warnTint: "#FDF6E3",
  dangerStrong: "#B3311F",
  dangerTint: "#FDEDEA",
  dangerTintBorder: "#F2C7BF",
};

export const dark: ThemeColors = {
  canvas: "#050606",
  panel: "#0A0C0C",
  raised: "#141818",
  raisedSoft: "#101313",
  hairline: "#1C2020",
  borderControl: "#262B2B",
  borderControlStrong: "#2B3130",
  ink: "#EEF1F0",
  ink2: "#CFD6D4",
  ink3: "#9AA3A1",
  ink4: "#889391",
  ink5: "#798483",
  ink6: "#4B5352",
  accentFill: "#0FB8B0",
  accentOnFill: "#04100F",
  accentText: "#0FB8B0",
  accentTextSoft: "#8FD8D3",
  accentTint: "#12211F",
  accentTintBorder: "#1D3A37",
  warn: "#E0B341",
  warnTint: "#1A1508",
  dangerStrong: "#E8624A",
  dangerTint: "#1C1210",
  dangerTintBorder: "#3D201B",
};

// Type scale: the web's floor is 12px label / 13px meta (typography-floor.test.ts).
export const type = {
  label: 12,
  meta: 13,
  body: 16,
  title: 17,
  heading: 22,
  display: 28,
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 6, md: 10, lg: 14 } as const;
