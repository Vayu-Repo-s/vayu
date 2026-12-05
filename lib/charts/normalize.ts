// Turns the props the dashboard builder wrote (and may still be streaming) into clean, aligned
// chart data. Never throws: anything unusable becomes a gap (`null`) or is dropped.

export type Mark = "line" | "area" | "bar";

export interface CleanSeries {
  name: string;
  values: (number | null)[];
  mark?: Mark;
  /** The series' own data didn't match the labels: it was padded with gaps or cut. */
  misaligned: boolean;
  /** Draws as a limit/cap line (a series named like "Daily trade limit"). */
  isLimit: boolean;
}

export interface CleanReference {
  label: string;
  value: number;
  axis: "x" | "y";
}

export interface CleanMarker {
  label: string;
  at: string;
}

/** Props of a child node (a Series/Reference/Marker inside a chart), or the object itself. */
export function nodeList(nodes: unknown): Record<string, unknown>[] {
  if (!Array.isArray(nodes)) return [];
  const out: Record<string, unknown>[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const props = (node as { props?: unknown }).props;
    if (props && typeof props === "object") out.push(props as Record<string, unknown>);
  }
  return out;
}

export function toLabels(labels: unknown): string[] {
  if (!Array.isArray(labels)) return [];
  return labels.map((l) => (l === null || l === undefined ? "" : String(l)));
}

/** A number or a gap: strings that read as numbers count, NaN/±Infinity/text become `null`. */
export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace(/[,₹\s]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const MARKS = new Set(["line", "area", "bar"]);
const LIMIT_NAME = /\blimit\b|\bcap\b/i;

/**
 * Aligns each series to the labels by position. A shorter series is padded with gaps and a longer
 * one is cut; neither is stretched or realigned by date (there's nothing to join on).
 */
export function cleanSeries(labels: string[], nodes: unknown): CleanSeries[] {
  return nodeList(nodes).map((s, i) => {
    const raw = Array.isArray(s.values) ? s.values : [];
    const values = labels.map((_, j) => (j < raw.length ? toNumber(raw[j]) : null));
    const name = typeof s.name === "string" && s.name.trim() ? s.name.trim() : `Series ${i + 1}`;
    return {
      name,
      values,
      mark: typeof s.mark === "string" && MARKS.has(s.mark) ? (s.mark as Mark) : undefined,
      misaligned: raw.length > 0 && raw.length !== labels.length,
      isLimit: LIMIT_NAME.test(name),
    };
  });
}

export function cleanReferences(nodes: unknown): CleanReference[] {
  return nodeList(nodes).flatMap((r) => {
    const value = toNumber(r.value);
    if (value === null) return [];
    return [{ label: typeof r.label === "string" ? r.label : "", value, axis: r.axis === "x" ? "x" : "y" } as CleanReference];
  });
}

export function cleanMarkers(nodes: unknown, labels: string[]): CleanMarker[] {
  return nodeList(nodes).flatMap((m) =>
    typeof m.at === "string" && labels.includes(m.at)
      ? [{ label: typeof m.label === "string" ? m.label : "", at: m.at }]
      : [],
  );
}

export const hasData = (series: CleanSeries[]) => series.some((s) => s.values.some((v) => v !== null));

/** True when the values are all whole numbers (counts), so the axis shouldn't show 0.5 steps. */
export const allIntegers = (series: CleanSeries[]) =>
  series.every((s) => s.values.every((v) => v === null || Number.isInteger(v)));
