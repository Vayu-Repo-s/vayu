"use client";

import { useCallback, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { useJournalId } from "@/components/JournalContext";
import { plainError } from "@/components/harness/useSessions";

/** One inline chart as `api.charts.get` returns it (backend.md §7.15). */
export type ChartView = NonNullable<FunctionReturnType<typeof api.charts.get>>;

/** A chart already on the dashboard, from a `pin_limit` refusal. */
export interface PinnedChartRef {
  chartId: string;
  title: string;
}

export interface ChartState {
  /**
   * `undefined` while loading; `null` when it isn't this journal's chart (or
   * was deleted). `status` is "building" (5–45 s), "ready" or "failed".
   */
  chart: ChartView | null | undefined;
  /**
   * Pin to the main dashboard. Resolves true once pinned. On a `pin_limit`
   * result it resolves false and fills `pinLimit` with the 4 pinned charts, so the card
   * can offer one to unpin; other refusals fill `error`.
   */
  pin(): Promise<boolean>;
  /** Take it off the dashboard. Resolves true once unpinned. */
  unpin(): Promise<boolean>;
  /**
   * From the pin-limit chooser: unpin `other`, then pin this chart. Resolves
   * true once this chart is pinned. If the pin fails after the unpin, `other`
   * stays unpinned and `error` says why.
   */
  replace(other: string): Promise<boolean>;
  busy: "pin" | "unpin" | "replace" | null;
  /** Plain-words message from the last failed action. */
  error: string | null;
  /** Set after a `pin_limit` refusal: the charts already pinned (oldest first). */
  pinLimit: PinnedChartRef[] | null;
  /** Clears `error` and `pinLimit` (closing the chooser). */
  dismiss(): void;
}

/**
 * The pinned charts from a `pin_limit` result of `api.charts.pin`
 * (`{ status: "pin_limit", pinned }`, backend.md §7.15), or null for any other
 * result. Nothing changed on the backend when this is set.
 */
export function pinLimitOf(result: unknown): PinnedChartRef[] | null {
  if (!result || typeof result !== "object") return null;
  const data = result as { status?: unknown; pinned?: unknown };
  if (data.status !== "pin_limit") return null;
  if (!Array.isArray(data.pinned)) return [];
  return data.pinned.flatMap((p: unknown) => {
    if (!p || typeof p !== "object") return [];
    const { chartId, title } = p as { chartId?: unknown; title?: unknown };
    return typeof chartId === "string"
      ? [{ chartId, title: typeof title === "string" && title ? title : "Untitled chart" }]
      : [];
  });
}

/** Reactive state and pin actions for one chart card in the conversation. */
export function useChart(chartId: string): ChartState {
  const journalId = useJournalId();
  const chart = useQuery(api.charts.get, { journalId, chartId });
  const pinAction = useAction(api.charts.pin);
  const unpinAction = useAction(api.charts.unpin);
  const [busy, setBusy] = useState<ChartState["busy"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [pinLimit, setPinLimit] = useState<PinnedChartRef[] | null>(null);
  // Drops repeat clicks in the same tick, so only one request is in flight.
  const inFlight = useRef(false);

  const run = useCallback(
    async (which: NonNullable<ChartState["busy"]>, action: () => Promise<unknown>) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setError(null);
      setBusy(which);
      try {
        // pin answers `pin_limit` as a result, not an error: show the chooser.
        const pinned = pinLimitOf(await action());
        setPinLimit(pinned);
        return pinned === null;
      } catch (err) {
        setError(plainError(err));
        return false;
      } finally {
        inFlight.current = false;
        setBusy(null);
      }
    },
    [],
  );

  return {
    chart,
    pin: () => run("pin", () => pinAction({ journalId, chartId })),
    unpin: () => run("unpin", () => unpinAction({ journalId, chartId })),
    replace: (other) =>
      run("replace", async () => {
        await unpinAction({ journalId, chartId: other });
        return pinAction({ journalId, chartId });
      }),
    busy,
    error,
    pinLimit,
    dismiss: () => {
      setError(null);
      setPinLimit(null);
    },
  };
}

/** The chart a `show_chart` tool part made, if it finished with one. */
export function chartIdOf(part: { state?: string; output?: unknown }): string | null {
  if (part.state !== "output-available") return null;
  const out = part.output;
  if (!out || typeof out !== "object" || Array.isArray(out)) return null;
  const id = (out as { chartId?: unknown }).chartId;
  return typeof id === "string" && id ? id : null;
}

export interface PinnedChartsState {
  /** `undefined` while loading; oldest pin first, at most 4. */
  charts: ChartView[] | undefined;
  /** Take one off the main dashboard. Resolves true once unpinned. */
  unpin(chartId: string): Promise<boolean>;
  /**
   * Take every pinned chart off the main dashboard (`api.charts.clearPinned`).
   * Confirm with the trader first. Resolves true once cleared; on `busy`,
   * `bad_layout` or `upstream_error` nothing changed and `error` says why.
   */
  clearAll(): Promise<boolean>;
  /** The chart being unpinned, or null. */
  busyChartId: string | null;
  /** True while `clearAll` runs. */
  clearing: boolean;
  error: string | null;
  clearError(): void;
}

/** The charts pinned to the open journal's main dashboard (reactive), for the right panel. */
export function usePinnedCharts(): PinnedChartsState {
  const journalId = useJournalId();
  const charts = useQuery(api.charts.listPinned, { journalId });
  const unpinAction = useAction(api.charts.unpin);
  const clearAction = useAction(api.charts.clearPinned);
  const [busyChartId, setBusyChartId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One unpin or clear at a time.
  const inFlight = useRef(false);

  const clearAll = useCallback(async () => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setError(null);
    setClearing(true);
    try {
      await clearAction({ journalId });
      return true;
    } catch (err) {
      setError(plainError(err));
      return false;
    } finally {
      inFlight.current = false;
      setClearing(false);
    }
  }, [clearAction, journalId]);

  const unpin = useCallback(
    async (chartId: string) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setError(null);
      setBusyChartId(chartId);
      try {
        await unpinAction({ journalId, chartId });
        return true;
      } catch (err) {
        setError(plainError(err));
        return false;
      } finally {
        inFlight.current = false;
        setBusyChartId(null);
      }
    },
    [journalId, unpinAction],
  );

  return {
    charts,
    unpin,
    clearAll,
    busyChartId,
    clearing,
    error,
    clearError: () => setError(null),
  };
}
