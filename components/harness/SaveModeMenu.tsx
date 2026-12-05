"use client";

import { useId, useState } from "react";
import { ChevronDown, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  SAVE_MODE_LABELS,
  useSaveMode,
  type SaveMode,
  type SaveModeState,
} from "@/components/harness/useSaveMode";
import { cn } from "@/lib/utils";

const SAVE_MODES: readonly SaveMode[] = ["ask", "auto"];

export const SAVE_MODE_HINTS: Record<SaveMode, string> = {
  ask: "Vayu shows what it will save and waits for your OK",
  auto: "Vayu saves trades and notes as you tell it",
};

/** Dismissible inline error banner for save-mode updates. */
export function SaveModeErrorBanner({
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

/**
 * Compact permission-mode menu inside the session composer (backend.md §7.18).
 * Switches between "Ask before saving" and "Save automatically".
 */
export function SaveModeMenu({ state }: { state: SaveModeState }) {
  const { saveMode, setSaveMode, busy } = state;
  const [open, setOpen] = useState(false);

  if (saveMode === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading save mode"
        className="flex items-center"
      >
        <Skeleton className="h-7 w-36 rounded-lg bg-accent/80" />
        <span className="sr-only">Loading save mode</span>
      </div>
    );
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (busy && next) return;
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-disabled={busy ? "true" : undefined}
          aria-busy={busy ? "true" : undefined}
          onClick={(event) => {
            if (busy) event.preventDefault();
          }}
          className="h-7 min-w-0 gap-1.5 rounded-md px-2 max-md:h-11 text-xs font-medium text-muted-foreground hover:bg-background/80 hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-55"
        >
          <ShieldCheck
            className={cn(
              "size-3.5 shrink-0",
              saveMode === "ask" ? "text-primary/80" : "text-muted-foreground",
            )}
            aria-hidden="true"
          />
          <span className="truncate">{SAVE_MODE_LABELS[saveMode]}</span>
          <ChevronDown
            className="size-3.5 shrink-0 opacity-70"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        collisionPadding={8}
        className="tw w-72 p-1"
      >
        <DropdownMenuRadioGroup
          value={saveMode}
          onValueChange={(next) => {
            if (busy) return;
            if (next === "ask" || next === "auto") {
              void setSaveMode(next);
            }
          }}
        >
          {SAVE_MODES.map((mode) => (
            <DropdownMenuRadioItem
              key={mode}
              value={mode}
              disabled={busy}
              className="h-auto items-start rounded-md py-2 pr-2.5 pl-8 max-md:h-auto max-md:min-h-11 [&>span]:top-2.5"
            >
              <span className="grid gap-0.5">
                <span className="text-[13px] leading-tight font-medium text-foreground">
                  {SAVE_MODE_LABELS[mode]}
                </span>
                <span className="text-xs leading-snug text-muted-foreground">
                  {SAVE_MODE_HINTS[mode]}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Immediate user-wide save-mode setting inside Trading preferences
 * (backend.md §7.18), independent of the "Edit preferences" flow.
 */
export function SaveModePreferenceRow() {
  const { saveMode, setSaveMode, busy, error, clearError } = useSaveMode();
  const groupName = useId();
  const noteId = `${groupName}-note`;

  return (
    <section
      aria-labelledby={`${groupName}-heading`}
      className="grid gap-2.5 rounded-lg border border-border bg-card-elevated p-4"
    >
      <div className="grid gap-1">
        <h3
          id={`${groupName}-heading`}
          className="m-0 text-sm font-semibold text-foreground"
        >
          Saving from chat
        </h3>
        <p id={noteId} className="m-0 text-xs leading-relaxed text-muted-foreground">
          Applies to everything Vayu saves from chat, in every journal. Your
          own entries and imports never ask.
        </p>
      </div>

      {saveMode === undefined ? (
        <div
          role="status"
          aria-label="Loading chat saving setting"
          className="grid gap-2"
        >
          <Skeleton className="h-14 w-full rounded-lg bg-accent/70" />
          <Skeleton className="h-14 w-full rounded-lg bg-accent/60" />
          <span className="sr-only">Loading chat saving setting</span>
        </div>
      ) : (
        <fieldset
          aria-labelledby={`${groupName}-heading`}
          aria-describedby={noteId}
          aria-disabled={busy ? "true" : undefined}
          aria-busy={busy ? "true" : undefined}
          className="m-0 grid gap-2 border-0 p-0"
        >
          {SAVE_MODES.map((mode) => {
            const checked = saveMode === mode;
            return (
              <label
                key={mode}
                className={cn(
                  "relative flex items-start gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5 transition-colors",
                  busy
                    ? "cursor-default opacity-65"
                    : "cursor-pointer hover:border-foreground/20 hover:bg-muted/40",
                  "has-checked:border-primary has-checked:bg-chart-area/55 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50",
                )}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name={groupName}
                  value={mode}
                  checked={checked}
                  aria-disabled={busy ? "true" : undefined}
                  onChange={() => {
                    if (busy) return;
                    void setSaveMode(mode);
                  }}
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                    checked
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/50 bg-background",
                  )}
                >
                  {checked && (
                    <span className="size-1.5 rounded-full bg-primary-foreground" />
                  )}
                </span>
                <span className="grid gap-0.5">
                  <span className="text-sm leading-tight font-medium text-foreground">
                    {SAVE_MODE_LABELS[mode]}
                  </span>
                  <span className="text-xs leading-snug text-muted-foreground">
                    {SAVE_MODE_HINTS[mode]}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}

      {error && <SaveModeErrorBanner error={error} onDismiss={clearError} />}
    </section>
  );
}
