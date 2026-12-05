"use client";

import { Component, createElement, useContext, useMemo, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { cartesianModel, type CartesianInput, type ChartMode } from "@/lib/charts/options";
import { nodeList, toLabels } from "@/lib/charts/normalize";
import { dayAtIndex, isDayChart } from "@/lib/charts/dayPick";
import { todayIst } from "@/lib/vayu";
import { OpenChartDayContext } from "./ChartDayContext";
import { ExpandedCardContext } from "./ExpandableCard";
import { EChart } from "./EChart";

/** The props OpenUI's Renderer passes every library component. */
export interface RenderedProps {
  props: Record<string, unknown>;
  renderNode: unknown;
  statementId?: string;
  bindSource?: unknown;
}

type Rendered = ComponentType<RenderedProps>;

/**
 * Features of the OpenUI grammar the ECharts renderers don't draw yet (compare-to-previous, interval
 * bands, forecasts). Charts using them keep the library's own renderer, so nothing a dashboard asks
 * for is silently dropped.
 */
export function needsOriginal(props: Record<string, unknown>): boolean {
  if (typeof props.forecastFrom === "string" && props.forecastFrom) return true;
  return nodeList(props.series).some(
    (s) =>
      (Array.isArray(s.previous) && s.previous.length > 0) ||
      (Array.isArray(s.lows) && s.lows.length > 0) ||
      (Array.isArray(s.highs) && s.highs.length > 0),
  );
}

class ChartBoundary extends Component<{ fallback: ReactNode; children: ReactNode; resetKey: string }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { failed: boolean; key: string },
  ) {
    // New props (a data refresh or an edit) get a fresh try.
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }
  componentDidCatch(error: unknown) {
    console.warn("[vayu] dashboard chart failed to render", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Unavailable() {
  return (
    <div className="openui-dashboard-chart vayu-chart-unavailable" role="status">
      <p>This chart couldn’t be drawn. Ask Vayu AI to rebuild it, or reset the dashboard.</p>
    </div>
  );
}

function stableKey(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return String(Math.random());
  }
}

/** "dark" while the page root carries the `.dark` class (the Tailwind dark variant), else "light". */
function subscribeMode(onChange: () => void) {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
const readMode = (): ChartMode => (document.documentElement.classList.contains("dark") ? "dark" : "light");
export function useChartMode(): ChartMode {
  return useSyncExternalStore(subscribeMode, readMode, () => "light");
}

function CartesianChart({ input }: { input: CartesianInput }) {
  const mode = useChartMode();
  const expanded = useContext(ExpandedCardContext);
  const key = stableKey(input);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the serialised props and mode
  const model = useMemo(() => cartesianModel({ ...input, mode, expanded }), [key, mode, expanded]);
  // In a dashboard that can open days, a click in a day's column opens it.
  const openDay = useContext(OpenChartDayContext);
  const labels = toLabels(input.labels);
  const pickDay =
    openDay && isDayChart(labels)
      ? (index: number) => {
          const date = dayAtIndex(labels, index, todayIst());
          if (date) openDay(date);
        }
      : undefined;
  const canPickDay = (index: number) => dayAtIndex(labels, index, todayIst()) !== null;
  return (
    <div className="openui-dashboard-chart vayu-chart">
      <div className="openui-dashboard-sr-only">
        <table>
          <caption>Chart data by period</caption>
          <thead>
            <tr>
              {model.table.head.map((h, i) => (
                <th key={i} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.table.rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {model.option ? (
        <div
          className="openui-dashboard-chart-plot vayu-chart-plot"
          aria-hidden="true"
          title={pickDay ? "Click a day to open it" : undefined}
        >
          <EChart option={model.option} onPickIndex={pickDay} canPickIndex={canPickDay} horizontal={!!input.horizontal} />
        </div>
      ) : (
        <div className="vayu-chart-empty" role="status">
          No data for this period yet.
        </div>
      )}
      {model.notes.map((note) => (
        <p key={note} className="vayu-chart-note">
          {note}
        </p>
      ))}
    </div>
  );
}

function withEcharts(name: string, Original: Rendered, toInput: (p: Record<string, unknown>) => CartesianInput): Rendered {
  function VayuEChart(rendered: RenderedProps) {
    const props = rendered.props && typeof rendered.props === "object" ? rendered.props : {};
    const original = createElement(Original, rendered);
    if (needsOriginal(props)) return original;
    const resetKey = stableKey(props);
    return (
      <ChartBoundary resetKey={resetKey} fallback={<ChartBoundary resetKey={resetKey} fallback={<Unavailable />}>{original}</ChartBoundary>}>
        <CartesianChart input={toInput(props)} />
      </ChartBoundary>
    );
  }
  VayuEChart.displayName = `VayuECharts${name}`;
  return VayuEChart;
}

const markOf = (v: unknown) => (v === "line" || v === "area" || v === "bar" ? v : undefined);

export const timeSeriesRenderer = (Original: Rendered) =>
  withEcharts("TimeSeries", Original, (p) => ({
    labels: p.labels,
    series: p.series,
    references: p.references,
    markers: p.markers,
    format: p.format,
    type: markOf(p.type) ?? "line",
    stacked: p.stacked,
    curve: p.curve,
  }));

export const barsRenderer = (Original: Rendered) =>
  withEcharts("Bars", Original, (p) => ({
    labels: p.labels,
    series: p.series,
    references: p.references,
    format: p.format,
    type: "bar",
    stacked: p.stacked,
    horizontal: p.orientation !== "vertical",
    diverging: p.diverging,
  }));
