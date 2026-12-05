// Indian Standard Time helpers. IST is a fixed UTC+05:30 offset with no DST,
// so plain arithmetic is exact. Trading dates are "YYYY-MM-DD" strings in IST.

export const IST_OFFSET_MS = 330 * 60 * 1000;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_DATE = /^(\d{2})[-/](\d{2})[-/](\d{4})$/;
const TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Parse "YYYY-MM-DD", "DD-MM-YYYY" or "DD/MM/YYYY" into "YYYY-MM-DD", or null. */
export function parseTradingDate(input: string): string | null {
  const s = input.trim();
  let y: number, m: number, d: number;
  const iso = ISO_DATE.exec(s);
  const dmy = DMY_DATE.exec(s);
  if (iso) {
    [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (dmy) {
    [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  } else {
    return null;
  }
  return validYmd(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** Parse "HH:mm" or "HH:mm:ss" into seconds since midnight, or null. */
export function parseTimeOfDay(input: string): number | null {
  const t = TIME.exec(input.trim());
  if (!t) return null;
  const [h, mi, se] = [Number(t[1]), Number(t[2]), Number(t[3] ?? 0)];
  if (h > 23 || mi > 59 || se > 59) return null;
  return h * 3600 + mi * 60 + se;
}

/** Epoch ms for a wall-clock IST date and time. */
export function istToEpoch(tradingDate: string, secondsOfDay: number): number {
  const [y, m, d] = tradingDate.split("-").map(Number);
  return Date.UTC(y, m - 1, d) + secondsOfDay * 1000 - IST_OFFSET_MS;
}

/**
 * Parse a broker timestamp. Values without an offset are IST wall-clock time
 * (Zerodha exports them that way). Accepts "YYYY-MM-DDTHH:mm:ss",
 * "YYYY-MM-DD HH:mm:ss", "DD-MM-YYYY HH:mm:ss", and ISO strings with Z/offset.
 */
export function parseIstDateTime(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : ms;
  }
  const [datePart, timePart] = s.split(/[T ]/, 2);
  const date = parseTradingDate(datePart);
  if (!date) return null;
  const secs = timePart ? parseTimeOfDay(timePart.replace(/\.\d+$/, "")) : 0;
  if (secs === null) return null;
  return istToEpoch(date, secs);
}

export function istDateOf(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** "HH:mm:ss" in IST. */
export function istTimeOf(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(11, 19);
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "Monday" for a YYYY-MM-DD date. Tools hand this to the model so it never works out a weekday itself. */
export function weekdayName(tradingDate: string): string {
  return WEEKDAY_NAMES[istWeekday(tradingDate)];
}

export function istWeekday(tradingDate: string): number {
  const [y, m, d] = tradingDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// Regular session windows in IST seconds-of-day. Pre-open and muhurat
// sessions fall outside these, so this only produces soft warnings.
const SESSIONS: Record<string, [number, number]> = {
  NSE: [9 * 3600, 15 * 3600 + 30 * 60],
  BSE: [9 * 3600, 15 * 3600 + 30 * 60],
  NFO: [9 * 3600 + 15 * 60, 15 * 3600 + 30 * 60],
  BFO: [9 * 3600 + 15 * 60, 15 * 3600 + 30 * 60],
  CDS: [9 * 3600, 17 * 3600],
  BCD: [9 * 3600, 17 * 3600],
  MCX: [9 * 3600, 23 * 3600 + 55 * 60],
};

/** Soft warnings about dates/times that look unusual for Indian markets. */
export function marketWarnings(
  tradingDate: string,
  executedAt: number | undefined,
  exchange: string | undefined,
): string[] {
  const warnings: string[] = [];
  const wd = istWeekday(tradingDate);
  if (wd === 0 || wd === 6) warnings.push("weekend_date");
  if (executedAt !== undefined) {
    const session = SESSIONS[(exchange ?? "NSE").toUpperCase()] ?? SESSIONS.NSE;
    const secs = Math.floor(((executedAt + IST_OFFSET_MS) % 86_400_000) / 1000);
    if (secs < session[0] || secs > session[1]) warnings.push("outside_market_hours");
    if (istDateOf(executedAt) !== tradingDate) warnings.push("time_not_on_trading_date");
  }
  return warnings;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-26" → "26 Nov" (en-IN short date). */
export function shortDate(date: string) {
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
}
