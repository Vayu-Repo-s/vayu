"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  EditActionButtons,
  FieldError,
  formatIstDate,
  InlineError,
  ProposalActionButtons,
  type ProposalBodyProps,
} from "@/components/harness/ProposalCardParts";
import type {
  ProposalEdits,
  RuleDetails,
} from "@/components/harness/useProposal";
import { proposedRule, useRules } from "@/components/harness/useRules";
import { isIsoDate, pluralize } from "@/lib/vayu";

const MAX_RULE_TITLE = 80;
const MAX_TRADE_LIMIT = 20;
const MAX_SIZE_UNITS = 10_000_000;
const MAX_COOLDOWN_MINUTES = 240;

function parseWholeInt(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function normalizeHhMm(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function formatLotsBreakdown(units: number, lotSize: number): string {
  const lots = units / lotSize;
  return `${pluralize(units, "unit")} (${pluralize(lots, "lot")} of ${lotSize})`;
}

/**
 * Approval card body for rules the trader writes (backend.md §7.19):
 * displays words, checked sentence, start date, optional checkNote,
 * kind-specific edit fields, and decided/editedFrom summary.
 */
export function RuleProposalBody({
  proposal,
  details,
  editing,
  onEditingChange,
  approve,
  decline,
  busy,
  error,
  clearError,
}: ProposalBodyProps<RuleDetails>) {
  const { rules } = useRules();
  const checkNote = proposedRule(rules, details.habitId)?.checkNote;

  const { rule } = details;
  const hasLotSize =
    rule.ruleKind === "max_size" &&
    typeof rule.lotSize === "number" &&
    rule.lotSize > 0 &&
    typeof rule.limit === "number" &&
    rule.limit % rule.lotSize === 0;
  const initialLots = hasLotSize ? rule.limit! / rule.lotSize! : null;

  const [titleInput, setTitleInput] = useState("");
  const [numberInput, setNumberInput] = useState("");
  const [afterInput, setAfterInput] = useState("");
  const [beforeInput, setBeforeInput] = useState("");
  const [startDateInput, setStartDateInput] = useState("");

  const [titleError, setTitleError] = useState<string | null>(null);
  const [numberError, setNumberError] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const numberInputRef = useRef<HTMLInputElement>(null);
  const beforeInputRef = useRef<HTMLInputElement>(null);
  const afterInputRef = useRef<HTMLInputElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);

  const formId = useId();
  const titleId = `${formId}-title`;
  const titleErrId = `${formId}-title-error`;
  const numberId = `${formId}-number`;
  const numberErrId = `${formId}-number-error`;
  const beforeId = `${formId}-before`;
  const afterId = `${formId}-after`;
  const timeErrId = `${formId}-time-error`;
  const dateId = `${formId}-start-date`;
  const dateErrId = `${formId}-start-date-error`;

  const isPending = proposal.status === "pending";
  const isEditing = isPending && editing;
  const isSuperseded = proposal.status === "superseded";

  const editedRule =
    proposal.editedFrom && "rule" in proposal.editedFrom
      ? proposal.editedFrom.rule
      : null;

  const showSeparateLotsNote =
    hasLotSize &&
    typeof rule.limit === "number" &&
    typeof rule.lotSize === "number" &&
    !rule.sentence.includes("lot of") &&
    !rule.sentence.includes("lots of");

  function openEdit() {
    clearError();
    setTitleError(null);
    setNumberError(null);
    setTimeError(null);
    setDateError(null);

    setTitleInput(rule.title);
    if (hasLotSize && initialLots !== null) {
      setNumberInput(String(initialLots));
    } else if (rule.limit !== undefined) {
      setNumberInput(String(rule.limit));
    } else {
      setNumberInput("");
    }
    setAfterInput(rule.time?.after ?? "");
    setBeforeInput(rule.time?.before ?? "");
    setStartDateInput(details.startDate);

    onEditingChange(true);
    requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  }

  function cancelEdit() {
    clearError();
    setTitleError(null);
    setNumberError(null);
    setTimeError(null);
    setDateError(null);
    onEditingChange(false);
    requestAnimationFrame(() => {
      editButtonRef.current?.focus();
    });
  }

  async function handleEditSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy !== null) return;

    const normalizedTitle = titleInput.replace(/\s+/g, " ").trim();
    let nextTitleErr: string | null = null;
    if (!normalizedTitle) {
      nextTitleErr = "Write a short title (1–80 characters).";
    } else if (normalizedTitle.length > MAX_RULE_TITLE) {
      nextTitleErr = `Keep the title within ${MAX_RULE_TITLE} characters.`;
    }

    let nextNumberErr: string | null = null;
    let parsedNumber: number | null = null;
    if (rule.ruleKind === "instrument_trade_limit" || rule.ruleKind === "daily_trade_limit") {
      parsedNumber = parseWholeInt(numberInput, 1, MAX_TRADE_LIMIT);
      if (parsedNumber === null) {
        nextNumberErr = `Enter a whole number from 1 to ${MAX_TRADE_LIMIT}.`;
      }
    } else if (rule.ruleKind === "loss_cooldown") {
      parsedNumber = parseWholeInt(numberInput, 1, MAX_COOLDOWN_MINUTES);
      if (parsedNumber === null) {
        nextNumberErr = `Enter a whole number of minutes from 1 to ${MAX_COOLDOWN_MINUTES}.`;
      }
    } else if (rule.ruleKind === "max_size") {
      if (hasLotSize && rule.lotSize) {
        const maxLots = Math.max(1, Math.floor(MAX_SIZE_UNITS / rule.lotSize));
        parsedNumber = parseWholeInt(numberInput, 1, maxLots);
        if (parsedNumber === null) {
          nextNumberErr = `Enter a whole number of lots (1 to ${maxLots.toLocaleString("en-IN")}).`;
        }
      } else {
        parsedNumber = parseWholeInt(numberInput, 1, MAX_SIZE_UNITS);
        if (parsedNumber === null) {
          nextNumberErr = `Enter a whole number of units from 1 to ${MAX_SIZE_UNITS.toLocaleString("en-IN")}.`;
        }
      }
    }

    let nextTimeErr: string | null = null;
    let normalizedAfter = "";
    let normalizedBefore = "";
    if (rule.ruleKind === "time_cutoff") {
      const parsedAfter = normalizeHhMm(afterInput);
      const parsedBefore = normalizeHhMm(beforeInput);
      if (parsedAfter === null || parsedBefore === null) {
        nextTimeErr = "Enter valid times in HH:MM format (IST).";
      } else if (!parsedAfter && !parsedBefore) {
        nextTimeErr = "Keep at least one cut-off time (before or after).";
      } else if (parsedAfter && parsedBefore && parsedAfter <= parsedBefore) {
        nextTimeErr =
          'With both times, "after" must be later than "before".';
      } else {
        normalizedAfter = parsedAfter;
        normalizedBefore = parsedBefore;
      }
    }

    const trimmedDate = startDateInput.trim();
    const nextDateErr = isIsoDate(trimmedDate)
      ? null
      : "Enter a valid start date (YYYY-MM-DD).";

    setTitleError(nextTitleErr);
    setNumberError(nextNumberErr);
    setTimeError(nextTimeErr);
    setDateError(nextDateErr);

    if (nextTitleErr) {
      titleInputRef.current?.focus();
      return;
    }
    if (nextNumberErr) {
      numberInputRef.current?.focus();
      return;
    }
    if (nextTimeErr) {
      (beforeInput ? beforeInputRef : afterInputRef).current?.focus();
      return;
    }
    if (nextDateErr) {
      dateInputRef.current?.focus();
      return;
    }

    const edits: ProposalEdits = {};
    if (normalizedTitle !== rule.title) {
      edits.title = normalizedTitle;
    }
    if (rule.ruleKind === "max_size" && hasLotSize) {
      if (parsedNumber !== null && parsedNumber !== initialLots) {
        edits.lots = parsedNumber;
      }
    } else if (rule.ruleKind !== "time_cutoff") {
      if (parsedNumber !== null && parsedNumber !== rule.limit) {
        edits.limit = parsedNumber;
      }
    } else {
      const origAfter = rule.time?.after ?? "";
      const origBefore = rule.time?.before ?? "";
      if (normalizedAfter !== origAfter) edits.after = normalizedAfter;
      if (normalizedBefore !== origBefore) edits.before = normalizedBefore;
    }
    if (trimmedDate !== details.startDate) {
      edits.startDate = trimmedDate;
    }

    const hasEdits = Object.keys(edits).length > 0;
    const ok = await approve(hasEdits ? edits : undefined);
    if (ok) {
      onEditingChange(false);
    }
  }

  const parsedLotsPreview =
    hasLotSize && rule.lotSize
      ? parseWholeInt(
          numberInput,
          1,
          Math.max(1, Math.floor(MAX_SIZE_UNITS / rule.lotSize)),
        )
      : null;

  return (
    <>
      {isPending && !isEditing && (
        <>
          {rule.words && (
            <p className="mt-1.5 mb-0 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
              From &ldquo;{rule.words}&rdquo;
            </p>
          )}

          <div className="mt-3 grid gap-2 rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5">
            <div className="grid gap-0.5">
              <p className="m-0 text-[13.5px] leading-relaxed font-medium text-foreground wrap-anywhere">
                {rule.sentence}
              </p>
              {showSeparateLotsNote && (
                <p className="m-0 text-xs text-muted-foreground tabular-nums">
                  {formatLotsBreakdown(rule.limit!, rule.lotSize!)}
                </p>
              )}
              {rule.title !== rule.sentence && (
                <p className="m-0 text-xs text-muted-foreground wrap-anywhere">
                  Title: {rule.title}
                </p>
              )}
            </div>

            <dl className="m-0 grid grid-cols-1 gap-2 border-t border-border/60 pt-2 sm:grid-cols-2">
              <div className="grid gap-0.5">
                <dt className="text-xs font-medium text-muted-foreground">
                  Start date
                </dt>
                <dd className="m-0 text-[13px] font-medium text-foreground tabular-nums">
                  <time
                    dateTime={details.startDate}
                    title={`${details.startDate} (IST)`}
                  >
                    {formatIstDate(details.startDate)} · IST
                  </time>
                </dd>
              </div>
              {details.replaces && (
                <div className="grid gap-0.5">
                  <dt className="text-xs font-medium text-muted-foreground">
                    Replaces
                  </dt>
                  <dd className="m-0 text-[13px] text-foreground/85 wrap-anywhere">
                    Stops &ldquo;{details.replaces.title}&rdquo; the day before
                  </dd>
                </div>
              )}
            </dl>

            {checkNote && (
              <p className="m-0 border-t border-border/60 pt-2 text-xs leading-relaxed text-muted-foreground">
                {checkNote}
              </p>
            )}
          </div>

          {error && (
            <InlineError error={error} onDismiss={clearError} className="mt-3" />
          )}

          <ProposalActionButtons
            busy={busy}
            editButtonRef={editButtonRef}
            onApprove={() => void approve()}
            onOpenEdit={openEdit}
            onDecline={() => void decline()}
          />
        </>
      )}

      {isEditing && (
        <form
          noValidate
          onSubmit={(e) => void handleEditSubmit(e)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && busy === null) {
              e.preventDefault();
              cancelEdit();
            }
          }}
          className="mt-3 grid gap-3"
        >
          {details.replaces && (
            <p className="m-0 text-xs text-muted-foreground">
              Stops &ldquo;{details.replaces.title}&rdquo; the day before. Past
              days keep their result; changes start today or later.
            </p>
          )}

          <div className="grid gap-1.5">
            <label
              htmlFor={titleId}
              className="text-xs font-medium text-foreground"
            >
              Title (1–{MAX_RULE_TITLE} characters)
            </label>
            <Input
              ref={titleInputRef}
              id={titleId}
              type="text"
              maxLength={MAX_RULE_TITLE + 20}
              value={titleInput}
              aria-disabled={busy !== null ? "true" : undefined}
              aria-invalid={titleError ? "true" : undefined}
              aria-describedby={titleError ? titleErrId : undefined}
              onChange={(e) => {
                if (busy !== null) return;
                setTitleInput(e.target.value);
                setTitleError(null);
                if (error) clearError();
              }}
              className="h-10 bg-background text-sm md:h-9"
            />
            {titleError && <FieldError id={titleErrId} message={titleError} />}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {rule.ruleKind !== "time_cutoff" && (
              <div className="grid gap-1.5">
                <label
                  htmlFor={numberId}
                  className="text-xs font-medium text-foreground"
                >
                  {rule.ruleKind === "instrument_trade_limit" ||
                  rule.ruleKind === "daily_trade_limit"
                    ? "Trades per day (1–20)"
                    : rule.ruleKind === "loss_cooldown"
                      ? "Wait in minutes (1–240)"
                      : hasLotSize && rule.lotSize
                        ? `Lots (1 lot = ${rule.lotSize} units)`
                        : "Max position size (units)"}
                </label>
                <Input
                  ref={numberInputRef}
                  id={numberId}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={
                    rule.ruleKind === "instrument_trade_limit" ||
                    rule.ruleKind === "daily_trade_limit"
                      ? MAX_TRADE_LIMIT
                      : rule.ruleKind === "loss_cooldown"
                        ? MAX_COOLDOWN_MINUTES
                        : hasLotSize && rule.lotSize
                          ? Math.max(1, Math.floor(MAX_SIZE_UNITS / rule.lotSize))
                          : MAX_SIZE_UNITS
                  }
                  step={1}
                  required
                  value={numberInput}
                  aria-disabled={busy !== null ? "true" : undefined}
                  aria-invalid={numberError ? "true" : undefined}
                  aria-describedby={numberError ? numberErrId : undefined}
                  onChange={(e) => {
                    if (busy !== null) return;
                    setNumberInput(e.target.value);
                    setNumberError(null);
                    if (error) clearError();
                  }}
                  className="h-10 bg-background text-sm tabular-nums md:h-9"
                />
                {hasLotSize && rule.lotSize && parsedLotsPreview !== null && (
                  <p className="m-0 text-xs text-muted-foreground tabular-nums">
                    {formatLotsBreakdown(
                      parsedLotsPreview * rule.lotSize,
                      rule.lotSize,
                    )}
                  </p>
                )}
                {numberError && (
                  <FieldError id={numberErrId} message={numberError} />
                )}
              </div>
            )}

            <div className="grid gap-1.5">
              <label
                htmlFor={dateId}
                className="text-xs font-medium text-foreground"
              >
                Start date (IST)
              </label>
              <Input
                ref={dateInputRef}
                id={dateId}
                type="date"
                required
                value={startDateInput}
                aria-disabled={busy !== null ? "true" : undefined}
                aria-invalid={dateError ? "true" : undefined}
                aria-describedby={dateError ? dateErrId : undefined}
                onChange={(e) => {
                  if (busy !== null) return;
                  setStartDateInput(e.target.value);
                  setDateError(null);
                  if (error) clearError();
                }}
                className="h-10 bg-background text-sm tabular-nums md:h-9"
              />
              {dateError && <FieldError id={dateErrId} message={dateError} />}
            </div>
          </div>

          {rule.ruleKind === "time_cutoff" && (
            <div className="grid gap-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={beforeId}
                      className="text-xs font-medium text-foreground"
                    >
                      No trades before (IST)
                    </label>
                    {beforeInput && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Remove before cut-off time"
                        title="Remove before time"
                        aria-disabled={busy !== null ? "true" : undefined}
                        onClick={() => {
                          if (busy !== null) return;
                          setBeforeInput("");
                          setTimeError(null);
                          if (error) clearError();
                          requestAnimationFrame(() =>
                            beforeInputRef.current?.focus(),
                          );
                        }}
                        className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3" aria-hidden="true" />
                        <span>Remove</span>
                      </Button>
                    )}
                  </div>
                  <Input
                    ref={beforeInputRef}
                    id={beforeId}
                    type="time"
                    value={beforeInput}
                    aria-disabled={busy !== null ? "true" : undefined}
                    aria-invalid={timeError ? "true" : undefined}
                    aria-describedby={timeError ? timeErrId : undefined}
                    onChange={(e) => {
                      if (busy !== null) return;
                      setBeforeInput(e.target.value);
                      setTimeError(null);
                      if (error) clearError();
                    }}
                    className="h-10 bg-background text-sm tabular-nums md:h-9"
                  />
                </div>

                <div className="grid gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={afterId}
                      className="text-xs font-medium text-foreground"
                    >
                      No trades after (IST)
                    </label>
                    {afterInput && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Remove after cut-off time"
                        title="Remove after time"
                        aria-disabled={busy !== null ? "true" : undefined}
                        onClick={() => {
                          if (busy !== null) return;
                          setAfterInput("");
                          setTimeError(null);
                          if (error) clearError();
                          requestAnimationFrame(() =>
                            afterInputRef.current?.focus(),
                          );
                        }}
                        className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3" aria-hidden="true" />
                        <span>Remove</span>
                      </Button>
                    )}
                  </div>
                  <Input
                    ref={afterInputRef}
                    id={afterId}
                    type="time"
                    value={afterInput}
                    aria-disabled={busy !== null ? "true" : undefined}
                    aria-invalid={timeError ? "true" : undefined}
                    aria-describedby={timeError ? timeErrId : undefined}
                    onChange={(e) => {
                      if (busy !== null) return;
                      setAfterInput(e.target.value);
                      setTimeError(null);
                      if (error) clearError();
                    }}
                    className="h-10 bg-background text-sm tabular-nums md:h-9"
                  />
                </div>
              </div>
              {timeError ? (
                <FieldError id={timeErrId} message={timeError} />
              ) : (
                <p className="m-0 text-xs text-muted-foreground">
                  Keep at least one cut-off time; click Remove to drop a side.
                </p>
              )}
            </div>
          )}

          {error && <InlineError error={error} onDismiss={clearError} />}

          <EditActionButtons busy={busy} onCancel={cancelEdit} />
        </form>
      )}

      {!isPending && (
        <div className="mt-2 grid gap-1.5">
          <p
            className={
              isSuperseded
                ? "m-0 text-[13.5px] leading-relaxed text-muted-foreground wrap-anywhere"
                : "m-0 text-[13.5px] leading-relaxed font-medium text-foreground wrap-anywhere"
            }
          >
            {rule.sentence}
          </p>
          {showSeparateLotsNote && (
            <p className="m-0 text-xs text-muted-foreground tabular-nums">
              {formatLotsBreakdown(rule.limit!, rule.lotSize!)}
            </p>
          )}
          {rule.words && (
            <p className="m-0 text-xs text-muted-foreground wrap-anywhere">
              From &ldquo;{rule.words}&rdquo;
            </p>
          )}
          {proposal.outcome && (
            <p className="m-0 text-[13px] leading-relaxed text-muted-foreground">
              {proposal.outcome}
            </p>
          )}
          {editedRule && (
            <p className="m-0 text-xs text-muted-foreground wrap-anywhere tabular-nums">
              Vayu proposed: &ldquo;{editedRule.sentence}&rdquo;
              {editedRule.title !== rule.title &&
                editedRule.title !== editedRule.sentence &&
                ` (title “${editedRule.title}”)`}{" "}
              from{" "}
              <time
                dateTime={editedRule.startDate}
                title={`${editedRule.startDate} (IST)`}
              >
                {formatIstDate(editedRule.startDate)}
              </time>
            </p>
          )}
        </div>
      )}
    </>
  );
}
