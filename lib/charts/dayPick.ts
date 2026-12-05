// Clickable days in dashboard charts: a click in a day's column opens that
// day (a day session in the harness, the day review in the old app). Pure, so
// it's tested without ECharts.

import { parseTradingDate } from "./format";

/** Every label is an IST trading date, so the chart's columns are days. */
export function isDayChart(labels: readonly string[]): boolean {
  return labels.length > 0 && labels.every((l) => parseTradingDate(l) !== null);
}

/**
 * The trading date behind category `index` of a chart, or null when the chart
 * isn't a by-day chart, the index is outside the labels, or the day is after
 * `today` (nothing to open yet).
 */
export function dayAtIndex(
  labels: readonly string[],
  index: number,
  today: string,
): string | null {
  if (!isDayChart(labels)) return null;
  const i = Math.round(index);
  if (!Number.isFinite(i) || i < 0 || i >= labels.length) return null;
  const date = labels[i].trim();
  return date <= today ? date : null;
}
