import { ConvexError } from "convex/values";

const IST_OFFSET_MS = 330 * 60 * 1000;

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const WEEKDAY_MON_FIRST = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export function todayIst(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return false;
  const [y, m, d] = value.trim().split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function weekdayOf(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function mondayOf(ymd: string): string {
  const back = (weekdayOf(ymd) + 6) % 7;
  return addDays(ymd, -back);
}

/**
 * Monday of the week `api.sessions.openWeekReview` opens without a date
 * (backend.md §7.16): the week just ending on Saturday or Sunday, otherwise
 * last week. Mirrors `defaultReviewDate` in convex/lib/weekReview.ts.
 */
export function defaultReviewWeek(todayYmd: string): string {
  const wd = weekdayOf(todayYmd);
  return mondayOf(wd === 0 || wd === 6 ? todayYmd : addDays(todayYmd, -7));
}

export function calendarBoundsForMonth(anchorYmd: string): {
  yearMonth: string;
  monthStart: string;
  fromDate: string;
  toDate: string;
} {
  const [y, m] = anchorYmd.split("-").map(Number);
  const yearMonth = `${y}-${String(m).padStart(2, "0")}`;
  const monthStart = `${yearMonth}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthEnd = `${yearMonth}-${String(lastDay).padStart(2, "0")}`;
  const fromDate = mondayOf(monthStart);
  const toDate = addDays(mondayOf(monthEnd), 6);
  return { yearMonth, monthStart, fromDate, toDate };
}

export function shiftMonth(anchorYmd: string, deltaMonths: number): string {
  const [y, m] = anchorYmd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 10);
}

export function formatMonthTitle(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatIstTime(epochMs: number): string {
  return `${new Date(epochMs + IST_OFFSET_MS).toISOString().slice(11, 19)} IST`;
}

export function formatRupees(paise: number): string {
  const sign = paise < 0 ? "−" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const p = String(abs % 100).padStart(2, "0");
  const s = String(rupees);
  const grouped =
    s.length <= 3 ? s : `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${s.slice(-3)}`;
  return `${sign}₹${grouped}.${p}`;
}

export function formatPrice(price: number): string {
  if (!Number.isFinite(price)) return String(price);
  const sign = price < 0 ? "−" : "";
  const raw = Math.abs(price).toString();
  const [intPart, fracPart = ""] = raw.split(".");
  const groupedInt =
    intPart.length <= 3
      ? intPart
      : `${intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${intPart.slice(-3)}`;
  const paddedFrac = fracPart.length >= 2 ? fracPart : fracPart.padEnd(2, "0");
  return `${sign}₹${groupedInt}.${paddedFrac}`;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

const FNO_EXCHANGES = new Set(["NFO", "BFO", "MCX", "CDS", "BCD"]);

export function formatSegment(symbol: string, exchange?: string | null): "F&O" | "EQ" | null {
  const exch = exchange?.trim().toUpperCase() ?? "";
  if (FNO_EXCHANGES.has(exch)) return "F&O";
  const sym = symbol.replace(/[\s-]+/g, "").toUpperCase();
  if (
    /\d(CE|PE)$/.test(sym) ||
    /\d{2}(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)FUT$/.test(sym) ||
    /\dFUT$/.test(sym)
  ) {
    return "F&O";
  }
  if (exch === "NSE" || exch === "BSE") {
    return "EQ";
  }
  return null;
}

/** Status text for one day; pass that day's own `limit` (it can differ day to day). */
export function formatLimitStatus(
  status: "under_limit" | "at_limit_in_progress" | "stopped_at_limit" | "exceeded",
  limit?: number,
): string {
  const at = limit === undefined ? "the limit" : String(limit);
  switch (status) {
    case "stopped_at_limit":
      return `Stopped at ${at}`;
    case "exceeded":
      return `Went past ${at}`;
    case "at_limit_in_progress":
      return `At ${at} — day in progress`;
    case "under_limit":
      return "Under the limit";
  }
}

export function formatEvidenceRole(
  role:
    | "opened_position"
    | "reversed_position"
    | "added_or_same_order"
    | "closed_or_reduced"
    | "closed_without_basis",
): string {
  switch (role) {
    case "added_or_same_order":
      return "added to position / same order";
    case "closed_or_reduced":
      return "exit";
    case "closed_without_basis":
      return "sell with no buy on record (may be incomplete)";
    case "reversed_position":
      return "reversed position";
    case "opened_position":
      return "opened position";
  }
}

export interface PnlSummaryView {
  status: "none" | "complete" | "partial" | "unknown";
  realizedPaise: number | null;
  closedQuantity: number;
  unknownQuantity: number;
  winningCloses: number;
  losingCloses: number;
  beforeCharges: true;
}

export function formatPnlAmount(summary: PnlSummaryView): string {
  if (summary.status === "none") return "—";
  if (summary.status === "unknown" || summary.realizedPaise === null) return "unknown";
  const base = formatRupees(summary.realizedPaise);
  return summary.status === "partial" ? `${base} (partial)` : base;
}

export function formatConvexError(err: unknown): string {
  if (err instanceof ConvexError) {
    const data = err.data as { code?: string; message?: string } | string | null | undefined;
    if (typeof data === "string") return data;
    if (data && typeof data === "object") {
      if (data.code && data.message) return `[${data.code}] ${data.message}`;
      if (data.message) return data.message;
    }
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

export function extractToolErrorOutput(output: unknown): string | null {
  if (!output || typeof output !== "object" || Array.isArray(output)) return null;
  const record = output as Record<string, unknown>;
  if (!("error" in record) || record.error === undefined || record.error === null) return null;
  const rawError = record.error;
  if (typeof rawError === "string") return rawError.trim() || "Tool returned an error.";
  if (typeof rawError === "object" && "message" in rawError) {
    const msg = (rawError as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  }
  return JSON.stringify(rawError);
}

export interface ExecutionOriginal {
  symbol: string;
  exchange?: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  tradingDate: string;
  executedAt?: number;
}

export function formatCorrectedField(field: string, original: ExecutionOriginal): string {
  switch (field) {
    case "quantity":
      return `qty corrected, was ${original.quantity}`;
    case "price":
      return `price corrected, was ${formatPrice(original.price)}`;
    case "side":
      return `side corrected, was ${original.side}`;
    case "symbol":
      return `symbol corrected, was ${original.symbol}`;
    case "exchange":
      return `exchange corrected, was ${original.exchange ?? "none"}`;
    case "tradingDate":
      return `date corrected, was ${original.tradingDate}`;
    case "executedAt":
      return `time corrected, was ${
        original.executedAt !== undefined ? formatIstTime(original.executedAt) : "none"
      }`;
    default:
      return `${field} corrected`;
  }
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "Mon 23 Nov" for an IST trading date. */
export function formatShortDate(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${WEEKDAY_SHORT[weekdayOf(ymd)]} ${d} ${MONTH_SHORT[m - 1]}`;
}

/** "23–29 Nov 2026", "30 Nov – 6 Dec 2026", "28 Dec 2026 – 3 Jan 2027". */
export function formatDateRange(from: string, to: string): string {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const end = `${td} ${MONTH_SHORT[tm - 1]} ${ty}`;
  if (fy !== ty) return `${fd} ${MONTH_SHORT[fm - 1]} ${fy} – ${end}`;
  if (fm !== tm) return `${fd} ${MONTH_SHORT[fm - 1]} – ${end}`;
  return `${fd}–${end}`;
}

/** "largest_loss" → "Largest loss". */
export function humanizeKind(kind: string): string {
  const words = kind.replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : kind;
}

/** Colour class for a realized P&L summary; unknown and zero stay muted. */
export function pnlTextClass(summary: PnlSummaryView): string {
  if (summary.status === "partial") return "pnl-partial-text";
  if (summary.realizedPaise === null || summary.realizedPaise === 0) return "pnl-muted-text";
  return summary.realizedPaise > 0 ? "pnl-pos-text" : "pnl-neg-text";
}
