"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  CitedTradesDisclosure,
  EditActionButtons,
  FieldError,
  InlineError,
  ProposalActionButtons,
  type ProposalBodyProps,
} from "@/components/harness/ProposalCardParts";
import type {
  SaveDetails,
  SaveItem,
  SaveItemEdit,
} from "@/components/harness/useProposal";
import { cn } from "@/lib/utils";
import { pluralize } from "@/lib/vayu";

const MAX_SAVE_TEXT = 2000;

function formatOriginalTextNote(item: SaveItem): string | null {
  if (item.originalText === undefined) return null;
  if (
    item.text !== undefined &&
    !item.lines.some((line) => line.includes(item.text!))
  ) {
    return `Reworded to "${item.text}" (originally "${item.originalText}")`;
  }
  return `Originally "${item.originalText}"`;
}

/**
 * Approval card body for staged journal writes ("Ask before saving",
 * backend.md §7.18). Never renders raw `action` or `action.args` — only
 * ready-made `title`, `lines`, optional resolved `executionIds`, and rewordable `text`.
 */
export function SaveProposalBody({
  proposal,
  details,
  editing,
  onEditingChange,
  approve,
  decline,
  busy,
  error,
  clearError,
}: ProposalBodyProps<SaveDetails>) {
  const [skippedByIdx, setSkippedByIdx] = useState<boolean[]>([]);
  const [textByIdx, setTextByIdx] = useState<string[]>([]);
  const [itemErrors, setItemErrors] = useState<Record<number, string>>({});

  const firstToggleRef = useRef<HTMLButtonElement>(null);
  const textareaRefs = useRef<Record<number, HTMLTextAreaElement | null>>({});
  const editButtonRef = useRef<HTMLButtonElement>(null);

  const formId = useId();
  const allSkippedHintId = `${formId}-all-skipped`;

  const isPending = proposal.status === "pending";
  const isEditing = isPending && editing;
  const isSuperseded = proposal.status === "superseded";
  const multipleItems = details.items.length > 1;

  function openEdit() {
    clearError();
    setItemErrors({});
    setSkippedByIdx(details.items.map((item) => Boolean(item.skipped)));
    setTextByIdx(details.items.map((item) => item.text ?? ""));
    onEditingChange(true);
    requestAnimationFrame(() => {
      const singleTextIdx =
        details.items.length === 1 && details.items[0]?.text !== undefined
          ? 0
          : -1;
      const target =
        singleTextIdx >= 0
          ? textareaRefs.current[singleTextIdx]
          : firstToggleRef.current;
      target?.focus();
    });
  }

  function cancelEdit() {
    clearError();
    setItemErrors({});
    onEditingChange(false);
    requestAnimationFrame(() => {
      editButtonRef.current?.focus();
    });
  }

  function toggleSkip(idx: number) {
    if (busy !== null) return;
    if (error) clearError();
    setItemErrors((prev) => {
      if (!(idx in prev)) return prev;
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    setSkippedByIdx((prev) =>
      details.items.map((item, i) =>
        i === idx
          ? !(prev[i] ?? Boolean(item.skipped))
          : (prev[i] ?? Boolean(item.skipped)),
      ),
    );
  }

  const allSkipped =
    details.items.length > 0 &&
    details.items.every(
      (item, idx) => skippedByIdx[idx] ?? Boolean(item.skipped),
    );

  async function handleEditSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy !== null || allSkipped) return;

    const nextErrors: Record<number, string> = {};
    const edits: SaveItemEdit[] = [];
    let firstErrorIdx: number | null = null;

    details.items.forEach((item, idx) => {
      const skipped = skippedByIdx[idx] ?? Boolean(item.skipped);
      if (skipped) {
        edits.push({ index: idx, skip: true });
        return;
      }
      if (item.text === undefined) return;
      const trimmed = (textByIdx[idx] ?? item.text).trim();
      if (!trimmed) {
        nextErrors[idx] =
          "Write at least 1 character (1–2,000), or leave this item out.";
        firstErrorIdx ??= idx;
        return;
      }
      if (trimmed.length > MAX_SAVE_TEXT) {
        nextErrors[idx] = `Keep this text within ${MAX_SAVE_TEXT.toLocaleString("en-IN")} characters.`;
        firstErrorIdx ??= idx;
        return;
      }
      if (trimmed !== item.text.trim()) {
        edits.push({ index: idx, text: trimmed });
      }
    });

    if (firstErrorIdx !== null) {
      setItemErrors(nextErrors);
      textareaRefs.current[firstErrorIdx]?.focus();
      return;
    }

    setItemErrors({});
    const ok = await approve(edits.length > 0 ? { items: edits } : undefined);
    if (ok) {
      onEditingChange(false);
    }
  }

  return (
    <>
      {isPending && !isEditing && (
        <>
          <p className="mt-1.5 mb-0 text-[13.5px] leading-relaxed text-muted-foreground">
            {proposal.summary}
          </p>

          <ol className="m-0 mt-3.5 grid list-none gap-2 p-0">
            {details.items.map((item, idx) => (
              <li
                key={idx}
                className="rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5"
              >
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  {multipleItems && (
                    <span className="text-xs font-medium text-muted-foreground tabular-nums">
                      {idx + 1}.
                    </span>
                  )}
                  <span className="text-[13px] font-semibold text-foreground">
                    {item.title}
                  </span>
                </div>
                <SaveItemLines lines={item.lines} className="mt-1" />
                {item.executionIds.length > 0 && (
                  <CitedTradesDisclosure
                    executionIds={item.executionIds}
                    label={pluralize(item.executionIds.length, "existing trade")}
                    className="mt-1.5 border-t border-border/60 pt-1.5"
                  />
                )}
              </li>
            ))}
          </ol>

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
          <ol className="m-0 grid list-none gap-2.5 p-0">
            {details.items.map((item, idx) => {
              const skipped = skippedByIdx[idx] ?? Boolean(item.skipped);
              const draftText = textByIdx[idx] ?? item.text ?? "";
              const trimmedLen = draftText.trim().length;
              const fieldId = `${formId}-item-${idx}-text`;
              const errId = `${formId}-item-${idx}-error`;
              const itemErr = itemErrors[idx];

              return (
                <li
                  key={idx}
                  className={cn(
                    "rounded-lg border px-3.5 py-2.5 transition-colors",
                    skipped
                      ? "border-border/70 bg-muted/25"
                      : "border-border bg-muted/40",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {multipleItems && (
                        <span className="text-xs font-medium text-muted-foreground tabular-nums">
                          {idx + 1}.
                        </span>
                      )}
                      <span
                        className={cn(
                          "text-[13px] font-semibold",
                          skipped
                            ? "text-muted-foreground line-through"
                            : "text-foreground",
                        )}
                      >
                        {item.title}
                      </span>
                      {skipped && (
                        <Badge
                          variant="outline"
                          className="rounded-full border-border bg-secondary px-2 py-0 text-[10.5px] font-medium text-muted-foreground"
                        >
                          Left out
                        </Badge>
                      )}
                    </div>

                    <Button
                      ref={idx === 0 ? firstToggleRef : undefined}
                      type="button"
                      variant={skipped ? "secondary" : "outline"}
                      size="xs"
                      aria-pressed={skipped}
                      aria-label={`Leave out item ${idx + 1}: ${item.title}`}
                      aria-disabled={busy !== null ? "true" : undefined}
                      onClick={() => toggleSkip(idx)}
                      className="shrink-0 rounded-md text-xs aria-disabled:cursor-default aria-disabled:opacity-50"
                    >
                      {skipped && (
                        <Check className="size-3" aria-hidden="true" />
                      )}
                      Leave out
                    </Button>
                  </div>

                  <SaveItemLines
                    lines={item.lines}
                    dimmed={skipped}
                    className="mt-1"
                  />

                  {!skipped && item.text !== undefined && (
                    <div className="mt-2.5 grid gap-1.5 border-t border-border/60 pt-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <label
                          htmlFor={fieldId}
                          className="text-xs font-medium text-foreground"
                        >
                          Wording (1–{MAX_SAVE_TEXT.toLocaleString("en-IN")}{" "}
                          characters)
                        </label>
                        <span
                          className={cn(
                            "text-[11px] tabular-nums",
                            trimmedLen > MAX_SAVE_TEXT
                              ? "font-medium text-loss"
                              : "text-muted-foreground",
                          )}
                        >
                          {trimmedLen}/{MAX_SAVE_TEXT}
                        </span>
                      </div>
                      <Textarea
                        ref={(el) => {
                          textareaRefs.current[idx] = el;
                        }}
                        id={fieldId}
                        rows={2}
                        value={draftText}
                        aria-disabled={busy !== null ? "true" : undefined}
                        aria-invalid={itemErr ? "true" : undefined}
                        aria-describedby={itemErr ? errId : undefined}
                        onChange={(e) => {
                          if (busy !== null) return;
                          const val = e.target.value;
                          setTextByIdx((prev) =>
                            details.items.map((it, i) =>
                              i === idx ? val : (prev[i] ?? it.text ?? ""),
                            ),
                          );
                          setItemErrors((prev) => {
                            if (!(idx in prev)) return prev;
                            const next = { ...prev };
                            delete next[idx];
                            return next;
                          });
                          if (error) clearError();
                        }}
                        className="min-h-16 resize-y bg-background text-[13.5px] leading-relaxed"
                      />
                      {itemErr && <FieldError id={errId} message={itemErr} />}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          {allSkipped && (
            <p
              id={allSkippedHintId}
              className="m-0 text-xs leading-snug text-muted-foreground"
            >
              Every item is left out. Keep at least one item, or choose Not now.
            </p>
          )}

          {error && <InlineError error={error} onDismiss={clearError} />}

          <EditActionButtons
            busy={busy}
            approveBlocked={allSkipped}
            approveDescribedBy={allSkippedHintId}
            onDecline={allSkipped ? () => void decline() : undefined}
            onCancel={cancelEdit}
          />
        </form>
      )}

      {!isPending && (
        <div className="mt-2 grid gap-2.5">
          {(proposal.outcome ?? proposal.summary) && (
            <p
              className={cn(
                "m-0 text-[13px] leading-relaxed",
                isSuperseded ? "text-muted-foreground" : "text-foreground/85",
              )}
            >
              {proposal.outcome ?? proposal.summary}
            </p>
          )}

          <ol className="m-0 grid list-none gap-1.5 p-0">
            {details.items.map((item, idx) => {
              const skipped = Boolean(item.skipped);
              const saved = proposal.status === "approved" && Boolean(item.saved);
              const originalNote = formatOriginalTextNote(item);

              return (
                <li
                  key={idx}
                  className={cn(
                    "rounded-lg border px-3 py-2",
                    skipped || isSuperseded || proposal.status === "declined"
                      ? "border-border/70 bg-muted/25"
                      : "border-border/80 bg-muted/40",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                      {multipleItems && (
                        <span className="text-xs font-medium text-muted-foreground tabular-nums">
                          {idx + 1}.
                        </span>
                      )}
                      <span
                        className={cn(
                          "text-[13px] font-medium",
                          skipped || proposal.status !== "approved"
                            ? "text-muted-foreground"
                            : "text-foreground",
                          skipped && "line-through",
                        )}
                      >
                        {item.title}
                      </span>
                    </div>

                    {proposal.status === "approved" && (
                      <>
                        {skipped ? (
                          <Badge
                            variant="outline"
                            className="rounded-full border-border bg-secondary px-2 py-0 text-[10.5px] font-medium text-muted-foreground"
                          >
                            Left out
                          </Badge>
                        ) : saved ? (
                          <Badge
                            variant="outline"
                            className="rounded-full border-gain/25 bg-gain-soft px-2 py-0 text-[10.5px] font-medium text-gain"
                          >
                            <Check className="size-2.5" aria-hidden="true" />
                            Saved
                          </Badge>
                        ) : null}
                      </>
                    )}
                  </div>

                  <SaveItemLines
                    lines={item.lines}
                    dimmed={skipped || proposal.status !== "approved"}
                    className="mt-1"
                  />

                  {originalNote && (
                    <p className="mt-1 mb-0 text-xs text-muted-foreground wrap-anywhere">
                      {originalNote}
                    </p>
                  )}

                  {!skipped && item.executionIds.length > 0 && (
                    <CitedTradesDisclosure
                      executionIds={item.executionIds}
                      label={pluralize(
                        item.executionIds.length,
                        "existing trade",
                      )}
                      className="mt-1.5 border-t border-border/60 pt-1.5"
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </>
  );
}

function SaveItemLines({
  lines,
  dimmed = false,
  className,
}: {
  lines: readonly string[];
  dimmed?: boolean;
  className?: string;
}) {
  if (lines.length === 0) return null;
  return (
    <ul className={cn("m-0 grid list-none gap-0.5 p-0", className)}>
      {lines.map((line, i) => (
        <li
          key={i}
          className={cn(
            "text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere",
            dimmed ? "text-muted-foreground line-through" : "text-foreground/85",
          )}
        >
          {line}
        </li>
      ))}
    </ul>
  );
}
