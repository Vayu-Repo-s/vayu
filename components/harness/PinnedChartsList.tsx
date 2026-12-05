"use client";

import { useRef } from "react";
import { Loader2, PinOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/JournalUI";
import type { ChartView } from "@/components/harness/useChart";
import { cn } from "@/lib/utils";

const MAX_PINNED_CHARTS = 4;

export interface PinnedChartsListProps {
  /** Pinned charts from `api.charts.listPinned` (oldest pin first, max 4). */
  charts: readonly ChartView[] | undefined;
  /** Takes one chart off the main dashboard. */
  onUnpin: (chartId: string) => Promise<unknown> | void;
  /** Takes every pinned chart off the main dashboard. */
  onClearAll?: () => Promise<unknown> | void;
  /** `chartId` currently being unpinned, or null when idle. */
  busyChartId?: string | null;
  /** True while clearing every pinned chart. */
  clearing?: boolean;
  /** Plain-words error if the last unpin or clear failed. */
  error?: string | null;
  onDismissError?: () => void;
  className?: string;
}

/**
 * Quiet management list for charts pinned to the main dashboard (backend.md §7.15).
 * Stays hidden when nothing is pinned so the right panel adds no empty-state noise.
 * Pairs with `usePinnedCharts` inside the harness right panel.
 */
export function PinnedChartsList({
  charts,
  onUnpin,
  onClearAll,
  busyChartId = null,
  clearing = false,
  error = null,
  onDismissError,
  className,
}: PinnedChartsListProps) {
  const confirm = useConfirm();
  const clearButtonRef = useRef<HTMLButtonElement>(null);

  if (!charts || charts.length === 0) return null;

  const isBusy = busyChartId !== null || clearing;
  const chartCount = charts.length;

  async function handleClearAllClick() {
    if (isBusy || !onClearAll) return;
    const confirmed = await confirm({
      title: "Clear pinned charts?",
      description:
        chartCount === 1
          ? "Take this pinned chart off your dashboard. It stays in your chat, so you can pin it again."
          : `Take all ${chartCount} charts off your dashboard. The charts stay in your chats, so you can pin them again.`,
      action: "Clear",
    });
    requestAnimationFrame(() => {
      clearButtonRef.current?.focus({ preventScroll: true });
    });
    if (!confirmed) return;
    await onClearAll();
  }

  return (
    <section
      aria-label="Pinned charts"
      className={cn(
        "tw w-full rounded-lg border border-border bg-card-elevated p-4 text-card-foreground",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="m-0 text-sm font-semibold tracking-tight text-foreground">
            Pinned charts
          </h3>
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {chartCount} of {MAX_PINNED_CHARTS}
          </span>
        </div>

        {onClearAll && (
          <Button
            ref={clearButtonRef}
            type="button"
            size="sm"
            variant="ghost"
            aria-disabled={isBusy ? "true" : undefined}
            aria-busy={clearing ? "true" : undefined}
            aria-label={clearing ? "Clearing pinned charts" : "Clear pinned charts"}
            onClick={() => void handleClearAllClick()}
            className="h-7 shrink-0 gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-8"
          >
            {clearing ? (
              <>
                <Loader2
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Clearing…</span>
              </>
            ) : (
              "Clear all"
            )}
          </Button>
        )}
      </div>
      <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
        Shown at the end of your dashboard and follow its period picker.
      </p>

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss"
        >
          <span className="min-w-0 wrap-anywhere">{error}</span>
          {onDismissError && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss max-md:-m-3 max-md:size-11"
              aria-label="Dismiss error"
              onClick={onDismissError}
            >
              <X className="size-3" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}

      <ul className="m-0 mt-3 grid list-none gap-1.5 p-0">
        {charts.map((chart) => {
          const isUnpinningThis = busyChartId === chart.chartId;
          return (
            <li
              key={chart.chartId}
              className="flex items-center justify-between gap-2.5 rounded-lg border border-border/80 bg-muted/35 px-3 py-2"
            >
              <span
                className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground"
                title={chart.title}
              >
                {chart.title}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-disabled={isBusy ? "true" : undefined}
                aria-busy={isUnpinningThis ? "true" : undefined}
                aria-label={`Unpin ${chart.title}`}
                onClick={() => {
                  if (isBusy) return;
                  void onUnpin(chart.chartId);
                }}
                className="h-7 shrink-0 gap-1.5 rounded-md px-2.5 text-xs text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-8"
              >
                {isUnpinningThis ? (
                  <>
                    <Loader2
                      className="size-3.5 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span>Unpinning…</span>
                  </>
                ) : (
                  <>
                    <PinOff className="size-3.5" aria-hidden="true" />
                    <span>Unpin</span>
                  </>
                )}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
