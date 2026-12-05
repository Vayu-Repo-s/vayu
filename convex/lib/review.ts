// Day and week reviews: loads a period's executions (plus the history needed
// for cost basis) and notes, runs the FIFO ledger, and derives observations
// that point back to the entries behind them.

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { executionView, noteView } from "./executions";
import { istTimeOf, istWeekday } from "./ist";
import {
  computeLedger,
  describePnl,
  formatRupees,
  summarize,
  type Assumption,
  type Issue,
  type LedgerFill,
  type Match,
  type OpenPosition,
  type PnlSummary,
  type PositionOpen,
} from "./pnl";

export const PERIOD_EXECUTION_LIMIT = 2000;
export const HISTORY_LIMIT_PER_INSTRUMENT = 5000;
export const PERIOD_NOTE_LIMIT = 1000;
export const MAX_RANGE_DAYS = 62;
/** Live dashboards may show up to this many days at once (a quarter). */
export const MAX_DASHBOARD_RANGE_DAYS = 92;

// ---- Dates -------------------------------------------------------------------

export function addDays(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Monday to Sunday (IST trading dates) of the week containing `date`. */
export function weekOf(date: string) {
  const back = (istWeekday(date) + 6) % 7;
  const start = addDays(date, -back);
  return { fromDate: start, toDate: addDays(start, 6) };
}

/** Every date from `from` to `to`; callers validate the range (a safety cap stops at 92 days). */
export function daysBetween(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < MAX_DASHBOARD_RANGE_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---- Loading -------------------------------------------------------------------

export function toFill(e: Doc<"executions">): LedgerFill {
  return {
    id: e._id,
    symbol: e.symbol,
    symbolKey: e.symbolKey,
    exchange: e.exchange,
    segment: e.broker?.segment,
    side: e.side,
    quantity: e.quantity,
    price: e.price,
    tradingDate: e.tradingDate,
    executedAt: e.executedAt,
    creationTime: e._creationTime,
  };
}

export type PeriodData = {
  fromDate: string;
  toDate: string;
  executions: Doc<"executions">[];
  notes: Doc<"notes">[];
  /** Executions before the period, on the same instruments, used for cost basis. */
  history: Doc<"executions">[];
  truncated: { executions: boolean; history: string[]; notes: boolean };
  matches: Match[];
  issues: Issue[];
  assumptions: Assumption[];
  openPositions: OpenPosition[];
  /** Fills in the period that opened a position (new or reversed), in ledger order. */
  opens: PositionOpen[];
};

export async function loadPeriod(ctx: QueryCtx, journalId: Id<"journals">, fromDate: string, toDate: string): Promise<PeriodData> {
  const executions = await ctx.db
    .query("executions")
    .withIndex("by_journalId_and_status_and_tradingDate", (q) =>
      q.eq("journalId", journalId).eq("status", "active").gte("tradingDate", fromDate).lte("tradingDate", toDate),
    )
    .take(PERIOD_EXECUTION_LIMIT + 1);
  const execTruncated = executions.length > PERIOD_EXECUTION_LIMIT;
  if (execTruncated) executions.pop();

  const keys = [...new Set(executions.map((e) => e.symbolKey))];
  const history: Doc<"executions">[] = [];
  const historyTruncated: string[] = [];
  for (const key of keys) {
    const rows = await ctx.db
      .query("executions")
      .withIndex("by_journalId_and_status_and_symbolKey_and_tradingDate", (q) =>
        q.eq("journalId", journalId).eq("status", "active").eq("symbolKey", key).lt("tradingDate", fromDate),
      )
      .order("desc")
      .take(HISTORY_LIMIT_PER_INSTRUMENT + 1);
    if (rows.length > HISTORY_LIMIT_PER_INSTRUMENT) {
      rows.pop();
      historyTruncated.push(key);
    }
    history.push(...rows);
  }

  const notes = await ctx.db
    .query("notes")
    .withIndex("by_journalId_and_deleted_and_tradingDate", (q) =>
      q.eq("journalId", journalId).eq("deleted", false).gte("tradingDate", fromDate).lte("tradingDate", toDate),
    )
    .take(PERIOD_NOTE_LIMIT + 1);
  const notesTruncated = notes.length > PERIOD_NOTE_LIMIT;
  if (notesTruncated) notes.pop();

  const ledger = computeLedger([...history, ...executions].map(toFill));
  const inPeriod = (d: string) => d >= fromDate && d <= toDate;
  return {
    fromDate,
    toDate,
    executions,
    notes,
    history,
    truncated: { executions: execTruncated, history: historyTruncated, notes: notesTruncated },
    matches: ledger.matches.filter((m) => inPeriod(m.closeDate)),
    issues: ledger.issues.filter((i) => inPeriod(i.tradingDate)),
    assumptions: ledger.assumptions.filter((a) => inPeriod(a.tradingDate)),
    openPositions: ledger.openPositions,
    opens: ledger.opens.filter((o) => inPeriod(o.tradingDate)),
  };
}

// ---- Shaping -------------------------------------------------------------------

export const PNL_LABEL =
  "Realized P&L before charges (brokerage, STT, GST, stamp duty and exchange fees aren't recorded). FIFO matching, IST trading dates.";

/** A summary is partial when the history it relies on was cut off. */
export function withTruncation(s: PnlSummary, truncated: boolean): PnlSummary {
  if (!truncated || s.status !== "complete") return s;
  return { ...s, status: "partial" };
}

export function daySummaries(p: PeriodData) {
  const truncated = p.truncated.executions || p.truncated.history.length > 0;
  return daysBetween(p.fromDate, p.toDate).map((date) => {
    const execs = p.executions.filter((e) => e.tradingDate === date);
    const notes = p.notes.filter((n) => n.tradingDate === date);
    const realized = withTruncation(summarize(p.matches.filter((m) => m.closeDate === date)), truncated);
    return {
      date,
      weekday: istWeekday(date),
      executionCount: execs.length,
      symbols: [...new Set(execs.map((e) => e.symbol))],
      realized,
      realizedLabel: describePnl(realized),
      stayedOut: notes.some((n) => n.kind === "stayed_out"),
      noteCount: notes.length,
      issueCount: p.issues.filter((i) => i.tradingDate === date).length,
      hasActivity: execs.length > 0 || notes.length > 0,
    };
  });
}

function execRef(byId: Map<string, Doc<"executions">>, id: string | null) {
  if (!id) return null;
  const e = byId.get(id);
  if (!e) return { id, symbol: null, side: null, quantity: null, price: null, tradingDate: null, timeIst: null };
  return {
    id,
    symbol: e.symbol,
    side: e.side,
    quantity: e.quantity,
    price: e.price,
    tradingDate: e.tradingDate,
    timeIst: e.executedAt !== undefined ? istTimeOf(e.executedAt) : null,
  };
}

export type ObservationBasis = "observed" | "trader_said" | "data_gap";
export type Observation = {
  kind: string;
  basis: ObservationBasis;
  text: string;
  refs: string[];
};

/** Facts the reflection can build on. Each one points to the entries behind it. */
export function observations(p: PeriodData): { observations: Observation[]; questions: Observation[] } {
  const obs: Observation[] = [];
  const questions: Observation[] = [];
  const byId = new Map(p.executions.map((e) => [e._id as string, e]));
  const label = (e: Doc<"executions">) =>
    `${e.side === "buy" ? "bought" : "sold"} ${e.quantity} ${e.symbol} @ ₹${e.price}` +
    (e.executedAt !== undefined ? ` at ${istTimeOf(e.executedAt).slice(0, 5)}` : "") +
    ` on ${e.tradingDate}`;

  if (!p.executions.length && !p.notes.length) {
    obs.push({ kind: "empty_period", basis: "observed", text: "No trades, notes or decisions recorded in this period.", refs: [] });
    return { observations: obs, questions };
  }

  const tradeDays = [...new Set(p.executions.map((e) => e.tradingDate))].sort();
  if (p.executions.length) {
    obs.push({
      kind: "activity",
      basis: "observed",
      text: `${p.executions.length} executions on ${tradeDays.length} day(s): ${[...new Set(p.executions.map((e) => e.symbol))].join(", ")}.`,
      refs: tradeDays,
    });
  }

  for (const n of p.notes.filter((n) => n.kind === "stayed_out")) {
    obs.push({
      kind: "stayed_out",
      basis: "trader_said",
      text: `Stayed out on ${n.tradingDate}: "${n.text}"${n.feeling ? ` (felt: ${n.feeling})` : ""}.`,
      refs: [n._id, n.tradingDate],
    });
  }

  for (const n of p.notes.filter((n) => n.kind !== "stayed_out")) {
    obs.push({
      kind: n.kind,
      basis: "trader_said",
      text: `Note on ${n.tradingDate}: "${n.text}"${n.feeling ? ` (felt: ${n.feeling})` : ""}.`,
      refs: [n._id, ...n.executionIds.filter((id) => byId.has(id))],
    });
  }

  // Per closing execution: realized result.
  const perClose = new Map<string, number>();
  for (const m of p.matches) if (m.pnlPaise !== null) perClose.set(m.closeExecutionId, (perClose.get(m.closeExecutionId) ?? 0) + m.pnlPaise);
  const closes = [...perClose.entries()].sort((a, b) => a[1] - b[1]);
  if (closes.length) {
    const [worstId, worst] = closes[0];
    const [bestId, best] = closes.at(-1)!;
    const openIds = (id: string) => p.matches.filter((m) => m.closeExecutionId === id && m.openExecutionId).map((m) => m.openExecutionId!);
    if (worst < 0) {
      const e = byId.get(worstId)!;
      obs.push({ kind: "largest_loss", basis: "observed", text: `Largest losing exit: ${label(e)}, ${formatRupees(worst)} before charges.`, refs: [worstId, ...openIds(worstId)] });
    }
    if (best > 0) {
      const e = byId.get(bestId)!;
      obs.push({ kind: "largest_win", basis: "observed", text: `Largest winning exit: ${label(e)}, ${formatRupees(best)} before charges.`, refs: [bestId, ...openIds(bestId)] });
    }
  }

  // Re-entry on the same instrument later the same day, after a losing exit.
  for (const [closeId, pnl] of perClose) {
    if (pnl >= 0) continue;
    const c = byId.get(closeId);
    if (!c || c.executedAt === undefined) continue;
    const reentry = p.executions
      .filter((e) => e.symbolKey === c.symbolKey && e.tradingDate === c.tradingDate && e.executedAt !== undefined && e.executedAt > c.executedAt!)
      .sort((a, b) => a.executedAt! - b.executedAt!)[0];
    if (reentry) {
      obs.push({
        kind: "reentry_after_loss",
        basis: "observed",
        text: `After a losing exit (${label(c)}, ${formatRupees(pnl)}), ${label(reentry)} — a re-entry on the same instrument the same day.`,
        refs: [closeId, reentry._id],
      });
    }
  }

  for (const i of p.issues) obs.push({ kind: i.kind, basis: "data_gap", text: i.message, refs: [i.executionId] });
  for (const a of p.assumptions) obs.push({ kind: a.kind, basis: "data_gap", text: a.message, refs: [a.executionId] });

  // Intent unclear: trades with no trade note. Group fills of one order.
  const noted = new Set(p.notes.flatMap((n) => n.executionIds as string[]));
  const groups = new Map<string, Doc<"executions">[]>();
  for (const e of p.executions) {
    if (noted.has(e._id)) continue;
    const key = e.broker?.orderId ? `order:${e.broker.orderId}` : `exec:${e._id}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  // Only ask about orders none of whose fills are noted.
  for (const fills of [...groups.values()].slice(0, 5)) {
    const e = fills[0];
    const qty = fills.reduce((s, f) => s + f.quantity, 0);
    questions.push({
      kind: "reason_unclear",
      basis: "observed",
      text: `No reason recorded for: ${e.side === "buy" ? "bought" : "sold"} ${qty} ${e.symbol} on ${e.tradingDate}${fills.length > 1 ? ` (${fills.length} fills)` : ""}.`,
      refs: fills.map((f) => f._id),
    });
  }
  return { observations: obs, questions };
}

export function buildReview(p: PeriodData, kind: "day" | "week") {
  const truncatedAny = p.truncated.executions || p.truncated.history.length > 0;
  const realized = withTruncation(summarize(p.matches), truncatedAny);
  const byId = new Map([...p.history, ...p.executions].map((e) => [e._id as string, e]));

  const instruments = [...new Set(p.matches.map((m) => m.instrumentKey))].map((key) => {
    const ms = p.matches.filter((m) => m.instrumentKey === key);
    const s = summarize(ms);
    return { instrumentKey: key, symbol: ms.at(-1)!.symbol, realized: s, realizedLabel: describePnl(s) };
  });
  const tradedKeys = new Set(p.executions.map((e) => e.symbolKey));
  const { observations: obs, questions } = observations(p);

  return {
    kind,
    fromDate: p.fromDate,
    toDate: p.toDate,
    pnlLabel: PNL_LABEL,
    charges: "not_recorded" as const,
    realized,
    realizedLabel: describePnl(realized),
    days: daySummaries(p),
    byInstrument: instruments,
    matches: p.matches.map((m) => ({
      ...m,
      open: execRef(byId, m.openExecutionId),
      close: execRef(byId, m.closeExecutionId),
      /** The opening fill is from before this period. */
      openedBeforePeriod: m.openDate !== null && m.openDate < p.fromDate,
    })),
    issues: p.issues,
    assumptions: p.assumptions,
    /** Positions still open at the end of the period, on instruments traded in it. */
    openPositions: p.openPositions.filter((o) => tradedKeys.has(o.instrumentKey)),
    executions: p.executions
      .slice()
      .sort((a, b) => (a.tradingDate < b.tradingDate ? -1 : a.tradingDate > b.tradingDate ? 1 : (a.executedAt ?? Infinity) - (b.executedAt ?? Infinity)))
      .map(executionView),
    notes: p.notes.map(noteView),
    stayedOut: p.notes.filter((n) => n.kind === "stayed_out").map((n) => ({ date: n.tradingDate, noteId: n._id as Id<"notes">, reason: n.text, feeling: n.feeling ?? null })),
    observations: obs,
    questions,
    truncated: p.truncated,
  };
}
export type Review = ReturnType<typeof buildReview>;
