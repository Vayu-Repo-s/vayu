"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Check, Loader2, Pin, PinOff, X } from "lucide-react";
import { LiveArtifactRenderer } from "@openuidev/react-ui/cloud";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboardRuntime } from "@/components/DashboardCloudProvider";
import { useChart } from "@/components/harness/useChart";
import { vayuDashboardLibrary as library } from "@/lib/vayuDashboardLibrary";
import {
  formatDateRange,
  formatMonthTitle,
  formatShortDate,
  isIsoDate,
  todayIst,
} from "@/lib/vayu";

const BUILDING_BAR_HEIGHTS = [
  "h-5",
  "h-9",
  "h-6",
  "h-11",
  "h-8",
  "h-12",
  "h-7",
] as const;

function formatIstDateWithYear(ymd: string): string {
  const base = formatShortDate(ymd);
  const currentYear = todayIst().slice(0, 4);
  const year = ymd.slice(0, 4);
  return year === currentYear ? base : `${base} ${year}`;
}

/** Human-readable label for a `show_chart` period argument (backend.md §9). */
export function formatChartPeriod(period: string): string {
  const raw = period.trim();
  const normalized = raw.toLowerCase();
  if (!normalized || normalized === "this_week") return "This week";
  if (normalized === "last_week") return "Last week";
  if (
    normalized === "this_month" ||
    normalized === "month" ||
    normalized === "mtd"
  ) {
    return "This month";
  }
  if (normalized === "last_month") return "Last month";
  if (normalized === "ytd") return "Year to date";

  const dayMatch = /^(\d+)d$/.exec(normalized);
  if (dayMatch) {
    const count = Number(dayMatch[1]);
    return count === 1 ? "Today" : `Last ${count} days`;
  }

  const monthCountMatch = /^(\d+)m$/.exec(normalized);
  if (monthCountMatch) {
    const count = Number(monthCountMatch[1]);
    return count === 1 ? "Last month" : `Last ${count} months`;
  }

  if (/^\d{4}-\d{2}$/.test(raw)) {
    const month = Number(raw.slice(5, 7));
    if (month >= 1 && month <= 12) return formatMonthTitle(raw);
  }

  if (isIsoDate(raw)) {
    return `Week of ${formatIstDateWithYear(raw)}`;
  }

  const rangeMatch = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(raw);
  if (rangeMatch && isIsoDate(rangeMatch[1]) && isIsoDate(rangeMatch[2])) {
    return formatDateRange(rangeMatch[1], rangeMatch[2]);
  }

  return raw.replace(/[_-]+/g, " ");
}

/**
 * One inline chart card in the conversation (backend.md §7.15), rendered for
 * each `show_chart` tool call: skeleton while loading, calm placeholder while
 * building (5–45 s), live OpenUI chart with Pin/Unpin when ready, 4-pin
 * replacement chooser when full, or build/action errors inline.
 */
export function ChartCard({ chartId }: { chartId: string }) {
  const { chart, pin, unpin, replace, busy, error, pinLimit, dismiss } =
    useChart(chartId);
  const { interpret, dataRefreshTick } = useDashboardRuntime();

  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const pinButtonRef = useRef<HTMLButtonElement>(null);
  const chooserRef = useRef<HTMLDivElement>(null);
  const firstReplaceButtonRef = useRef<HTMLButtonElement>(null);
  const prevStatusRef = useRef<string | null>(null);
  const prevPinnedRef = useRef<boolean | null>(null);
  const prevPinLimitRef = useRef(false);
  const wasChooserOpenRef = useRef(false);
  const pinLimitHeadingId = useId();

  const showPinLimit = Boolean(
    chart && chart.status === "ready" && !chart.pinned && pinLimit !== null,
  );

  useEffect(() => {
    const wasOpen = wasChooserOpenRef.current;
    wasChooserOpenRef.current = showPinLimit;

    if (!wasOpen && showPinLimit) {
      const frame = requestAnimationFrame(() => {
        const target = firstReplaceButtonRef.current ?? chooserRef.current;
        target?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }

    if (wasOpen && !showPinLimit) {
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) {
        const frame = requestAnimationFrame(() => {
          pinButtonRef.current?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
      }
    }
  }, [showPinLimit]);

  useEffect(() => {
    if (!chart) return;
    let nextAnnouncement = "";

    const prevStatus = prevStatusRef.current;
    if (prevStatus === "building" && chart.status === "ready") {
      nextAnnouncement = `Chart ready: ${chart.title}.`;
    } else if (prevStatus === "building" && chart.status === "failed") {
      nextAnnouncement = `Chart couldn't be made: ${chart.title}.`;
    }
    prevStatusRef.current = chart.status;

    const prevPinned = prevPinnedRef.current;
    if (prevPinned !== null && prevPinned !== chart.pinned) {
      nextAnnouncement = chart.pinned
        ? `Pinned ${chart.title} to your dashboard.`
        : `Took ${chart.title} off your dashboard.`;
    }
    prevPinnedRef.current = chart.pinned;

    const hasPinLimit = Boolean(pinLimit && !chart.pinned);
    if (!prevPinLimitRef.current && hasPinLimit) {
      nextAnnouncement =
        "Your dashboard already has 4 pinned charts. Choose one to replace.";
    }
    prevPinLimitRef.current = hasPinLimit;

    if (!nextAnnouncement) return;
    const frame = requestAnimationFrame(() => setAnnouncement(nextAnnouncement));
    return () => cancelAnimationFrame(frame);
  }, [chart, pinLimit]);

  if (chart === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading chart"
        className="tw vayu-chart-card w-full rounded-lg border border-border bg-card-elevated p-4 sm:p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="grid gap-1.5">
            <Skeleton className="h-4 w-44 bg-accent" />
            <Skeleton className="h-3 w-20 bg-accent/70" />
          </div>
          <Skeleton className="h-8 w-28 rounded-lg bg-accent/80" />
        </div>
        <Skeleton className="mt-4 h-44 w-full rounded-lg bg-accent/45" />
        <span className="sr-only">Loading chart</span>
      </div>
    );
  }

  if (chart === null) return null;

  const isPinned = chart.pinned;
  const periodLabel = formatChartPeriod(chart.period);

  function handleDismissChooser() {
    dismiss();
    requestAnimationFrame(() => {
      pinButtonRef.current?.focus({ preventScroll: true });
    });
  }

  async function handleTogglePin() {
    if (busy !== null) return;
    await (isPinned ? unpin() : pin());
  }

  async function handleReplaceClick(otherChartId: string) {
    if (busy !== null) return;
    setReplacingId(otherChartId);
    try {
      await replace(otherChartId);
    } finally {
      setReplacingId(null);
    }
  }

  return (
    <section
      aria-label={chart.title}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          showPinLimit &&
          busy === null &&
          !event.defaultPrevented &&
          !document.querySelector("dialog[open]")
        ) {
          event.preventDefault();
          event.stopPropagation();
          handleDismissChooser();
        }
      }}
      className="tw vayu-chart-card w-full rounded-lg border border-border bg-card-elevated text-card-foreground"
    >
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {/* Header: title, period / pinned note, status or Pin/Unpin control */}
      <header className="flex flex-wrap items-start justify-between gap-2.5 px-4 pt-3.5 pb-3 sm:px-5 sm:pt-4">
        <div className="min-w-0 flex-1">
          <h3 className="m-0 min-w-0 text-[14.5px] leading-snug font-semibold tracking-tight text-foreground wrap-anywhere">
            {chart.title}
          </h3>
          {(periodLabel || (chart.status === "ready" && chart.pinned)) && (
            <p className="mt-0.5 mb-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {periodLabel && <span>{periodLabel}</span>}
              {chart.status === "ready" && chart.pinned && (
                <>
                  {periodLabel && (
                    <span aria-hidden="true" className="text-border">
                      ·
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 font-medium text-gain">
                    <Check className="size-3 shrink-0" aria-hidden="true" />
                    On your dashboard
                  </span>
                </>
              )}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {chart.status === "building" && (
            <Badge
              variant="outline"
              className="gap-1.5 rounded-full border-border bg-secondary/80 px-2.5 py-0.5 text-[11px] font-medium text-foreground"
            >
              <span
                className="size-1.5 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
                aria-hidden="true"
              />
              Building
            </Badge>
          )}

          {chart.status === "failed" && (
            <Badge
              variant="outline"
              className="rounded-full border-loss/25 bg-loss-soft px-2.5 py-0.5 text-[11px] font-medium text-loss"
            >
              Failed
            </Badge>
          )}

          {chart.status === "ready" && (
            <Button
              ref={pinButtonRef}
              type="button"
              size="sm"
              variant={chart.pinned ? "secondary" : "outline"}
              disabled={!chart.artifactId}
              aria-disabled={busy !== null || !chart.artifactId ? "true" : undefined}
              aria-busy={busy !== null ? "true" : undefined}
              aria-pressed={chart.pinned}
              aria-expanded={showPinLimit ? true : undefined}
              onClick={() => void handleTogglePin()}
              className="h-8 shrink-0 gap-1.5 rounded-lg px-2.5 text-xs font-medium aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
            >
              {busy === "pin" || busy === "replace" ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Pinning…</span>
                </>
              ) : busy === "unpin" ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Unpinning…</span>
                </>
              ) : chart.pinned ? (
                <>
                  <PinOff
                    className="size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>Unpin</span>
                </>
              ) : (
                <>
                  <Pin
                    className="size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>Pin to dashboard</span>
                </>
              )}
            </Button>
          )}
        </div>
      </header>

      {/* Pin errors and 4-pin replacement chooser sit directly under the toggle */}
      {(error || showPinLimit) && (
        <div className="grid gap-2.5 px-4 pb-3 sm:px-5">
          {error && <ChartInlineError error={error} onDismiss={dismiss} />}

          {showPinLimit && (
            <div
              ref={chooserRef}
              tabIndex={-1}
              role="region"
              aria-labelledby={pinLimitHeadingId}
              className="rounded-lg border border-border bg-muted/35 p-3.5 outline-none"
            >
              <p
                id={pinLimitHeadingId}
                className="m-0 text-[13px] font-semibold text-foreground"
              >
                Your dashboard already has 4 pinned charts
              </p>
              <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                Unpin one to replace it with{" "}
                <span className="font-medium text-foreground">
                  {chart.title}
                </span>
                .
              </p>

              {pinLimit && pinLimit.length > 0 && (
                <ul className="m-0 mt-2.5 grid list-none gap-1.5 p-0">
                  {pinLimit.map((pinnedItem, index) => {
                    const isReplacingThis =
                      busy === "replace" && replacingId === pinnedItem.chartId;
                    return (
                      <li
                        key={pinnedItem.chartId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-background px-3 py-2"
                      >
                        <span className="min-w-0 flex-1 text-[13px] font-medium text-foreground wrap-anywhere">
                          {pinnedItem.title}
                        </span>
                        <Button
                          ref={index === 0 ? firstReplaceButtonRef : undefined}
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-disabled={busy !== null ? "true" : undefined}
                          aria-busy={isReplacingThis ? "true" : undefined}
                          aria-label={`Unpin ${pinnedItem.title} and pin ${chart.title}`}
                          onClick={() =>
                            void handleReplaceClick(pinnedItem.chartId)
                          }
                          className="h-7 shrink-0 rounded-md px-2.5 text-xs aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-8"
                        >
                          {isReplacingThis ? (
                            <>
                              <Loader2
                                className="size-3 animate-spin motion-reduce:animate-none"
                                aria-hidden="true"
                              />
                              <span>Replacing…</span>
                            </>
                          ) : (
                            "Replace"
                          )}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="mt-2.5 flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-disabled={busy !== null ? "true" : undefined}
                  onClick={() => {
                    if (busy !== null) return;
                    handleDismissChooser();
                  }}
                  className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-8"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {chart.status === "building" && (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          <div
            role="status"
            className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/90 bg-muted/25 px-4 py-8 text-center"
          >
            <div
              aria-hidden="true"
              className="flex h-12 items-end gap-1.5"
            >
              {BUILDING_BAR_HEIGHTS.map((heightClass, index) => (
                <span
                  key={index}
                  className={`w-2 rounded-t-sm bg-border/90 animate-pulse motion-reduce:animate-none ${heightClass}`}
                />
              ))}
            </div>
            <p className="vayu-status-shimmer mt-3.5 mb-0 text-[13px] font-medium">
              Making your chart…
            </p>
            <p className="mt-1 mb-0 max-w-[30ch] text-xs leading-relaxed text-muted-foreground">
              Builds take about 5–45 seconds. It updates here automatically.
            </p>
          </div>
        </div>
      )}

      {chart.status === "failed" && (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-loss/25 bg-loss-soft/75 px-3.5 py-3 text-[13px] leading-relaxed text-foreground"
          >
            <AlertCircle
              className="mt-0.5 size-4 shrink-0 text-loss"
              aria-hidden="true"
            />
            <p className="m-0 min-w-0 wrap-anywhere">
              {chart.lastError?.trim() ||
                "The chart couldn't be made. Ask for it again."}
            </p>
          </div>
        </div>
      )}

      {chart.status === "ready" && (
        <div className="border-t border-border/70">
          {chart.artifactId ? (
            <div className="vayu-chart-card-body dashboard-render-host">
              <LiveArtifactRenderer
                key={`${chart.artifactId}:${dataRefreshTick}`}
                id={chart.artifactId}
                preview={false}
                library={library}
                interpreter={interpret}
                pollInterval={false}
              />
            </div>
          ) : (
            <p
              role="status"
              className="m-0 px-4 py-6 text-xs text-muted-foreground sm:px-5"
            >
              This chart isn’t available yet. Ask for it again.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function ChartInlineError({
  error,
  onDismiss,
}: {
  error: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss"
    >
      <span className="min-w-0 wrap-anywhere">{error}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="size-5 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss max-md:-m-3 max-md:size-11"
        aria-label="Dismiss error"
        onClick={onDismiss}
      >
        <X className="size-3" aria-hidden="true" />
      </Button>
    </div>
  );
}
