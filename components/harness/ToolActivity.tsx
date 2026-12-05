"use client";

import { useState, type ReactNode } from "react";
import { AlertCircle, Check, ChevronRight } from "lucide-react";
import { ReviewQuestionNote } from "@/components/ReviewQuestionNote";
import { VayuMascot } from "@/components/VayuMascot";
import type { KeyedToolRow, ToolRow } from "@/components/harness/toolRowsView";
import { hasEvidence } from "@/components/harness/toolRowsView";
import { UndoAction } from "@/components/harness/UndoAction";
import { useToolEvidence } from "@/components/harness/useToolEvidence";
import { cn } from "@/lib/utils";
import { formatPrice, formatShortDate, pluralize, todayIst } from "@/lib/vayu";

type DisplayGroup =
  | { type: "single"; item: KeyedToolRow }
  | { type: "read-group"; key: string; items: KeyedToolRow[] };

function groupRows(rows: KeyedToolRow[]): DisplayGroup[] {
  const out: DisplayGroup[] = [];
  let readBuffer: KeyedToolRow[] = [];

  function flushReads() {
    if (readBuffer.length === 0) return;
    if (readBuffer.length === 1) {
      out.push({ type: "single", item: readBuffer[0] });
    } else {
      out.push({
        type: "read-group",
        key: readBuffer.map((r) => r.key).join("+"),
        items: readBuffer,
      });
    }
    readBuffer = [];
  }

  for (const item of rows) {
    if (item.row.kind === "read" && item.row.status === "done") {
      readBuffer.push(item);
    } else {
      flushReads();
      out.push({ type: "single", item });
    }
  }
  flushReads();
  return out;
}

function formatEvidenceDate(ymd: string): string {
  const currentYear = todayIst().slice(0, 4);
  const year = ymd.slice(0, 4);
  const base = formatShortDate(ymd);
  return year === currentYear ? base : `${base} ${year}`;
}

/** Shared quiet one-line row visual reused by `ImportNoteRow`. */
export function QuietStatusRow({
  status,
  label,
  dim = false,
  error,
}: {
  status: "running" | "done" | "failed";
  label: string;
  dim?: boolean;
  error?: string | null;
}) {
  return (
    <div className="min-w-0 flex-1">
      <div
        className={cn(
          "flex items-center gap-2 text-[13px] leading-snug",
          status === "failed"
            ? "font-medium text-loss"
            : status === "running"
              ? "font-medium"
              : dim
                ? "text-muted-foreground"
                : "text-foreground/85",
        )}
      >
        <StatusGlyph status={status} dim={dim} />
        {status === "running" ? (
          <span className="vayu-status-shimmer min-w-0 truncate">{label}</span>
        ) : (
          <span className="min-w-0 wrap-anywhere">{label}</span>
        )}
      </div>
      {status === "failed" && error && (
        <p className="mt-0.5 mb-0 pl-5 text-xs leading-snug text-loss/90 wrap-anywhere">
          {error}
        </p>
      )}
    </div>
  );
}

function StatusGlyph({
  status,
  dim = false,
}: {
  status: "running" | "done" | "failed";
  dim?: boolean;
}) {
  if (status === "running") {
    return (
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
      />
    );
  }
  if (status === "failed") {
    return (
      <AlertCircle className="size-3.5 shrink-0 text-loss" aria-hidden="true" />
    );
  }
  return (
    <Check
      className={cn(
        "size-3.5 shrink-0",
        dim ? "text-muted-foreground/75" : "text-muted-foreground",
      )}
      aria-hidden="true"
    />
  );
}

/** Quiet tool rows and working/failed status line for one assistant message. */
export function ToolActivity({
  rows,
  line,
}: {
  rows: KeyedToolRow[];
  line: { text: string; tone: "working" | "failed" } | null;
}) {
  if (rows.length === 0 && !line) return null;

  const groups = groupRows(rows);
  const showLineAbove = line !== null && rows.length === 0;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {showLineAbove && <ActivityStatusLine line={line} />}

      {groups.map((entry) =>
        entry.type === "single" ? (
          <ToolRowItem key={entry.item.key} row={entry.item.row} />
        ) : (
          <ReadGroup key={entry.key} items={entry.items} />
        ),
      )}

      {!showLineAbove && line && <ActivityStatusLine line={line} />}
    </div>
  );
}

function ActivityStatusLine({
  line,
}: {
  line: { text: string; tone: "working" | "failed" };
}) {
  if (line.tone === "failed") {
    return (
      <div className="flex items-center gap-2 text-[13px] font-medium text-loss">
        <VayuMascot className="size-4 shrink-0" />
        <span>{line.text}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-[13px] font-medium">
      <VayuMascot className="size-4 shrink-0 text-primary" />
      <span className="vayu-status-shimmer">{line.text}</span>
    </div>
  );
}

function ReadGroup({ items }: { items: KeyedToolRow[] }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-w-0">
      <button
        type="button"
        data-slot="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex max-w-full items-center gap-1.5 rounded-md py-0.5 text-left text-[13px] max-md:min-h-11 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <StatusGlyph status="done" dim />
        <span className="truncate">Looked up {items.length} things</span>
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 transition-transform",
            open && "rotate-90",
          )}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="mt-1 ml-1.5 grid gap-1 border-l border-border pl-3">
          {items.map((item) => (
            <ToolRowItem key={item.key} row={item.row} />
          ))}
        </div>
      )}
    </div>
  );
}

function ToolRowItem({ row }: { row: ToolRow }) {
  if (!hasEvidence(row)) {
    return (
      <div className={cn(
        "py-0.5",
        row.status === "done" && row.evidence.undoId &&
          "flex flex-wrap items-baseline gap-x-2 [&>div]:flex-initial",
      )}>
        <QuietStatusRow
          status={row.status}
          label={row.label}
          dim={row.kind === "read"}
          error={row.error}
        />
        {row.status === "done" && row.evidence.undoId && (
          <UndoAction key={row.evidence.undoId} undoId={row.evidence.undoId} />
        )}
      </div>
    );
  }

  return <ExpandableToolRow row={row} />;
}

function ExpandableToolRow({ row }: { row: ToolRow }) {
  const [open, setOpen] = useState(false);
  const evidence = useToolEvidence(row.evidence, open);
  const dim = row.kind === "read" && row.status === "done";

  return (
    <div className="min-w-0 py-0.5">
      <div className={row.status === "done" && row.evidence.undoId
        ? "flex min-w-0 flex-wrap items-baseline gap-x-2"
        : "contents"}>
        <button
          type="button"
          data-slot="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            "inline-flex max-w-full items-center gap-1.5 rounded-md text-left text-[13px] leading-snug transition-colors max-md:min-h-11 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            row.status === "failed"
              ? "font-medium text-loss"
              : row.status === "running"
                ? "font-medium"
                : dim
                  ? "text-muted-foreground hover:text-foreground"
                  : "text-foreground/85 hover:text-foreground",
          )}
        >
          <StatusGlyph status={row.status} dim={dim} />
          {row.status === "running" ? (
            <span className="vayu-status-shimmer min-w-0 truncate">
              {row.label}
            </span>
          ) : (
            <span className="min-w-0 wrap-anywhere">{row.label}</span>
          )}
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
            aria-hidden="true"
          />
        </button>
        {row.status === "done" && row.evidence.undoId && (
          <UndoAction key={row.evidence.undoId} undoId={row.evidence.undoId} />
        )}
      </div>

      {row.status === "failed" && row.error && (
        <p className="mt-0.5 mb-0 pl-5 text-xs leading-snug text-loss/90 wrap-anywhere">
          {row.error}
        </p>
      )}

      {open && (
        <div className="mt-1.5 ml-1.5 grid gap-1.5 border-l border-border pl-3 text-xs text-muted-foreground">
          {evidence.empty ? (
            <p className="m-0">No linked records.</p>
          ) : (
            <>
              {evidence.days.length > 0 && (
                <EvidenceSection label="Days">
                  {evidence.days.map((d) => (
                    <li key={d.date} className="flex flex-wrap gap-x-2">
                      <time
                        dateTime={d.date}
                        title={d.date}
                        className="font-medium text-foreground/85"
                      >
                        {formatEvidenceDate(d.date)}
                      </time>
                      <span className="tabular-nums">
                        {d.fills === undefined
                          ? "Loading…"
                          : [
                              pluralize(d.fills, "fill"),
                              d.notes ? pluralize(d.notes, "note") : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                      </span>
                    </li>
                  ))}
                </EvidenceSection>
              )}

              {row.evidence.executionIds.length > 0 && (
                <EvidenceSection label="Trades">
                  {evidence.executions === undefined ? (
                    <li>Loading trades…</li>
                  ) : (
                    evidence.executions.map((ex, idx) => {
                      const id = row.evidence.executionIds[idx] ?? idx;
                      if (ex === null) {
                        return (
                          <li key={id} className="text-muted-foreground/80">
                            No longer in the journal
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
                            {formatEvidenceDate(ex.tradingDate)}
                          </time>
                          <span className="text-muted-foreground">
                            {timeText}
                          </span>
                        </li>
                      );
                    })
                  )}
                </EvidenceSection>
              )}

              {row.evidence.noteIds.length > 0 && (
                <EvidenceSection label="Notes">
                  {evidence.notes === undefined ? (
                    <li>Loading notes…</li>
                  ) : (
                    evidence.notes.map((note, idx) => {
                      const id = row.evidence.noteIds[idx] ?? idx;
                      if (note === null) {
                        return (
                          <li key={id} className="text-muted-foreground/80">
                            No longer in the journal
                          </li>
                        );
                      }
                      const kindText =
                        note.kind === "trade_note"
                          ? "Trade note"
                          : note.kind === "stayed_out"
                            ? "Stayed out"
                            : "Day note";
                      return (
                        <li key={note.id} className="grid gap-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                            <span className="font-medium text-foreground/80">
                              {kindText}
                            </span>
                            <span aria-hidden="true">·</span>
                            <time
                              dateTime={note.tradingDate}
                              title={note.tradingDate}
                            >
                              {formatEvidenceDate(note.tradingDate)}
                            </time>
                            {note.feeling && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{note.feeling}</span>
                              </>
                            )}
                          </div>
                          <ReviewQuestionNote
                            reviewQuestion={note.reviewQuestion}
                            compact
                          />
                          <p className="m-0 text-foreground/85 wrap-anywhere">
                            {note.text}
                          </p>
                        </li>
                      );
                    })
                  )}
                </EvidenceSection>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function EvidenceSection({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <ul className="m-0 grid list-none gap-1 p-0">{children}</ul>
    </div>
  );
}
