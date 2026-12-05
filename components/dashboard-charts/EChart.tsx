"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";

echarts.use([
  BarChart,
  LineChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  AriaComponent,
  SVGRenderer,
]);

/**
 * One ECharts instance bound to a div. It is created only once the div has a real size (a hidden
 * or collapsed card waits), follows the card's size, and takes new options in place: data changes
 * and dashboard edits animate, and series that disappear are removed (`replaceMerge`).
 */
export function EChart({
  option,
  className,
  onPickIndex,
  canPickIndex,
  horizontal = false,
}: {
  option: EChartsOption;
  className?: string;
  /**
   * A click anywhere in a category's column (a row when `horizontal`) gives
   * its index, so a by-day chart can open the day. Unset: no clicks.
   */
  onPickIndex?: (index: number) => void;
  /** Whether a column can be picked; others get no pointer. Default: all. */
  canPickIndex?: (index: number) => boolean;
  horizontal?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const optionRef = useRef(option);
  const pickRef = useRef({ onPickIndex, canPickIndex, horizontal });
  useEffect(() => {
    pickRef.current = { onPickIndex, canPickIndex, horizontal };
  });

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { width, height } = el.getBoundingClientRect();
        if (width < 1 || height < 1) return;
        if (!chartRef.current) {
          const chart = echarts.init(el, null, { renderer: "svg", width, height });
          chartRef.current = chart;
          chart.setOption(optionRef.current);
          // Picks the category under the pointer from anywhere in the plot,
          // not only on a bar or point (line points are tiny targets).
          const categoryAt = (x: number, y: number): number | null => {
            if (!chart.containPixel({ gridIndex: 0 }, [x, y])) return null;
            const value = chart.convertFromPixel({ gridIndex: 0 }, [x, y]) as number[];
            const index = pickRef.current.horizontal ? value?.[1] : value?.[0];
            if (typeof index !== "number" || !Number.isFinite(index)) return null;
            const canPick = pickRef.current.canPickIndex;
            return !canPick || canPick(index) ? index : null;
          };
          const zr = chart.getZr();
          zr.on("click", (e) => {
            const pick = pickRef.current.onPickIndex;
            if (!pick) return;
            const index = categoryAt(e.offsetX, e.offsetY);
            if (index !== null) pick(index);
          });
          zr.on("mousemove", (e) => {
            if (pickRef.current.onPickIndex && categoryAt(e.offsetX, e.offsetY) !== null) {
              zr.setCursorStyle("pointer");
            }
          });
        } else {
          chartRef.current.resize({ width, height });
        }
      });
    };
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    sync();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    optionRef.current = option;
    chartRef.current?.setOption(option, { replaceMerge: ["series", "xAxis", "yAxis"], lazyUpdate: true });
  }, [option]);

  return <div ref={ref} className={className} style={{ width: "100%", height: "100%", minHeight: 0 }} />;
}
