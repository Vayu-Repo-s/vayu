"use client";

import { useRef, useState } from "react";
import { Check, ChevronRight, Clock, Loader2, Minus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/JournalUI";
import type { MemoryRule } from "@/components/harness/useMemory";
import {
  ruleResultLabel,
  ruleSlots,
  type RuleDay,
  type RulePeriod,
  type RuleResult,
  type RulesState,
  type RuleView,
  type StopRuleResult,
} from "@/components/harness/useRules";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import {
  formatDateRange,
  formatPrice,
  formatShortDate,
  isIsoDate,
  pluralize,
  todayIst,
} from "@/lib/vayu";

export interface InspectedWeekTarget {
  ruleId: Id<"habits">;
  fromDate: string;
  toDate: string;
}

export function formatMemoryIstDate(ymd: string): string {
  if (!isIsoDate(ymd)) return ymd;
  const currentYear = todayIst().slice(0, 4);
  const year = ymd.slice(0, 4);
  const base = formatShortDate(ymd);
  return year === currentYear ? base : `${base} ${year}`;
}

export function formatMemoryDayMonth(ymd: string): string {
  if (!isIsoDate(ymd)) return ymd;
  return formatShortDate(ymd).replace(/^[A-Za-z]+\s+/, "");
}

function daysOverCount(daysOver: number | readonly string[]): number {
  return typeof daysOver === "number" ? daysOver : daysOver.length;
}

function ruleWeekMeta(week: MemoryRule["weeks"][number]): {
  label: string;
  toneClass: string;
  symbol: "held" | "broken" | "in_progress" | "not_tracked";
} {
  const range = formatDateRange(week.fromDate, week.toDate);
  const over = daysOverCount(week.daysOver);
  switch (week.result) {
    case "held":
      return {
        symbol: "held",
        label: `${range}: Kept rule (${pluralize(week.trackedDays, "tracked day")})`,
        toneClass: "border-gain/30 bg-gain-soft text-gain",
      };
    case "broken":
      return {
        symbol: "broken",
        label: `${range}: Broken on ${pluralize(over, "day")} of ${pluralize(week.trackedDays, "tracked day")}`,
        toneClass: "border-loss/30 bg-loss-soft text-loss",
      };
    case "in_progress":
      return {
        symbol: "in_progress",
        label: `${range}: Week in progress (${pluralize(week.trackedDays, "tracked day")})`,
        toneClass: "border-primary/30 bg-primary/5 text-primary",
      };
    default:
      return {
        symbol: "not_tracked",
        label: `${range}: Not tracked`,
        toneClass: "border-border/80 bg-muted/40 text-muted-foreground/75",
      };
  }
}

function findMatchingRuleResult(
  period: RulePeriod | undefined,
  rule: Pick<MemoryRule, "id" | "kind">,
): RuleResult | undefined {
  return period?.rules.find(
    (entry) =>
      entry.rule.id === rule.id ||
      (rule.kind === "daily_trade_limit" &&
        entry.rule.kind === "daily_trade_limit"),
  );
}

/**
 * Rules section inside Memory (design.md §0.5, backend.md §7.19):
 * lists every rule kind (trade limit included) with N-of-5 slots, Stop with
 * confirmation, this week's live result, 5-week track record, per-day results
 * (expanding a rule or clicking a week cell), and stopped rule history.
 */
export function MemoryRulesSection({
  memoryRules,
  rulesState,
  ruleWeek,
  inspectedRuleWeek,
  onInspectWeekRange,
  onOpenDay,
}: {
  memoryRules: readonly MemoryRule[];
  rulesState?: RulesState;
  ruleWeek?: RulePeriod;
  inspectedRuleWeek?: RulePeriod;
  onInspectWeekRange?: (
    range: { fromDate: string; toDate: string } | null,
  ) => void;
  onOpenDay: (date: string) => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [inspectedWeek, setInspectedWeek] =
    useState<InspectedWeekTarget | null>(null);

  const activeByMemoryId = new Set(
    memoryRules.filter((r) => r.status === "active").map((r) => r.id),
  );
  const ruleViewById = new Map<Id<"habits">, RuleView>(
    (rulesState?.rules?.active ?? []).map((rv) => [rv.id, rv]),
  );

  const mergedActive: MemoryRule[] = [
    ...memoryRules.filter((r) => r.status === "active"),
    ...(rulesState?.rules?.active ?? [])
      .filter((rv) => !activeByMemoryId.has(rv.id))
      .map((rv) => ({
        id: rv.id,
        kind: rv.kind,
        text: rv.sentence,
        title: rv.title,
        limit: rv.limit,
        startDate: rv.startDate,
        endDate: rv.endDate,
        status: "active" as const,
        weeks: [],
      })),
  ];
  const stoppedRules = memoryRules.filter((r) => r.status === "stopped");
  const slotsLabel = ruleSlots(rulesState?.rules);

  function selectWeek(target: InspectedWeekTarget | null) {
    setInspectedWeek(target);
    onInspectWeekRange?.(
      target ? { fromDate: target.fromDate, toDate: target.toDate } : null,
    );
  }

  return (
    <section aria-label="Rules" className="grid gap-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="m-0 text-xs font-medium text-muted-foreground">
          Rules
        </h3>
        {rulesState ? (
          rulesState.rules === undefined ? (
            <Skeleton className="h-3.5 w-10 bg-accent/70" />
          ) : (
            <span className="text-xs text-muted-foreground tabular-nums">
              {slotsLabel}
            </span>
          )
        ) : (
          mergedActive.length > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {pluralize(mergedActive.length, "active rule")}
            </span>
          )
        )}
      </div>

      {mergedActive.length === 0 && stoppedRules.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/25 p-4">
          <p className="m-0 text-[13px] font-medium text-foreground">
            No active rules
          </p>
          <p className="mt-1 mb-0 text-xs leading-relaxed text-muted-foreground">
            Set a daily trade limit or rule through chat (
            <code className="font-mono text-[11px]">/rule</code>) or its
            approval card.
          </p>
        </div>
      ) : (
        <div className="grid gap-2.5">
          {mergedActive.map((rule) => {
            const view = ruleViewById.get(rule.id);
            const thisWeekResult = findMatchingRuleResult(ruleWeek, rule);
            const selectedForRule =
              inspectedWeek?.ruleId === rule.id ? inspectedWeek : null;
            const selectedResult = selectedForRule
              ? ruleWeek &&
                ruleWeek.fromDate === selectedForRule.fromDate &&
                ruleWeek.toDate === selectedForRule.toDate
                ? thisWeekResult
                : findMatchingRuleResult(inspectedRuleWeek, rule)
              : undefined;

            return (
              <ActiveRuleCard
                key={rule.id}
                rule={rule}
                words={view?.words ?? null}
                weekResultLoading={ruleWeek === undefined && Boolean(rulesState)}
                thisWeekResult={thisWeekResult}
                selectedWeek={selectedForRule}
                selectedWeekResult={selectedResult}
                onSelectWeek={(week) => {
                  if (
                    selectedForRule &&
                    selectedForRule.fromDate === week?.fromDate &&
                    selectedForRule.toDate === week?.toDate
                  ) {
                    selectWeek(null);
                  } else {
                    selectWeek(week);
                  }
                }}
                onStop={rulesState?.stop}
                stopBusyId={rulesState?.busy ?? null}
                stopError={
                  rulesState?.error?.ruleId === rule.id
                    ? rulesState.error.message
                    : null
                }
                onClearStopError={rulesState?.clearError}
                onStopped={() => {
                  if (inspectedWeek?.ruleId === rule.id) selectWeek(null);
                }}
                onOpenDay={onOpenDay}
              />
            );
          })}

          {stoppedRules.length > 0 && mergedActive.length > 0 ? (
            <div className="grid gap-2">
              <button
                type="button"
                data-slot="button"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((prev) => !prev)}
                className="inline-flex w-fit items-center gap-1 rounded-md py-0.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ChevronRight
                  className={cn(
                    "size-3.5 shrink-0 transition-transform",
                    historyOpen && "rotate-90",
                  )}
                  aria-hidden="true"
                />
                <span>Previous rules ({stoppedRules.length})</span>
              </button>
              {historyOpen && (
                <StoppedRulesList
                  rules={stoppedRules}
                  ruleWeek={ruleWeek}
                  onOpenDay={onOpenDay}
                />
              )}
            </div>
          ) : (
            stoppedRules.length > 0 && (
              <div className="grid gap-2">
                <p className="m-0 text-xs text-muted-foreground">
                  No active rules right now. Previous rules:
                </p>
                <StoppedRulesList
                  rules={stoppedRules}
                  ruleWeek={ruleWeek}
                  onOpenDay={onOpenDay}
                />
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
}

function ActiveRuleCard({
  rule,
  words,
  weekResultLoading,
  thisWeekResult,
  selectedWeek,
  selectedWeekResult,
  onSelectWeek,
  onStop,
  stopBusyId,
  stopError,
  onClearStopError,
  onStopped,
  onOpenDay,
}: {
  rule: MemoryRule;
  words: string | null;
  weekResultLoading: boolean;
  thisWeekResult: RuleResult | undefined;
  selectedWeek: InspectedWeekTarget | null;
  selectedWeekResult: RuleResult | undefined;
  onSelectWeek: (target: InspectedWeekTarget | null) => void;
  onStop?: (
    ruleId: Id<"habits">,
    endDate?: string,
  ) => Promise<StopRuleResult | null>;
  stopBusyId: Id<"habits"> | null;
  stopError: string | null;
  onClearStopError?: () => void;
  onStopped: () => void;
  onOpenDay: (date: string) => void;
}) {
  const confirm = useConfirm();
  const [daysOpen, setDaysOpen] = useState(false);
  const stopButtonRef = useRef<HTMLButtonElement>(null);

  const isAnyStopBusy = stopBusyId !== null;
  const isStoppingThis = stopBusyId === rule.id;

  async function handleStopClick() {
    if (!onStop || isAnyStopBusy) return;
    const confirmed = await confirm({
      title: `Stop rule "${rule.title}"?`,
      description:
        "Days tracked up to today keep their results in your reviews. You can ask Vayu to start it again anytime.",
      action: "Stop rule",
    });
    if (!confirmed) {
      requestAnimationFrame(() => {
        stopButtonRef.current?.focus({ preventScroll: true });
      });
      return;
    }
    const result = await onStop(rule.id);
    if (result) {
      onStopped();
    } else {
      requestAnimationFrame(() => {
        stopButtonRef.current?.focus({ preventScroll: true });
      });
    }
  }

  return (
    <article
      aria-label={rule.title}
      className="rounded-lg border border-border bg-card-elevated p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="m-0 text-[14px] leading-snug font-semibold tracking-tight text-foreground wrap-anywhere">
            {rule.title}
          </h4>
          {rule.text !== rule.title && (
            <p className="mt-0.5 mb-0 text-[13px] leading-snug text-foreground/85 wrap-anywhere">
              {rule.text}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Badge
            variant="outline"
            className="rounded-full border-gain/25 bg-gain-soft px-2.5 py-0.5 text-[11px] font-medium text-gain"
          >
            Active
          </Badge>
          {onStop && (
            <Button
              ref={stopButtonRef}
              type="button"
              variant="ghost"
              size="xs"
              aria-disabled={isAnyStopBusy ? "true" : undefined}
              aria-busy={isStoppingThis ? "true" : undefined}
              aria-label={
                isStoppingThis
                  ? `Stopping rule: ${rule.title}`
                  : `Stop rule: ${rule.title}`
              }
              onClick={() => void handleStopClick()}
              className="h-6 rounded-md px-2 text-xs text-muted-foreground hover:text-loss aria-disabled:cursor-default aria-disabled:opacity-50"
            >
              {isStoppingThis ? (
                <>
                  <Loader2
                    className="size-3 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Stopping…</span>
                </>
              ) : (
                "Stop"
              )}
            </Button>
          )}
        </div>
      </div>

      <p className="mt-1 mb-0 text-xs text-muted-foreground tabular-nums">
        Tracking from{" "}
        <time dateTime={rule.startDate} title={`${rule.startDate} (IST)`}>
          {formatMemoryIstDate(rule.startDate)} · IST
        </time>
        {words && (
          <span className="wrap-anywhere">
            {" "}
            · From &ldquo;{words}&rdquo;
          </span>
        )}
      </p>

      {stopError && (
        <div
          role="alert"
          className="mt-2.5 flex items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss"
        >
          <span className="min-w-0 wrap-anywhere">{stopError}</span>
          {onClearStopError && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss max-md:-m-3 max-md:size-11"
              aria-label="Dismiss error"
              onClick={onClearStopError}
            >
              <X className="size-3" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}

      {(thisWeekResult || weekResultLoading) && (
        <div className="mt-3 rounded-lg border border-border/75 bg-muted/30 px-3 py-2">
          {thisWeekResult ? (
            <div className="grid gap-1.5">
              <p className="m-0 text-xs leading-snug font-medium text-foreground/90">
                {ruleResultLabel(thisWeekResult)}
              </p>
              {thisWeekResult.days.length > 0 && (
                <div>
                  <button
                    type="button"
                    data-slot="button"
                    aria-expanded={daysOpen}
                    onClick={() => setDaysOpen((prev) => !prev)}
                    className="inline-flex max-w-full items-center gap-1 rounded-md py-0.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0 transition-transform",
                        daysOpen && "rotate-90",
                      )}
                      aria-hidden="true"
                    />
                    <span>
                      This week (
                      {pluralize(thisWeekResult.days.length, "tracked day")})
                    </span>
                  </button>
                  {daysOpen && (
                    <RuleDaysList
                      days={thisWeekResult.days}
                      onOpenDay={onOpenDay}
                      className="mt-2"
                    />
                  )}
                </div>
              )}
            </div>
          ) : (
            <Skeleton className="h-3.5 w-44 bg-accent/70" />
          )}
        </div>
      )}

      {rule.weeks.length > 0 && (
        <div className="mt-3.5 border-t border-border/70 pt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              Last {rule.weeks.length} weeks
            </span>
            <span className="text-[11px] text-muted-foreground">
              Oldest → current
            </span>
          </div>
          <ol
            aria-label="Weekly rule track record"
            className="m-0 grid list-none grid-cols-5 gap-1.5 p-0"
          >
            {rule.weeks.map((week) => {
              const meta = ruleWeekMeta(week);
              const isSelected =
                selectedWeek?.fromDate === week.fromDate &&
                selectedWeek?.toDate === week.toDate;
              const icon =
                meta.symbol === "held" ? (
                  <Check className="size-3.5" aria-hidden="true" />
                ) : meta.symbol === "broken" ? (
                  <X className="size-3.5" aria-hidden="true" />
                ) : meta.symbol === "in_progress" ? (
                  <Clock className="size-3.5" aria-hidden="true" />
                ) : (
                  <Minus className="size-3" aria-hidden="true" />
                );

              return (
                <li
                  key={week.fromDate}
                  className="grid justify-items-center gap-1"
                >
                  {meta.symbol === "not_tracked" ? (
                    <div
                      role="img"
                      aria-label={meta.label}
                      title={meta.label}
                      className={cn(
                        "flex h-8 w-full items-center justify-center rounded-lg border",
                        meta.toneClass,
                      )}
                    >
                      {icon}
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-slot="button"
                      aria-pressed={isSelected}
                      aria-label={meta.label}
                      title={meta.label}
                      onClick={() =>
                        onSelectWeek({
                          ruleId: rule.id,
                          fromDate: week.fromDate,
                          toDate: week.toDate,
                        })
                      }
                      className={cn(
                        "flex h-8 w-full items-center justify-center rounded-lg border transition-all focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        meta.toneClass,
                        isSelected &&
                          "ring-2 ring-ring/50 ring-offset-1 ring-offset-card",
                      )}
                    >
                      {icon}
                    </button>
                  )}
                  <time
                    dateTime={week.fromDate}
                    className="text-[10.5px] text-muted-foreground tabular-nums"
                  >
                    {formatMemoryDayMonth(week.fromDate)}
                  </time>
                </li>
              );
            })}
          </ol>

          {selectedWeek && (
            <div className="mt-3 rounded-lg border border-border bg-muted/25 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="grid gap-0.5">
                  <span className="text-xs font-semibold text-foreground tabular-nums">
                    {formatDateRange(selectedWeek.fromDate, selectedWeek.toDate)}
                  </span>
                  {selectedWeekResult && (
                    <span className="text-xs text-muted-foreground">
                      {ruleResultLabel(selectedWeekResult)}
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Close week details"
                  onClick={() => onSelectWeek(null)}
                  className="size-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
              {selectedWeekResult ? (
                <RuleDaysList
                  days={selectedWeekResult.days}
                  onOpenDay={onOpenDay}
                  className="mt-2.5"
                />
              ) : (
                <div
                  role="status"
                  aria-label="Loading week days"
                  className="mt-2.5 grid gap-1.5"
                >
                  <Skeleton className="h-7 w-full rounded-lg bg-accent/60" />
                  <Skeleton className="h-7 w-full rounded-lg bg-accent/50" />
                  <span className="sr-only">Loading week days</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function StoppedRulesList({
  rules,
  ruleWeek,
  onOpenDay,
}: {
  rules: readonly MemoryRule[];
  ruleWeek?: RulePeriod;
  onOpenDay: (date: string) => void;
}) {
  return (
    <ul className="m-0 grid list-none gap-1.5 p-0">
      {rules.map((rule) => (
        <StoppedRuleRow
          key={rule.id}
          rule={rule}
          weekResult={findMatchingRuleResult(ruleWeek, rule)}
          onOpenDay={onOpenDay}
        />
      ))}
    </ul>
  );
}

function StoppedRuleRow({
  rule,
  weekResult,
  onOpenDay,
}: {
  rule: MemoryRule;
  weekResult: RuleResult | undefined;
  onOpenDay: (date: string) => void;
}) {
  const [daysOpen, setDaysOpen] = useState(false);

  return (
    <li className="grid gap-1.5 rounded-lg border border-border/80 bg-muted/30 px-3.5 py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[13px] font-medium text-foreground wrap-anywhere">
            {rule.title}
          </p>
          {rule.text !== rule.title && (
            <p className="mt-0.5 mb-0 text-xs text-muted-foreground wrap-anywhere">
              {rule.text}
            </p>
          )}
          <p className="mt-0.5 mb-0 text-[11.5px] text-muted-foreground tabular-nums">
            {rule.endDate && rule.endDate !== rule.startDate
              ? `${formatMemoryIstDate(rule.startDate)} – ${formatMemoryIstDate(rule.endDate)}`
              : rule.endDate
                ? formatMemoryIstDate(rule.startDate)
                : `${formatMemoryIstDate(rule.startDate)} – Stopped`}
          </p>
        </div>
        <Badge
          variant="outline"
          className="rounded-full border-border bg-background px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground"
        >
          Stopped
        </Badge>
      </div>

      {weekResult && weekResult.days.length > 0 && (
        <div>
          <button
            type="button"
            data-slot="button"
            aria-expanded={daysOpen}
            onClick={() => setDaysOpen((prev) => !prev)}
            className="inline-flex max-w-full items-center gap-1 rounded-md py-0.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 transition-transform",
                daysOpen && "rotate-90",
              )}
              aria-hidden="true"
            />
            <span>{ruleResultLabel(weekResult)}</span>
          </button>
          {daysOpen && (
            <RuleDaysList
              days={weekResult.days}
              onOpenDay={onOpenDay}
              className="mt-1.5"
            />
          )}
        </div>
      )}
    </li>
  );
}

function dayBadgeTone(status: RuleDay["status"]): string {
  switch (status) {
    case "kept":
      return "border-gain/25 bg-gain-soft text-gain";
    case "broken":
      return "border-loss/25 bg-loss-soft text-loss";
    case "in_progress":
      return "border-primary/25 bg-primary/5 text-primary";
    case "unknown":
      return "border-warning/30 bg-warning-soft text-warning";
    default:
      return "border-border bg-background text-muted-foreground";
  }
}

export function RuleDaysList({
  days,
  onOpenDay,
  className,
}: {
  days: readonly RuleDay[];
  onOpenDay: (date: string) => void;
  className?: string;
}) {
  if (days.length === 0) {
    return (
      <p className={cn("m-0 text-xs text-muted-foreground", className)}>
        No tracked days in this period.
      </p>
    );
  }

  return (
    <ul className={cn("m-0 grid list-none gap-1.5 p-0", className)}>
      {days.map((day) => (
        <li
          key={day.date}
          className="rounded-lg border border-border/75 bg-background/80 px-2.5 py-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              data-slot="button"
              onClick={() => onOpenDay(day.date)}
              aria-label={`Open ${formatMemoryIstDate(day.date)} day view`}
              className="rounded text-left text-xs font-medium text-link underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none tabular-nums"
            >
              {formatMemoryIstDate(day.date)}
            </button>
            <Badge
              variant="outline"
              className={cn(
                "rounded-full px-2 py-0 text-[10.5px] font-medium",
                dayBadgeTone(day.status),
              )}
            >
              {day.statusLabel}
            </Badge>
          </div>

          {day.broken.length > 0 && (
            <ul className="m-0 mt-1.5 ml-0.5 grid list-none gap-1.5 border-l-2 border-loss/30 p-0 pl-2.5 text-xs">
              {day.broken.map((trade) => {
                const timeText = trade.timeIst
                  ? `${trade.timeIst.slice(0, 5)} IST`
                  : "Time not recorded";
                return (
                  <li key={`${trade.executionId}-${trade.why}`} className="grid gap-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-1.5 text-foreground/90 tabular-nums">
                      <span className="font-medium">
                        {trade.side === "buy" ? "Buy" : "Sell"}{" "}
                        {new Intl.NumberFormat("en-IN").format(trade.quantity)}{" "}
                        {trade.symbol}
                      </span>
                      <span>@ {formatPrice(trade.price)}</span>
                      <span aria-hidden="true" className="text-muted-foreground">
                        ·
                      </span>
                      <span className="text-muted-foreground">{timeText}</span>
                    </div>
                    <p className="m-0 text-[11.5px] leading-snug text-loss wrap-anywhere">
                      {trade.why}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}

          {day.unknownReasons.length > 0 && (
            <ul className="m-0 mt-1.5 ml-0.5 grid list-none gap-1 border-l-2 border-border p-0 pl-2.5 text-xs">
              {day.unknownReasons.map((reason, idx) => (
                <li
                  key={idx}
                  className="text-[11.5px] leading-snug text-muted-foreground wrap-anywhere"
                >
                  {reason}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
