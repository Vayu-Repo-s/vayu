"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Loader2, Pencil, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useJournalId } from "@/components/JournalContext";
import { useConfirm } from "@/components/JournalUI";
import {
  formatMemoryDayMonth,
  formatMemoryIstDate,
  MemoryRulesSection,
} from "@/components/harness/MemoryRulesSection";
import type {
  MemoryPattern,
  MemoryState,
} from "@/components/harness/useMemory";
import type { RulePeriod, RulesState } from "@/components/harness/useRules";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { formatDateRange, formatPrice, pluralize } from "@/lib/vayu";

export function formatPatternLiveHeadline(
  live: NonNullable<MemoryPattern["live"]>,
): string {
  const ratio =
    live.of !== null ? `${live.count} of ${live.of}` : String(live.count);
  switch (live.unit) {
    case "losing_trades":
      return `${ratio} ${live.label} lost · last 5 weeks`;
    case "reentries": {
      const noun = live.count === 1 ? "re-entry" : "re-entries";
      return `${live.count} ${noun} · last 5 weeks`;
    }
    case "days":
      return `${ratio} days over the limit · last 5 weeks`;
  }
}

/**
 * Right-panel Memory tab (design.md §0.5, backend.md §7.17 & §7.19):
 * - Rules: all active and previous rules with N-of-5 slots, Stop, weekly result,
 *   5-week track record, and per-day results.
 * - Patterns: confirmed patterns shared across journals with live counts,
 *   cited trades (openable when in the current journal), edit, and delete.
 */
export function MemoryPanel({
  memoryState,
  rulesState,
  ruleWeek,
  inspectedRuleWeek,
  onInspectWeekRange,
  onOpenDay,
}: {
  memoryState: MemoryState;
  rulesState?: RulesState;
  ruleWeek?: RulePeriod;
  inspectedRuleWeek?: RulePeriod;
  onInspectWeekRange?: (
    range: { fromDate: string; toDate: string } | null,
  ) => void;
  onOpenDay: (date: string) => void;
}) {
  const openJournalId = useJournalId();
  const { memory, updatePattern, deletePattern, busy, error, clearError } =
    memoryState;

  if (memory === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading memory"
        className="tw grid gap-6 px-4 py-5"
      >
        <div className="grid gap-2">
          <Skeleton className="h-5 w-24 bg-accent" />
          <Skeleton className="h-3.5 w-64 bg-accent/70" />
        </div>
        <div className="grid gap-2.5">
          <Skeleton className="h-3 w-16 bg-accent/80" />
          <Skeleton className="h-28 w-full rounded-lg bg-accent/55" />
        </div>
        <div className="grid gap-2.5">
          <Skeleton className="h-3 w-20 bg-accent/80" />
          <Skeleton className="h-32 w-full rounded-lg bg-accent/55" />
        </div>
        <span className="sr-only">Loading memory</span>
      </div>
    );
  }

  return (
    <div className="tw mx-auto grid w-full max-w-[1440px] gap-6 px-4 pt-4 pb-6">
      <header className="grid gap-1">
        <h2 className="m-0 text-base font-semibold tracking-tight text-foreground">
          Memory
        </h2>
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          Rules tracked in this journal, and patterns remembered across your
          active journals.
        </p>
      </header>

      <MemoryRulesSection
        memoryRules={memory.rules}
        rulesState={rulesState}
        ruleWeek={ruleWeek}
        inspectedRuleWeek={inspectedRuleWeek}
        onInspectWeekRange={onInspectWeekRange}
        onOpenDay={onOpenDay}
      />

      {/* Patterns (user-wide, oldest first, editable/deletable) */}
      <section aria-label="Patterns" className="grid gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="m-0 text-xs font-medium text-muted-foreground">
              Patterns
            </h3>
            <span className="text-[11px] text-muted-foreground">
              Shared across journals
            </span>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {memory.patterns.length} of {memory.limits.maxPatterns}
          </span>
        </div>

        {memory.patterns.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/25 p-4">
            <p className="m-0 text-[13px] font-medium text-foreground">
              No patterns saved yet
            </p>
            <p className="mt-1 mb-0 text-xs leading-relaxed text-muted-foreground">
              Patterns appear here after a review, when Vayu suggests one and
              you approve it.
            </p>
          </div>
        ) : (
          <ul className="m-0 grid list-none gap-2.5 p-0">
            {memory.patterns.map((pattern) => (
              <li key={pattern.id}>
                <PatternItemCard
                  pattern={pattern}
                  maxPatternText={memory.limits.maxPatternText}
                  openJournalId={openJournalId}
                  onOpenDay={onOpenDay}
                  onUpdate={updatePattern}
                  onDelete={deletePattern}
                  busy={busy}
                  error={error?.patternId === pattern.id ? error.message : null}
                  onClearError={clearError}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function PatternItemCard({
  pattern,
  maxPatternText,
  openJournalId,
  onOpenDay,
  onUpdate,
  onDelete,
  busy,
  error,
  onClearError,
}: {
  pattern: MemoryPattern;
  maxPatternText: number;
  openJournalId: Id<"journals">;
  onOpenDay: (date: string) => void;
  onUpdate: (patternId: Id<"patterns">, text: string) => Promise<boolean>;
  onDelete: (patternId: Id<"patterns">) => Promise<boolean>;
  busy: MemoryState["busy"];
  error: string | null;
  onClearError: () => void;
}) {
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [textInput, setTextInput] = useState("");
  const [textError, setTextError] = useState<string | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);

  const editButtonRef = useRef<HTMLButtonElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const formId = useId();
  const inputId = `${formId}-pattern`;
  const errorId = `${formId}-pattern-err`;

  const isAnyBusy = busy !== null;
  const isUpdatingThis =
    busy?.patternId === pattern.id && busy.action === "update";
  const isDeletingThis =
    busy?.patternId === pattern.id && busy.action === "delete";

  function openEdit() {
    if (isAnyBusy) return;
    onClearError();
    setTextError(null);
    setTextInput(pattern.text);
    setEditing(true);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.select();
    });
  }

  function cancelEdit() {
    onClearError();
    setTextError(null);
    setEditing(false);
    requestAnimationFrame(() => {
      editButtonRef.current?.focus();
    });
  }

  async function handleSaveEdit(event: FormEvent) {
    event.preventDefault();
    if (isAnyBusy) return;

    const normalized = textInput.replace(/\s+/g, " ").trim();
    if (!normalized) {
      setTextError(
        `Write the pattern in a few words (1–${maxPatternText} characters).`,
      );
      textareaRef.current?.focus();
      return;
    }
    if (normalized.length > maxPatternText) {
      setTextError(`Keep the pattern within ${maxPatternText} characters.`);
      textareaRef.current?.focus();
      return;
    }

    if (normalized === pattern.text) {
      cancelEdit();
      return;
    }

    setTextError(null);
    const ok = await onUpdate(pattern.id, normalized);
    if (ok) {
      setEditing(false);
      requestAnimationFrame(() => {
        editButtonRef.current?.focus({ preventScroll: true });
      });
    }
  }

  async function handleDeleteClick() {
    if (isAnyBusy) return;
    const confirmed = await confirm({
      title: "Delete this pattern?",
      description: `Remove "${pattern.text}" from memory? Your cited trades stay in your journal.`,
      action: "Delete",
    });
    requestAnimationFrame(() => {
      deleteButtonRef.current?.focus({ preventScroll: true });
    });
    if (!confirmed) return;
    await onDelete(pattern.id);
  }

  const normalizedLength = textInput.replace(/\s+/g, " ").trim().length;
  const activeFieldError = textError ?? (editing ? error : null);

  return (
    <article
      aria-label={pattern.text}
      className="rounded-lg border border-border bg-card-elevated p-4"
    >
      {editing ? (
        <form
          noValidate
          onSubmit={(e) => void handleSaveEdit(e)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !isAnyBusy) {
              e.preventDefault();
              cancelEdit();
            }
          }}
          className="grid gap-2.5"
        >
          <div className="flex items-baseline justify-between gap-2">
            <label
              htmlFor={inputId}
              className="text-xs font-medium text-foreground"
            >
              Edit pattern (1–{maxPatternText} characters)
            </label>
            <span
              className={cn(
                "text-[11px] tabular-nums",
                normalizedLength > maxPatternText
                  ? "font-medium text-loss"
                  : "text-muted-foreground",
              )}
            >
              {normalizedLength}/{maxPatternText}
            </span>
          </div>
          <Textarea
            ref={textareaRef}
            id={inputId}
            rows={2}
            value={textInput}
            aria-disabled={isAnyBusy ? "true" : undefined}
            aria-invalid={activeFieldError ? "true" : undefined}
            aria-describedby={activeFieldError ? errorId : undefined}
            onChange={(e) => {
              if (isAnyBusy) return;
              setTextInput(e.target.value);
              setTextError(null);
              if (error) onClearError();
            }}
            className="min-h-16 resize-y bg-background text-[13.5px] leading-relaxed"
          />
          {activeFieldError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 text-xs leading-snug text-loss"
            >
              <span id={errorId} className="min-w-0 wrap-anywhere">
                {activeFieldError}
              </span>
              {!textError && error && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-4 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss"
                  aria-label="Dismiss error"
                  onClick={onClearError}
                >
                  <X className="size-3" aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              aria-disabled={isAnyBusy ? "true" : undefined}
              aria-busy={isUpdatingThis ? "true" : undefined}
              className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
            >
              {isUpdatingThis ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-disabled={isAnyBusy ? "true" : undefined}
              onClick={() => {
                if (isAnyBusy) return;
                cancelEdit();
              }}
              className="text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex items-start justify-between gap-2">
            <p className="m-0 min-w-0 flex-1 text-[13.5px] leading-snug font-medium text-foreground wrap-anywhere">
              {pattern.text}
            </p>
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                ref={editButtonRef}
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-disabled={isAnyBusy ? "true" : undefined}
                aria-label={`Edit pattern: ${pattern.text}`}
                title="Edit pattern"
                onClick={openEdit}
                className="size-7 rounded-md text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50"
              >
                <Pencil className="size-3.5" aria-hidden="true" />
              </Button>
              <Button
                ref={deleteButtonRef}
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-disabled={isAnyBusy ? "true" : undefined}
                aria-busy={isDeletingThis ? "true" : undefined}
                aria-label={
                  isDeletingThis
                    ? `Deleting pattern: ${pattern.text}`
                    : `Delete pattern: ${pattern.text}`
                }
                title={isDeletingThis ? "Deleting…" : "Delete pattern"}
                onClick={() => void handleDeleteClick()}
                className="size-7 rounded-md text-muted-foreground hover:text-loss aria-disabled:cursor-default aria-disabled:opacity-50"
              >
                {isDeletingThis ? (
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <Trash2 className="size-3.5" aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-2.5 flex items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss"
            >
              <span className="min-w-0 wrap-anywhere">{error}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-5 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss max-md:-m-3 max-md:size-11"
                aria-label="Dismiss error"
                onClick={onClearError}
              >
                <X className="size-3" aria-hidden="true" />
              </Button>
            </div>
          )}

          {pattern.live && (
            <div className="mt-3 rounded-lg border border-border/75 bg-muted/30 px-3 py-2.5">
              <p
                title={pattern.live.label}
                className="m-0 text-xs font-medium text-foreground/85 tabular-nums"
              >
                {formatPatternLiveHeadline(pattern.live)}
              </p>

              {pattern.live.weeks.length > 0 && (
                <ol
                  aria-label="Weekly pattern counts"
                  className="m-0 mt-2 grid list-none grid-cols-5 gap-1 p-0"
                >
                  {pattern.live.weeks.map((week) => {
                    const ratio =
                      week.of !== null
                        ? `${week.count}/${week.of}`
                        : String(week.count);
                    const range = formatDateRange(week.fromDate, week.toDate);
                    const weekTitle = week.inProgress
                      ? `${range} (in progress): ${ratio}`
                      : `${range}: ${ratio}`;
                    return (
                      <li
                        key={week.fromDate}
                        className="grid justify-items-center gap-1"
                      >
                        <span
                          title={weekTitle}
                          aria-label={weekTitle}
                          className={cn(
                            "flex h-6 w-full items-center justify-center rounded-md border text-[11px] tabular-nums",
                            week.count > 0
                              ? "border-loss/25 bg-loss-soft/70 font-medium text-loss"
                              : "border-border/75 bg-background/80 text-muted-foreground",
                            week.inProgress && "ring-1 ring-primary/20",
                          )}
                        >
                          {ratio}
                        </span>
                        <time
                          dateTime={week.fromDate}
                          className="text-[10px] text-muted-foreground tabular-nums"
                        >
                          {formatMemoryDayMonth(week.fromDate)}
                        </time>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          )}

          {(pattern.evidence.length > 0 || pattern.evidenceRemoved > 0) && (
            <div className="mt-3 border-t border-border/65 pt-2.5">
              {pattern.evidence.length > 0 ? (
                <>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <button
                      type="button"
                      data-slot="button"
                      aria-expanded={evidenceOpen}
                      onClick={() => setEvidenceOpen((prev) => !prev)}
                      className="inline-flex max-w-full items-center gap-1 rounded-md py-0.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <ChevronRight
                        className={cn(
                          "size-3.5 shrink-0 transition-transform",
                          evidenceOpen && "rotate-90",
                        )}
                        aria-hidden="true"
                      />
                      <span>
                        {pluralize(pattern.evidence.length, "cited trade")}
                      </span>
                    </button>
                    {pattern.evidenceRemoved > 0 && (
                      <span className="text-[11.5px] text-muted-foreground">
                        +{pattern.evidenceRemoved} no longer in your journal
                      </span>
                    )}
                  </div>

                  {evidenceOpen && (
                    <ul className="m-0 mt-2 ml-1 grid list-none gap-1.5 border-l border-border p-0 pl-3 text-xs">
                      {pattern.evidence.map((ex) => {
                        const inOpenJournal = ex.journalId === openJournalId;
                        const timeText = ex.timeIst
                          ? `${ex.timeIst.slice(0, 5)} IST`
                          : null;
                        return (
                          <li
                            key={`${ex.journalId}:${ex.executionId}`}
                            className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-foreground/85 tabular-nums"
                          >
                            <span className="font-medium">
                              {ex.side === "buy" ? "Buy" : "Sell"}{" "}
                              {new Intl.NumberFormat("en-IN").format(
                                ex.quantity,
                              )}{" "}
                              {ex.symbol}
                            </span>
                            <span>@ {formatPrice(ex.price)}</span>
                            <span
                              aria-hidden="true"
                              className="text-muted-foreground"
                            >
                              ·
                            </span>
                            {inOpenJournal ? (
                              <button
                                type="button"
                                data-slot="button"
                                onClick={() => onOpenDay(ex.tradingDate)}
                                aria-label={`Open ${formatMemoryIstDate(ex.tradingDate)} session for ${ex.symbol}`}
                                className="rounded text-left font-medium text-link underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                              >
                                {formatMemoryIstDate(ex.tradingDate)}
                              </button>
                            ) : (
                              <time
                                dateTime={ex.tradingDate}
                                title={ex.tradingDate}
                                className="text-muted-foreground"
                              >
                                {formatMemoryIstDate(ex.tradingDate)}
                              </time>
                            )}
                            {timeText && (
                              <span className="text-muted-foreground">
                                {timeText}
                              </span>
                            )}
                            {!inOpenJournal && (
                              <Badge
                                variant="secondary"
                                className="rounded-full px-2 py-0 text-[10.5px] font-normal text-muted-foreground"
                              >
                                {ex.journalName}
                              </Badge>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              ) : (
                <p className="m-0 text-xs text-muted-foreground">
                  {pluralize(pattern.evidenceRemoved, "cited trade")} no longer
                  in your journal
                </p>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}
