"use client";

import { useState, type RefObject } from "react";
import { ChevronRight, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  useCitedTrades,
  type Proposal,
  type ProposalEdits,
} from "@/components/harness/useProposal";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { formatPrice, formatShortDate, isIsoDate, todayIst } from "@/lib/vayu";

export interface ProposalBodyProps<D> {
  proposal: Proposal;
  details: D;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  approve: (edits?: ProposalEdits) => Promise<boolean>;
  decline: () => Promise<boolean>;
  busy: "approve" | "decline" | null;
  error: string | null;
  clearError: () => void;
}

export function formatIstDate(ymd: string): string {
  if (!isIsoDate(ymd)) return ymd;
  const currentYear = todayIst().slice(0, 4);
  const year = ymd.slice(0, 4);
  const base = formatShortDate(ymd);
  return year === currentYear ? base : `${base} ${year}`;
}

/** Collapsible list of executions cited or touched by a proposal. */
export function CitedTradesDisclosure({
  executionIds,
  label,
  className,
}: {
  executionIds: readonly Id<"executions">[];
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const trades = useCitedTrades(executionIds);

  return (
    <div className={cn("min-w-0", className)}>
      <button
        type="button"
        data-slot="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex max-w-full items-center gap-1 rounded-md py-0.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 transition-transform",
            open && "rotate-90",
          )}
          aria-hidden="true"
        />
        <span>{label}</span>
      </button>

      {open && (
        <ul className="m-0 mt-1.5 ml-1 grid list-none gap-1 border-l border-border p-0 pl-3 text-xs text-muted-foreground">
          {trades === undefined ? (
            <li>Loading trades…</li>
          ) : trades.length === 0 ? (
            <li>No cited trades.</li>
          ) : (
            trades.map((ex, idx) => {
              const id = executionIds[idx] ?? idx;
              if (ex === null) {
                return (
                  <li key={id} className="text-muted-foreground/80">
                    No longer in your journal
                  </li>
                );
              }
              const timeText = ex.timeIst
                ? `${ex.timeIst.slice(0, 5)} IST`
                : "Time not recorded";
              return (
                <li
                  key={ex.id}
                  className="flex flex-wrap items-baseline gap-x-1.5 text-foreground/85 tabular-nums"
                >
                  <span className="font-medium">
                    {ex.side === "buy" ? "Buy" : "Sell"}{" "}
                    {new Intl.NumberFormat("en-IN").format(ex.quantity)}{" "}
                    {ex.symbol}
                  </span>
                  {ex.exchange && (
                    <span className="text-muted-foreground">
                      ({ex.exchange})
                    </span>
                  )}
                  <span>@ {formatPrice(ex.price)}</span>
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·
                  </span>
                  <time
                    dateTime={ex.tradingDate}
                    title={ex.tradingDate}
                    className="text-muted-foreground"
                  >
                    {formatIstDate(ex.tradingDate)}
                  </time>
                  <span className="text-muted-foreground">{timeText}</span>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

export function ProposalActionButtons({
  busy,
  editButtonRef,
  onApprove,
  onOpenEdit,
  onDecline,
}: {
  busy: "approve" | "decline" | null;
  editButtonRef: RefObject<HTMLButtonElement | null>;
  onApprove: () => void;
  onOpenEdit: () => void;
  onDecline: () => void;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        aria-disabled={busy !== null ? "true" : undefined}
        aria-busy={busy === "approve" ? "true" : undefined}
        onClick={() => {
          if (busy !== null) return;
          onApprove();
        }}
        className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
      >
        {busy === "approve" ? "Approving…" : "Approve"}
      </Button>
      <Button
        ref={editButtonRef}
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={busy !== null ? "true" : undefined}
        onClick={() => {
          if (busy !== null) return;
          onOpenEdit();
        }}
        className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
      >
        <Pencil className="size-3.5" aria-hidden="true" />
        Edit
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-disabled={busy !== null ? "true" : undefined}
        aria-busy={busy === "decline" ? "true" : undefined}
        onClick={() => {
          if (busy !== null) return;
          onDecline();
        }}
        className="text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
      >
        {busy === "decline" ? "Declining…" : "Not now"}
      </Button>
    </div>
  );
}

export function EditActionButtons({
  busy,
  approveBlocked = false,
  approveDescribedBy,
  onDecline,
  onCancel,
}: {
  busy: "approve" | "decline" | null;
  approveBlocked?: boolean;
  approveDescribedBy?: string;
  onDecline?: () => void;
  onCancel: () => void;
}) {
  const approveDisabled = busy !== null || approveBlocked;
  return (
    <div className="flex flex-wrap items-center gap-2 pt-0.5">
      <Button
        type="submit"
        size="sm"
        aria-disabled={approveDisabled ? "true" : undefined}
        aria-busy={busy === "approve" ? "true" : undefined}
        aria-describedby={approveBlocked ? approveDescribedBy : undefined}
        onClick={(event) => {
          if (approveDisabled) event.preventDefault();
        }}
        className={cn(
          "aria-disabled:opacity-50 max-sm:h-9",
          approveBlocked ? "aria-disabled:cursor-not-allowed" : "aria-disabled:cursor-default",
        )}
      >
        {busy === "approve" ? "Approving…" : "Approve"}
      </Button>
      {onDecline && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={busy !== null ? "true" : undefined}
          aria-busy={busy === "decline" ? "true" : undefined}
          onClick={() => {
            if (busy !== null) return;
            onDecline();
          }}
          className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
        >
          {busy === "decline" ? "Declining…" : "Not now"}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-disabled={busy !== null ? "true" : undefined}
        onClick={() => {
          if (busy !== null) return;
          onCancel();
        }}
        className="text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-9"
      >
        Cancel
      </Button>
    </div>
  );
}

export function FieldError({
  id,
  message,
  onDismiss,
}: {
  id: string;
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-1.5 text-xs leading-snug text-loss"
    >
      <span id={id} className="min-w-0 wrap-anywhere">
        {message}
      </span>
      {onDismiss && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="size-4 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss"
          aria-label="Dismiss error"
          onClick={onDismiss}
        >
          <X className="size-3" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

export function InlineError({
  error,
  onDismiss,
  className,
}: {
  error: string;
  onDismiss: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss",
        className,
      )}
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
