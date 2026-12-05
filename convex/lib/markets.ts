// Market widgets: INR exchange rates (ECB reference rates via Frankfurter) and Indian market status in IST.
// Everything here is pure; convex/markets.ts stores the results and keeps them fresh.

import { addDays } from "./review";
import { istDateOf, istToEpoch, istWeekday } from "./ist";

// ---------- Exchange rates ----------

export const FX_CODES = ["USD", "EUR", "GBP", "CAD", "AUD"] as const;
export type FxCode = (typeof FX_CODES)[number];
export const FX_SOURCE = "European Central Bank reference rates (via Frankfurter)";
/** ECB rates are EUR-based with 4 decimals; asking in EUR keeps that precision for the INR cross rates. */
export const FX_URL = (fromDate: string) =>
  `https://api.frankfurter.dev/v1/${fromDate}..?base=EUR&symbols=INR,${FX_CODES.filter((c) => c !== "EUR").join(",")}`;

export type FxRate = { code: FxCode; inrPerUnit: number; previousInrPerUnit: number | null };
export type FxSnapshot = { rateDate: string; previousRateDate: string | null; rates: FxRate[] };

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Parse a Frankfurter time-series response into the latest and previous ECB day, in rupees per unit. */
export function parseFxSeries(body: unknown): FxSnapshot {
  const rates = (body as { rates?: Record<string, Record<string, unknown>> } | null)?.rates;
  if (!rates || typeof rates !== "object") throw new Error("Unexpected rates response");
  const dates = Object.keys(rates).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (dates.length === 0) throw new Error("No rates in response");
  const inrPer = (date: string, code: FxCode): number => {
    const day = rates[date];
    const inr = Number(day.INR);
    const per = code === "EUR" ? 1 : Number(day[code]);
    if (!(inr > 0) || !(per > 0)) throw new Error(`Missing ${code} or INR on ${date}`);
    return round4(inr / per);
  };
  const [latest, previous] = [dates.at(-1)!, dates.length > 1 ? dates.at(-2)! : null];
  return {
    rateDate: latest,
    previousRateDate: previous,
    rates: FX_CODES.map((code) => ({
      code,
      inrPerUnit: inrPer(latest, code),
      previousInrPerUnit: previous ? inrPer(previous, code) : null,
    })),
  };
}

/** The ECB publishes around 16:00 CET; we report that as the rates' time (15:00 UTC on the rate date). */
export function ecbPublishedAt(rateDate: string): number {
  const [y, m, d] = rateDate.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 15, 0, 0);
}

export function fxView(rates: { code: string; inrPerUnit: number; previousInrPerUnit: number | null }[]) {
  return rates.map((r) => {
    const change = r.previousInrPerUnit === null ? null : round4(r.inrPerUnit - r.previousInrPerUnit);
    return {
      code: r.code,
      inrPerUnit: r.inrPerUnit,
      change,
      changePct: change === null || !r.previousInrPerUnit ? null : Math.round((change / r.previousInrPerUnit) * 10_000) / 100,
    };
  });
}

// ---------- Market status ----------

export type SegmentId = "equity" | "fno" | "commodity";
export const SEGMENTS: { id: SegmentId; label: string }[] = [
  { id: "equity", label: "Equity (NSE/BSE)" },
  { id: "fno", label: "F&O (NSE)" },
  { id: "commodity", label: "Commodities (MCX)" },
];

/** One calendar row: a holiday (all day, or only MCX's morning/evening session) or a special session. */
export type CalendarEntry = {
  date: string;
  segment: SegmentId;
  kind: "holiday" | "special_session";
  name: string;
  /** Holidays: which sessions are closed. Equity and F&O holidays are always "full". */
  closed?: "full" | "morning" | "evening";
  /** Special sessions (e.g. Muhurat): IST "HH:mm" window. */
  start?: string;
  end?: string;
};

type Session = { kind: "preopen" | "open"; label: string; start: number; end: number };

const hm = (h: number, m = 0) => h * 3600 + m * 60;
const parseHm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return hm(h, m);
};

/** US daylight saving (second Sunday of March to the first Sunday of November): MCX then closes at 23:55. */
export function usDst(date: string): boolean {
  const y = Number(date.slice(0, 4));
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
    const day = 1 + ((7 - first) % 7) + (n - 1) * 7;
    return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };
  return date >= nthSunday(3, 2) && date < nthSunday(11, 1);
}

function sessionsOn(segment: SegmentId, date: string, entries: CalendarEntry[]): Session[] {
  const mine = entries.filter((e) => e.segment === segment && e.date === date);
  const special = mine.find((e) => e.kind === "special_session" && e.start && e.end);
  const at = (secs: number) => istToEpoch(date, secs);
  if (special) return [{ kind: "open", label: special.name, start: at(parseHm(special.start!)), end: at(parseHm(special.end!)) }];
  const wd = istWeekday(date);
  if (wd === 0 || wd === 6) return [];
  const holiday = mine.find((e) => e.kind === "holiday");
  const closed = holiday ? (holiday.closed ?? "full") : null;
  if (closed === "full") return [];
  if (segment === "equity")
    return [
      { kind: "preopen", label: "Pre-open", start: at(hm(9)), end: at(hm(9, 15)) },
      { kind: "open", label: "Normal market", start: at(hm(9, 15)), end: at(hm(15, 30)) },
    ];
  if (segment === "fno") return [{ kind: "open", label: "Normal market", start: at(hm(9, 15)), end: at(hm(15, 30)) }];
  const close = usDst(date) ? hm(23, 55) : hm(23, 30);
  const out: Session[] = [];
  if (closed !== "morning") out.push({ kind: "open", label: "Morning session", start: at(hm(9)), end: at(hm(17)) });
  if (closed !== "evening") out.push({ kind: "open", label: "Evening session", start: at(hm(17)), end: at(close) });
  return out;
}

export type SegmentStatus = {
  id: SegmentId;
  label: string;
  state: "open" | "preopen" | "closed";
  reason: "weekend" | "holiday" | "after_hours" | "before_open" | null;
  holidayName: string | null;
  /** closed: next regular open; preopen: when normal trading starts; open: null. */
  opensAt: number | null;
  /** Next pre-open start, when closed and the next session starts with one (equity). */
  preOpenAt: number | null;
  /** open/preopen: when trading ends (continuous sessions joined, e.g. MCX morning + evening). */
  closesAt: number | null;
  /** The current session's label when open/preopen, otherwise the next session's. */
  sessionLabel: string | null;
};

const LOOKAHEAD_DAYS = 20;

function segmentStatus(segment: (typeof SEGMENTS)[number], now: number, entries: CalendarEntry[]): SegmentStatus {
  const today = istDateOf(now);
  const days: Session[][] = [];
  for (let i = 0; i <= LOOKAHEAD_DAYS; i++) days.push(sessionsOn(segment.id, addDays(today, i), entries));
  const all = days.flat();
  /** End of the run of open sessions starting at index i (sessions that touch are one window). */
  const chainEnd = (i: number) => {
    let end = all[i].end;
    for (let j = i + 1; j < all.length && all[j].start === end && all[j].kind === "open"; j++) end = all[j].end;
    return end;
  };
  const holiday = entries.find((e) => e.segment === segment.id && e.date === today && e.kind === "holiday");
  const base = { id: segment.id, label: segment.label, holidayName: holiday?.name ?? null, preOpenAt: null };
  const cur = all.findIndex((s) => s.start <= now && now < s.end);
  if (cur >= 0) {
    const s = all[cur];
    if (s.kind === "preopen") {
      const next = all[cur + 1];
      return { ...base, state: "preopen", reason: null, opensAt: next?.start ?? null, closesAt: next ? chainEnd(cur + 1) : s.end, sessionLabel: s.label };
    }
    return { ...base, state: "open", reason: null, opensAt: null, closesAt: chainEnd(cur), sessionLabel: s.label };
  }
  const nextIdx = all.findIndex((s) => s.start > now);
  const next = nextIdx >= 0 ? all[nextIdx] : null;
  const openIdx = next?.kind === "preopen" ? nextIdx + 1 : nextIdx;
  const todays = days[0];
  const wd = istWeekday(today);
  const reason: SegmentStatus["reason"] =
    todays.length > 0 && now >= todays.at(-1)!.end
      ? "after_hours"
      : holiday
        ? "holiday"
        : todays.length === 0 && (wd === 0 || wd === 6)
          ? "weekend"
          : "before_open";
  return {
    ...base,
    state: "closed",
    reason,
    opensAt: openIdx >= 0 && openIdx < all.length ? all[openIdx].start : null,
    preOpenAt: next?.kind === "preopen" ? next.start : null,
    closesAt: null,
    sessionLabel: next?.label ?? null,
  };
}

/** Status of every segment at `now`, plus when the next state change happens. */
export function marketStatus(now: number, entries: CalendarEntry[]) {
  const segments = SEGMENTS.map((s) => segmentStatus(s, now, entries));
  const changes = segments
    .map((s) => (s.state === "open" ? s.closesAt : s.state === "preopen" ? s.opensAt : (s.preOpenAt ?? s.opensAt)))
    .filter((t): t is number => t !== null && t > now);
  // MCX's morning -> evening label change is a boundary too (17:00 IST) when it falls before the others.
  for (const s of segments)
    if (s.id === "commodity" && s.state === "open" && s.sessionLabel === "Morning session") changes.push(istToEpoch(istDateOf(now), hm(17)));
  return { tradingDate: istDateOf(now), segments, nextChangeAt: changes.length ? Math.min(...changes) : null };
}
