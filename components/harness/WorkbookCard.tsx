"use client";

import { Component, type ReactNode } from "react";
import Link from "next/link";
import { ConvexError } from "convex/values";
import {
  ArrowUpRight,
  Download,
  FileSpreadsheet,
  Loader2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useJournalId } from "@/components/JournalContext";
import { plainError } from "@/components/harness/useSessions";
import { useWorkbook, workbookPath } from "@/components/harness/useWorkbook";
import type { Id } from "@/convex/_generated/dataModel";
import { formatDateRange, pluralize } from "@/lib/vayu";

export function isNotFoundError(err: unknown): boolean {
  if (err instanceof ConvexError) {
    const data = err.data as { code?: string; message?: string } | null;
    if (data && typeof data === "object" && data.code === "not_found") {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /not[_\s]?found/i.test(msg);
}

class WorkbookCardErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      const notFound = isNotFoundError(this.state.error);
      return (
        <div
          role="alert"
          className="tw grid gap-2 rounded-lg border border-border bg-muted/35 p-4 text-card-foreground"
        >
          <div className="flex items-center gap-2">
            <FileSpreadsheet
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="text-[13px] font-medium text-foreground">
              {notFound ? "Workbook unavailable" : "Couldn’t load workbook"}
            </span>
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {notFound
              ? "This workbook may have been deleted or belongs to another journal."
              : plainError(this.state.error)}
          </p>
          {!notFound && (
            <div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => this.setState({ error: null })}
              >
                Try again
              </Button>
            </div>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Compact inline chat card for a saved workbook (`create_workbook` tool call,
 * backend.md §7.21): shows live title, IST dates, filters, trade count, Open
 * workbook deep link, and direct Excel download. Self-isolated error boundary
 * handles deleted or cross-journal workbooks gracefully.
 */
export function WorkbookCard({
  workbookId,
  onOpen,
}: {
  workbookId: Id<"workbooks">;
  onOpen?: () => void;
}) {
  return (
    <WorkbookCardErrorBoundary resetKey={workbookId}>
      <WorkbookCardInner workbookId={workbookId} onOpen={onOpen} />
    </WorkbookCardErrorBoundary>
  );
}

function WorkbookCardInner({
  workbookId,
  onOpen,
}: {
  workbookId: Id<"workbooks">;
  onOpen?: () => void;
}) {
  const journalId = useJournalId();
  const { workbook, downloading, downloadError, download } =
    useWorkbook(workbookId);

  if (workbook === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading workbook"
        className="tw grid gap-3 rounded-lg border border-border bg-card-elevated p-4"
      >
        <div className="flex items-start gap-2.5">
          <Skeleton className="size-8 shrink-0 rounded-lg bg-accent" />
          <div className="grid flex-1 gap-1.5">
            <Skeleton className="h-4 w-44 bg-accent" />
            <Skeleton className="h-3 w-56 max-w-full bg-accent/70" />
          </div>
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-28 rounded-lg bg-accent/70" />
          <Skeleton className="h-8 w-28 rounded-lg bg-accent/60" />
        </div>
        <span className="sr-only">Loading workbook</span>
      </div>
    );
  }

  const dateRangeLabel = formatDateRange(workbook.fromDate, workbook.toDate);
  const href = workbookPath(journalId, workbookId);

  return (
    <article
      aria-label={workbook.title}
      className="tw grid gap-3 rounded-lg border border-border bg-card-elevated p-4 text-card-foreground"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
            <FileSpreadsheet className="size-4" aria-hidden="true" />
          </span>
          <div className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="m-0 text-[14px] leading-snug font-semibold tracking-tight text-foreground wrap-anywhere">
                {workbook.title}
              </h3>
              {workbook.version > 1 && (
                <Badge
                  variant="secondary"
                  className="px-1.5 py-0 text-[10.5px] font-medium tabular-nums"
                >
                  v{workbook.version}
                </Badge>
              )}
            </div>

            <p className="m-0 text-xs leading-relaxed text-muted-foreground tabular-nums wrap-anywhere">
              <time
                dateTime={workbook.fromDate}
                title={`${workbook.fromDate} to ${workbook.toDate} (IST)`}
              >
                {dateRangeLabel} · IST
              </time>
              <span aria-hidden="true"> · </span>
              <span>{pluralize(workbook.report.tradeCount, "trade")}</span>
              <span aria-hidden="true"> · </span>
              <span>{workbook.filtersLabel}</span>
            </p>
          </div>
        </div>
      </div>

      {downloadError && (
        <div
          role="alert"
          className="rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss wrap-anywhere"
        >
          {downloadError}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={href}
          onClick={() => onOpen?.()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground no-underline transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:h-10"
        >
          <span>Open workbook</span>
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>

        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={downloading ? "true" : undefined}
          aria-busy={downloading ? "true" : undefined}
          onClick={() => {
            if (!downloading) void download();
          }}
          className="h-8 gap-1.5 px-3 text-xs aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-10"
        >
          {downloading ? (
            <>
              <Loader2
                className="size-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>Downloading…</span>
            </>
          ) : (
            <>
              <Download className="size-3.5" aria-hidden="true" />
              <span>Download Excel</span>
            </>
          )}
        </Button>
      </div>
    </article>
  );
}
