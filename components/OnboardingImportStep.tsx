"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { AlertCircle, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  OnboardingImportController,
  OnboardingImportResult,
} from "./useOnboardingImport";

export interface OnboardingImportStepProps {
  tradeImport?: OnboardingImportController;
}

const MAX_ROW_ERRORS = 5;

function MoreRowErrors({ errors }: { errors: OnboardingImportResult["rowErrors"] }) {
  if (!errors.length) return null;
  return (
    <li className="list-none">
      <details>
        <summary className="w-fit cursor-pointer rounded py-1 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:flex max-md:min-h-11 max-md:items-center">
          Show {errors.length} more row errors
        </summary>
        <ul className="mt-1 space-y-1 text-loss">
          {errors.map((item, index) => (
            <li key={`${item.rowNumber}-${index}`}>
              Row {item.rowNumber}: {item.message}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function ImportResultSummary({
  result,
  fileName,
}: {
  result: OnboardingImportResult;
  fileName: string | null;
}) {
  const rowErrors = result.rowErrors ?? [];
  const shownErrors = rowErrors.slice(0, MAX_ROW_ERRORS);
  const remainingErrors = rowErrors.slice(MAX_ROW_ERRORS);

  const counts = result.counts;
  const rows = counts?.rows ?? 0;
  const inserted = counts?.inserted ?? 0;
  const updated = counts?.updated ?? 0;
  const unchanged = counts?.unchanged ?? 0;
  const duplicates = counts?.duplicateRowsInFile ?? 0;
  const invalidRows = counts?.invalidRows ?? 0;
  const mergedEntries = counts?.mergedEntries ?? 0;
  const questions = counts?.questions ?? 0;
  const hasWarnings = invalidRows > 0 || questions > 0;

  if (result.status === "failed") {
    return (
      <div
        role="alert"
        className="mt-3.5 rounded-md border border-loss/30 bg-loss-soft px-3.5 py-2.5 text-[13px] leading-5 text-loss"
      >
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium wrap-anywhere">
              {fileName ? `Couldn't import ${fileName}` : "Import failed"}
            </p>
            {result.error && <p>{result.error}</p>}
          </div>
        </div>
        {(shownErrors.length > 0 || invalidRows > 0) && (
          <ul className="mt-2 space-y-0.5 border-t border-loss/20 pt-2 text-xs tabular-nums">
            {shownErrors.length === 0 && invalidRows > 0 && (
              <li>
                {invalidRows} {invalidRows === 1 ? "row error" : "row errors"}
              </li>
            )}
            {shownErrors.map((item, index) => (
              <li key={`${item.rowNumber}-${index}`}>
                Row {item.rowNumber}: {item.message}
              </li>
            ))}
            <MoreRowErrors errors={remainingErrors} />
          </ul>
        )}
      </div>
    );
  }

  const headline =
    inserted > 0
      ? `${inserted} ${inserted === 1 ? "fill" : "fills"} added to this journal`
      : updated > 0
        ? `${updated} ${updated === 1 ? "fill" : "fills"} updated`
        : unchanged > 0
          ? "Already imported — no new fills"
          : "No fills imported";

  return (
    <div
      role="status"
      aria-live="polite"
      className="mt-3.5 border-t border-border-subtle pt-3.5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${
              hasWarnings ? "bg-warning-mark" : "bg-gain-mark"
            }`}
          />
          <p className="text-[13px] font-medium text-foreground tabular-nums">
            {headline}
          </p>
        </div>
        {fileName && (
          <span title={fileName} className="truncate text-xs text-muted-foreground">
            {fileName}
          </span>
        )}
      </div>

      <dl className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs leading-5 text-muted-foreground tabular-nums">
        <div className="flex gap-1">
          <dt className="sr-only">Rows processed</dt>
          <dd>
            {rows} {rows === 1 ? "row" : "rows"}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="sr-only">Added</dt>
          <dd>{inserted} added</dd>
        </div>
        {updated > 0 && (
          <div className="flex gap-1">
            <dt className="sr-only">Updated</dt>
            <dd>{updated} updated</dd>
          </div>
        )}
        {unchanged > 0 && (
          <div className="flex gap-1">
            <dt className="sr-only">Already in journal</dt>
            <dd>{unchanged} already in journal</dd>
          </div>
        )}
        {duplicates > 0 && (
          <div className="flex gap-1 font-medium text-foreground">
            <dt className="sr-only">Duplicates in file</dt>
            <dd>
              {duplicates} {duplicates === 1 ? "duplicate" : "duplicates"} in
              file
            </dd>
          </div>
        )}
        {invalidRows > 0 && (
          <div className="flex gap-1 font-medium text-loss">
            <dt className="sr-only">Row errors</dt>
            <dd>
              {invalidRows} {invalidRows === 1 ? "row error" : "row errors"}
            </dd>
          </div>
        )}
        {mergedEntries > 0 && (
          <div className="flex gap-1">
            <dt className="sr-only">Matched entries</dt>
            <dd>
              {mergedEntries} {mergedEntries === 1 ? "entry" : "entries"}{" "}
              matched
            </dd>
          </div>
        )}
        {questions > 0 && (
          <div className="flex gap-1 font-medium text-warning">
            <dt className="sr-only">Matches to review</dt>
            <dd>{questions} to review</dd>
          </div>
        )}
      </dl>

      {shownErrors.length > 0 && (
        <ul className="mt-2.5 space-y-1 border-t border-border-subtle pt-2.5 text-xs leading-5 text-loss tabular-nums">
          {shownErrors.map((item, index) => (
            <li key={`${item.rowNumber}-${index}`}>
              Row {item.rowNumber}: {item.message}
            </li>
          ))}
          <MoreRowErrors errors={remainingErrors} />
        </ul>
      )}
    </div>
  );
}

/** Presentational Zerodha CSV upload step inside onboarding (backend.md §7.9, §7.2). */
export function OnboardingImportStep({
  tradeImport,
}: OnboardingImportStepProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const phase = tradeImport?.phase ?? "idle";
  const busy = phase !== "idle";
  const disabled = !tradeImport || busy;
  const error = tradeImport?.error ?? null;
  const result = tradeImport?.result ?? null;
  const fileName = tradeImport?.fileName ?? tradeImport?.result?.fileName ?? null;

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset so picking the same CSV again after edits or a failed attempt works.
    e.target.value = "";
    if (!file || !tradeImport || busy) return;
    void tradeImport.importFile(file);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    e.preventDefault();
    if (!dragging) setDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragging(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (!tradeImport || busy) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) void tradeImport.importFile(file);
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-lg border p-4 transition-colors duration-120 motion-reduce:transition-none ${
          dragging && !disabled
            ? "border-primary bg-chart-area/40"
            : "border-border bg-card-elevated"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          aria-label="Zerodha tradebook CSV file"
          className="sr-only"
          disabled={disabled}
          onChange={handleFileChange}
        />

        <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground"
            >
              <FileSpreadsheet className="size-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <p className="text-sm leading-5 font-medium text-foreground">
                Zerodha tradebook (.csv)
              </p>
              <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
                Export from Kite Console (Reports → Tradebook) or drop a CSV
                here.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="h-11 w-full shrink-0 rounded-md px-3.5 text-[13px] font-medium shadow-none sm:h-9 sm:w-auto"
          >
            <Upload className="size-3.5" aria-hidden="true" />
            Pick CSV
          </Button>
        </div>

        {busy && (
          <div
            role="status"
            aria-live="polite"
            className="mt-3.5 flex items-center gap-2 border-t border-border-subtle pt-3 text-[13px] text-foreground"
          >
            <Loader2
              className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>
              {phase === "uploading"
                ? `Uploading ${fileName ?? "CSV"}…`
                : `Importing trades from ${fileName ?? "CSV"}…`}
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-3.5 flex items-start gap-2 rounded-md border border-loss/30 bg-loss-soft px-3.5 py-2.5 text-[13px] leading-5 text-loss"
          >
            <AlertCircle
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0">{error}</span>
          </div>
        )}

        {!busy && result && (
          <ImportResultSummary result={result} fileName={fileName} />
        )}
      </div>

      <p className="text-xs leading-5 text-muted-foreground">
        Imported trades are added to this journal right away and stay saved even
        if you skip or cancel setup later. Optional and free on all plans.
      </p>
    </div>
  );
}
