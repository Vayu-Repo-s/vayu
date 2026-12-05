"use client";

import type { ReactNode } from "react";
import {
  ThemeProvider,
  createTheme,
  defaultLightTheme,
} from "@openuidev/react-ui";
import { useThemeMode, type ResolvedTheme } from "@/components/ThemeMode";

const typography = Object.fromEntries(
  Object.entries(defaultLightTheme)
    .filter(
      ([key, value]) =>
        key.startsWith("text") &&
        typeof value === "string" &&
        value.includes('"Inter"'),
    )
    .map(([key, value]) => [
      key,
      value.replace(
        '"Inter", sans-serif',
        'var(--font-inter), "Inter", sans-serif',
      ),
    ]),
);

const fonts = {
  fontBody: 'var(--font-inter), "Inter", sans-serif',
  fontHeading: 'var(--font-inter), "Inter", sans-serif',
  fontLabel: 'var(--font-inter), "Inter", sans-serif',
  fontNumbers: 'var(--font-inter), "Inter", sans-serif',
  fontCode: '"SFMono-Regular", Menlo, monospace',
  radiusM: "6px",
  radiusXl: "8px",
  radius3xl: "10px",
};

// Linear palette (vayu_design_skill); keep in step with :root and .dark in app/globals.css.
export const vayuLight = createTheme({
  background: "#ffffff",
  foreground: "#ffffff",
  popoverBackground: "#ffffff",
  textNeutralPrimary: "#171721",
  textNeutralSecondary: "#3c3f46",
  textNeutralTertiary: "#6b6f76",
  textNeutralLink: "#4f5bc3",
  textBrand: "#171721",
  interactiveAccentDefault: "#5e6ad2",
  interactiveAccentHover: "#4f5bc3",
  interactiveAccentPressed: "#444fb3",
  interactiveAccentDisabled: "#c5c9f0",
  textAccentPrimary: "#ffffff",
  textAccentSecondary: "#ffffff",
  textAccentTertiary: "#ffffff",
  borderDefault: "#e6e8eb",
  borderInteractive: "#dfe1e6",
  borderInteractiveEmphasis: "#8a8f98",
  borderInteractiveSelected: "#5e6ad2",
  textSuccessPrimary: "#297a57",
  successBackground: "#ecf6f1",
  textDangerPrimary: "#c83e4d",
  dangerBackground: "#fdf0f2",
  textAlertPrimary: "#9a5b00",
  alertBackground: "#fef6e7",
  textInfoPrimary: "#4f5bc3",
  infoBackground: "#eff0fb",
  chatUserResponseBg: "#f2f3f6",
  chatUserResponseText: "#171721",
  ...fonts,
  ...typography,
});

export const vayuDark = createTheme({
  background: "#101113",
  foreground: "#141518",
  popoverBackground: "#18191d",
  textNeutralPrimary: "#f4f5f8",
  textNeutralSecondary: "#c9ccd3",
  textNeutralTertiary: "#8a8f98",
  textNeutralLink: "#828fff",
  textBrand: "#f4f5f8",
  interactiveAccentDefault: "#5e6ad2",
  interactiveAccentHover: "#6e7ae2",
  interactiveAccentPressed: "#525ec4",
  interactiveAccentDisabled: "#2c3060",
  textAccentPrimary: "#ffffff",
  textAccentSecondary: "#ffffff",
  textAccentTertiary: "#ffffff",
  borderDefault: "#222428",
  borderInteractive: "#292b30",
  borderInteractiveEmphasis: "#62666d",
  borderInteractiveSelected: "#5e6ad2",
  textSuccessPrimary: "#3dd68c",
  successBackground: "rgba(61, 214, 140, 0.12)",
  textDangerPrimary: "#f26372",
  dangerBackground: "rgba(242, 99, 114, 0.12)",
  textAlertPrimary: "#f5a623",
  alertBackground: "rgba(245, 166, 35, 0.12)",
  textInfoPrimary: "#828fff",
  infoBackground: "rgba(94, 106, 210, 0.18)",
  chatUserResponseBg: "#1c1d21",
  chatUserResponseText: "#f4f5f8",
  ...fonts,
  ...typography,
});

const dashboardShared = {
  areaWash: "0.16",
  radius: "8px",
  radiusMd: "8px",
  radiusSm: "6px",
  spaceXs: "8px",
  spaceSm: "12px",
  spaceMd: "16px",
  spaceLg: "20px",
  spaceXl: "24px",
  space2xl: "36px",
};

export const vayuDashboardLight = {
  ...dashboardShared,
  page: "#ffffff",
  surface: "#ffffff",
  surfaceSubtle: "#f7f8fa",
  border: "#e6e8eb",
  borderStrong: "#dfe1e6",
  ink: "#171721",
  inkSecondary: "#3c3f46",
  inkMuted: "#6b6f76",
  accent: "#5e6ad2",
  accentInk: "#ffffff",
  grid: "#efeff2",
  // Categorical: Linear indigo first, then the harmonized series.
  series1: "#5e6ad2",
  series2: "#26b5ce",
  series3: "#e5a000",
  series4: "#d6409f",
  series5: "#30a46c",
  series6: "#8e4ec6",
  series7: "#8a8f98",
  series8: "#e5484d",
  mutedMark: "#c9ccd3",
  // Sequential: indigo ramp.
  seq1: "#f5f6fd",
  seq2: "#e6e8fa",
  seq3: "#cfd3f5",
  seq4: "#b4baee",
  seq5: "#98a0e6",
  seq6: "#7d86dc",
  seq7: "#5e6ad2",
  seq8: "#4f5bc3",
  seq9: "#3a44a0",
  // Diverging: loss red -> neutral -> gain green.
  div1: "#c83e4d",
  div2: "#e5484d",
  div3: "#f0959a",
  div4: "#f8cdd0",
  div5: "#eceef2",
  div6: "#c6e8d5",
  div7: "#8fd0ad",
  div8: "#30a46c",
  div9: "#297a57",
  neutralSoft: "#f7f8fa",
  mapLand: "#f2f3f6",
  good: "#297a57",
  goodMark: "#30a46c",
  bad: "#c83e4d",
  badMark: "#e5484d",
  warning: "#9a5b00",
  warningSoft: "#fef6e7",
  warningMark: "#e5a000",
  info: "#4f5bc3",
  shadow: "none",
  shadowPop: "0 4px 16px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.04)",
};

export const vayuDashboardDark: typeof vayuDashboardLight = {
  ...dashboardShared,
  areaWash: "0.18",
  page: "#101113",
  surface: "#18191d",
  surfaceSubtle: "#151619",
  border: "#222428",
  borderStrong: "#292b30",
  ink: "#f4f5f8",
  inkSecondary: "#c9ccd3",
  inkMuted: "#8a8f98",
  accent: "#6e7ae2",
  accentInk: "#ffffff",
  grid: "rgba(255,255,255,0.06)",
  series1: "#6e7ae2",
  series2: "#3cc4dc",
  series3: "#f5a623",
  series4: "#e66bb5",
  series5: "#3dd68c",
  series6: "#a77bd8",
  series7: "#8a8f98",
  series8: "#f26372",
  mutedMark: "#3a3d44",
  seq1: "#17192a",
  seq2: "#1e2138",
  seq3: "#272b4d",
  seq4: "#323866",
  seq5: "#404785",
  seq6: "#525ca8",
  seq7: "#6e7ae2",
  seq8: "#8f99ee",
  seq9: "#b4bbf5",
  div1: "#f26372",
  div2: "#d9505c",
  div3: "#8f3a44",
  div4: "#4a2328",
  div5: "#26282d",
  div6: "#1f4232",
  div7: "#2a6e4c",
  div8: "#30a46c",
  div9: "#3dd68c",
  neutralSoft: "#151619",
  mapLand: "#1c1d21",
  good: "#3dd68c",
  goodMark: "#30a46c",
  bad: "#f26372",
  badMark: "#e5484d",
  warning: "#f5a623",
  warningSoft: "rgba(245,166,35,0.12)",
  warningMark: "#f5a623",
  info: "#828fff",
  shadow: "none",
  shadowPop: "0 8px 28px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.06)",
};

export function dashboardThemeFor(mode: ResolvedTheme) {
  return mode === "dark" ? vayuDashboardDark : vayuDashboardLight;
}

export function VayuThemeProvider({ children }: { children: ReactNode }) {
  const { resolved } = useThemeMode();
  // Mode changes swap the injected theme in place; nothing below remounts.
  return (
    <ThemeProvider mode={resolved} lightTheme={vayuLight} darkTheme={vayuDark}>
      {children}
    </ThemeProvider>
  );
}
