"use client";

import { Button } from "@/components/ui/button";
import { useId, useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { useJournalId } from "@/components/JournalContext";
import { cn } from "@/lib/utils";
import { addDays, mondayOf, todayIst } from "@/lib/vayu";
import {
  dateTitle,
  EmptyState,
  Icon,
  signedMoney,
  Skeleton,
  useJournalActions,
} from "@/components/JournalUI";

type Review = FunctionReturnType<typeof api.review.getWeekReview>;
function amount(realized: Review["realized"]) {
  return realized.realizedPaise === null
    ? realized.status === "none"
      ? "No positions closed"
      : "Unknown P&L"
    : signedMoney(realized.realizedPaise);
}
function tone({ realizedPaise: value, status }: Review["realized"]) {
  if (status === "partial") return "text-warning font-medium";
  return value === null || value === 0
    ? "text-foreground"
    : value > 0
      ? "text-gain font-medium"
      : "text-loss font-medium";
}
function compactMoney(paise: number) {
  const r = Math.abs(paise / 100);
  const prefix = paise < 0 ? "−₹" : "₹";
  return `${prefix}${r >= 1e7 ? `${+(r / 1e7).toFixed(1)}Cr` : r >= 1e5 ? `${+(r / 1e5).toFixed(1)}L` : new Intl.NumberFormat("en-IN", { maximumFractionDigits: r > 0 && r < 10 ? 2 : 0 }).format(r)}`;
}
export function OverviewPanel({
  week,
  onSelectWeek,
  onOpenDay,
}: {
  week: string;
  onSelectWeek: (date: string) => void;
  onOpenDay: (date: string) => void;
}) {
  const journalId = useJournalId();
  const review = useQuery(api.review.getWeekReview, {
    journalId,
    date: week,
  });
  const questions = useQuery(api.journal.listOpenQuestions, { journalId });
  const { openLog } = useJournalActions();
  const [chartMode, setChartMode] = useState<"instrument" | "cumulative">(
    "instrument",
  );
  const [instrument, setInstrument] = useState<string | null>(null);
  const selectedInstrument = review?.byInstrument.some(
    (i) => i.symbol === instrument,
  )
    ? instrument
    : null;
  return (
    <div className="tw grid gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-0 text-[15px] font-semibold tracking-[-0.015em] text-foreground">
            Weekly snapshot
          </h2>
          <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
            A clear record. A little perspective.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 @max-[580px]/harness-panel:w-full @max-[580px]/harness-panel:justify-between">
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label="Previous week"
            onClick={() => onSelectWeek(addDays(week, -7))}
          >
            <Icon name="chevron-left" />
          </Button>
          <span className="px-1.5 text-xs font-medium text-foreground tabular-nums">
            {dateTitle(week)}{" "}
            <span className="text-muted-foreground">–</span>{" "}
            {dateTitle(addDays(week, 6))}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label="Next week"
            onClick={() => onSelectWeek(addDays(week, 7))}
          >
            <Icon name="chevron-right" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            className="ml-1 h-7 text-xs max-md:h-11"
            onClick={() => onSelectWeek(mondayOf(todayIst()))}
          >
            This week
          </Button>
        </div>
      </header>
      {((questions && questions.length > 0) ||
        (review && review.issues.length > 0)) && (
        <div
          className="flex items-start gap-2.5 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs"
          role="status"
        >
          <span
            aria-hidden="true"
            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning-mark"
          />
          <div className="min-w-0 flex-1">
            <strong className="font-medium text-foreground">
              A few details need your attention
            </strong>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              {questions && questions.length > 0 && (
                <Button
                  variant="link"
                  size="xs"
                  className="h-auto min-w-0 justify-start whitespace-normal p-0 text-start"
                  type="button"
                  onClick={() => openLog("import")}
                >
                  {questions.length} broker{" "}
                  {questions.length === 1 ? "match needs" : "matches need"} your
                  choice
                </Button>
              )}
              {review && review.issues.length > 0 && (
                <Button
                  variant="link"
                  size="xs"
                  className="h-auto min-w-0 justify-start whitespace-normal p-0 text-start"
                  type="button"
                  onClick={() => onOpenDay(review.issues[0].tradingDate)}
                >
                  P&amp;L has {review.realized.unknownQuantity} units with
                  unknown cost basis
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
      {!review ? (
        <Skeleton tall label="Loading weekly overview" />
      ) : (
        <>
          <section
            aria-label="Weekly summary metrics"
            className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border bg-card-elevated"
          >
            <div className="grid gap-1 px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Realized P&amp;L
                </span>
                {review.realized.status === "partial" && (
                  <span className="inline-flex items-center rounded-md border border-warning/25 bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning">
                    Partial
                  </span>
                )}
              </div>
              <strong
                className={cn(
                  "font-medium tracking-[-0.02em] tabular-nums [font-variation-settings:'opsz'_32]",
                  review.realized.realizedPaise === null
                    ? "text-[17px] leading-snug"
                    : "text-[24px] leading-tight",
                  tone(review.realized),
                )}
              >
                {amount(review.realized)}
              </strong>
              <span className="text-[11.5px] text-muted-foreground tabular-nums">
                before charges
                {review.realized.unknownQuantity > 0
                  ? ` · ${review.realized.unknownQuantity} units unknown`
                  : " · Selected week"}
              </span>
            </div>

            <div className="grid grid-cols-2 divide-x divide-border-subtle @max-[340px]/harness-panel:grid-cols-1 @max-[340px]/harness-panel:divide-x-0 @max-[340px]/harness-panel:divide-y">
              <div className="grid gap-1 px-4 py-3">
                <span className="text-xs font-medium text-muted-foreground">
                  Executions
                </span>
                <strong className="text-[18px] leading-tight font-medium text-foreground tabular-nums [font-variation-settings:'opsz'_32]">
                  {review.days.reduce((sum, d) => sum + d.executionCount, 0)}
                </strong>
                <span className="text-[11.5px] text-muted-foreground">
                  Fills recorded this week
                </span>
              </div>
              <div className="grid gap-1 px-4 py-3">
                <span className="text-xs font-medium text-muted-foreground">
                  Closed quantity
                </span>
                <strong className="text-[18px] leading-tight font-medium text-foreground tabular-nums [font-variation-settings:'opsz'_32]">
                  {new Intl.NumberFormat("en-IN").format(
                    review.realized.closedQuantity,
                  )}
                </strong>
                <span className="text-[11.5px] text-muted-foreground">
                  Units closed · FIFO matching
                </span>
              </div>
            </div>
          </section>
          {!review.days.some((d) => d.hasActivity) && (
            <section className="rounded-lg border border-border bg-card-elevated p-4">
              <EmptyState
                title="Start with the record"
                action={
                  <>
                    <Button
                      size="sm"
                      type="button"
                      onClick={() => openLog("import")}
                    >
                      <Icon name="upload" />
                      Import Zerodha CSV
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() => openLog("manual")}
                    >
                      Log a trade
                    </Button>
                  </>
                }
              >
                No journal activity in this week. Add your trades, or record why
                you stayed out.
              </EmptyState>
            </section>
          )}
          <div className="grid grid-cols-1 gap-4 @[620px]/harness-panel:grid-cols-2">
            <section className="grid gap-3.5 overflow-hidden rounded-lg border border-border bg-card-elevated p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="m-0 text-[13px] font-medium text-foreground">
                    Realized P&amp;L by day
                  </h2>
                  <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                    Selected week · before charges
                  </p>
                </div>
                <span className="inline-flex h-[22px] shrink-0 items-center rounded-md border border-border bg-muted px-2 text-[11px] font-medium text-muted-foreground tabular-nums">
                  INR ₹
                </span>
              </div>
              <DailyPnlChart days={review.days} onOpenDay={onOpenDay} />
            </section>
            <section className="grid gap-3.5 overflow-hidden rounded-lg border border-border bg-card-elevated p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="m-0 text-[13px] font-medium text-foreground">
                    {chartMode === "instrument"
                      ? "P&L by instrument"
                      : "Cumulative realized P&L"}
                  </h2>
                  <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                    Selected week · before charges
                  </p>
                </div>
                <div
                  className="inline-flex h-7 items-center gap-0.5 rounded-md border border-border bg-muted/60 p-0.5"
                  role="group"
                  aria-label="P&L view"
                >
                  <button
                    type="button"
                    data-slot="button"
                    aria-pressed={chartMode === "instrument"}
                    onClick={() => setChartMode("instrument")}
                    className={cn(
                      "inline-flex h-[22px] items-center rounded-[4px] border px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-9",
                      chartMode === "instrument"
                        ? "border-border bg-card-elevated text-foreground"
                        : "border-transparent bg-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    By instrument
                  </button>
                  <button
                    type="button"
                    data-slot="button"
                    aria-pressed={chartMode === "cumulative"}
                    onClick={() => setChartMode("cumulative")}
                    className={cn(
                      "inline-flex h-[22px] items-center rounded-[4px] border px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-9",
                      chartMode === "cumulative"
                        ? "border-border bg-card-elevated text-foreground"
                        : "border-transparent bg-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Cumulative
                  </button>
                </div>
              </div>
              {chartMode === "cumulative" ? (
                <CumulativeChart days={review.days} />
              ) : (
                <InstrumentChart
                  instruments={review.byInstrument}
                  selected={selectedInstrument}
                  onSelect={setInstrument}
                />
              )}{" "}
              {selectedInstrument && chartMode === "instrument" && (
                <div className="grid gap-1.5 rounded-lg border border-border bg-card p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="font-mono font-medium text-foreground">
                      {selectedInstrument}
                    </strong>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      type="button"
                      aria-label="Close instrument details"
                      onClick={() => setInstrument(null)}
                    >
                      <Icon name="close" size={14} />
                    </Button>
                  </div>
                  {review.matches
                    .filter((m) => m.symbol === selectedInstrument)
                    .map((m, i) => (
                      <Button
                        variant="link"
                        size="xs"
                        className="h-auto min-w-0 justify-start whitespace-normal p-0 text-start"
                        type="button"
                        key={i}
                        onClick={() => onOpenDay(m.closeDate)}
                      >
                        {m.quantity} units · {m.closeDate} ·{" "}
                        {m.pnlPaise === null
                          ? "Unknown P&L"
                          : signedMoney(m.pnlPaise)}
                      </Button>
                    ))}
                  {review.issues
                    .filter((i) => i.symbol === selectedInstrument)
                    .map((issue, i) => (
                      <span key={i} className="text-muted-foreground">
                        {issue.message}
                      </span>
                    ))}
                  {review.assumptions
                    .filter((a) => a.symbol === selectedInstrument)
                    .map((a, i) => (
                      <span key={`a-${i}`} className="text-muted-foreground">
                        {a.message}
                      </span>
                    ))}
                  {review.matches.every(
                    (m) => m.symbol !== selectedInstrument,
                  ) &&
                    review.issues.every(
                      (i) => i.symbol !== selectedInstrument,
                    ) &&
                    review.assumptions.every(
                      (a) => a.symbol !== selectedInstrument,
                    ) && (
                      <span className="text-muted-foreground">
                        No closed matches or gaps in this week.
                      </span>
                    )}
                </div>
              )}
            </section>
          </div>
          <section className="flex flex-wrap items-center gap-3.5 rounded-lg border border-border bg-card p-4">
            <div className="flex shrink-0 flex-col items-center gap-0.5 border-r border-border-subtle pr-3.5 text-xl leading-none font-medium text-foreground tabular-nums">
              {review.tradeLimit?.habit.limit ?? "—"}
              <span className="text-[11px] font-normal text-muted-foreground">
                /day
              </span>
            </div>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-xs font-medium text-muted-foreground">
                Daily trade limit · separate from P&amp;L
              </span>
              <strong className="text-[13px] font-medium text-foreground">
                {review.tradeLimit?.summary.label ??
                  "A little structure for your trading day."}
              </strong>
              <span className="text-xs text-muted-foreground">
                {review.tradeLimit
                  ? `${review.tradeLimit.habit.limit} a day since ${review.tradeLimit.habit.startDate} · Position openings, not every fill`
                  : "Set a daily trade limit when you’re ready."}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              type="button"
              className="ml-auto shrink-0 max-md:h-11"
              onClick={() => openLog("manual")}
            >
              {review.tradeLimit ? "Manage tracking" : "Set up tracking"}
              <span aria-hidden="true">→</span>
            </Button>
          </section>
        </>
      )}
    </div>
  );
}
export function DailyPnlChart({
  days,
  onOpenDay,
}: {
  days: Review["days"];
  onOpenDay: (date: string) => void;
}) {
  const [active, setActive] = useState<string | null>(null);
  const id = useId();
  const today = todayIst();
  const values = days.flatMap((d) =>
    d.realized.realizedPaise === null ? [] : [d.realized.realizedPaise],
  );
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values);
  const range = high - low || 100;
  const plotTop = 24,
    plotBottom = 211;
  const y = (v: number) =>
    plotBottom - ((v - low) / range) * (plotBottom - plotTop);
  const baseline = y(0);
  const band = 80;
  const x = (i: number) => 80 + i * band;
  const selected = days.find((d) => d.date === active);
  return (
    <>
      <div className="vayu-daily-plot">
        <svg viewBox="0 0 650 255" role="img" aria-labelledby={id}>
          <title id={id}>
            Daily realized P&amp;L before charges. Unknown and no-close dates
            have no bar. Daily values and links follow the chart.
          </title>
          {[low, (high + low) / 2, high]
            .filter((v, i, a) => a.indexOf(v) === i)
            .map((v, i) => (
              <g key={i}>
                <line
                  x1="48"
                  x2="638"
                  y1={y(v)}
                  y2={y(v)}
                  stroke={
                    v === 0 ? "var(--control-border)" : "var(--legacy-border)"
                  }
                  strokeDasharray={v === 0 ? undefined : "3 4"}
                />
                <text
                  x="41"
                  y={y(v) + 4}
                  textAnchor="end"
                  className="chart-axis"
                >
                  {compactMoney(v)}
                </text>
              </g>
            ))}
          {days.map((d, i) => {
            const value = d.realized.realizedPaise;
            const future = d.date > today;
            return (
              <g
                key={d.date}
                onMouseEnter={() => setActive(d.date)}
                onMouseLeave={() => setActive(null)}
                onClick={() => onOpenDay(d.date)}
              >
                <rect
                  x={x(i) - 30}
                  y="10"
                  width="60"
                  height="227"
                  fill={active === d.date ? "var(--accent-bg)" : "transparent"}
                  rx="6"
                />
                {value === null ? (
                  !future && (
                    <text
                      x={x(i)}
                      y={baseline - 12}
                      textAnchor="middle"
                      className={
                        d.realized.status === "unknown"
                          ? "chart-unknown"
                          : "chart-axis"
                      }
                    >
                      {d.realized.status === "unknown" ? "?" : "—"}
                    </text>
                  )
                ) : value === 0 ? (
                  <circle
                    cx={x(i)}
                    cy={baseline}
                    r="3"
                    fill={
                      d.realized.status === "partial"
                        ? "var(--warn)"
                        : "var(--legacy-muted)"
                    }
                  />
                ) : (
                  <rect
                    x={x(i) - 15}
                    y={Math.min(y(value), baseline)}
                    width="30"
                    height={Math.max(2, Math.abs(y(value) - baseline))}
                    rx="3"
                    fill={
                      d.realized.status === "partial"
                        ? "var(--warn-bg)"
                        : value > 0
                          ? "var(--ok)"
                          : "var(--danger)"
                    }
                    stroke={
                      d.realized.status === "partial"
                        ? "var(--warn)"
                        : undefined
                    }
                    strokeDasharray={
                      d.realized.status === "partial" ? "3 2" : undefined
                    }
                    fillOpacity={d.realized.status === "partial" ? 0.55 : 1}
                  />
                )}{" "}
                {d.realized.status === "partial" && (
                  <text
                    x={x(i)}
                    y={Math.min(y(value ?? 0), baseline) - 8}
                    textAnchor="middle"
                    className="chart-unknown"
                  >
                    ~
                  </text>
                )}
                <text
                  x={x(i)}
                  y="243"
                  textAnchor="middle"
                  className="chart-axis"
                >
                  {new Intl.DateTimeFormat("en-IN", {
                    weekday: "short",
                    timeZone: "UTC",
                  }).format(new Date(`${d.date}T00:00:00Z`))}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="vayu-chart-caption" aria-live="polite">
        {selected ? (
          <>
            <strong>{dateTitle(selected.date)}</strong>
            <span>
              {amount(selected.realized)}
              {selected.realized.status === "partial"
                ? ` · Partial: ${selected.realized.unknownQuantity} units unknown`
                : ""}{" "}
              · before charges
            </span>
          </>
        ) : (
          <>
            <span>
              <i className="legend-dot positive" />
              Gain <i className="legend-dot negative" />
              Loss
            </span>
            <span>~ Partial · ? Unknown · — No closes</span>
          </>
        )}
      </div>
      <details className="vayu-values">
        <summary>
          View daily values <span aria-hidden="true">↗</span>
        </summary>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Fills</th>
                <th>Realized P&amp;L · before charges</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date}>
                  <td className="mono">{d.date}</td>
                  <td>{d.executionCount}</td>
                  <td className={tone(d.realized)}>
                    {d.date > today && !d.hasActivity
                      ? "Future date"
                      : amount(d.realized)}
                    {d.realized.status === "partial" && (
                      <span className="badge warn">
                        Partial · {d.realized.unknownQuantity} units unknown
                      </span>
                    )}
                  </td>
                  <td>
                    <Button
                      variant="link"
                      className="h-auto min-w-0 justify-start whitespace-normal p-0 text-start"
                      type="button"
                      onClick={() => onOpenDay(d.date)}
                    >
                      Open day
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
function InstrumentChart({
  instruments,
  selected,
  onSelect,
}: {
  instruments: Review["byInstrument"];
  selected: string | null;
  onSelect: (symbol: string | null) => void;
}) {
  const max = Math.max(
    1,
    ...instruments.map((i) => Math.abs(i.realized.realizedPaise ?? 0)),
  );
  if (!instruments.length)
    return (
      <EmptyState title="No instruments to compare">
        Recorded instruments appear here, with known realized amounts and any
        gaps.
      </EmptyState>
    );
  return (
    <div className="grid gap-1 py-1">
      {instruments.map((inst) => {
        const isSelected = selected === inst.symbol;
        return (
          <button
            type="button"
            data-slot="button"
            key={inst.instrumentKey}
            onClick={() => onSelect(isSelected ? null : inst.symbol)}
            className={cn(
              "flex w-full flex-col items-stretch gap-2 rounded-md border-0 px-2.5 py-2 text-start transition-colors duration-(--duration-instant) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              isSelected
                ? "bg-accent-active"
                : "bg-transparent hover:bg-accent",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="font-mono text-xs font-medium text-foreground wrap-anywhere">
                {inst.symbol}
              </strong>
              <span className={cn("text-xs tabular-nums", tone(inst.realized))}>
                {amount(inst.realized)}
              </span>
            </div>
            {inst.realized.realizedPaise !== null && (
              <div className="h-[5px] rounded-md bg-muted">
                <span
                  className="block h-full rounded-md"
                  style={{
                    width: `${Math.max(1, (Math.abs(inst.realized.realizedPaise) / max) * 100)}%`,
                    background:
                      inst.realized.status === "partial"
                        ? "var(--warn)"
                        : inst.realized.realizedPaise < 0
                          ? "var(--danger)"
                          : inst.realized.realizedPaise > 0
                            ? "var(--ok)"
                            : "var(--legacy-muted)",
                  }}
                />
              </div>
            )}
            {inst.realized.status === "partial" && (
              <span className="text-[11px] text-muted-foreground">
                Partial · {inst.realized.unknownQuantity} units unknown
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
export function CumulativeChart({ days }: { days: Review["days"] }) {
  const id = useId();
  const visible = days.filter((d) => d.date <= todayIst());
  if (
    visible.some(
      (d) => d.realized.status === "partial" || d.realized.status === "unknown",
    )
  )
    return (
      <div className="flex flex-col gap-3 pt-1">
        <div className="grid gap-1 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs">
          <strong className="font-medium text-warning">
            Cumulative total is incomplete
          </strong>
          <span className="text-foreground/90">
            Some closes have unknown P&amp;L. A continuous curve would hide
            those gaps.
          </span>
        </div>
        <div className="grid gap-1.5 text-xs">
          {visible.map((d) => (
            <div key={d.date} className="flex items-center justify-between gap-2">
              <span className="font-mono text-muted-foreground tabular-nums">
                {d.date}
              </span>
              <span className="text-foreground tabular-nums">
                {amount(d.realized)}
                {d.realized.status === "partial" ? " · Partial" : ""}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  if (!visible.some((d) => d.realized.realizedPaise !== null))
    return (
      <EmptyState title="No positions closed">
        A cumulative curve appears once realized P&amp;L is known.
      </EmptyState>
    );
  const points = visible.map((d, index) => ({
    date: d.date,
    value: visible
      .slice(0, index + 1)
      .reduce((sum, day) => sum + (day.realized.realizedPaise ?? 0), 0),
    noCloses: d.realized.status === "none",
  }));
  const min = Math.min(0, ...points.map((p) => p.value)),
    max = Math.max(0, ...points.map((p) => p.value)),
    range = max - min || 100;
  const x = (i: number) => 55 + i * 80;
  const y = (n: number) => 210 - ((n - min) / range) * 180;
  const path = points
    .map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`)
    .join(" ");
  return (
    <>
      <svg
        viewBox="0 0 610 250"
        className="vayu-cumulative-plot"
        role="img"
        aria-labelledby={id}
      >
        <title id={id}>
          Cumulative realized P&amp;L before charges for known days in the
          selected week
        </title>
        <line
          x1="40"
          x2="590"
          y1={y(0)}
          y2={y(0)}
          stroke="var(--border-strong)"
        />
        <path d={path} fill="none" stroke="var(--link)" strokeWidth="2.5" />
        {points.map((p, i) => (
          <g key={p.date}>
            <circle
              cx={x(i)}
              cy={y(p.value)}
              r="4"
              fill="var(--surface)"
              stroke="var(--link)"
              strokeWidth="2"
            />
            <text x={x(i)} y="239" textAnchor="middle" className="chart-axis">
              {p.date.slice(8)}
            </text>
          </g>
        ))}
      </svg>
      <details className="vayu-values">
        <summary>View cumulative values</summary>
        {points.map((p) => (
          <div className="row spread" key={p.date}>
            <span className="mono">{p.date}</span>
            <span>
              {signedMoney(p.value)}{" "}
              {p.noCloses ? "· No closes; total unchanged" : ""}
            </span>
          </div>
        ))}
      </details>
      <span className="muted">
        Running realized total · not account balance · before charges
      </span>
    </>
  );
}
