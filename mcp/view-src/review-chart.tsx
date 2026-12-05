import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { LineChart, BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent, MarkPointComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";

echarts.use([LineChart, BarChart, GridComponent, TooltipComponent, MarkPointComponent, SVGRenderer]);

export type Point = { date: string; value: number | null; label: string };
export const rupees = (value: number) => value.toLocaleString("en-IN", { style: "currency", currency: "INR" });
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });

export function ReviewChart({ points, line, money, theme, onDay }: {
  points: Point[]; line: boolean; money: boolean; theme: string; onDay: (day: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = element.current!;
    const chart = echarts.init(node, undefined, { renderer: "svg" });
    const css = getComputedStyle(node);
    const color = (name: string) => css.getPropertyValue(name).trim();
    const accent = color(money ? "--profit" : "--activity");
    const last = points.findLastIndex(p => p.value !== null);
    const amount = (n: number) => (n < 0 ? "−" : "") + (money ? "₹" : "") + compact.format(Math.abs(n));
    chart.setOption({
      animation: false, textStyle: { fontFamily: "system-ui" },
      grid: { left: 48, right: line ? 63 : 17, top: 18, bottom: 26 },
      tooltip: { trigger: "axis", renderMode: "richText", confine: true, backgroundColor: color("--surface"),
        borderColor: color("--edge"), textStyle: { color: color("--ink") },
        formatter: (items: { dataIndex: number }[]) => {
          const point = points[items[0]?.dataIndex];
          return point ? point.date + "\n" + point.label : "";
        } },
      xAxis: { type: "category", data: points.map(p => p.date), boundaryGap: !line, axisTick: { show: false },
        axisLine: { lineStyle: { color: color("--edge") } }, axisLabel: { color: color("--dim"), hideOverlap: true,
          formatter: (d: string) => new Date(d + "T12:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }) } },
      yAxis: { type: "value", splitNumber: 3, minInterval: money ? undefined : 1,
        axisLabel: { color: color("--dim"), formatter: amount }, splitLine: { lineStyle: { color: color("--guide") } } },
      series: [{ type: line ? "line" : "bar", data: points.map(p => p.value), smooth: false, connectNulls: false,
        symbol: "circle", symbolSize: 5, barMaxWidth: 22, itemStyle: { color: accent }, lineStyle: { width: 2 },
        markPoint: line && last >= 0 ? { symbol: "circle", symbolSize: 7,
          data: [{ coord: [last, points[last].value] }], label: { position: "right", color: accent, formatter: amount(points[last].value!) } } : undefined }]
    });
    chart.on("click", e => { if (typeof e.dataIndex === "number") onDay(points[e.dataIndex].date); });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(node);
    return () => { observer.disconnect(); chart.dispose(); };
  }, [points, line, money, theme, onDay]);
  return <div className="review-chart" ref={element} aria-hidden="true" />;
}
