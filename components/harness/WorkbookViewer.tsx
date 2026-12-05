"use client";

import { Component, useState, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  MessageSquare,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useJournal } from "@/components/JournalContext";
import { istDateTime, useConfirm } from "@/components/JournalUI";
import { UniverReport } from "@/components/harness/UniverReport";
import { isNotFoundError } from "@/components/harness/WorkbookCard";
import { plainError } from "@/components/harness/useSessions";
import { useWorkbook, workbookPath } from "@/components/harness/useWorkbook";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { formatDateRange, pluralize } from "@/lib/vayu";

class WorkbookViewerErrorBoundary extends Component<
  {
    resetKey: string;
    backHref: string;
    journalName: string;
    children: ReactNode;
  },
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
        <div className="tw flex min-h-0 flex-1 items-center justify-center p-6">
          <div
            role="alert"
            className="flex w-full max-w-md flex-col items-center rounded-lg border border-border bg-card-elevated p-6 text-center"
          >
            <span className="mb-3 grid size-10 place-items-center rounded-full bg-secondary text-muted-foreground">
              <FileSpreadsheet className="size-5" aria-hidden="true" />
            </span>
            <h1 className="m-0 text-base font-semibold text-foreground">
              {notFound ? "Workbook unavailable" : "Couldn’t open workbook"}
            </h1>
            <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
              {notFound
                ? "This workbook may have been deleted or belongs to another journal."
                : plainError(this.state.error)}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link
                href={this.props.backHref}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground no-underline transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span>Back to {this.props.journalName}</span>
              </Link>
              {!notFound && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => this.setState({ error: null })}
                >
                  Try again
                </Button>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

class UniverMountBoundary extends Component<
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
      return (
        <div
          role="alert"
          className="tw flex h-full min-h-[320px] flex-col items-center justify-center gap-2 p-6 text-center"
        >
          <p className="m-0 text-sm font-medium text-foreground">
            Couldn’t render the spreadsheet preview here.
          </p>
          <p className="m-0 text-xs text-muted-foreground">
            You can still download the Excel file above.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Full-page workbook viewer (backend.md §7.21): displays workbook switcher,
 * report summary (`realizedLabel`, `pnlLabel`, trade/fill/note counts), P&L
 * caveats and truncation warnings, Excel download, confirmed deletion, and the
 * read-only Univer Sheets core report.
 */
export function WorkbookViewer({
  workbookId,
}: {
  workbookId: Id<"workbooks">;
}) {
  const { journalId, journal } = useJournal();
  const pathname = usePathname();
  const params = useSearchParams();
  const [removedId, setRemovedId] = useState<string | null>(null);

  const backParams = new URLSearchParams(params.toString());
  backParams.delete("workbook");
  backParams.delete("view");
  backParams.set("journal", journalId);
  const backHref = `${pathname}?${backParams.toString()}`;

  if (removedId === workbookId) {
    return (
      <div className="tw flex min-h-0 flex-1 items-center justify-center p-6">
        <div
          role="status"
          className="flex w-full max-w-sm flex-col items-center rounded-lg border border-border bg-card-elevated p-6 text-center"
        >
          <span className="mb-3 grid size-10 place-items-center rounded-full bg-secondary text-muted-foreground">
            <FileSpreadsheet className="size-5" aria-hidden="true" />
          </span>
          <h1 className="m-0 text-base font-semibold text-foreground">
            Workbook deleted
          </h1>
          <p className="mt-1.5 mb-0 text-sm text-muted-foreground">
            Returning to {journal.name}…
          </p>
          <div className="mt-5">
            <Link
              href={backHref}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground no-underline transition-colors hover:bg-primary-hover"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back to sessions</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <WorkbookViewerErrorBoundary
      resetKey={`${journalId}:${workbookId}`}
      backHref={backHref}
      journalName={journal.name}
    >
      <WorkbookViewerInner
        workbookId={workbookId}
        backHref={backHref}
        onRemoved={() => setRemovedId(workbookId)}
      />
    </WorkbookViewerErrorBoundary>
  );
}

function WorkbookViewerInner({
  workbookId,
  backHref,
  onRemoved,
}: {
  workbookId: Id<"workbooks">;
  backHref: string;
  onRemoved: () => void;
}) {
  const { journalId, journal } = useJournal();
  const router = useRouter();
  const confirm = useConfirm();
  const { workbook, downloading, downloadError, download } =
    useWorkbook(workbookId);
  const workbooks = useQuery(api.workbooks.list, { journalId });
  const removeWorkbook = useMutation(api.workbooks.remove);

  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [caveatsExpanded, setCaveatsExpanded] = useState(false);

  async function handleRemove() {
    if (!workbook || removing || downloading) return;
    const confirmed = await confirm({
      title: "Delete this workbook?",
      description: `Delete "${workbook.title}" and its Excel exports? Your underlying trades and notes stay in ${journal.name}.`,
      action: "Delete workbook",
    });
    if (!confirmed) return;

    setRemoveError(null);
    setRemoving(true);
    try {
      await removeWorkbook({ journalId, workbookId });
      onRemoved();
      router.replace(backHref, { scroll: false });
    } catch (err) {
      setRemoveError(plainError(err));
      setRemoving(false);
    }
  }

  if (workbook === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading workbook"
        className="tw flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-5 pb-10 sm:px-6"
      >
        <div className="mx-auto grid w-full max-w-6xl gap-4">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-8 w-32 rounded-lg bg-accent" />
            <div className="flex gap-2">
              <Skeleton className="h-8 w-32 rounded-lg bg-accent/70" />
              <Skeleton className="h-8 w-24 rounded-lg bg-accent/60" />
            </div>
          </div>
          <Skeleton className="h-7 w-72 max-w-full bg-accent" />
          <Skeleton className="h-4 w-96 max-w-full bg-accent/65" />
          <div className="grid gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <Skeleton key={idx} className="h-20 rounded-lg bg-accent/55" />
            ))}
          </div>
          <Skeleton className="h-[460px] w-full rounded-lg bg-accent/45" />
        </div>
        <span className="sr-only">Loading workbook</span>
      </div>
    );
  }

  const { report } = workbook;
  const truncatedSheets = report.sheets.filter((s) => s.truncated);
  const hasTruncation = report.truncated || truncatedSheets.length > 0;
  const visibleCaveats = caveatsExpanded
    ? report.caveats
    : report.caveats.slice(0, 3);
  const hiddenCaveats = report.caveats.length - visibleCaveats.length;

  const realizedTone =
    report.realized.status === "partial"
      ? "text-warning"
      : report.realized.realizedPaise === null ||
          report.realized.realizedPaise === 0
        ? "text-foreground"
        : report.realized.realizedPaise > 0
          ? "text-gain"
          : "text-loss";

  const sourceChatHref = workbook.threadId
    ? `/?${new URLSearchParams({ journal: journalId, session: workbook.threadId })}`
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background text-foreground">
      <div className="tw mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 sm:px-6 md:pt-5">
        {/* Top bar: Back + saved workbooks switcher + actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={backHref}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg max-md:h-11 border border-border bg-background px-2.5 text-xs font-medium text-foreground no-underline transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Back to chat</span>
            </Link>

            {workbooks && workbooks.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 px-2.5 text-xs"
                  >
                    <FileSpreadsheet className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    <span>Workbooks ({workbooks.length})</span>
                    <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="tw w-72">
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                    Saved in {journal.name}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {workbooks.map((item) => {
                    const active = item.id === workbookId;
                    return (
                      <DropdownMenuItem key={item.id} asChild>
                        <Link
                          href={workbookPath(journalId, item.id)}
                          aria-current={active ? "page" : undefined}
                          className="flex w-full items-start justify-between gap-2 no-underline"
                        >
                          <span className="grid min-w-0 gap-0.5">
                            <span className="truncate text-[13px] font-medium text-foreground">
                              {item.title}
                            </span>
                            <span className="truncate text-[11px] text-muted-foreground tabular-nums">
                              {formatDateRange(item.fromDate, item.toDate)}
                              {item.version > 1 ? ` · v${item.version}` : ""}
                            </span>
                          </span>
                          {active && (
                            <Check
                              className="mt-0.5 size-3.5 shrink-0 text-primary"
                              aria-hidden="true"
                            />
                          )}
                        </Link>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {sourceChatHref && (
              <Link
                href={sourceChatHref}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg max-md:h-11 px-2.5 text-xs font-medium text-link no-underline transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <MessageSquare className="size-3.5" aria-hidden="true" />
                <span>Source chat</span>
              </Link>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              aria-disabled={downloading || removing ? "true" : undefined}
              aria-busy={downloading ? "true" : undefined}
              onClick={() => {
                if (!downloading && !removing) void download();
              }}
              className="h-8 gap-1.5 px-3 text-xs aria-disabled:cursor-default aria-disabled:opacity-50"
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

            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-disabled={removing || downloading ? "true" : undefined}
              aria-busy={removing ? "true" : undefined}
              onClick={() => void handleRemove()}
              className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-loss aria-disabled:cursor-default aria-disabled:opacity-50"
            >
              {removing ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Deleting…</span>
                </>
              ) : (
                <>
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Title & Metadata */}
        <header className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 text-xl font-semibold tracking-tight text-foreground wrap-anywhere sm:text-2xl">
              {workbook.title}
            </h1>
            <Badge
              variant="secondary"
              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
            >
              Read-only
            </Badge>
            {workbook.version > 1 && (
              <Badge
                variant="outline"
                className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
              >
                v{workbook.version}
              </Badge>
            )}
          </div>
          <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
            <span className="font-medium text-foreground/85 wrap-anywhere">
              {report.journalName}
            </span>
            <span aria-hidden="true">·</span>
            <time
              dateTime={workbook.fromDate}
              title={`${workbook.fromDate} to ${workbook.toDate} (IST)`}
            >
              {formatDateRange(workbook.fromDate, workbook.toDate)} · IST
            </time>
            <span aria-hidden="true">·</span>
            <span className="wrap-anywhere">{workbook.filtersLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Updated {istDateTime(report.generatedAt)}</span>
          </p>
        </header>

        {(downloadError || removeError) && (
          <div
            role="alert"
            className="rounded-lg border border-loss/25 bg-loss-soft px-3.5 py-2.5 text-xs leading-snug text-loss wrap-anywhere"
          >
            {downloadError ?? removeError}
          </div>
        )}

        {/* Summary KPI Strip */}
        <dl className="m-0 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="grid gap-0.5 rounded-lg border border-border bg-card-elevated px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Realized P&amp;L
            </dt>
            <dd
              className={cn(
                "m-0 text-sm leading-snug font-semibold tabular-nums wrap-anywhere",
                realizedTone,
              )}
            >
              {report.realizedLabel}
            </dd>
            <dd className="m-0 text-[11px] text-muted-foreground">
              {report.pnlLabel}
            </dd>
          </div>

          <div className="grid gap-0.5 rounded-lg border border-border bg-card-elevated px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Trades opened
            </dt>
            <dd className="m-0 text-sm font-semibold text-foreground tabular-nums">
              {report.tradeCount}
            </dd>
            <dd className="m-0 text-[11px] text-muted-foreground tabular-nums">
              {pluralize(report.fillCount, "matching fill")}
            </dd>
          </div>

          <div className="grid gap-0.5 rounded-lg border border-border bg-card-elevated px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Notes
            </dt>
            <dd className="m-0 text-sm font-semibold text-foreground tabular-nums">
              {report.noteCount}
            </dd>
            <dd className="m-0 text-[11px] text-muted-foreground">
              Matching notes in range
            </dd>
          </div>

          <div className="grid gap-0.5 rounded-lg border border-border bg-card-elevated px-3.5 py-2.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Tabs
            </dt>
            <dd className="m-0 text-sm font-semibold text-foreground tabular-nums">
              {report.sheets.length}
            </dd>
            <dd className="m-0 truncate text-[11px] text-muted-foreground" title={workbook.sheets.join(", ")}>
              {workbook.sheets.join(", ")}
            </dd>
          </div>
        </dl>

        {/* Truncation & P&L Caveats (always explicit) */}
        {hasTruncation && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs leading-relaxed text-warning"
          >
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <div className="grid gap-0.5">
              {report.truncated && (
                <p className="m-0">
                  This period hit a journal load limit, so P&amp;L is marked
                  partial.
                </p>
              )}
              {truncatedSheets.length > 0 && (
                <p className="m-0">
                  Row limit (5,000 rows per tab) reached on:{" "}
                  {truncatedSheets.map((s) => s.name).join(", ")}.
                </p>
              )}
            </div>
          </div>
        )}

        {report.caveats.length > 0 && (
          <section
            aria-label="P&L caveats"
            className="grid gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-3 text-xs text-warning"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium text-warning">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>P&amp;L caveats ({report.caveats.length})</span>
              </div>
              {report.caveats.length > 3 && (
                <button
                  type="button"
                  data-slot="button"
                  aria-expanded={caveatsExpanded}
                  onClick={() => setCaveatsExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-warning hover:bg-warning-soft focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ChevronRight
                    className={cn(
                      "size-3 transition-transform",
                      caveatsExpanded && "rotate-90",
                    )}
                    aria-hidden="true"
                  />
                  <span>
                    {caveatsExpanded
                      ? "Show fewer"
                      : `Show ${hiddenCaveats} more`}
                  </span>
                </button>
              )}
            </div>
            <ul className="m-0 grid list-disc gap-1 pl-4 leading-relaxed">
              {visibleCaveats.map((caveat, idx) => (
                <li key={idx} className="wrap-anywhere">
                  {caveat}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {/* Univer Sheets core canvas (kept outside `.tw` ancestor scope above so Univer's UI CSS stays uncollided) */}
      <div className="mx-auto mt-4 mb-6 flex w-full max-w-6xl flex-1 px-4 sm:px-6">
        <div className="vayu-univer-frame flex h-[min(68dvh,740px)] min-h-[460px] w-full flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background">
          <UniverMountBoundary resetKey={`${workbookId}:${workbook.version}:${report.generatedAt}`}>
            <UniverReport report={report} />
          </UniverMountBoundary>
        </div>
      </div>
    </div>
  );
}
