"use client";

import type { ComponentProps } from "react";
import { AlertCircle, Check, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type ChecklistStepId = "trades" | "chat" | "rule" | "review";

export interface ChecklistStepItem {
  id: ChecklistStepId;
  done: boolean;
  needsPro: boolean;
}

export interface GettingStartedChecklistDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  steps: ChecklistStepItem[];
  doneCount: number;
  onStep: (id: ChecklistStepId) => void;
  onDismiss: () => void;
  dismissing: boolean;
  error: string | null;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>["onCloseAutoFocus"];
}

const STEP_COPY: Record<
  ChecklistStepId,
  { label: string; description: string }
> = {
  trades: {
    label: "Bring your trades",
    description: "Import a Zerodha tradebook CSV or log a fill.",
  },
  chat: {
    label: "Ask Vayu about a trade",
    description: "Send your first message in a journal conversation.",
  },
  rule: {
    label: "Set a trade limit or rule",
    description: "Track a daily trade cap or personal trading rule.",
  },
  review: {
    label: "Get your first review",
    description: "Save a daily or weekly reflection on your trades.",
  },
};

export function GettingStartedChecklistDialog({
  open,
  onOpenChange,
  steps,
  doneCount,
  onStep,
  onDismiss,
  dismissing,
  error,
  onCloseAutoFocus,
}: GettingStartedChecklistDialogProps) {
  const totalSteps = steps.length || 4;
  const completedCount = Math.max(0, Math.min(doneCount, totalSteps));
  const progressPercent =
    totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="tw max-h-[90dvh] gap-4 overflow-y-auto rounded-xl border border-solid border-border bg-popover p-5 text-popover-foreground shadow-modal sm:max-w-[460px]"
      >
        <DialogHeader className="gap-1.5 pr-7 text-left">
          <DialogTitle className="text-[16px] leading-[1.35] font-semibold tracking-[-0.015em] text-foreground">
            Getting started
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-[1.45] text-muted-foreground">
            Try the core parts of your journal. Each step checks itself off
            automatically as you use Vayu.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground tabular-nums">
            <span>
              <span className="font-medium text-foreground">
                {completedCount} of {totalSteps}
              </span>{" "}
              completed
            </span>
            <span>{progressPercent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Getting started progress"
            aria-valuemin={0}
            aria-valuemax={totalSteps}
            aria-valuenow={completedCount}
            className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out motion-reduce:transition-none"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        <ol className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-solid border-border bg-card">
          {steps.map((step) => {
            const copy = STEP_COPY[step.id];

            if (step.done) {
              return (
                <li key={step.id}>
                  <div className="flex min-h-11 items-center justify-between gap-3 px-3.5 py-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      >
                        <Check className="size-3" strokeWidth={2.25} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13px] leading-[1.35] font-medium text-muted-foreground line-through decoration-muted-foreground/50">
                          {copy.label}
                        </div>
                        <p className="mt-0.5 text-[12px] leading-[1.4] text-subtle-foreground">
                          {copy.description}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-[11.5px] font-medium text-muted-foreground">
                      Done
                    </span>
                  </div>
                </li>
              );
            }

            return (
              <li key={step.id}>
                <button
                  type="button"
                  aria-disabled={dismissing || undefined}
                  onClick={() => {
                    if (!dismissing) onStep(step.id);
                  }}
                  className={cn(
                    "group flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors duration-[120ms] hover:bg-accent active:bg-accent-active focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset",
                    dismissing && "cursor-default opacity-60",
                  )}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex size-5 shrink-0 rounded-full border border-solid border-input bg-card-elevated transition-colors duration-[120ms] group-hover:border-primary/60"
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] leading-[1.35] font-medium text-foreground">
                        {copy.label}
                      </div>
                      <p className="mt-0.5 text-[12px] leading-[1.4] text-muted-foreground">
                        {copy.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <ChevronRight
                      className="size-4 text-muted-foreground transition-transform duration-[120ms] group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </div>
                </button>
              </li>
            );
          })}
        </ol>

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start gap-2 rounded-md border border-solid border-loss/25 bg-loss-soft px-3 py-2 text-[12.5px] leading-[1.45] text-loss"
          >
            <AlertCircle
              className="mt-0.5 size-3.5 shrink-0"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="min-w-0">{error}</span>
          </div>
        )}

        <DialogFooter className="flex-col-reverse gap-2 border-t border-solid border-border-subtle pt-3.5 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-disabled={dismissing || undefined}
            aria-busy={dismissing || undefined}
            onClick={() => {
              if (!dismissing) onDismiss();
            }}
            className={cn(
              "text-muted-foreground hover:text-foreground",
              dismissing && "cursor-default opacity-60",
            )}
          >
            {dismissing ? "Dismissing…" : "Dismiss checklist"}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={dismissing}
            onClick={() => onOpenChange(false)}
          >
            Not now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
