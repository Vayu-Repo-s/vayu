"use client";

import { useState } from "react";
import { formatShortDate, isIsoDate } from "@/lib/vayu";

export type RecentTradeTone = "good" | "bad" | "warning" | "neutral";

export interface RecentTradeRow {
  symbol: string;
  side: string;
  exchange: string;
  entryDate: string;
  realizedRupees: number | null;
  resultLabel: string;
  tone: RecentTradeTone;
  isPartial: boolean;
}

export interface RecentTradesTableModel {
  rows: RecentTradeRow[];
  pageSize: number;
  decimals: number;
}

interface RawColumnProps {
  label?: unknown;
  values?: unknown;
  kind?: unknown;
  format?: unknown;
  tones?: unknown;
  total?: unknown;
}

const CURRENCY_FORMAT_TYPES = new Set([
  "currency",
  "currency-compact",
  "currency-precise",
]);

const DISQUALIFYING_KINDS = new Set([
  "bar",
  "delta",
  "sparkline",
  "progress",
  "states",
  "link",
  "person",
]);

function readColumnProps(node: unknown): RawColumnProps | null {
  if (!node || typeof node !== "object") return null;
  const record = node as { props?: unknown };
  if (record.props && typeof record.props === "object" && !Array.isArray(record.props)) {
    return record.props as RawColumnProps;
  }
  if (!Array.isArray(node) && "values" in node) {
    return node as RawColumnProps;
  }
  return null;
}

function isCurrencyColumnFormat(format: unknown): { match: boolean; decimals: number } {
  if (typeof format === "string") {
    return { match: CURRENCY_FORMAT_TYPES.has(format), decimals: 2 };
  }
  if (format && typeof format === "object" && !Array.isArray(format)) {
    const rec = format as { type?: unknown; decimals?: unknown };
    if (typeof rec.type === "string" && CURRENCY_FORMAT_TYPES.has(rec.type)) {
      const decimals =
        typeof rec.decimals === "number" &&
        Number.isInteger(rec.decimals) &&
        rec.decimals >= 0 &&
        rec.decimals <= 4
          ? rec.decimals
          : 2;
      return { match: true, decimals };
    }
  }
  return { match: false, decimals: 2 };
}

function readTextValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string" && item.trim()) return item.trim();
    }
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function capitalizeWord(value: string): string {
  if (!value) return "";
  return value[0].toUpperCase() + value.slice(1).toLowerCase();
}

function readRealizedRupees(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function normalizeTone(tone: unknown): RecentTradeTone {
  switch (tone) {
    case "good":
    case "bad":
    case "warning":
    case "neutral":
      return tone;
    default:
      return "neutral";
  }
}

function resolveTradeRowTone(
  realizedRupees: number | null,
  resultLabel: string,
  isPartial: boolean,
  decimals: number,
  tones: Record<string, unknown> | undefined,
): RecentTradeTone {
  // Backend maps "Partly closed" to "neutral" for stock tables; override to amber in the feed.
  if (isPartial) return "warning";
  if (/^unknown\s+p&l$/i.test(resultLabel)) return "warning";
  if (/^open$/i.test(resultLabel)) return "neutral";

  if (realizedRupees !== null) {
    const rounded = Number(realizedRupees.toFixed(decimals));
    if (rounded === 0) return "neutral";
    const configured = tones ? tones[resultLabel] : undefined;
    if (configured === "warning") return "warning";
    return rounded > 0 ? "good" : "bad";
  }

  return normalizeTone(tones?.[resultLabel]);
}

/**
 * Shape-matches Vayu's 6-column Recent trades Table without keying on card or column titles.
 * Falls back cleanly to null (stock Table) when totals, groupBy, search, or metric columns exist.
 */
export function extractRecentTradesTable(
  props: Record<string, unknown>,
): RecentTradesTableModel | null {
  if (props.totals) return null;
  if (typeof props.groupBy === "string" && props.groupBy.trim()) return null;
  if (typeof props.search === "string" && props.search.trim()) return null;
  if (!Array.isArray(props.columns)) return null;

  const cols = props.columns
    .map(readColumnProps)
    .filter((col): col is RawColumnProps => col !== null);

  if (cols.length !== 6) return null;

  let primaryCol: RawColumnProps | null = null;
  let chipCol: RawColumnProps | null = null;
  let textCol: RawColumnProps | null = null;
  let dateCol: RawColumnProps | null = null;
  let pnlCol: RawColumnProps | null = null;
  let badgeCol: RawColumnProps | null = null;
  let decimals = 2;

  for (const col of cols) {
    if (col.total) return null;
    const kind = typeof col.kind === "string" ? col.kind : "";
    if (DISQUALIFYING_KINDS.has(kind)) return null;

    if (kind === "primary" && !primaryCol) {
      primaryCol = col;
    } else if (kind === "chip" && !chipCol) {
      chipCol = col;
    } else if (kind === "text" && !textCol) {
      textCol = col;
    } else if (kind === "date" && !dateCol) {
      dateCol = col;
    } else if (kind === "number" && !pnlCol) {
      const currencyFmt = isCurrencyColumnFormat(col.format);
      if (!currencyFmt.match) return null;
      pnlCol = col;
      decimals = currencyFmt.decimals;
    } else if (kind === "badge" && !badgeCol) {
      badgeCol = col;
    } else {
      return null;
    }
  }

  if (!primaryCol || !chipCol || !textCol || !dateCol || !pnlCol || !badgeCol) {
    return null;
  }

  const symbols = Array.isArray(primaryCol.values) ? primaryCol.values : [];
  const sides = Array.isArray(chipCol.values) ? chipCol.values : [];
  const exchanges = Array.isArray(textCol.values) ? textCol.values : [];
  const dates = Array.isArray(dateCol.values) ? dateCol.values : [];
  const pnls = Array.isArray(pnlCol.values) ? pnlCol.values : [];
  const results = Array.isArray(badgeCol.values) ? badgeCol.values : [];

  const rowCount = Math.max(
    symbols.length,
    sides.length,
    exchanges.length,
    dates.length,
    pnls.length,
    results.length,
  );

  const tones =
    badgeCol.tones && typeof badgeCol.tones === "object" && !Array.isArray(badgeCol.tones)
      ? (badgeCol.tones as Record<string, unknown>)
      : undefined;

  const rows: RecentTradeRow[] = [];
  for (let i = 0; i < rowCount; i++) {
    const resultLabel = readTextValue(results[i]);
    const isPartial = /partly\s+closed/i.test(resultLabel);
    const realizedRupees = readRealizedRupees(pnls[i]);
    rows.push({
      symbol: readTextValue(symbols[i]),
      side: capitalizeWord(readTextValue(sides[i])),
      exchange: readTextValue(exchanges[i]),
      entryDate: readTextValue(dates[i]),
      realizedRupees,
      resultLabel,
      tone: resolveTradeRowTone(realizedRupees, resultLabel, isPartial, decimals, tones),
      isPartial,
    });
  }

  const pageSize =
    typeof props.pageSize === "number" && Number.isFinite(props.pageSize) && props.pageSize >= 1
      ? Math.floor(props.pageSize)
      : 10;

  return { rows, pageSize, decimals };
}

export function formatSignedTradeRupees(amount: number, decimals = 2): string {
  const rounded = Number(amount.toFixed(decimals));
  const normalized = rounded === 0 ? 0 : rounded;
  const sign = normalized > 0 ? "+" : normalized < 0 ? "−" : "";
  return `${sign}${new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(normalized))}`;
}

function formatTradeDate(rawDate: string): { display: string; iso: string | null } {
  const trimmed = rawDate.trim();
  if (!trimmed) return { display: "", iso: null };
  if (isIsoDate(trimmed)) {
    return { display: formatShortDate(trimmed), iso: trimmed };
  }
  return { display: trimmed, iso: null };
}

function pageList(current: number, total: number): Array<number | "gap"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const keep = new Set([1, total, current - 1, current, current + 1].filter((n) => n >= 1 && n <= total));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: Array<number | "gap"> = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      out.push("gap");
    }
    out.push(sorted[i]);
  }
  return out;
}

export function RecentTradesFeed({ model }: { model: RecentTradesTableModel }) {
  const { rows, pageSize, decimals } = model;
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const [pageState, setPage] = useState(1);
  const currentPage = Math.min(Math.max(1, pageState), totalPages);
  const visibleRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  if (rows.length === 0) {
    return (
      <div className="vayu-trades-panel">
        <p className="vayu-trade-feed-empty">No trades in this period</p>
      </div>
    );
  }

  const pages = totalPages > 1 ? pageList(currentPage, totalPages) : [];

  return (
    <div className="vayu-trades-panel">
      <ul className="vayu-trade-feed" aria-label="Recent trades">
        {visibleRows.map((row, idx) => {
          const entryDate = formatTradeDate(row.entryDate);
          const metaPrefix = [row.side, row.exchange].filter(Boolean).join(" · ");
          const hasNumericOutcome =
            row.realizedRupees !== null &&
            !/^(open|unknown\s+p&l)$/i.test(row.resultLabel);

          return (
            <li
              key={`${(currentPage - 1) * pageSize + idx}-${row.symbol}-${row.entryDate}`}
              className="vayu-trade-row"
            >
              <div className="vayu-trade-main">
                <div className="vayu-trade-symbol">{row.symbol}</div>
                <div className="vayu-trade-meta">
                  {metaPrefix ? <span>{metaPrefix}</span> : null}
                  {metaPrefix && entryDate.display ? (
                    <span aria-hidden="true"> · </span>
                  ) : null}
                  {entryDate.display ? (
                    <span>
                      Entered{" "}
                      {entryDate.iso ? (
                        <time dateTime={entryDate.iso} title={entryDate.iso}>
                          {entryDate.display}
                        </time>
                      ) : (
                        entryDate.display
                      )}
                      {" · IST"}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="vayu-trade-outcome" data-tone={row.tone}>
                {hasNumericOutcome && row.realizedRupees !== null ? (
                  <>
                    <div className="vayu-trade-amount" data-tone={row.tone}>
                      {formatSignedTradeRupees(row.realizedRupees, decimals)}
                    </div>
                    <div className="vayu-trade-sublabel">
                      {row.isPartial ? "Partly closed · before charges" : "Before charges"}
                    </div>
                  </>
                ) : (
                  <div className="vayu-trade-status-text" data-tone={row.tone}>
                    {row.resultLabel || (row.isPartial ? "Partly closed" : "Unknown P&L")}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {totalPages > 1 ? (
        <div className="openui-dashboard-table-foot vayu-trades-foot">
          <nav className="openui-dashboard-table-pager" aria-label="Table pagination">
            <button
              type="button"
              className="openui-dashboard-pager-step"
              aria-label="Previous page"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M10 3.5L5.5 8l4.5 4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <div className="openui-dashboard-pager-pages">
              {pages.map((entry, idx) =>
                entry === "gap" ? (
                  <span key={`gap-${idx}`} className="openui-dashboard-pager-gap" aria-hidden="true">
                    …
                  </span>
                ) : (
                  <button
                    key={entry}
                    type="button"
                    className="openui-dashboard-pager-page"
                    aria-label={`Page ${entry}`}
                    aria-current={entry === currentPage ? "page" : undefined}
                    onClick={() => setPage(entry)}
                  >
                    {entry}
                  </button>
                ),
              )}
            </div>
            <button
              type="button"
              className="openui-dashboard-pager-step"
              aria-label="Next page"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M6 3.5L10.5 8 6 12.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </nav>
        </div>
      ) : null}
    </div>
  );
}
