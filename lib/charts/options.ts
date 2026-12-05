// Pure ECharts option builders for the dashboard's TimeSeries and Bars. Kept free of React and of
// the ECharts runtime so they can be unit-tested against real dashboard fixtures.
import type { EChartsOption } from "echarts";
import {
  vayuDashboardDark,
  vayuDashboardLight,
} from "@/components/VayuThemeProvider";
import { axisLabels, formatValue, longLabel } from "./format";
import {
  allIntegers,
  cleanMarkers,
  cleanReferences,
  cleanSeries,
  hasData,
  toLabels,
  type CleanReference,
  type CleanSeries,
  type Mark,
} from "./normalize";

export type ChartMode = "light" | "dark";
const paletteOf = (t: typeof vayuDashboardLight) => [
  t.series1,
  t.series2,
  t.series3,
  t.series4,
  t.series5,
  t.series6,
  t.series7,
  t.series8,
];
/** Categorical series colours per mode (Linear indigo first). */
export const PALETTES = {
  light: paletteOf(vayuDashboardLight),
  dark: paletteOf(vayuDashboardDark),
} as const;
/** Light palette; kept for callers that only need the light series. */
export const PALETTE = PALETTES.light;

/** The first line/area of a chart: Linear indigo, a step lighter on dark so it stays legible. */
export const TREND_STROKE = { light: "#5E6AD2", dark: "#6E7AE2" } as const;
/** Strongest point of the area gradient under a trend (it fades to 0 at the baseline). Skill: 14–18%. */
export const AREA_ALPHA = 0.16;

/** Chrome colours per mode, from the dashboard themes (which mirror the CSS tokens). */
const chromeOf = (t: typeof vayuDashboardLight, pointer: string) => ({
  ink: t.ink,
  inkSecondary: t.inkSecondary,
  inkMuted: t.inkMuted,
  grid: t.grid,
  axis: t.borderStrong,
  surface: t.surface,
  border: t.border,
  shadow: t.shadowPop,
  pointer,
  good: t.goodMark,
  bad: t.badMark,
  over: t.series3, // amber: over the day's limit (a fact, not a verdict)
});
const CHROME = {
  light: chromeOf(vayuDashboardLight, "rgba(94,106,210,0.06)"),
  dark: chromeOf(vayuDashboardDark, "rgba(110,122,226,0.10)"),
} as const;

/** `#RRGGBB` at an opacity, as rgba (exact, unlike hex-alpha rounding). */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
const FONT = 'var(--font-inter), "Inter", system-ui, sans-serif';

export interface CartesianInput {
  labels: unknown;
  series: unknown;
  references?: unknown;
  markers?: unknown;
  format?: unknown;
  /** Default mark for series without their own. */
  type?: Mark;
  stacked?: unknown;
  curve?: unknown;
  horizontal?: boolean;
  /** [aboveLabel, belowLabel]: colour one series by sign. */
  diverging?: unknown;
  /** Page colour mode; default light. */
  mode?: ChartMode;
  expanded?: boolean;
}

export interface ChartModel {
  option: EChartsOption | null;
  /** Shown under the chart, e.g. a series hidden because its dates don't match. */
  notes: string[];
  /** For the visually hidden data table. */
  table: { head: string[]; rows: string[][] };
  empty: boolean;
}

const SIGNED_NAME = /p&l|pnl|profit|loss|return/i;

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

function percentShares(series: CleanSeries[], count: number): CleanSeries[] {
  const totals = Array.from({ length: count }, (_, j) =>
    series.reduce((sum, s) => sum + Math.abs(s.values[j] ?? 0), 0),
  );
  return series.map((s) => ({
    ...s,
    values: s.values.map((v, j) =>
      v === null || !totals[j] ? null : (Math.abs(v) / totals[j]) * 100,
    ),
  }));
}

function estimateValueStep(
  series: CleanSeries[],
  limit: CleanSeries | undefined,
  references: CleanReference[],
  stacked: boolean,
  percent: boolean,
  count: number,
): number | undefined {
  let min = 0;
  let max = percent ? 100 : 0;
  for (const r of references) {
    min = Math.min(min, r.value);
    max = Math.max(max, r.value);
  }
  if (stacked) {
    for (let j = 0; j < count; j++) {
      let pos = 0;
      let neg = 0;
      for (const s of series) {
        const v = s.values[j];
        if (v === null) continue;
        if (s === limit) {
          min = Math.min(min, v);
          max = Math.max(max, v);
        } else if (v >= 0) pos += v;
        else neg += v;
      }
      min = Math.min(min, neg);
      max = Math.max(max, pos);
    }
  } else {
    for (const s of series) {
      for (const v of s.values) {
        if (v === null) continue;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    }
  }
  const span = max - min;
  return span > 0 ? span / 6 : undefined;
}

/** One TimeSeries or Bars chart as an ECharts option plus its accessible table and notes. */
export function cartesianModel(input: CartesianInput): ChartModel {
  const mode: ChartMode = input.mode === "dark" ? "dark" : "light";
  const c = CHROME[mode];
  const palette = PALETTES[mode];
  const LIMIT_COLOR = c.inkSecondary;
  const labels = toLabels(input.labels);
  const all = cleanSeries(labels, input.series);
  const notes: string[] = [];

  // A series whose length doesn't match the labels can only be lined up by position, which puts its
  // values on the wrong dates. Leave it out and say so, instead of drawing it misleadingly.
  const misaligned = all.filter((s) => s.misaligned);
  for (const s of misaligned) {
    notes.push(
      `“${s.name}” isn’t shown: its dates don’t match this chart’s. Ask Vayu AI to rebuild this chart.`,
    );
  }
  let series = all.filter((s) => !s.misaligned);

  const percent = input.stacked === "percent";
  const stacked = percent || input.stacked === true;
  const format = percent ? "percent" : input.format;
  const defaultMark: Mark = input.type ?? "line";
  const horizontal = !!input.horizontal;

  const head = ["Period", ...series.map((s) => s.name)];
  const rows = labels.map((label, j) => [
    label,
    ...series.map((s) => formatValue(s.values[j], format)),
  ]);
  const table = { head, rows };

  if (!labels.length || !series.length || !hasData(series)) {
    return { option: null, notes, table, empty: true };
  }
  if (percent) series = percentShares(series, labels.length);

  const markOf = (s: CleanSeries): Mark => {
    const multi = series.length > 1;
    // A cap such as "Daily trade limit" next to the counts reads as a step line, not a second bar.
    if (s.isLimit && multi && !horizontal) return "line";
    return s.mark ?? defaultMark;
  };
  const anyBar = series.some((s) => markOf(s) === "bar");
  const limit =
    series.length > 1
      ? series.find((s) => s.isLimit && markOf(s) === "line")
      : undefined;
  const counted = series.filter((s) => s !== limit && markOf(s) === "bar");
  const diverging = Array.isArray(input.diverging)
    ? input.diverging.map(String)
    : null;
  const signed = (s: CleanSeries) =>
    series.filter((x) => x !== limit).length === 1 &&
    markOf(s) === "bar" &&
    (diverging !== null ||
      s.values.some((v) => v !== null && v < 0) ||
      SIGNED_NAME.test(s.name));
  const integers = allIntegers(series);
  const curve = input.curve;
  const axisText = axisLabels(labels);

  const references = cleanReferences(input.references).filter(
    (r) => r.axis === "y",
  );
  const markers = horizontal ? [] : cleanMarkers(input.markers, labels);

  // The first line/area (not a limit line) is the chart's trend: it gets the Vayu trend stroke.
  const trend = series.find((s) => s !== limit && markOf(s) !== "bar");
  const colors = new Map<CleanSeries, string>();
  let colorIndex = 0;
  for (const s of series) {
    if (s === limit) colors.set(s, LIMIT_COLOR);
    else if (s === trend) colors.set(s, TREND_STROKE[mode]);
    else colors.set(s, palette[colorIndex++ % palette.length]);
  }
  const echartsSeries = series.map((s, i) => {
    const mark = markOf(s);
    const isLimitLine = s === limit;
    const color = colors.get(s)!;
    const base = {
      id: `s${i}:${s.name}`,
      name: s.name,
      data: s.values,
      emphasis: { focus: "none" as const },
      ...(stacked && !isLimitLine ? { stack: "total" } : {}),
    };
    const extras: Record<string, unknown> = {};
    if (i === 0 && (references.length || markers.length)) {
      extras.markLine = {
        silent: true,
        symbol: "none",
        animation: false,
        lineStyle: { color: c.inkMuted, type: [4, 4], width: 1 },
        label: { color: c.inkSecondary, fontFamily: FONT, fontSize: 11 },
        data: [
          ...references.map((r) => ({
            [horizontal ? "xAxis" : "yAxis"]: r.value,
            name: r.label,
            label: {
              formatter: `${r.label} ${formatValue(r.value, format)}`,
              position: "insideEndTop",
            },
          })),
          ...markers.map((m) => ({
            xAxis: axisText[labels.indexOf(m.at)],
            name: m.label,
            label: { formatter: m.label, position: "end" },
          })),
        ],
      };
    }
    if (mark === "bar") {
      const signColor = signed(s);
      const limitAt = (j: number) => (limit ? limit.values[j] : null);
      return {
        ...base,
        ...extras,
        type: "bar" as const,
        barMaxWidth: 28,
        barMinHeight: 0,
        itemStyle: {
          borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
          color: (p: { dataIndex: number; value: unknown }) => {
            const v = typeof p.value === "number" ? p.value : null;
            if (signColor && v !== null) return v < 0 ? c.bad : c.good;
            const cap = counted.includes(s) ? limitAt(p.dataIndex) : null;
            if (cap !== null && v !== null && v > cap) return c.over;
            return color;
          },
        },
      };
    }
    const lone = (j: number) =>
      s.values[j] !== null &&
      (s.values.length <= 2 ||
        (s.values[j - 1] == null && s.values[j + 1] == null));
    return {
      ...base,
      ...extras,
      type: "line" as const,
      color,
      connectNulls: false,
      // Always straight segments: ECharts' smoothing overshoots on spiky day-to-day P&L (a ₹9.6K best
      // day drew as a ₹11.5K peak), so "smooth" is drawn linear and every point sits on a real value.
      smooth: false,
      ...(isLimitLine || curve === "step" ? { step: "middle" as const } : {}),
      showSymbol: true,
      symbol: "circle",
      symbolSize: (_: unknown, p: { dataIndex: number }) =>
        lone(p.dataIndex) ? 7 : 0,
      // Thin trend strokes; the limit stays a dashed step.
      lineStyle: isLimitLine
        ? { width: 1.5, type: [5, 4], color }
        : { width: 1.5, color, cap: "round" as const, join: "round" as const },
      itemStyle: { color, borderColor: c.surface, borderWidth: 1.5 },
      ...(mark === "area" && !isLimitLine
        ? {
            // A translucent wash under the line: AREA_ALPHA at the line, fading to nothing. It breaks
            // with the line at gaps, so a missing day is never filled in.
            areaStyle: {
              opacity: 1,
              color: {
                type: "linear",
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: withAlpha(color, AREA_ALPHA) },
                  { offset: 1, color: withAlpha(color, 0) },
                ],
              },
            },
          }
        : {}),
    };
  });

  const tooltipFormatter = (params: unknown) => {
    const list = (Array.isArray(params) ? params : [params]) as {
      dataIndex: number;
    }[];
    const j = list[0]?.dataIndex ?? 0;
    let html = `<div style="font-weight:500;margin-bottom:4px">${esc(longLabel(labels[j] ?? ""))}</div>`;
    series.forEach((s) => {
      const color = colors.get(s)!;
      const v = s.values[j];
      const dot = signed(s) && v !== null ? (v < 0 ? c.bad : c.good) : color;
      const value =
        v === null
          ? `<span style="color:${c.inkMuted}">No value</span>`
          : esc(formatValue(v, format));
      html += `<div style="display:flex;align-items:center;gap:8px;line-height:20px"><span style="width:6px;height:6px;border-radius:999px;background:${dot};flex:none"></span><span style="color:${c.inkSecondary};flex:1">${esc(s.name)}</span><span style="font-weight:500;font-variant-numeric:tabular-nums;margin-left:12px">${value}</span></div>`;
    });
    if (limit) {
      const cap = limit.values[j];
      for (const s of counted) {
        const v = s.values[j];
        if (cap === null || v === null) continue;
        const note =
          v > cap
            ? `${formatValue(v - cap, format)} over the limit of ${formatValue(cap, format)}`
            : v === cap
              ? `Reached the limit of ${formatValue(cap, format)}`
              : null;
        if (note)
          html += `<div style="margin-top:6px;color:${c.inkMuted};font-size:12px">${esc(note)}</div>`;
      }
    }
    return html;
  };

  const axisStep = estimateValueStep(
    series,
    limit,
    references,
    stacked,
    percent,
    labels.length,
  );
  const valueAxis = {
    type: "value" as const,
    minInterval: integers ? 1 : undefined,
    max: percent ? 100 : undefined,
    axisLabel: {
      color: c.inkMuted,
      fontFamily: FONT,
      fontSize: 11,
      formatter: (v: number) =>
        formatValue(v, format, { axis: true, step: axisStep }),
    },
    // Sparse, solid 1px horizontal gridlines (skill: no dashed clutter).
    splitNumber: 4,
    splitLine: {
      lineStyle: { color: c.grid, type: "solid" as const, width: 1 },
    },
    axisLine: { show: false },
    axisTick: { show: false },
  };
  const categoryAxis = {
    type: "category" as const,
    data: axisText,
    boundaryGap: anyBar,
    inverse: horizontal,
    axisLine: { lineStyle: { color: c.axis } },
    axisTick: { show: false },
    axisLabel: {
      color: c.inkMuted,
      fontFamily: FONT,
      fontSize: 11,
      hideOverlap: true,
      ...(horizontal ? { width: 120, overflow: "truncate" as const } : {}),
    },
  };

  const showLegend = series.length > 1;
  const option: EChartsOption = {
    // No sweep or count-up: values appear as they are (skill motion rules).
    animation: false,
    textStyle: { fontFamily: FONT },
    aria: { enabled: true, decal: { show: false } },
    legend: {
      show: showLegend,
      ...(input.expanded ? { bottom: 0 } : { top: 0 }),
      left: 0,
      icon: "roundRect",
      itemWidth: 8,
      itemHeight: 8,
      itemGap: 16,
      textStyle: { color: c.inkMuted, fontSize: 12, fontFamily: FONT },
      selectedMode: false,
    },
    grid: {
      left: 4,
      right: 12,
      top: showLegend && !input.expanded ? 34 : 12,
      bottom: showLegend && input.expanded ? 34 : 4,
      containLabel: true,
    },
    tooltip: {
      trigger: "axis",
      confine: true,
      axisPointer: anyBar
        ? { type: "shadow", shadowStyle: { color: c.pointer } }
        : { type: "line", lineStyle: { color: c.axis } },
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      padding: [8, 12],
      textStyle: { color: c.ink, fontSize: 12, fontFamily: FONT },
      extraCssText: `box-shadow:${c.shadow};border-radius:8px;min-width:168px;font-variant-numeric:tabular-nums`,
      formatter: tooltipFormatter,
    },
    xAxis: horizontal ? valueAxis : categoryAxis,
    yAxis: horizontal ? categoryAxis : valueAxis,
    series: echartsSeries as EChartsOption["series"],
  };
  return { option, notes, table, empty: false };
}
