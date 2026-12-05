"use client";

import {
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  AlertTriangle,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Plus,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useJournal } from "@/components/JournalContext";
import {
  recordFieldLabel,
  recordFieldValue,
  signedMoney,
  useConfirm,
  useJournalActions,
  warningText,
} from "@/components/JournalUI";
import { ReviewQuestionNote } from "@/components/ReviewQuestionNote";
import { plainError } from "@/components/harness/useSessions";
import { workbookPath } from "@/components/harness/useWorkbook";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import {
  addDays,
  formatCorrectedField,
  formatDateRange,
  formatPrice,
  formatSegment,
  formatShortDate,
  isIsoDate,
  pluralize,
  todayIst,
} from "@/lib/vayu";

export type SheetRowsData = FunctionReturnType<typeof api.sheet.rows>;
export type SheetFill = SheetRowsData["fills"][number];
export type SheetNote = SheetRowsData["notes"][number];
export type SheetQuestion = SheetRowsData["questions"][number];

const MAX_SHEET_DAYS = 366;
const MAX_TAGS_PER_FILL = 10;
const MAX_TAG_LENGTH = 32;
const MAX_BULK_TAG_FILLS = 100;

type DatePresetKey = "today" | "7d" | "30d" | "90d" | "custom";

export function normalizeSheetTag(raw: string): string {
  return raw.trim().replace(/^#/, "").replace(/\s+/g, " ");
}

export function validateSheetRange(
  fromDate: string,
  toDate: string,
): string | null {
  if (!isIsoDate(fromDate) || !isIsoDate(toDate)) {
    return "Enter valid IST dates in YYYY-MM-DD format.";
  }
  if (fromDate > toDate) {
    return "Start date must be on or before end date.";
  }
  if (addDays(fromDate, MAX_SHEET_DAYS - 1) < toDate) {
    return `The Sheet shows at most ${MAX_SHEET_DAYS} days at a time.`;
  }
  return null;
}

/** Format SheetFill realized rupee figure truthfully (`SheetFill.realized` is already rupees). */
export function formatSheetFillPnl(fill: SheetFill): {
  headline: string;
  toneClass: string;
  sublabel: string | null;
} {
  if (fill.pnlStatus === "no_exit") {
    return {
      headline: "—",
      toneClass: "text-muted-foreground",
      sublabel: fill.opensTrade ? "Opens position" : "No exit",
    };
  }
  if (fill.pnlStatus === "none") {
    return {
      headline: "No close",
      toneClass: "text-muted-foreground",
      sublabel: null,
    };
  }
  if (fill.pnlStatus === "unknown" || fill.realized === null) {
    return {
      headline: "Unknown P&L",
      toneClass: "text-warning",
      sublabel: fill.pnlStatus === "partial" ? "Partial · missing basis" : null,
    };
  }

  const paise = Math.round(fill.realized * 100);
  const amount = signedMoney(paise);
  const toneClass =
    fill.pnlStatus === "partial"
      ? "text-warning"
      : paise > 0
        ? "text-gain"
        : paise < 0
          ? "text-loss"
          : "text-foreground";
  return {
    headline: amount,
    toneClass,
    sublabel:
      fill.pnlStatus === "partial" ? "Partial · before charges" : "Before charges",
  };
}

function formatSheetIstDate(ymd: string, currentYear: string): string {
  if (!isIsoDate(ymd)) return ymd;
  const short = formatShortDate(ymd);
  return ymd.slice(0, 4) === currentYear ? short : `${short} ${ymd.slice(0, 4)}`;
}

function buildExportPrompt(
  fromDate: string,
  toDate: string,
  symbols: readonly string[],
  tags: readonly string[],
): string {
  const parts = [`Create an Excel workbook for ${fromDate} to ${toDate}`];
  if (symbols.length > 0) parts.push(`symbols ${symbols.join(", ")}`);
  if (tags.length > 0) parts.push(`tags ${tags.join(", ")}`);
  return `${parts.join(", ")}.`;
}

/**
 * Editable journal ledger in the harness right panel (design.md §0.4,
 * backend.md §7.21): date/symbol/tag filters, direct free strategy tagging with
 * autocomplete, inherited entry tags, inline execution corrections preserving
 * broker originals, linked & day notes, ambiguous-match resolution, and
 * workbook/Excel export access.
 */
export function SheetPanel() {
  const { journalId, journal } = useJournal();
  const { askVayu } = useJournalActions();
  const today = todayIst();
  const currentYear = today.slice(0, 4);

  const [fromDate, setFromDate] = useState(() => addDays(today, -29));
  const [toDate, setToDate] = useState(() => today);
  const [symbolInput, setSymbolInput] = useState("");
  const [filterSymbols, setFilterSymbols] = useState<string[]>([]);
  const [filterTags, setFilterTags] = useState<string[]>([]);
  const [selectedFillIds, setSelectedFillIds] = useState<
    Set<Id<"executions">>
  >(() => new Set());

  const [bulkTagInput, setBulkTagInput] = useState("");
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const [questionBusyId, setQuestionBusyId] = useState<string | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);

  const [addingDayNote, setAddingDayNote] = useState(false);
  const [dayNoteDate, setDayNoteDate] = useState(today);
  const [dayNoteKind, setDayNoteKind] = useState<"day_note" | "stayed_out">(
    "day_note",
  );
  const [dayNoteText, setDayNoteText] = useState("");
  const [dayNoteFeeling, setDayNoteFeeling] = useState("");
  const [dayNoteBusy, setDayNoteBusy] = useState(false);
  const [dayNoteError, setDayNoteError] = useState<string | null>(null);

  const rangeError = validateSheetRange(fromDate, toDate);
  const sheetData = useQuery(
    api.sheet.rows,
    rangeError
      ? "skip"
      : {
          journalId,
          fromDate,
          toDate,
          symbols: filterSymbols.length > 0 ? filterSymbols : undefined,
          tags: filterTags.length > 0 ? filterTags : undefined,
        },
  );
  const journalTags = useQuery(api.tags.list, { journalId });
  const workbooks = useQuery(api.workbooks.list, { journalId });

  const setTagsMutation = useMutation(api.tags.set);
  const correctExecutionMutation = useMutation(api.journal.correctExecution);
  const deleteExecutionMutation = useMutation(api.journal.deleteExecution);
  const addNoteMutation = useMutation(api.journal.addNote);
  const updateNoteMutation = useMutation(api.journal.updateNote);
  const deleteNoteMutation = useMutation(api.journal.deleteNote);
  const resolveQuestionMutation = useMutation(api.journal.resolveQuestion);

  const autocompleteTags = useMemo(
    () => journalTags ?? sheetData?.tags ?? [],
    [journalTags, sheetData?.tags],
  );

  const activePreset: DatePresetKey =
    toDate === today
      ? fromDate === today
        ? "today"
        : fromDate === addDays(today, -6)
          ? "7d"
          : fromDate === addDays(today, -29)
            ? "30d"
            : fromDate === addDays(today, -89)
              ? "90d"
              : "custom"
      : "custom";

  function applyPreset(key: Exclude<DatePresetKey, "custom">) {
    setToDate(today);
    if (key === "today") setFromDate(today);
    else if (key === "7d") setFromDate(addDays(today, -6));
    else if (key === "30d") setFromDate(addDays(today, -29));
    else setFromDate(addDays(today, -89));
  }

  function addSymbolFiltersFromInput(event?: FormEvent) {
    event?.preventDefault();
    const tokens = symbolInput
      .split(/[\s,]+/)
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean);
    if (tokens.length === 0) return;
    setFilterSymbols((prev) => [...new Set([...prev, ...tokens])]);
    setSymbolInput("");
    setSelectedFillIds(new Set());
  }

  function toggleFilterTag(tag: string) {
    setFilterTags((prev) =>
      prev.some((t) => t.toLowerCase() === tag.toLowerCase())
        ? prev.filter((t) => t.toLowerCase() !== tag.toLowerCase())
        : [...prev, tag],
    );
    setSelectedFillIds(new Set());
  }

  function clearFilters() {
    setFilterSymbols([]);
    setFilterTags([]);
    setSymbolInput("");
    setSelectedFillIds(new Set());
  }

  async function handleBulkAddTag(rawTag: string) {
    if (bulkBusy) return;
    const tag = normalizeSheetTag(rawTag);
    if (!tag) return;
    if (tag.length > MAX_TAG_LENGTH) {
      setBulkError(`Keep tags under ${MAX_TAG_LENGTH} characters.`);
      return;
    }
    const ids = [...selectedFillIds].slice(0, MAX_BULK_TAG_FILLS);
    if (ids.length === 0) return;
    setBulkError(null);
    setBulkBusy(true);
    try {
      await setTagsMutation({
        journalId,
        executionIds: ids,
        add: [tag],
      });
      setBulkTagInput("");
      setSelectedFillIds(new Set());
    } catch (err) {
      setBulkError(plainError(err));
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleResolveQuestion(
    questionId: Id<"questions">,
    choice: number | "keep_separate",
  ) {
    if (questionBusyId) return;
    setQuestionError(null);
    setQuestionBusyId(questionId);
    try {
      await resolveQuestionMutation({ journalId, questionId, choice });
    } catch (err) {
      setQuestionError(plainError(err));
    } finally {
      setQuestionBusyId(null);
    }
  }

  async function handleAddDayNote(event: FormEvent) {
    event.preventDefault();
    if (dayNoteBusy) return;
    const trimmed = dayNoteText.trim();
    if (!trimmed) {
      setDayNoteError("Write a note before saving.");
      return;
    }
    if (!isIsoDate(dayNoteDate)) {
      setDayNoteError("Use YYYY-MM-DD (IST) for the note date.");
      return;
    }
    setDayNoteError(null);
    setDayNoteBusy(true);
    try {
      await addNoteMutation({
        journalId,
        kind: dayNoteKind,
        text: trimmed,
        date: dayNoteDate,
        feeling: dayNoteFeeling.trim() || undefined,
      });
      setDayNoteText("");
      setDayNoteFeeling("");
      setAddingDayNote(false);
    } catch (err) {
      setDayNoteError(plainError(err));
    } finally {
      setDayNoteBusy(false);
    }
  }

  const visibleFills = sheetData?.fills ?? [];
  const selectableFills = visibleFills.filter((f) =>
    selectedFillIds.has(f.id),
  );
  const allVisibleSelected =
    visibleFills.length > 0 &&
    visibleFills.slice(0, MAX_BULK_TAG_FILLS).every((f) => selectedFillIds.has(f.id));

  const noteById = useMemo(
    () => new Map((sheetData?.notes ?? []).map((n) => [n.id as string, n])),
    [sheetData?.notes],
  );
  const questionById = useMemo(
    () =>
      new Map((sheetData?.questions ?? []).map((q) => [q.id as string, q])),
    [sheetData?.questions],
  );
  const dayAndUnlinkedNotes = useMemo(
    () => (sheetData?.notes ?? []).filter((n) => n.executionIds.length === 0),
    [sheetData?.notes],
  );

  const hasFilters = filterSymbols.length > 0 || filterTags.length > 0;
  const opensTradeCount = visibleFills.filter((f) => f.opensTrade).length;

  return (
    <div className="tw mx-auto grid w-full max-w-[1440px] gap-5 px-4 pt-4 pb-8">
      {/* Header + Excel workbook CTA */}
      <header className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="grid min-w-0 gap-1">
          <h2 className="m-0 text-base font-semibold tracking-tight text-foreground">
            Sheet
          </h2>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {sheetData?.pnlLabel ??
              "Fills, tags, notes, and realized P&L before charges (IST)."}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() =>
            askVayu(
              buildExportPrompt(fromDate, toDate, filterSymbols, filterTags),
            )
          }
          className="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
        >
          <Download className="size-3" aria-hidden="true" />
          <span>Export to Excel</span>
        </Button>
      </header>

      {/* Saved Workbooks quick access (free reads) */}
      {workbooks && workbooks.length > 0 && (
        <section
          aria-label="Saved workbooks"
          className="grid gap-1.5 rounded-lg border border-border bg-muted/25 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Workbooks ({workbooks.length})
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {workbooks.slice(0, 6).map((wb) => (
              <Link
                key={wb.id}
                href={workbookPath(journalId, wb.id)}
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-card-elevated px-2.5 py-1 text-xs font-medium text-link no-underline transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <FileSpreadsheet
                  className="size-3.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span className="truncate">{wb.title}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Date range + symbol/tag filters */}
      <section
        aria-label="Sheet filters"
        className="grid gap-3 rounded-lg border border-border bg-card-elevated p-3.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["today", "Today"],
              ["7d", "7 days"],
              ["30d", "30 days"],
              ["90d", "90 days"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-slot="button"
              aria-pressed={activePreset === key}
              onClick={() => applyPreset(key)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                activePreset === key
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-foreground hover:bg-accent",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1">
            <label
              htmlFor="sheet-from-date"
              className="text-[11px] font-medium text-muted-foreground"
            >
              From (IST)
            </label>
            <Input
              id="sheet-from-date"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setSelectedFillIds(new Set());
              }}
              className="h-8 bg-background text-xs tabular-nums"
            />
          </div>
          <div className="grid gap-1">
            <label
              htmlFor="sheet-to-date"
              className="text-[11px] font-medium text-muted-foreground"
            >
              To (IST)
            </label>
            <Input
              id="sheet-to-date"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setSelectedFillIds(new Set());
              }}
              className="h-8 bg-background text-xs tabular-nums"
            />
          </div>
        </div>

        {rangeError && (
          <p role="alert" className="m-0 text-xs text-loss">
            {rangeError}
          </p>
        )}

        <form
          onSubmit={addSymbolFiltersFromInput}
          className="flex flex-wrap items-center gap-1.5"
        >
          <label htmlFor="sheet-symbol-filter" className="sr-only">
            Filter by symbol
          </label>
          <Input
            id="sheet-symbol-filter"
            type="text"
            placeholder="Filter symbol (e.g. RELIANCE, NIFTY)…"
            value={symbolInput}
            onChange={(e) => setSymbolInput(e.target.value)}
            className="h-8 min-w-[160px] flex-1 bg-background text-xs"
          />
          <Button type="submit" variant="outline" size="xs" className="h-8 px-2.5 text-xs">
            Filter
          </Button>
        </form>

        {(autocompleteTags.length > 0 || filterSymbols.length > 0 || hasFilters) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {filterSymbols.map((sym) => (
              <button
                key={sym}
                type="button"
                data-slot="button"
                onClick={() =>
                  setFilterSymbols((prev) => prev.filter((s) => s !== sym))
                }
                className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-link hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label={`Remove symbol filter ${sym}`}
              >
                <span>{sym}</span>
                <X className="size-3" aria-hidden="true" />
              </button>
            ))}

            {autocompleteTags.slice(0, 12).map((tag) => {
              const active = filterTags.some(
                (t) => t.toLowerCase() === tag.toLowerCase(),
              );
              return (
                <button
                  key={tag}
                  type="button"
                  data-slot="button"
                  aria-pressed={active}
                  onClick={() => toggleFilterTag(tag)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-muted/50 text-foreground/85 hover:bg-accent",
                  )}
                >
                  <Tag className="size-2.5" aria-hidden="true" />
                  <span>{tag}</span>
                </button>
              );
            })}

            {hasFilters && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={clearFilters}
                className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </section>

      {/* Main Sheet body */}
      {rangeError ? null : sheetData === undefined ? (
        <div
          role="status"
          aria-label="Loading sheet rows"
          className="grid gap-2.5"
        >
          {[0, 1, 2, 3].map((idx) => (
            <Skeleton key={idx} className="h-24 w-full rounded-lg bg-accent/55" />
          ))}
          <span className="sr-only">Loading sheet rows</span>
        </div>
      ) : (
        <>
          {sheetData.truncated && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning"
            >
              <AlertTriangle
                className="mt-0.5 size-3.5 shrink-0 text-warning"
                aria-hidden="true"
              />
              <span>
                This period hit a journal load limit, so some rows or cost-basis
                history may be omitted. Narrow the date range for complete detail.
              </span>
            </div>
          )}

          {/* Open ambiguous broker-match questions in range */}
          {sheetData.questions.length > 0 && (
            <section
              aria-label="Broker matches needing choice"
              className="grid gap-2"
            >
              <h3 className="m-0 text-xs font-medium text-warning">
                Needs your choice ({sheetData.questions.length})
              </h3>
              {questionError && (
                <p role="alert" className="m-0 text-xs text-loss">
                  {questionError}
                </p>
              )}
              {sheetData.questions.map((q) => {
                const busyThis = questionBusyId === q.id;
                return (
                  <div
                    key={q.id}
                    className="grid gap-2 rounded-lg border border-warning/30 bg-warning-soft p-3 text-xs text-warning"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-medium text-foreground">
                        {q.prompt}
                      </span>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {formatSheetIstDate(q.tradingDate, currentYear)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {q.candidates.map((cand, idx) => (
                        <Button
                          key={idx}
                          type="button"
                          variant="outline"
                          size="xs"
                          aria-disabled={questionBusyId !== null ? "true" : undefined}
                          onClick={() =>
                            void handleResolveQuestion(
                              q.id as Id<"questions">,
                              idx,
                            )
                          }
                          className="h-7 bg-background text-xs aria-disabled:opacity-50"
                        >
                          {cand.label}
                        </Button>
                      ))}
                      <Button
                        type="button"
                        size="xs"
                        aria-disabled={questionBusyId !== null ? "true" : undefined}
                        onClick={() =>
                          void handleResolveQuestion(
                            q.id as Id<"questions">,
                            "keep_separate",
                          )
                        }
                        className="h-7 text-xs aria-disabled:opacity-50"
                      >
                        {busyThis ? "Saving…" : "Keep separate"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {/* Fills section */}
          <section aria-label="Sheet fills" className="grid gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <h3 className="m-0 text-xs font-medium text-muted-foreground">
                  Fills ({visibleFills.length})
                </h3>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {pluralize(opensTradeCount, "trade opened", "trades opened")} ·{" "}
                  {formatDateRange(sheetData.fromDate, sheetData.toDate)}
                </span>
              </div>

              {visibleFills.length > 0 && (
                <button
                  type="button"
                  data-slot="button"
                  onClick={() => {
                    if (allVisibleSelected) {
                      setSelectedFillIds(new Set());
                    } else {
                      setSelectedFillIds(
                        new Set(
                          visibleFills
                            .slice(0, MAX_BULK_TAG_FILLS)
                            .map((f) => f.id),
                        ),
                      );
                    }
                  }}
                  className="text-xs font-medium text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {allVisibleSelected ? "Unselect all" : "Select shown"}
                </button>
              )}
            </div>

            {selectableFills.length > 0 && (
              <div className="grid gap-2 rounded-lg border border-primary/25 bg-primary-soft p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground tabular-nums">
                    {pluralize(selectableFills.length, "fill")} selected
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setSelectedFillIds(new Set())}
                  >
                    Clear selection
                  </Button>
                </div>
                <TagCombobox
                  idPrefix="bulk-tag"
                  placeholder="Add strategy tag to selected…"
                  value={bulkTagInput}
                  onValueChange={(v) => {
                    setBulkTagInput(v);
                    setBulkError(null);
                  }}
                  suggestions={autocompleteTags}
                  busy={bulkBusy}
                  submitLabel="Tag selected"
                  onAdd={(tag) => void handleBulkAddTag(tag)}
                />
                {bulkError && (
                  <p role="alert" className="m-0 text-xs text-loss">
                    {bulkError}
                  </p>
                )}
              </div>
            )}

            {visibleFills.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/25 p-5">
                <p className="m-0 text-[13px] font-medium text-foreground">
                  {hasFilters
                    ? "No fills match these filters"
                    : "No fills in this period"}
                </p>
                <p className="mt-1 mb-0 text-xs leading-relaxed text-muted-foreground">
                  {hasFilters
                    ? "Try clearing a symbol or tag filter, or widening the date range."
                    : `Trades recorded in ${journal.name} appear here for inspection, corrections, and strategy tagging.`}
                </p>
              </div>
            ) : (
              <ul className="m-0 grid list-none gap-2.5 p-0">
                {visibleFills.map((fill) => {
                  const linkedNotes = fill.noteIds
                    .map((id) => noteById.get(id))
                    .filter((n): n is SheetNote => n !== undefined);
                  const openQuestion = fill.questionId
                    ? questionById.get(fill.questionId)
                    : undefined;
                  return (
                    <li key={fill.id}>
                      <SheetFillCard
                        journalId={journalId}
                        fill={fill}
                        currentYear={currentYear}
                        selected={selectedFillIds.has(fill.id)}
                        onToggleSelect={() =>
                          setSelectedFillIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(fill.id)) next.delete(fill.id);
                            else if (next.size < MAX_BULK_TAG_FILLS)
                              next.add(fill.id);
                            return next;
                          })
                        }
                        autocompleteTags={autocompleteTags}
                        linkedNotes={linkedNotes}
                        openQuestion={openQuestion}
                        onSetTags={async (args) => {
                          await setTagsMutation({
                            journalId,
                            executionIds: [fill.id],
                            ...args,
                          });
                        }}
                        onCorrect={async (changes, reason) => {
                          await correctExecutionMutation({
                            journalId,
                            executionId: fill.id,
                            changes,
                            reason,
                          });
                        }}
                        onDeleteExecution={async () => {
                          await deleteExecutionMutation({
                            journalId,
                            executionId: fill.id,
                          });
                        }}
                        onAddNote={async (text, feeling) => {
                          await addNoteMutation({
                            journalId,
                            kind: "trade_note",
                            text,
                            date: fill.tradingDate,
                            feeling,
                            executionIds: [fill.id],
                          });
                        }}
                        onUpdateNote={async (noteId, text, feeling) => {
                          await updateNoteMutation({
                            journalId,
                            noteId,
                            text,
                            feeling,
                          });
                        }}
                        onDeleteNote={async (noteId) => {
                          await deleteNoteMutation({ journalId, noteId });
                        }}
                        onResolveQuestion={handleResolveQuestion}
                        questionBusyId={questionBusyId}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Day notes & stayed-out decisions */}
          <section
            aria-label="Day notes and decisions"
            className="grid gap-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="grid gap-0.5">
                <h3 className="m-0 text-xs font-medium text-muted-foreground">
                  Day notes &amp; decisions ({dayAndUnlinkedNotes.length})
                </h3>
                {hasFilters && (
                  <p className="m-0 text-[11px] text-muted-foreground">
                    Showing fill-linked notes above while filters are active.
                  </p>
                )}
              </div>
              {!hasFilters && !addingDayNote && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setDayNoteError(null);
                    setDayNoteDate(toDate);
                    setAddingDayNote(true);
                  }}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <MessageSquarePlus className="size-3" aria-hidden="true" />
                  <span>Add note</span>
                </Button>
              )}
            </div>

            {addingDayNote && (
              <form
                onSubmit={(e) => void handleAddDayNote(e)}
                className="grid gap-2.5 rounded-lg border border-border bg-muted/25 p-3"
              >
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <label
                      htmlFor="sheet-day-note-kind"
                      className="text-[11px] font-medium text-foreground"
                    >
                      Kind
                    </label>
                    <select
                      id="sheet-day-note-kind"
                      value={dayNoteKind}
                      onChange={(e) =>
                        setDayNoteKind(
                          e.target.value as "day_note" | "stayed_out",
                        )
                      }
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="day_note">Day note</option>
                      <option value="stayed_out">Stayed out</option>
                    </select>
                  </div>
                  <div className="grid gap-1">
                    <label
                      htmlFor="sheet-day-note-date"
                      className="text-[11px] font-medium text-foreground"
                    >
                      Date (IST)
                    </label>
                    <Input
                      id="sheet-day-note-date"
                      type="date"
                      value={dayNoteDate}
                      onChange={(e) => setDayNoteDate(e.target.value)}
                      className="h-8 bg-background text-xs tabular-nums"
                    />
                  </div>
                </div>
                <div className="grid gap-1">
                  <label
                    htmlFor="sheet-day-note-text"
                    className="text-[11px] font-medium text-foreground"
                  >
                    Note
                  </label>
                  <Textarea
                    id="sheet-day-note-text"
                    rows={2}
                    placeholder={
                      dayNoteKind === "stayed_out"
                        ? "Why you stayed out…"
                        : "What stood out on this day…"
                    }
                    value={dayNoteText}
                    onChange={(e) => setDayNoteText(e.target.value)}
                    className="bg-background text-xs"
                  />
                </div>
                <div className="grid gap-1">
                  <label
                    htmlFor="sheet-day-note-feeling"
                    className="text-[11px] font-medium text-foreground"
                  >
                    Feeling (optional)
                  </label>
                  <Input
                    id="sheet-day-note-feeling"
                    placeholder="e.g. calm, rushed"
                    value={dayNoteFeeling}
                    onChange={(e) => setDayNoteFeeling(e.target.value)}
                    className="h-8 bg-background text-xs"
                  />
                </div>
                {dayNoteError && (
                  <p role="alert" className="m-0 text-xs text-loss">
                    {dayNoteError}
                  </p>
                )}
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    size="xs"
                    aria-disabled={dayNoteBusy ? "true" : undefined}
                    className="h-7 px-3 text-xs"
                  >
                    {dayNoteBusy ? "Saving…" : "Save note"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setAddingDayNote(false)}
                    className="h-7 px-2.5 text-xs"
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}

            {dayAndUnlinkedNotes.length === 0 ? (
              !hasFilters && (
                <p className="m-0 rounded-lg border border-dashed border-border bg-muted/20 px-3.5 py-3 text-xs text-muted-foreground">
                  No day notes or stayed-out decisions recorded in this range.
                </p>
              )
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {dayAndUnlinkedNotes.map((note) => (
                  <li key={note.id}>
                    <SheetNoteRow
                      note={note}
                      currentYear={currentYear}
                      onUpdate={async (text, feeling) => {
                        await updateNoteMutation({
                          journalId,
                          noteId: note.id,
                          text,
                          feeling,
                        });
                      }}
                      onDelete={async () => {
                        await deleteNoteMutation({
                          journalId,
                          noteId: note.id,
                        });
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function TagCombobox({
  idPrefix,
  placeholder,
  value,
  onValueChange,
  suggestions,
  existingTags = [],
  busy = false,
  submitLabel = "Add",
  onAdd,
}: {
  idPrefix: string;
  placeholder: string;
  value: string;
  onValueChange: (val: string) => void;
  suggestions: readonly string[];
  existingTags?: readonly string[];
  busy?: boolean;
  submitLabel?: string;
  onAdd: (tag: string) => void;
}) {
  const listId = `${idPrefix}-datalist`;
  const existingKeys = new Set(existingTags.map((t) => t.toLowerCase()));
  const query = normalizeSheetTag(value).toLowerCase();
  const filtered = suggestions
    .filter((t) => !existingKeys.has(t.toLowerCase()))
    .filter((t) => !query || t.toLowerCase().includes(query))
    .slice(0, 8);

  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-1.5">
        <Input
          list={listId}
          type="text"
          maxLength={MAX_TAG_LENGTH}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (!busy && normalizeSheetTag(value)) onAdd(value);
            }
          }}
          aria-label={placeholder}
          className="h-7 min-w-0 flex-1 bg-background px-2 text-xs"
        />
        <datalist id={listId}>
          {suggestions
            .filter((t) => !existingKeys.has(t.toLowerCase()))
            .map((t) => (
              <option key={t} value={t} />
            ))}
        </datalist>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-disabled={busy || !normalizeSheetTag(value) ? "true" : undefined}
          onClick={() => {
            if (!busy && normalizeSheetTag(value)) onAdd(value);
          }}
          className="h-7 shrink-0 gap-1 px-2 text-xs aria-disabled:opacity-50"
        >
          <Plus className="size-3" aria-hidden="true" />
          <span>{busy ? "Saving…" : submitLabel}</span>
        </Button>
      </div>
      {filtered.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {filtered.slice(0, 5).map((tag) => (
            <button
              key={tag}
              type="button"
              data-slot="button"
              onClick={() => {
                if (!busy) onAdd(tag);
              }}
              className="rounded-md border border-border/80 bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              + {tag}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SheetFillCard({
  fill,
  currentYear,
  selected,
  onToggleSelect,
  autocompleteTags,
  linkedNotes,
  openQuestion,
  onSetTags,
  onCorrect,
  onDeleteExecution,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onResolveQuestion,
  questionBusyId,
}: {
  journalId: Id<"journals">;
  fill: SheetFill;
  currentYear: string;
  selected: boolean;
  onToggleSelect: () => void;
  autocompleteTags: readonly string[];
  linkedNotes: readonly SheetNote[];
  openQuestion?: SheetQuestion;
  onSetTags: (args: { add?: string[]; remove?: string[] }) => Promise<void>;
  onCorrect: (
    changes: {
      symbol?: string;
      side?: "buy" | "sell";
      quantity?: number;
      price?: number;
      date?: string;
      time?: string;
      exchange?: string;
    },
    reason?: string,
  ) => Promise<void>;
  onDeleteExecution: () => Promise<void>;
  onAddNote: (text: string, feeling?: string) => Promise<void>;
  onUpdateNote: (
    noteId: Id<"notes">,
    text: string,
    feeling: string | null,
  ) => Promise<void>;
  onDeleteNote: (noteId: Id<"notes">) => Promise<void>;
  onResolveQuestion: (
    questionId: Id<"questions">,
    choice: number | "keep_separate",
  ) => Promise<void>;
  questionBusyId: string | null;
}) {
  const confirm = useConfirm();
  const ids = useId();

  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [editSymbol, setEditSymbol] = useState(fill.symbol);
  const [editSide, setEditSide] = useState<"buy" | "sell">(fill.side);
  const [editQty, setEditQty] = useState(String(fill.quantity));
  const [editPrice, setEditPrice] = useState(String(fill.price));
  const [editDate, setEditDate] = useState(fill.tradingDate);
  const [editTime, setEditTime] = useState(fill.timeIst?.slice(0, 5) ?? "");
  const [editExchange, setEditExchange] = useState(fill.exchange ?? "");
  const [editReason, setEditReason] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const [addingNote, setAddingNote] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [noteFeeling, setNoteFeeling] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);

  const editButtonRef = useRef<HTMLButtonElement>(null);

  const pnl = formatSheetFillPnl(fill);
  const segment = formatSegment(fill.symbol, fill.exchange);
  const origTime = fill.timeIst ? fill.timeIst.slice(0, 5) : "";
  const isEditDirty =
    editing &&
    (editSymbol.trim() !== fill.symbol ||
      editSide !== fill.side ||
      editQty !== String(fill.quantity) ||
      editPrice !== String(fill.price) ||
      editDate !== fill.tradingDate ||
      editTime !== origTime ||
      editExchange !== (fill.exchange ?? "") ||
      editReason !== "");

  function openEdit() {
    setRowError(null);
    setEditSymbol(fill.symbol);
    setEditSide(fill.side);
    setEditQty(String(fill.quantity));
    setEditPrice(String(fill.price));
    setEditDate(fill.tradingDate);
    setEditTime(fill.timeIst ? fill.timeIst.slice(0, 5) : "");
    setEditExchange(fill.exchange ?? "");
    setEditReason("");
    setEditing(true);
  }

  async function handleSaveCorrection(event: FormEvent) {
    event.preventDefault();
    if (editBusy) return;
    setRowError(null);
    const changes: {
      symbol?: string;
      side?: "buy" | "sell";
      quantity?: number;
      price?: number;
      date?: string;
      time?: string;
      exchange?: string;
    } = {};

    if (editSymbol.trim() !== fill.symbol) changes.symbol = editSymbol.trim();
    if (editSide !== fill.side) changes.side = editSide;
    if (editQty.trim() !== "" && Number(editQty) !== fill.quantity) {
      changes.quantity = Number(editQty);
    }
    if (editPrice.trim() !== "" && Number(editPrice) !== fill.price) {
      changes.price = Number(editPrice);
    }
    if (editDate.trim() !== fill.tradingDate) changes.date = editDate.trim();
    if (editTime.trim() !== origTime && editTime.trim() !== "") {
      changes.time = editTime.trim();
    }
    if (editExchange.trim() !== (fill.exchange ?? "")) {
      changes.exchange = editExchange.trim();
    }

    if (Object.keys(changes).length === 0) {
      setEditing(false);
      requestAnimationFrame(() => editButtonRef.current?.focus());
      return;
    }

    setEditBusy(true);
    try {
      await onCorrect(changes, editReason.trim() || undefined);
      setEditing(false);
      requestAnimationFrame(() => editButtonRef.current?.focus());
    } catch (err) {
      setRowError(plainError(err));
    } finally {
      setEditBusy(false);
    }
  }

  async function handleDelete() {
    if (editBusy) return;
    const confirmed = await confirm({
      title: "Delete this execution?",
      description:
        "This changes your journal and may change P&L, reviews and counted trades. This action cannot be undone here.",
      action: "Delete execution",
    });
    if (!confirmed) return;
    setRowError(null);
    setEditBusy(true);
    try {
      await onDeleteExecution();
    } catch (err) {
      setRowError(plainError(err));
      setEditBusy(false);
    }
  }

  async function handleAddTag(rawTag: string) {
    if (tagBusy) return;
    const tag = normalizeSheetTag(rawTag);
    if (!tag) return;
    if (fill.tags.length >= MAX_TAGS_PER_FILL) {
      setRowError(`At most ${MAX_TAGS_PER_FILL} tags on one fill.`);
      return;
    }
    setRowError(null);
    setTagBusy(true);
    try {
      await onSetTags({ add: [tag] });
      setTagDraft("");
      setTagMenuOpen(false);
    } catch (err) {
      setRowError(plainError(err));
    } finally {
      setTagBusy(false);
    }
  }

  async function handleRemoveTag(tag: string) {
    if (tagBusy) return;
    setRowError(null);
    setTagBusy(true);
    try {
      await onSetTags({ remove: [tag] });
    } catch (err) {
      setRowError(plainError(err));
    } finally {
      setTagBusy(false);
    }
  }

  async function handleSaveNote(event: FormEvent) {
    event.preventDefault();
    if (noteBusy) return;
    const trimmed = noteText.trim();
    if (!trimmed) {
      setRowError("Write a note before saving.");
      return;
    }
    setRowError(null);
    setNoteBusy(true);
    try {
      await onAddNote(trimmed, noteFeeling.trim() || undefined);
      setNoteText("");
      setNoteFeeling("");
      setAddingNote(false);
    } catch (err) {
      setRowError(plainError(err));
    } finally {
      setNoteBusy(false);
    }
  }

  return (
    <article
      aria-label={`${fill.side === "buy" ? "Bought" : "Sold"} ${fill.quantity} ${fill.symbol}`}
      className="grid gap-2.5 rounded-lg border border-border bg-card-elevated p-3.5"
    >
      {/* Primary ledger row */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelect}
            aria-label={`Select ${fill.symbol} on ${fill.tradingDate}`}
            className="mt-1 size-3.5 shrink-0 cursor-pointer accent-primary"
          />
          <div className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13.5px] font-semibold tracking-tight text-foreground wrap-anywhere">
                {fill.symbol}
              </span>
              <Badge
                variant="outline"
                className="rounded-md px-1.5 py-0 text-[10.5px] font-medium uppercase"
              >
                {fill.side}
              </Badge>
              {segment && (
                <Badge
                  variant="secondary"
                  className="rounded-md px-1.5 py-0 text-[10.5px] font-medium"
                >
                  {segment}
                </Badge>
              )}
              {fill.opensTrade && (
                <Badge
                  variant="outline"
                  className="rounded-md border-primary/25 bg-primary-soft px-1.5 py-0 text-[10.5px] font-medium text-link"
                >
                  Opens trade
                </Badge>
              )}
            </div>

            <p className="m-0 text-xs text-muted-foreground tabular-nums wrap-anywhere">
              <span>
                {fill.quantity} × {formatPrice(fill.price)}
              </span>
              <span aria-hidden="true"> · </span>
              <time
                dateTime={fill.tradingDate}
                title={`${fill.tradingDate} (IST)`}
              >
                {formatSheetIstDate(fill.tradingDate, currentYear)}
              </time>
              <span aria-hidden="true"> · </span>
              <span>
                {fill.timeIst ? `${fill.timeIst} IST` : "Time not recorded"}
              </span>
              {fill.exchange && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{fill.exchange}</span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="grid shrink-0 justify-items-end text-right tabular-nums">
          <span className={cn("text-[13.5px] font-semibold", pnl.toneClass)}>
            {pnl.headline}
          </span>
          {pnl.sublabel && (
            <span className="text-[10.5px] text-muted-foreground">
              {pnl.sublabel}
            </span>
          )}
        </div>
      </div>

      {/* Tags strip (own tags + inherited position tags) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {fill.tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/75 px-2 py-0.5 text-[11px] font-medium text-foreground"
          >
            <span>{tag}</span>
            <button
              type="button"
              data-slot="button"
              aria-disabled={tagBusy ? "true" : undefined}
              aria-label={`Remove tag ${tag} from ${fill.symbol}`}
              onClick={() => void handleRemoveTag(tag)}
              className="rounded-full text-muted-foreground hover:text-loss focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        {fill.inheritedTags.map((tag) => (
          <span
            key={`inherited-${tag}`}
            title="Inherited from the fill that opened this position"
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground"
          >
            <span>{tag}</span>
            <span className="text-[10px] opacity-80">entry</span>
          </span>
        ))}
        <button
          type="button"
          data-slot="button"
          onClick={() => setTagMenuOpen((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Plus className="size-3" aria-hidden="true" />
          <span>Tag</span>
        </button>
      </div>

      {tagMenuOpen && (
        <div className="rounded-lg border border-border bg-muted/25 p-2.5">
          <TagCombobox
            idPrefix={`fill-${fill.id}`}
            placeholder="Add strategy tag…"
            value={tagDraft}
            onValueChange={setTagDraft}
            suggestions={autocompleteTags}
            existingTags={fill.tags}
            busy={tagBusy}
            onAdd={(tag) => void handleAddTag(tag)}
          />
        </div>
      )}

      {/* Warnings, P&L issues, corrections */}
      {(fill.correctedFields.length > 0 ||
        fill.warnings.length > 0 ||
        fill.pnlIssues.length > 0) && (
        <div className="grid gap-1.5">
          <div className="flex flex-wrap gap-1">
            {fill.correctedFields.map((field) => (
              <Badge
                key={field}
                variant="outline"
                className="rounded-md border-primary/25 bg-primary-soft px-1.5 py-0 text-[10.5px] font-normal text-link"
              >
                {formatCorrectedField(field, fill.original)}
              </Badge>
            ))}
            {fill.warnings.map((w) => (
              <Badge
                key={w}
                variant="outline"
                className="rounded-md border-warning/30 bg-warning-soft px-1.5 py-0 text-[10.5px] font-normal text-warning"
              >
                {warningText(w)}
              </Badge>
            ))}
          </div>
          {fill.pnlIssues.map((issue, idx) => (
            <p
              key={idx}
              className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-2.5 py-1.5 text-[11.5px] leading-snug text-warning"
            >
              {issue}
            </p>
          ))}
        </div>
      )}

      {/* Ambiguous match question attached to this entry */}
      {openQuestion && (
        <div className="grid gap-2 rounded-lg border border-warning/30 bg-warning-soft p-2.5 text-xs text-warning">
          <span className="font-medium text-foreground">
            {openQuestion.prompt}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {openQuestion.candidates.map((cand, idx) => (
              <Button
                key={idx}
                type="button"
                variant="outline"
                size="xs"
                aria-disabled={questionBusyId !== null ? "true" : undefined}
                onClick={() =>
                  void onResolveQuestion(
                    openQuestion.id as Id<"questions">,
                    idx,
                  )
                }
                className="h-7 bg-background text-xs"
              >
                {cand.label}
              </Button>
            ))}
            <Button
              type="button"
              size="xs"
              aria-disabled={questionBusyId !== null ? "true" : undefined}
              onClick={() =>
                void onResolveQuestion(
                  openQuestion.id as Id<"questions">,
                  "keep_separate",
                )
              }
              className="h-7 text-xs"
            >
              Keep separate
            </Button>
          </div>
        </div>
      )}

      {/* Broker original record disclosure */}
      {(fill.broker || fill.correctedFields.length > 0) && (
        <details className="group text-xs text-muted-foreground">
          <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-muted-foreground hover:text-foreground">
            <ChevronRight
              className="size-3.5 shrink-0 transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            <span>
              {fill.broker ? "Original broker record" : "Original record"}
            </span>
          </summary>
          <div className="mt-1.5 grid gap-1.5 rounded-lg border border-border/80 bg-muted/25 p-2.5 text-[11.5px] tabular-nums">
            {fill.broker && (
              <p className="m-0 font-mono text-[11px] text-muted-foreground wrap-anywhere">
                tradeId={fill.broker.tradeId}
                {fill.broker.orderId ? ` · order=${fill.broker.orderId}` : ""}
              </p>
            )}
            <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1">
              {Object.entries(fill.original).map(([field, value]) => (
                <div key={field} className="grid gap-0">
                  <dt className="text-[10.5px] text-muted-foreground">
                    {recordFieldLabel(field)}
                  </dt>
                  <dd className="m-0 font-medium text-foreground">
                    {recordFieldValue(field, value)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </details>
      )}

      {/* Linked trade notes */}
      {linkedNotes.length > 0 && (
        <div className="grid gap-1.5 border-t border-border/70 pt-2">
          {linkedNotes.map((note) => (
            <SheetNoteRow
              key={note.id}
              note={note}
              currentYear={currentYear}
              compact
              onUpdate={async (text, feeling) => {
                await onUpdateNote(note.id, text, feeling);
              }}
              onDelete={async () => {
                await onDeleteNote(note.id);
              }}
            />
          ))}
        </div>
      )}

      {rowError && (
        <p
          role="alert"
          className="m-0 rounded-lg border border-loss/25 bg-loss-soft px-2.5 py-1.5 text-xs text-loss"
        >
          {rowError}
        </p>
      )}

      {/* Inline correction editor */}
      {editing && (
        <form
          data-vayu-dirty={isEditDirty ? "true" : undefined}
          onSubmit={(e) => void handleSaveCorrection(e)}
          className="grid gap-2.5 rounded-lg border border-border bg-muted/25 p-3"
        >
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-sym`}
                className="text-[11px] font-medium text-foreground"
              >
                Symbol
              </label>
              <Input
                id={`${ids}-sym`}
                value={editSymbol}
                onChange={(e) => setEditSymbol(e.target.value)}
                className="h-8 bg-background text-xs"
              />
            </div>
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-side`}
                className="text-[11px] font-medium text-foreground"
              >
                Side
              </label>
              <select
                id={`${ids}-side`}
                value={editSide}
                onChange={(e) => setEditSide(e.target.value as "buy" | "sell")}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
              >
                <option value="buy">buy</option>
                <option value="sell">sell</option>
              </select>
            </div>
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-qty`}
                className="text-[11px] font-medium text-foreground"
              >
                Quantity
              </label>
              <Input
                id={`${ids}-qty`}
                type="number"
                step="any"
                value={editQty}
                onChange={(e) => setEditQty(e.target.value)}
                className="h-8 bg-background text-xs tabular-nums"
              />
            </div>
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-price`}
                className="text-[11px] font-medium text-foreground"
              >
                Price (₹)
              </label>
              <Input
                id={`${ids}-price`}
                type="number"
                step="any"
                value={editPrice}
                onChange={(e) => setEditPrice(e.target.value)}
                className="h-8 bg-background text-xs tabular-nums"
              />
            </div>
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-date`}
                className="text-[11px] font-medium text-foreground"
              >
                Date (IST)
              </label>
              <Input
                id={`${ids}-date`}
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="h-8 bg-background text-xs tabular-nums"
              />
            </div>
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-time`}
                className="text-[11px] font-medium text-foreground"
              >
                Time (HH:mm IST)
              </label>
              <Input
                id={`${ids}-time`}
                placeholder="HH:mm"
                value={editTime}
                onChange={(e) => setEditTime(e.target.value)}
                className="h-8 bg-background text-xs tabular-nums"
              />
            </div>
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-exch`}
                className="text-[11px] font-medium text-foreground"
              >
                Exchange
              </label>
              <Input
                id={`${ids}-exch`}
                value={editExchange}
                onChange={(e) => setEditExchange(e.target.value)}
                className="h-8 bg-background text-xs"
              />
            </div>
            <div className="grid gap-1">
              <label
                htmlFor={`${ids}-reason`}
                className="text-[11px] font-medium text-foreground"
              >
                Reason (optional)
              </label>
              <Input
                id={`${ids}-reason`}
                placeholder="e.g. typo"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                className="h-8 bg-background text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              size="xs"
              aria-disabled={editBusy ? "true" : undefined}
              className="h-7 px-3 text-xs"
            >
              {editBusy ? (
                <>
                  <Loader2
                    className="size-3 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Saving…</span>
                </>
              ) : (
                "Save correction"
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              aria-disabled={editBusy ? "true" : undefined}
              onClick={() => {
                setEditing(false);
                requestAnimationFrame(() => editButtonRef.current?.focus());
              }}
              className="h-7 px-2.5 text-xs"
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {/* Inline add linked trade note */}
      {addingNote && (
        <form
          onSubmit={(e) => void handleSaveNote(e)}
          className="grid gap-2 rounded-lg border border-border bg-muted/25 p-3"
        >
          <div className="grid gap-1">
            <label
              htmlFor={`${ids}-note`}
              className="text-[11px] font-medium text-foreground"
            >
              Trade note
            </label>
            <Textarea
              id={`${ids}-note`}
              rows={2}
              placeholder="Setup, execution reason, or lesson…"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              className="bg-background text-xs"
            />
          </div>
          <div className="grid gap-1">
            <label
              htmlFor={`${ids}-feeling`}
              className="text-[11px] font-medium text-foreground"
            >
              Feeling (optional)
            </label>
            <Input
              id={`${ids}-feeling`}
              placeholder="e.g. disciplined, chased"
              value={noteFeeling}
              onChange={(e) => setNoteFeeling(e.target.value)}
              className="h-7 bg-background text-xs"
            />
          </div>
          <div className="flex gap-2">
            <Button
              type="submit"
              size="xs"
              aria-disabled={noteBusy ? "true" : undefined}
              className="h-7 px-3 text-xs"
            >
              {noteBusy ? "Saving…" : "Save note"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setAddingNote(false)}
              className="h-7 px-2.5 text-xs"
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {/* Action row */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
        <Button
          ref={editButtonRef}
          type="button"
          variant="ghost"
          size="xs"
          aria-disabled={editBusy ? "true" : undefined}
          onClick={() => (editing ? setEditing(false) : openEdit())}
          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <Pencil className="size-3" aria-hidden="true" />
          <span>{editing ? "Close edit" : "Edit"}</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setAddingNote((prev) => !prev)}
          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <MessageSquarePlus className="size-3" aria-hidden="true" />
          <span>Add note</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-disabled={editBusy ? "true" : undefined}
          onClick={() => void handleDelete()}
          className="ml-auto h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-loss"
        >
          <Trash2 className="size-3" aria-hidden="true" />
          <span>Delete</span>
        </Button>
      </div>
    </article>
  );
}

function SheetNoteRow({
  note,
  currentYear,
  compact = false,
  onUpdate,
  onDelete,
}: {
  note: SheetNote;
  currentYear: string;
  compact?: boolean;
  onUpdate: (text: string, feeling: string | null) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const confirm = useConfirm();
  const ids = useId();
  const [editing, setEditing] = useState(false);
  const [textDraft, setTextDraft] = useState(note.text);
  const [feelingDraft, setFeelingDraft] = useState(note.feeling ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const trimmed = textDraft.trim();
    if (!trimmed) {
      setError("Note text can’t be empty.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onUpdate(trimmed, feelingDraft.trim() || null);
      setEditing(false);
    } catch (err) {
      setError(plainError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (busy) return;
    const confirmed = await confirm({
      title: "Delete this note?",
      description:
        "This removes the note from your journal. Saved reflections may become outdated.",
      action: "Delete note",
    });
    if (!confirmed) return;
    setError(null);
    setBusy(true);
    try {
      await onDelete();
    } catch (err) {
      setError(plainError(err));
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "grid gap-1.5 rounded-lg border border-border/80 bg-muted/20",
        compact ? "p-2.5" : "p-3 bg-card",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="outline"
            className="rounded-md px-1.5 py-0 text-[10.5px] font-medium"
          >
            {note.kind === "stayed_out"
              ? "Stayed out"
              : note.kind === "day_note"
                ? "Day note"
                : "Trade note"}
          </Badge>
          {!compact && (
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {formatSheetIstDate(note.tradingDate, currentYear)}
            </span>
          )}
          {note.feeling && (
            <Badge
              variant="secondary"
              className="rounded-md px-1.5 py-0 text-[10.5px]"
            >
              {note.feeling}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Edit note"
            aria-disabled={busy ? "true" : undefined}
            onClick={() => {
              setError(null);
              setTextDraft(note.text);
              setFeelingDraft(note.feeling ?? "");
              setEditing((prev) => !prev);
            }}
            className="size-6 text-muted-foreground hover:text-foreground"
          >
            <Pencil className="size-3" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Delete note"
            aria-disabled={busy ? "true" : undefined}
            onClick={() => void handleDelete()}
            className="size-6 text-muted-foreground hover:text-loss"
          >
            <Trash2 className="size-3" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {editing ? (
        <form onSubmit={(e) => void handleSave(e)} className="grid gap-2">
          <label htmlFor={`${ids}-edit-text`} className="sr-only">
            Edit note text
          </label>
          <Textarea
            id={`${ids}-edit-text`}
            rows={2}
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            className="bg-background text-xs"
          />
          <Input
            placeholder="Feeling (optional)"
            value={feelingDraft}
            onChange={(e) => setFeelingDraft(e.target.value)}
            className="h-7 bg-background text-xs"
          />
          <div className="flex gap-1.5">
            <Button
              type="submit"
              size="xs"
              aria-disabled={busy ? "true" : undefined}
              className="h-7 px-2.5 text-xs"
            >
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setEditing(false)}
              className="h-7 px-2 text-xs"
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid gap-1">
          {note.reviewQuestion && (
            <ReviewQuestionNote
              reviewQuestion={note.reviewQuestion}
              compact
            />
          )}
          <p className="m-0 text-xs leading-relaxed text-foreground wrap-anywhere">
            {note.text}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="m-0 text-xs text-loss">
          {error}
        </p>
      )}
    </div>
  );
}
