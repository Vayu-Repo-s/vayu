import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as echarts from "echarts";
import { ThemeProvider } from "@openuidev/dashboard-library";
import { Renderer } from "@openuidev/react-lang";
import {
  AREA_ALPHA,
  cartesianModel,
  PALETTE,
  PALETTES,
  TREND_STROKE,
  withAlpha,
} from "@/lib/charts/options";
import { axisLabels, formatValue, longLabel } from "@/lib/charts/format";
import { vayuDashboardLibrary } from "@/lib/vayuDashboardLibrary";
import {
  vayuDashboardDark as td,
  vayuDashboardLight as t,
} from "@/components/VayuThemeProvider";

const FIXTURES = path.join(__dirname, "../convex/fixtures/openui");
const data = (name: string) =>
  JSON.parse(readFileSync(path.join(FIXTURES, "data", `${name}.json`), "utf8"));
const node = (props: Record<string, unknown>) => ({
  type: "element",
  typeName: "Series",
  props,
});
const series = (name: string, values: unknown, mark?: string) =>
  node({ name, values, ...(mark ? { mark } : {}) });

type AnySeries = {
  name: string;
  type: string;
  data: unknown[];
  step?: string;
  smooth?: unknown;
  smoothMonotone?: string;
  color?: string;
  itemStyle?: { color?: unknown };
  connectNulls?: boolean;
  lineStyle?: { width?: number; color?: string; type?: unknown };
  areaStyle?: { color: { colorStops: { offset: number; color: string }[] } };
  symbolSize?: (v: unknown, p: { dataIndex: number }) => number;
};
const seriesOf = (option: unknown) =>
  (option as { series: AnySeries[] }).series;
const colorAt = (s: AnySeries, dataIndex: number) =>
  (s.itemStyle!.color as (p: { dataIndex: number; value: unknown }) => string)({
    dataIndex,
    value: s.data[dataIndex],
  });

/** Renders an option with ECharts' own server-side SVG renderer: it must draw without throwing. */
function drawSvg(option: unknown) {
  const chart = echarts.init(null, null, {
    renderer: "svg",
    ssr: true,
    width: 640,
    height: 320,
  });
  try {
    chart.setOption(option as echarts.EChartsOption);
    return chart.renderToSVGString();
  } finally {
    chart.dispose();
  }
}

describe("chart formatting", () => {
  it("groups rupees the Indian way and reads IST dates without shifting them", () => {
    expect(
      formatValue(123456.78, {
        type: "currency",
        currency: "INR",
        decimals: 2,
      }),
    ).toBe("₹1,23,456.78");
    expect(
      formatValue(-605, { type: "currency", currency: "INR", decimals: 2 }),
    ).toBe("-₹605.00");
    expect(formatValue(12345678, "currency-compact")).toBe("₹1.2Cr");
    expect(formatValue(null, "currency")).toBe("—");
    expect(formatValue(25000, "currency", { axis: true })).toBe("₹25K");
    expect(formatValue(0, "currency", { axis: true })).toBe("₹0");
    expect(formatValue(12500, "currency-precise", { axis: true })).toBe(
      "₹12.5K",
    );
    expect(formatValue(-0.17, "currency", { axis: true })).toBe("-₹0.17");
    expect(
      formatValue(-0.03, "currency-precise", { axis: true, step: 0.03 }),
    ).toBe("-₹0.03");
    expect(formatValue(0.005, "currency", { axis: true, step: 0.005 })).toBe(
      "₹0.005",
    );
    expect(formatValue(500, "currency", { axis: true })).toBe("₹500");
    expect(axisLabels(["2026-11-23", "2026-11-24"])).toEqual([
      "23 Nov",
      "24 Nov",
    ]);
    expect(axisLabels(["Mon", "Tue"])).toEqual(["Mon", "Tue"]);
    expect(longLabel("2026-11-24")).toBe("Tue, 24 Nov 2026");
  });
});

describe("cartesianModel", () => {
  it("keeps unknown P&L as gaps, never as zero, and colours days by sign", () => {
    const pnl = data("tracked--get_pnl--this_month");
    const dates = pnl.days.map((d: { date: string }) => d.date);
    const values = pnl.days.map(
      (d: { realizedRupees: number | null }) => d.realizedRupees,
    );
    const model = cartesianModel({
      labels: dates,
      series: [series("Realized P&L", values)],
      type: "bar",
      format: { type: "currency", currency: "INR", decimals: 2 },
    });
    const [bars] = seriesOf(model.option);
    expect(bars.data).toEqual(values);
    expect(bars.data.filter((v) => v === 0)).toHaveLength(0);
    const loss = values.findIndex((v: number | null) => v !== null && v < 0);
    const gain = values.findIndex((v: number | null) => v !== null && v > 0);
    expect(colorAt(bars, loss)).toBe(t.badMark);
    expect(colorAt(bars, gain)).toBe(t.goodMark);
    expect(model.table.rows[0][1]).toBe("—");
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it("draws lines straight (no overshoot past real values) and breaks them at gaps", () => {
    const model = cartesianModel({
      labels: ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"],
      series: [series("Cumulative P&L", [null, 205, null, 1337.5])],
      type: "line",
      curve: "smooth",
    });
    const [line] = seriesOf(model.option);
    expect(line.connectNulls).toBe(false);
    expect(line.smooth).toBe(false);
    expect(line.data).toEqual([null, 205, null, 1337.5]);
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it("draws a same-query limit as a step line and marks days over it", () => {
    const labels = ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"];
    const model = cartesianModel({
      labels,
      series: [
        series("Trades opened", [2, 3, 5, 0]),
        series("Daily trade limit", [3, 3, 3, null], "line"),
      ],
      type: "bar",
      format: "number",
      curve: "step",
    });
    const [trades, limit] = seriesOf(model.option);
    expect(limit.type).toBe("line");
    expect(limit.step).toBe("middle");
    expect(colorAt(trades, 1)).toBe(PALETTE[0]); // reached: not flagged
    expect(colorAt(trades, 2)).not.toBe(PALETTE[0]); // over the limit
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it("hides a series whose dates don't line up instead of putting it on the wrong days (layouts 04 and 07)", () => {
    const activity = data("tracked--get_activity--this_month");
    const tradeLimit = data("tracked--get_trade_limit--this_month");
    const model = cartesianModel({
      labels: activity.days.map((d: { date: string }) => d.date),
      series: [
        series(
          "Trades opened",
          activity.days.map((d: { tradesOpened: number }) => d.tradesOpened),
        ),
        series(
          "Daily trade limit",
          tradeLimit.days.map((d: { limit: number }) => d.limit),
          "bar",
        ),
      ],
      type: "bar",
      format: "number",
    });
    expect(seriesOf(model.option).map((s) => s.name)).toEqual([
      "Trades opened",
    ]);
    expect(model.notes.join(" ")).toMatch(/Daily trade limit.*isn’t shown/);
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it("uses the backend's per-day limit from get_activity", () => {
    const activity = data("tracked--get_activity--this_month");
    const model = cartesianModel({
      labels: activity.days.map((d: { date: string }) => d.date),
      series: [
        series(
          "Trades opened",
          activity.days.map((d: { tradesOpened: number }) => d.tradesOpened),
        ),
        series(
          "Daily trade limit",
          activity.days.map((d: { limit: number | null }) => d.limit),
          "line",
        ),
      ],
      type: "bar",
      format: "number",
      curve: "step",
    });
    const [, limit] = seriesOf(model.option);
    expect(limit.data.filter((v) => v !== null)).toEqual([3, 3, 3, 3]);
    expect(model.notes).toEqual([]);
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it("survives streaming and junk props", () => {
    expect(cartesianModel({ labels: undefined, series: undefined }).empty).toBe(
      true,
    );
    expect(
      cartesianModel({ labels: [], series: [series("x", [])] }).empty,
    ).toBe(true);
    expect(
      cartesianModel({
        labels: ["a", "b"],
        series: [series("x", [null, null])],
      }).empty,
    ).toBe(true);
    const model = cartesianModel({
      labels: ["a", "b", "c"],
      series: [
        series("x", ["1,200", Number.NaN, "oops"]),
        { junk: true },
        null,
      ],
      type: "bar",
      horizontal: true,
      references: [node({ label: "Target", value: 1000 })],
    });
    expect(seriesOf(model.option)[0].data).toEqual([1200, null, null]);
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it.each(["bar", "line"] as const)(
    "keeps y-axis tick labels unique for a single-day -₹0.17 %s chart",
    (type) => {
      const model = cartesianModel({
        labels: [
          "2026-11-23",
          "2026-11-24",
          "2026-11-25",
          "2026-11-26",
          "2026-11-27",
          "2026-11-28",
          "2026-11-29",
        ],
        series: [
          series("Daily realized P&L", [
            null,
            null,
            -0.17,
            null,
            null,
            null,
            null,
          ]),
        ],
        type,
        format: { type: "currency", currency: "INR", decimals: 2 },
      });
      const svg = drawSvg(model.option);
      const tickLabels = Array.from(
        svg.matchAll(/<text[^>]*>([^<]*₹[^<]*)<\/text>/g),
        (m) => m[1],
      );
      expect(tickLabels.length).toBeGreaterThanOrEqual(5);
      expect(new Set(tickLabels).size).toBe(tickLabels.length);
      expect(tickLabels).toContain("₹0");
      expect(tickLabels).toContain("-₹0.15");
      expect(tickLabels).not.toContain("-₹0");
    },
  );
});

describe("trend style (thin indigo line over a fading wash)", () => {
  const labels = [
    "2026-11-23",
    "2026-11-24",
    "2026-11-25",
    "2026-11-26",
    "2026-11-27",
  ];
  const cumulative = [205, -400, null, 1337.5, 2136.25];

  it("draws the first trend in #5E6AD2, 1.5px, straight, with a 16% → 0 gradient", () => {
    const model = cartesianModel({
      labels,
      series: [series("Cumulative P&L", cumulative)],
      type: "area",
    });
    const [area] = seriesOf(model.option);
    expect(area.type).toBe("line");
    expect(area.color).toBe("#5E6AD2");
    expect(area.lineStyle).toMatchObject({ width: 1.5, color: "#5E6AD2" });
    expect(area.smooth).toBe(false);
    expect(area.step).toBeUndefined();
    expect(area.areaStyle!.color.colorStops).toEqual([
      { offset: 0, color: "rgba(94,106,210,0.16)" },
      { offset: 1, color: "rgba(94,106,210,0)" },
    ]);
    expect(AREA_ALPHA).toBe(0.16);
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it("keeps gaps open and marks isolated samples", () => {
    const values = [null, 300, null, 1200, 1500];
    const model = cartesianModel({
      labels,
      series: [series("Cumulative P&L", values)],
      type: "area",
    });
    const [area] = seriesOf(model.option);
    expect(area.connectNulls).toBe(false);
    expect(area.data).toEqual(values);
    expect(area.symbolSize!(null, { dataIndex: 1 })).toBeGreaterThan(0); // alone between gaps
    expect(area.symbolSize!(null, { dataIndex: 3 })).toBe(0); // part of a run
    expect(model.table.rows[0][1]).toBe("—");
  });

  it("only the first line/area gets the trend stroke; bars, limits and later series keep theirs", () => {
    const model = cartesianModel({
      labels,
      series: [
        series("Trades opened", [2, 3, 5, 0, 1]),
        series("Daily trade limit", [3, 3, 3, 3, 3], "line"),
        series("Avg", [2, 2, 3, 2, 2], "line"),
        series("Other", [1, 1, 1, 1, 1], "line"),
      ],
      type: "bar",
      curve: "step",
    });
    const [bars, limit, avg, other] = seriesOf(model.option);
    expect(colorAt(bars, 0)).toBe(PALETTE[0]);
    expect(limit.lineStyle).toMatchObject({ type: [5, 4] });
    expect(limit.color).not.toBe(TREND_STROKE.light);
    expect(avg.color).toBe(TREND_STROKE.light);
    expect(other.color).toBe(PALETTE[1]);
  });

  it("keeps the chart's own type: a saved line stays a line (no wash), bars stay bars", () => {
    const line = seriesOf(
      cartesianModel({
        labels,
        series: [series("Cumulative P&L", cumulative)],
        type: "line",
      }).option,
    )[0];
    expect(line.areaStyle).toBeUndefined();
    expect(line.color).toBe(TREND_STROKE.light);
    const bars = seriesOf(
      cartesianModel({
        labels,
        series: [series("Realized P&L", cumulative)],
        type: "bar",
      }).option,
    )[0];
    expect(bars.type).toBe("bar");
    expect(colorAt(bars, 1)).toBe(t.badMark);
  });

  it("stays legible in dark mode", () => {
    const model = cartesianModel({
      labels,
      series: [series("Cumulative P&L", cumulative)],
      type: "area",
      mode: "dark",
    });
    const [area] = seriesOf(model.option);
    expect(area.color).toBe(TREND_STROKE.dark);
    expect(area.areaStyle!.color.colorStops[0].color).toBe(
      withAlpha(TREND_STROKE.dark, AREA_ALPHA),
    );
    const tooltip = (model.option as { tooltip: { backgroundColor: string } })
      .tooltip;
    expect(tooltip.backgroundColor).not.toBe(t.surface);
    expect(tooltip.backgroundColor).toBe(td.surface);
    expect(drawSvg(model.option)).toContain("<svg");
  });

  it("uses the dark palette and dark gain/loss marks in dark mode", () => {
    const multi = cartesianModel({
      labels,
      series: [
        series("Trades opened", [2, 3, 5, 0, 1]),
        series("Avg", [2, 2, 3, 2, 2], "bar"),
      ],
      type: "bar",
      mode: "dark",
    });
    const [first, second] = seriesOf(multi.option);
    expect(colorAt(first, 0)).toBe(PALETTES.dark[0]);
    expect(colorAt(second, 0)).toBe(PALETTES.dark[1]);
    const bars = seriesOf(
      cartesianModel({
        labels,
        series: [series("Realized P&L", cumulative)],
        type: "bar",
        mode: "dark",
      }).option,
    )[0];
    expect(colorAt(bars, 1)).toBe(td.badMark);
    expect(colorAt(bars, 0)).toBe(td.goodMark);
  });

  it("follows the Linear chart rules: no animation, solid sparse gridlines, compact tooltip", () => {
    const option = cartesianModel({
      labels,
      series: [series("Cumulative P&L", cumulative)],
      type: "area",
    }).option as {
      animation: boolean;
      yAxis: { splitLine: { lineStyle: { type: string; width: number } } };
      tooltip: { extraCssText: string; textStyle: { fontSize: number } };
    };
    expect(option.animation).toBe(false);
    expect(option.yAxis.splitLine.lineStyle).toMatchObject({
      type: "solid",
      width: 1,
    });
    expect(option.tooltip.extraCssText).toContain("border-radius:8px");
    expect(option.tooltip.textStyle.fontSize).toBe(12);
  });
});

describe("real dashboard layouts", () => {
  const layouts = readdirSync(path.join(FIXTURES, "layouts")).filter((f) =>
    f.endsWith(".openui"),
  );
  it.each(layouts)(
    "%s renders with the ECharts renderers without throwing",
    (file) => {
      const source = readFileSync(path.join(FIXTURES, "layouts", file), "utf8")
        .split("\n")
        .filter((line) => !line.startsWith("]]>openui:"))
        .join("\n");
      const html = renderToStaticMarkup(
        createElement(
          ThemeProvider,
          { mode: "light" },
          createElement(Renderer, {
            response: source,
            library: vayuDashboardLibrary,
          }),
        ),
      );
      expect(html).toContain("vayu-chart");
      expect(html).not.toContain("recharts");
    },
  );
});
