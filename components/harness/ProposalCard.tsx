"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  CitedTradesDisclosure,
  EditActionButtons,
  FieldError,
  formatIstDate,
  InlineError,
  ProposalActionButtons,
  type ProposalBodyProps,
} from "@/components/harness/ProposalCardParts";
import { RuleProposalBody } from "@/components/harness/RuleProposalBody";
import { SaveProposalBody } from "@/components/harness/SaveProposalBody";
import {
  useProposal,
  type PatternDetails,
  type Proposal,
  type ProposalEdits,
  type TradeLimitDetails,
} from "@/components/harness/useProposal";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { isIsoDate, pluralize } from "@/lib/vayu";

const MIN_LIMIT = 1;
const MAX_LIMIT = 20;
const MAX_PATTERN_TEXT = 200;

function parseWholeLimit(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= MIN_LIMIT && n <= MAX_LIMIT ? n : null;
}

function wasProposalEdited(proposal: Proposal): boolean {
  if (proposal.editedFrom !== null) return true;
  if (proposal.details.kind === "save") {
    return proposal.details.items.some(
      (item) => Boolean(item.skipped) || item.originalText !== undefined,
    );
  }
  return false;
}

function decidedStatusMeta(proposal: Proposal): {
  label: string;
  via: string | null;
} {
  const via =
    proposal.decidedVia === "chat"
      ? "via chat"
      : proposal.decidedVia === "app"
        ? "in settings"
        : null;

  switch (proposal.status) {
    case "approved":
      return {
        label: wasProposalEdited(proposal) ? "Edited and approved" : "Approved",
        via,
      };
    case "declined":
      return { label: "Declined", via };
    case "superseded":
      return { label: "Replaced", via: null };
    default:
      return { label: "Pending", via: null };
  }
}

function formatStatusAnnouncement(proposal: Proposal): string {
  const { label, via } = decidedStatusMeta(proposal);
  const outcome = proposal.outcome?.trim() ?? "";
  const head = via ? `${label} ${via}` : label;
  if (!outcome) return head;
  if (outcome.toLowerCase().startsWith(label.toLowerCase())) {
    if (!via) return outcome;
    const rest = outcome.slice(label.length).replace(/^[.\s]+/, "");
    return rest ? `${head}. ${rest}` : head;
  }
  return `${head}. ${outcome}`;
}

type EditErrorTarget = "limit" | "date" | "form";

function classifyEditServerError(message: string): EditErrorTarget {
  const lower = message.toLowerCase();
  if (
    lower.includes("start date") ||
    lower.includes("is not a date") ||
    lower.includes("today or a later date") ||
    lower.includes("today or later") ||
    lower.includes("days ahead") ||
    lower.includes("days back")
  ) {
    return "date";
  }
  if (
    lower.includes("daily limit must be") ||
    lower.includes("already being tracked")
  ) {
    return "limit";
  }
  return "form";
}

/**
 * Inline approval card for an agent proposal (design.md §0.2, backend.md §7.13).
 * Supports `trade_limit` (§7.6), `pattern` (§7.17), `save` (§7.18), and
 * `rule` (§7.19) proposals: Approve, inline Edit + Approve, or Not now,
 * updating reactively across chat and settings.
 */
export function ProposalCard({
  proposalId,
}: {
  proposalId: Id<"proposals">;
}) {
  const { proposal, approve, decline, busy, error, clearError } =
    useProposal(proposalId);

  const [editing, setEditing] = useState(false);
  const seenPendingRef = useRef(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    if (!proposal) return;
    if (proposal.status === "pending") {
      seenPendingRef.current = true;
      return;
    }
    if (seenPendingRef.current) {
      seenPendingRef.current = false;
      const text = formatStatusAnnouncement(proposal);
      const frame = requestAnimationFrame(() => setAnnouncement(text));
      return () => cancelAnimationFrame(frame);
    }
  }, [proposal]);

  if (proposal === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading proposal"
        className="tw w-full rounded-lg border border-border bg-card-elevated p-4 sm:p-5"
      >
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-52 bg-accent" />
          <Skeleton className="h-5 w-16 rounded-full bg-accent/80" />
        </div>
        <Skeleton className="mt-2.5 h-3.5 w-full max-w-[28rem] bg-accent/70" />
        <Skeleton className="mt-1.5 h-3.5 w-2/3 bg-accent/60" />
        <Skeleton className="mt-3.5 h-12 w-full rounded-lg bg-accent/60" />
        <div className="mt-4 flex gap-2">
          <Skeleton className="h-8 w-20 rounded-lg bg-accent/80" />
          <Skeleton className="h-8 w-16 rounded-lg bg-accent/60" />
          <Skeleton className="h-8 w-20 rounded-lg bg-accent/50" />
        </div>
        <span className="sr-only">Loading proposal</span>
      </div>
    );
  }

  const isPending = proposal.status === "pending";
  const isEditing = isPending && editing;
  const isSuperseded = proposal.status === "superseded";
  const { label: statusLabel, via } = decidedStatusMeta(proposal);

  return (
    <section
      aria-label={proposal.title}
      className={cn(
        "tw w-full rounded-lg border text-card-foreground transition-colors",
        isSuperseded
          ? "border-border/80 bg-muted/35 p-3.5 sm:px-4"
          : "border-border bg-card-elevated p-4 sm:p-5",
      )}
    >
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {/* Header: title + calm status badge */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3
          className={cn(
            "m-0 min-w-0 flex-1 text-[14.5px] leading-snug tracking-tight",
            isSuperseded
              ? "font-medium text-muted-foreground"
              : "font-semibold text-foreground",
          )}
        >
          {proposal.title}
        </h3>

        <div className="flex shrink-0 items-center gap-1.5">
          {isPending ? (
            <Badge
              variant="outline"
              className="rounded-full border-border bg-secondary/80 px-2.5 py-0.5 text-[11px] font-medium text-foreground"
            >
              {isEditing ? "Editing" : "Pending"}
            </Badge>
          ) : proposal.status === "approved" ? (
            <Badge
              variant="outline"
              className="rounded-full border-gain/25 bg-gain-soft px-2.5 py-0.5 text-[11px] font-medium text-gain"
            >
              <Check className="size-3" aria-hidden="true" />
              {statusLabel}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className={cn(
                "rounded-full border-border px-2.5 py-0.5 text-[11px] font-medium",
                isSuperseded
                  ? "bg-transparent text-muted-foreground"
                  : "bg-secondary text-muted-foreground",
              )}
            >
              {statusLabel}
            </Badge>
          )}
          {via && (
            <span className="text-[11.5px] text-muted-foreground">{via}</span>
          )}
        </div>
      </div>

      {proposal.details.kind === "trade_limit" ? (
        <TradeLimitProposalBody
          proposal={proposal}
          details={proposal.details}
          editing={editing}
          onEditingChange={setEditing}
          approve={approve}
          decline={decline}
          busy={busy}
          error={error}
          clearError={clearError}
        />
      ) : proposal.details.kind === "pattern" ? (
        <PatternProposalBody
          proposal={proposal}
          details={proposal.details}
          editing={editing}
          onEditingChange={setEditing}
          approve={approve}
          decline={decline}
          busy={busy}
          error={error}
          clearError={clearError}
        />
      ) : proposal.details.kind === "save" ? (
        <SaveProposalBody
          proposal={proposal}
          details={proposal.details}
          editing={editing}
          onEditingChange={setEditing}
          approve={approve}
          decline={decline}
          busy={busy}
          error={error}
          clearError={clearError}
        />
      ) : (
        <RuleProposalBody
          proposal={proposal}
          details={proposal.details}
          editing={editing}
          onEditingChange={setEditing}
          approve={approve}
          decline={decline}
          busy={busy}
          error={error}
          clearError={clearError}
        />
      )}
    </section>
  );
}

function TradeLimitProposalBody({
  proposal,
  details,
  editing,
  onEditingChange,
  approve,
  decline,
  busy,
  error,
  clearError,
}: ProposalBodyProps<TradeLimitDetails>) {
  const [limitInput, setLimitInput] = useState("");
  const [startDateInput, setStartDateInput] = useState("");
  const [limitError, setLimitError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  const limitInputRef = useRef<HTMLInputElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);

  const formId = useId();
  const limitId = `${formId}-limit`;
  const dateId = `${formId}-start-date`;
  const limitErrId = `${formId}-limit-error`;
  const dateErrId = `${formId}-start-date-error`;

  const isPending = proposal.status === "pending";
  const isEditing = isPending && editing;
  const isSuperseded = proposal.status === "superseded";

  function openEdit() {
    clearError();
    setLimitError(null);
    setDateError(null);
    setLimitInput(String(details.limit));
    setStartDateInput(details.startDate);
    onEditingChange(true);
    requestAnimationFrame(() => {
      limitInputRef.current?.focus();
      limitInputRef.current?.select();
    });
  }

  function cancelEdit() {
    clearError();
    setLimitError(null);
    setDateError(null);
    onEditingChange(false);
    requestAnimationFrame(() => {
      editButtonRef.current?.focus();
    });
  }

  async function handleEditSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy !== null) return;

    const parsedLimit = parseWholeLimit(limitInput);
    const trimmedDate = startDateInput.trim();
    const validDate = isIsoDate(trimmedDate);

    setLimitError(
      parsedLimit === null
        ? `Enter a whole number from ${MIN_LIMIT} to ${MAX_LIMIT}.`
        : null,
    );
    setDateError(
      validDate ? null : "Enter a valid start date (YYYY-MM-DD).",
    );

    if (parsedLimit === null) {
      limitInputRef.current?.focus();
      return;
    }
    if (!validDate) {
      dateInputRef.current?.focus();
      return;
    }

    const edits: ProposalEdits = {};
    if (parsedLimit !== details.limit) edits.limit = parsedLimit;
    if (trimmedDate !== details.startDate) edits.startDate = trimmedDate;

    const ok = await approve(
      edits.limit !== undefined || edits.startDate !== undefined
        ? edits
        : undefined,
    );
    if (ok) {
      onEditingChange(false);
    }
  }

  const serverTarget =
    isEditing && error ? classifyEditServerError(error) : null;
  const activeLimitError =
    limitError ?? (serverTarget === "limit" ? error : null);
  const activeDateError =
    dateError ?? (serverTarget === "date" ? error : null);
  const activeFormError = serverTarget === "form" ? error : null;
  const editedLimit =
    proposal.editedFrom && "limit" in proposal.editedFrom
      ? proposal.editedFrom
      : null;

  return (
    <>
      {isPending && !isEditing && (
        <>
          <p className="mt-1.5 mb-0 text-[13.5px] leading-relaxed text-muted-foreground">
            {proposal.summary}
          </p>

          <dl className="mt-3.5 mb-0 grid grid-cols-1 gap-2.5 rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5 sm:grid-cols-2">
            <div className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">
                Daily limit
              </dt>
              <dd className="m-0 text-[13.5px] font-medium text-foreground tabular-nums">
                {details.replacesLimit !== undefined
                  ? `${details.replacesLimit} → ${details.limit} ${details.limit === 1 ? "trade" : "trades"} a day`
                  : `${details.limit} ${details.limit === 1 ? "trade" : "trades"} a day`}
              </dd>
            </div>

            <div className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">
                Start date
              </dt>
              <dd className="m-0 text-[13.5px] font-medium text-foreground tabular-nums">
                <time
                  dateTime={details.startDate}
                  title={`${details.startDate} (IST)`}
                >
                  {formatIstDate(details.startDate)} · IST
                </time>
              </dd>
            </div>
          </dl>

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
          {details.replacesLimit !== undefined && (
            <p className="m-0 text-xs text-muted-foreground">
              Replaces your current {details.replacesLimit}-trade limit. Days
              already tracked keep their result.
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <label
                htmlFor={limitId}
                className="text-xs font-medium text-foreground"
              >
                Trades per day (1–20)
              </label>
              <Input
                ref={limitInputRef}
                id={limitId}
                type="number"
                inputMode="numeric"
                min={MIN_LIMIT}
                max={MAX_LIMIT}
                step={1}
                required
                value={limitInput}
                disabled={busy !== null}
                aria-invalid={activeLimitError ? "true" : undefined}
                aria-describedby={activeLimitError ? limitErrId : undefined}
                onChange={(e) => {
                  setLimitInput(e.target.value);
                  setLimitError(null);
                  if (error) clearError();
                }}
                className="h-10 bg-background text-sm tabular-nums md:h-9"
              />
              {activeLimitError && (
                <FieldError
                  id={limitErrId}
                  message={activeLimitError}
                  onDismiss={
                    !limitError && serverTarget === "limit"
                      ? clearError
                      : undefined
                  }
                />
              )}
            </div>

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
                disabled={busy !== null}
                aria-invalid={activeDateError ? "true" : undefined}
                aria-describedby={activeDateError ? dateErrId : undefined}
                onChange={(e) => {
                  setStartDateInput(e.target.value);
                  setDateError(null);
                  if (error) clearError();
                }}
                className="h-10 bg-background text-sm tabular-nums md:h-9"
              />
              {activeDateError && (
                <FieldError
                  id={dateErrId}
                  message={activeDateError}
                  onDismiss={
                    !dateError && serverTarget === "date"
                      ? clearError
                      : undefined
                  }
                />
              )}
            </div>
          </div>

          {activeFormError && (
            <InlineError error={activeFormError} onDismiss={clearError} />
          )}

          <EditActionButtons busy={busy} onCancel={cancelEdit} />
        </form>
      )}

      {!isPending && (
        <div className="mt-1.5 grid gap-1">
          {proposal.outcome && (
            <p
              className={cn(
                "m-0 text-[13px] leading-relaxed",
                isSuperseded ? "text-muted-foreground" : "text-foreground/85",
              )}
            >
              {proposal.outcome}
            </p>
          )}
          {editedLimit && (
            <p className="m-0 text-xs text-muted-foreground tabular-nums">
              Vayu proposed {editedLimit.limit} from{" "}
              <time
                dateTime={editedLimit.startDate}
                title={`${editedLimit.startDate} (IST)`}
              >
                {formatIstDate(editedLimit.startDate)}
              </time>
            </p>
          )}
        </div>
      )}
    </>
  );
}

function PatternProposalBody({
  proposal,
  details,
  editing,
  onEditingChange,
  approve,
  decline,
  busy,
  error,
  clearError,
}: ProposalBodyProps<PatternDetails>) {
  const [textInput, setTextInput] = useState("");
  const [textError, setTextError] = useState<string | null>(null);

  const textInputRef = useRef<HTMLTextAreaElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);

  const formId = useId();
  const textId = `${formId}-pattern-text`;
  const textErrId = `${formId}-pattern-error`;

  const isPending = proposal.status === "pending";
  const isEditing = isPending && editing;
  const isSuperseded = proposal.status === "superseded";
  const editedPattern =
    proposal.editedFrom && "text" in proposal.editedFrom
      ? proposal.editedFrom
      : null;

  function openEdit() {
    clearError();
    setTextError(null);
    setTextInput(details.text);
    onEditingChange(true);
    requestAnimationFrame(() => {
      textInputRef.current?.focus();
      textInputRef.current?.select();
    });
  }

  function cancelEdit() {
    clearError();
    setTextError(null);
    onEditingChange(false);
    requestAnimationFrame(() => {
      editButtonRef.current?.focus();
    });
  }

  async function handleEditSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy !== null) return;

    const normalized = textInput.replace(/\s+/g, " ").trim();
    if (!normalized) {
      setTextError("Write the pattern in a few words (1–200 characters).");
      textInputRef.current?.focus();
      return;
    }
    if (normalized.length > MAX_PATTERN_TEXT) {
      setTextError(`Keep the pattern within ${MAX_PATTERN_TEXT} characters.`);
      textInputRef.current?.focus();
      return;
    }

    setTextError(null);
    const ok = await approve(
      normalized !== details.text ? { text: normalized } : undefined,
    );
    if (ok) {
      onEditingChange(false);
    }
  }

  const normalizedLength = textInput.replace(/\s+/g, " ").trim().length;
  const activeTextError = textError ?? (isEditing ? error : null);

  return (
    <>
      {isPending && !isEditing && (
        <>
          <div className="mt-3 rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5">
            <p className="m-0 text-[13.5px] leading-relaxed font-medium text-foreground wrap-anywhere">
              {details.text}
            </p>
            {details.executionIds.length > 0 && (
              <CitedTradesDisclosure
                executionIds={details.executionIds}
                label={pluralize(details.executionIds.length, "cited trade")}
                className="mt-2 border-t border-border/60 pt-2"
              />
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
          className="mt-3 grid gap-2.5"
        >
          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor={textId}
                className="text-xs font-medium text-foreground"
              >
                Your wording (1–{MAX_PATTERN_TEXT} characters)
              </label>
              <span
                className={cn(
                  "text-[11px] tabular-nums",
                  normalizedLength > MAX_PATTERN_TEXT
                    ? "font-medium text-loss"
                    : "text-muted-foreground",
                )}
              >
                {normalizedLength}/{MAX_PATTERN_TEXT}
              </span>
            </div>
            <Textarea
              ref={textInputRef}
              id={textId}
              rows={2}
              value={textInput}
              aria-disabled={busy !== null ? "true" : undefined}
              aria-invalid={activeTextError ? "true" : undefined}
              aria-describedby={activeTextError ? textErrId : undefined}
              onChange={(e) => {
                if (busy !== null) return;
                setTextInput(e.target.value);
                setTextError(null);
                if (error) clearError();
              }}
              className="min-h-16 resize-y bg-background text-[13.5px] leading-relaxed"
            />
            {activeTextError && (
              <FieldError
                id={textErrId}
                message={activeTextError}
                onDismiss={!textError && error ? clearError : undefined}
              />
            )}
          </div>

          <EditActionButtons busy={busy} onCancel={cancelEdit} />
        </form>
      )}

      {!isPending && (
        <div className="mt-2 grid gap-1.5">
          <p
            className={cn(
              "m-0 text-[13.5px] leading-relaxed wrap-anywhere",
              isSuperseded ? "text-muted-foreground" : "font-medium text-foreground",
            )}
          >
            {details.text}
          </p>
          {proposal.outcome && (
            <p className="m-0 text-[13px] leading-relaxed text-muted-foreground">
              {proposal.outcome}
            </p>
          )}
          {editedPattern && (
            <p className="m-0 text-xs text-muted-foreground wrap-anywhere">
              Vayu proposed &ldquo;{editedPattern.text}&rdquo;
            </p>
          )}
          {details.executionIds.length > 0 && (
            <CitedTradesDisclosure
              executionIds={details.executionIds}
              label={pluralize(details.executionIds.length, "cited trade")}
            />
          )}
        </div>
      )}
    </>
  );
}
