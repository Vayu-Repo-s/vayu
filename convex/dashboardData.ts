// Read-only data behind live dashboards. Dashboards call these through their data tools every time they
// open (lib/dashboards.ts), always for the signed-in trader: `journalId` comes from the Clerk identity in the
// calling action, never from the dashboard or the model. Amounts are rupees (2 decimals), before charges;
// unknown P&L is null, never 0.

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { DEFAULT_TRADE_LIMIT, habitForPeriod, limitWord, type DayStatus, type HabitPeriod } from "./lib/habits";
import { istTimeOf, parseTradingDate, weekdayName } from "./lib/ist";
import { rulesForPeriod } from "./lib/rules";
import { todayIst } from "./lib/journal";
import { compareFills, computeLedger, describePnl, formatRupees, summarize, type PnlSummary } from "./lib/pnl";
import {
  addDays,
  buildReview,
  daySummaries,
  daysBetween,
  HISTORY_LIMIT_PER_INSTRUMENT,
  loadPeriod,
  PERIOD_NOTE_LIMIT,
  MAX_DASHBOARD_RANGE_DAYS,
  toFill,
  weekOf,
  withTruncation,
  type PeriodData,
} from "./lib/review";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const rupees = (paise: number | null) => (paise === null ? null : Math.round(paise) / 100);

/** A loose date argument: "", null or junk means today (IST). */
function dateOr(today: string, input?: string | null) {
  return (input && parseTradingDate(input)) || today;
}

function pnlFields(s: PnlSummary) {
  return {
    realizedRupees: rupees(s.realizedPaise),
    pnlStatus: s.status,
    pnlLabel: describePnl(s),
    unknownQuantity: s.unknownQuantity,
  };
}

export const weeklyPnl = internalQuery({
  args: { journalId: v.id("journals"), date: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { journalId, date }) => {
    const today = todayIst();
    const { fromDate, toDate } = weekOf(dateOr(today, date));
    const r = buildReview(await loadPeriod(ctx, journalId, fromDate, toDate), "week");
    return {
      weekStart: fromDate,
      weekEnd: toDate,
      today,
      ...pnlFields(r.realized),
      chargesIncluded: false,
      days: r.days.map((d) => ({
        date: d.date,
        weekday: WEEKDAYS[d.weekday],
        ...pnlFields(d.realized),
        executions: d.executionCount,
        stayedOut: d.stayedOut,
        isToday: d.date === today,
      })),
      byInstrument: r.byInstrument.map((i) => ({ symbol: i.symbol, ...pnlFields(i.realized) })),
      unknownPnl: r.issues.map((i) => ({ symbol: i.symbol, date: i.tradingDate, quantity: i.quantity, reason: i.message })),
      assumptions: r.assumptions.map((a) => ({ symbol: a.symbol, date: a.tradingDate, note: a.message })),
    };
  },
});

function statusLabel(status: DayStatus, limit: number) {
  const w = limitWord(limit);
  return {
    under_limit: "Under the limit",
    at_limit_in_progress: `At ${w} — day in progress`,
    stopped_at_limit: `Stopped at ${w}`,
    exceeded: `Went past ${w}`,
  }[status];
}

function tradeLimitFields(hp: HabitPeriod | null) {
  if (!hp) {
    return {
      tracking: false,
      currentLimit: null,
      shortResult: "No trade limit tracked for this period",
      limitChangeNote: null,
      resultLabel: "No trade limit tracked for this period.",
      limit: DEFAULT_TRADE_LIMIT,
      stoppedAtLimitDays: 0,
      reachedLimitDays: 0,
      inProgressAtLimitDays: 0,
      days: [],
      countedTrades: [],
    };
  }
  return {
    tracking: true,
    trackedFrom: hp.trackedFrom,
    trackedTo: hp.trackedTo,
    /** Card headline: the latest limit covering the period. */
    currentLimit: hp.habit.limit,
    shortResult: hp.summary.shortLabel,
    limitChangeNote: hp.summary.limitChangeNote,
    resultLabel: hp.summary.label,
    limit: hp.habit.limit,
    stoppedAtLimitDays: hp.summary.stoppedAtLimitDays,
    reachedLimitDays: hp.summary.reachedLimitDays,
    inProgressAtLimitDays: hp.summary.inProgressAtLimitDays,
    days: hp.days.map((d) => ({
      date: d.date,
      weekday: WEEKDAYS[new Date(`${d.date}T00:00:00Z`).getUTCDay()],
      trades: d.count,
      limit: d.limit,
      status: d.status,
      statusLabel: statusLabel(d.status, d.limit),
      inProgress: d.inProgress,
      mayBeIncomplete: d.mayBeIncomplete,
      incompleteReason: d.incompleteReasons.join(" ") || null,
    })),
    countedTrades: hp.days.flatMap((d) =>
      d.counted.map((c) => ({
        date: d.date,
        number: c.ordinal,
        symbol: c.symbol,
        side: c.side,
        quantity: c.quantity,
        price: c.price,
        time: c.timeIst ? c.timeIst.slice(0, 5) : null,
        overLimit: c.overLimit,
        reversal: c.reversal,
      })),
    ),
  };
}

const habitFor = (ctx: QueryCtx, journalId: Id<"journals">, p: PeriodData, today: string) => habitForPeriod(ctx, journalId, p, today);

export const tradeLimitWeek = internalQuery({
  args: { journalId: v.id("journals"), date: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { journalId, date }) => {
    const today = todayIst();
    const { fromDate, toDate } = weekOf(dateOr(today, date));
    const p = await loadPeriod(ctx, journalId, fromDate, toDate);
    const fields = tradeLimitFields(await habitFor(ctx, journalId, p, today));
    return fields.tracking
      ? { weekStart: fromDate, weekEnd: toDate, ...fields }
      : { weekStart: fromDate, weekEnd: toDate, ...fields, shortResult: "No trade limit tracked for this week", resultLabel: "No trade limit tracked for this week." };
  },
});

export const pnlCalendar = internalQuery({
  args: { journalId: v.id("journals"), month: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { journalId, month }) => {
    const today = todayIst();
    const m = month && /^\d{4}-\d{2}$/.test(month) ? month : today.slice(0, 7);
    const fromDate = `${m}-01`;
    const toDate = addDays(`${addDays(fromDate, 32).slice(0, 7)}-01`, -1);
    const p = await loadPeriod(ctx, journalId, fromDate, toDate);
    const total = summarize(p.matches);
    return {
      month: m,
      today,
      ...pnlFields(total),
      days: daySummaries(p).map((d) => ({
        date: d.date,
        weekday: WEEKDAYS[d.weekday],
        ...pnlFields(d.realized),
        executions: d.executionCount,
        stayedOut: d.stayedOut,
      })),
    };
  },
});

// ---- Any period (week, month, last N days, custom range) -----------------------------

/** Dashboard filters send a period: a preset, a month, or a custom range. */
export const vRangeArgs = {
  journalId: v.id("journals"),
  period: v.optional(v.union(v.string(), v.null())),
  fromDate: v.optional(v.union(v.string(), v.null())),
  toDate: v.optional(v.union(v.string(), v.null())),
};

export type ResolvedRange = { fromDate: string; toDate: string; period: string; clamped: boolean; rangeNote: string | null };

/**
 * Turn a dashboard's period filter into IST dates. Accepts fromDate/toDate, or `period`:
 * "this_week" (default, also "" / "week"), "last_week", "this_month" ("month", "mtd"), "last_month",
 * "<N>d" (the last N days up to today), "ytd", "<N>m", "YYYY-MM", "YYYY-MM-DD" (its week) or
 * "YYYY-MM-DD..YYYY-MM-DD". Longer than 92 days keeps the latest 92 and says so in rangeNote.
 */
export function resolveRange(today: string, args: { period?: string | null; fromDate?: string | null; toDate?: string | null }): ResolvedRange {
  const d = (x?: string | null) => (x && parseTradingDate(x.trim())) || null;
  const monthOf = (m: string) => {
    const from = `${m}-01`;
    return { fromDate: from, toDate: addDays(`${addDays(from, 32).slice(0, 7)}-01`, -1) };
  };
  const raw = (args.period ?? "").trim().toLowerCase();
  const word = raw.replace(/[\s-]+/g, "_");
  let r: { fromDate: string; toDate: string };
  let period = word || "this_week";
  const from = d(args.fromDate);
  const to = d(args.toDate);
  let m: RegExpExecArray | null;
  if (from || to) {
    r = { fromDate: from ?? to!, toDate: to ?? from! };
    period = "custom";
  } else if ((m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(raw)) && d(m[1]) && d(m[2])) {
    r = { fromDate: d(m[1])!, toDate: d(m[2])! };
    period = "custom";
  } else if (/^\d{4}-\d{2}$/.test(raw)) r = monthOf(raw);
  else if (d(raw)) r = weekOf(d(raw)!);
  else if (word === "last_week" || word === "previous_week") r = weekOf(addDays(today, -7));
  else if (["this_month", "month", "mtd", "current_month"].includes(word)) r = { fromDate: `${today.slice(0, 7)}-01`, toDate: monthOf(today.slice(0, 7)).toDate };
  else if (word === "last_month" || word === "previous_month") r = monthOf(addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7));
  else if ((m = /^(\d{1,3})d$/.exec(raw))) r = { fromDate: addDays(today, -(Math.max(1, Number(m[1])) - 1)), toDate: today };
  else if ((m = /^(\d{1,2})m$/.exec(raw))) r = { fromDate: addDays(today, -Math.round(Math.max(1, Number(m[1])) * 30.44) + 1), toDate: today };
  else if (raw === "ytd") r = { fromDate: `${today.slice(0, 4)}-01-01`, toDate: today };
  else {
    r = weekOf(today);
    period = "this_week";
  }
  if (r.fromDate > r.toDate) r = { fromDate: r.toDate, toDate: r.fromDate };
  const earliest = addDays(r.toDate, -(MAX_DASHBOARD_RANGE_DAYS - 1));
  const clamped = r.fromDate < earliest;
  return {
    fromDate: clamped ? earliest : r.fromDate,
    toDate: r.toDate,
    period,
    clamped,
    rangeNote: clamped ? `Showing the latest ${MAX_DASHBOARD_RANGE_DAYS} days (${earliest} to ${r.toDate}); dashboards show at most ${MAX_DASHBOARD_RANGE_DAYS} days at a time.` : null,
  };
}

function rangeFields(r: ResolvedRange, today: string) {
  return { fromDate: r.fromDate, toDate: r.toDate, period: r.period, today, clamped: r.clamped, rangeNote: r.rangeNote };
}

/** Realized P&L for any period: total, per day, per instrument, with the trades whose P&L is unknown. */
export const pnlRange = internalQuery({
  args: vRangeArgs,
  handler: async (ctx, { journalId, ...args }) => {
    const today = todayIst();
    const r = resolveRange(today, args);
    const review = buildReview(await loadPeriod(ctx, journalId, r.fromDate, r.toDate), "week");
    return {
      ...rangeFields(r, today),
      ...pnlFields(review.realized),
      winningCloses: review.realized.winningCloses,
      losingCloses: review.realized.losingCloses,
      chargesIncluded: false,
      days: review.days.map((d) => ({
        date: d.date,
        weekday: WEEKDAYS[d.weekday],
        ...pnlFields(d.realized),
        executions: d.executionCount,
        stayedOut: d.stayedOut,
        isToday: d.date === today,
      })),
      byInstrument: review.byInstrument.map((i) => ({ symbol: i.symbol, ...pnlFields(i.realized) })),
      unknownPnl: review.issues.map((i) => ({ symbol: i.symbol, date: i.tradingDate, quantity: i.quantity, reason: i.message })),
      assumptions: review.assumptions.map((a) => ({ symbol: a.symbol, date: a.tradingDate, note: a.message })),
    };
  },
});

/** The daily trade limit for any period (no habit: tracking false, days empty). */
export const tradeLimitRange = internalQuery({
  args: vRangeArgs,
  handler: async (ctx, { journalId, ...args }) => {
    const today = todayIst();
    const r = resolveRange(today, args);
    const p = await loadPeriod(ctx, journalId, r.fromDate, r.toDate);
    return { ...rangeFields(r, today), ...tradeLimitFields(await habitFor(ctx, journalId, p, today)) };
  },
});

/**
 * Every rule (the daily trade limit and the trader's own rules, §7.19) that tracked a day of the period: each day
 * kept, broken, can't-check, in progress or no trades it applies to, with the trades that broke it.
 */
export const rulesRange = internalQuery({
  args: vRangeArgs,
  handler: async (ctx, { journalId, ...args }) => {
    const today = todayIst();
    const r = resolveRange(today, args);
    const p = await loadPeriod(ctx, journalId, r.fromDate, r.toDate);
    const rules = await rulesForPeriod(ctx, journalId, p, today);
    return {
      ...rangeFields(r, today),
      tracking: rules.length > 0,
      rules: rules.map((x) => ({
        title: x.rule.title,
        rule: x.rule.sentence,
        kind: x.rule.kind,
        status: x.rule.status,
        result: x.tradeLimitLabel ?? x.summary.label,
        keptDays: x.summary.keptDays,
        appliedDays: x.summary.appliedDays,
        brokenDays: x.summary.brokenDays,
        cantCheckDays: x.summary.unknownDays,
        days: x.days
          .filter((d) => d.status !== "no_trades")
          .map((d) => ({
            date: d.date,
            weekday: weekdayName(d.date),
            status: d.status,
            statusLabel: d.statusLabel,
            broken: d.broken.map((b) => ({ symbol: b.symbol, side: b.side, quantity: b.quantity, price: b.price, time: b.timeIst, why: b.why })),
            cantCheckReason: d.unknownReasons[0] ?? null,
          })),
      })),
    };
  },
});

type ActivityCounts = {
  tradesOpened: number;
  reversals: number;
  fills: number;
  orders: number;
  closes: number;
  winningCloses: number;
  losingCloses: number;
  notes: number;
  unclearReasons: number;
};

/**
 * Trading activity for any period, with or without a trade limit. tradesOpened uses the trade-limit counting
 * rule (position_open_v1): a fill that opens a position, from flat or by reversing; adds, exits and the other
 * fills of the same order don't count.
 */
export const activity = internalQuery({
  args: vRangeArgs,
  handler: async (ctx, { journalId, ...args }) => {
    const today = todayIst();
    const r = resolveRange(today, args);
    const p = await loadPeriod(ctx, journalId, r.fromDate, r.toDate);
    const truncated = p.truncated.executions || p.truncated.history.length > 0;
    const noted = new Set(p.notes.flatMap((n) => n.executionIds as string[]));
    const noBasis = p.issues.filter((i) => i.kind === "missing_cost_basis");
    // Each day's trade limit (null when none covered it), so a chart can put the limit beside tradesOpened from
    // this one array, aligned by date. get_trade_limit.days lists only the tracked days.
    const hp = await habitFor(ctx, journalId, p, today);
    const limitOn = new Map((hp?.days ?? []).map((d) => [d.date, d.limit]));
    const orderKey = (e: PeriodData["executions"][number]) => (e.broker?.orderId ? `order:${e.broker.orderId}` : `exec:${e._id}`);

    const counts = (execs: PeriodData["executions"], opens: PeriodData["opens"], matches: PeriodData["matches"], notes: number): ActivityCounts & { realized: PnlSummary } => {
      const orders = new Map<string, boolean>();
      for (const e of execs) orders.set(orderKey(e), (orders.get(orderKey(e)) ?? false) || noted.has(e._id));
      const realized = withTruncation(summarize(matches), truncated);
      return {
        tradesOpened: opens.length,
        reversals: opens.filter((o) => o.reversal).length,
        fills: execs.length,
        orders: orders.size,
        closes: new Set(matches.map((m) => m.closeExecutionId)).size,
        winningCloses: realized.winningCloses,
        losingCloses: realized.losingCloses,
        notes,
        unclearReasons: [...orders.values()].filter((hasNote) => !hasNote).length,
        realized,
      };
    };
    const shape = ({ realized, ...c }: ActivityCounts & { realized: PnlSummary }) => ({ ...c, ...pnlFields(realized) });

    const days = daysBetween(r.fromDate, r.toDate).map((date) => {
      const execs = p.executions.filter((e) => e.tradingDate === date);
      const notes = p.notes.filter((n) => n.tradingDate === date);
      const dayNoBasis = noBasis.filter((i) => i.tradingDate === date);
      const reasons = [
        ...(dayNoBasis.length
          ? [
              `A sell has no earlier buy on record (${dayNoBasis
                .map((i) => {
                  const e = execs.find((x) => x._id === i.executionId);
                  return `${i.symbol} sell ${i.quantity}${e?.executedAt !== undefined ? ` at ${istTimeOf(e.executedAt).slice(0, 5)}` : ""}`;
                })
                .join(", ")}); it was treated as closing earlier holdings, so it isn't counted as a trade opened.`,
            ]
          : []),
        ...(truncated ? ["History was too long to read in full."] : []),
      ];
      return {
        date,
        weekday: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()],
        isToday: date === today,
        ...shape(counts(execs, p.opens.filter((o) => o.tradingDate === date), p.matches.filter((m) => m.closeDate === date), notes.length)),
        stayedOut: notes.some((n) => n.kind === "stayed_out"),
        limit: limitOn.get(date) ?? null,
        mayBeIncomplete: reasons.length > 0,
        incompleteReason: reasons.join(" ") || null,
      };
    });

    const symbolKeys = [...new Set(p.executions.map((e) => e.symbolKey))];
    const bySymbol = symbolKeys
      .map((key) => {
        const execs = p.executions.filter((e) => e.symbolKey === key);
        const ids = new Set(execs.map((e) => e._id as string));
        const opens = p.opens.filter((o) => ids.has(o.executionId));
        const matches = p.matches.filter((m) => ids.has(m.closeExecutionId));
        const notes = p.notes.filter((n) => n.executionIds.some((id) => ids.has(id))).length;
        return { symbol: execs[0].symbol, ...shape(counts(execs, opens, matches, notes)) };
      })
      .sort((a, b) => b.tradesOpened - a.tradesOpened || b.fills - a.fills || a.symbol.localeCompare(b.symbol));

    const total = shape(counts(p.executions, p.opens, p.matches, p.notes.length));
    return {
      ...rangeFields(r, today),
      countingRule: "position_open_v1",
      countingRuleText: "A trade is a fill that opens a position (from flat, or by reversing). Adds, exits and the other fills of the same order don't count.",
      totals: {
        ...total,
        tradingDays: days.filter((d) => d.fills > 0).length,
        stayedOutDays: days.filter((d) => d.stayedOut).length,
        daysMayBeIncomplete: days.filter((d) => d.mayBeIncomplete).length,
      },
      days,
      bySymbol,
      truncated,
    };
  },
});

// ---- Recent trades ------------------------------------------------------------------

export const RECENT_TRADES_DEFAULT = 10;
export const RECENT_TRADES_MAX = 50;

/** Badge tones for resultLabel. */
export const RESULT_TONES = { Win: "good", Loss: "bad", Breakeven: "neutral", Open: "neutral", "Partly closed": "warning", "Unknown P&L": "warning" } as const;

export type TradeStatus = "closed" | "open" | "partial" | "unknown";

/**
 * The latest trades in a period, newest entry first. A trade is one position opened (the position_open_v1
 * counting rule, so the rows match get_activity tradesOpened): from flat, or by reversing. Attribution
 * (decided with the user 2026-11-28): a trade belongs to the period of its entry date, and its P&L is the
 * whole position's realized P&L to date (FIFO, before charges), including exits after the period ends. So
 * the rows don't always add up to get_pnl, which counts P&L by exit date. A reversal closes the old position
 * (its P&L stays on that row) and opens a new row on the same fill. Adds join the open position.
 */
export const recentTrades = internalQuery({
  args: { ...vRangeArgs, limit: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, { journalId, limit, ...args }) => {
    const today = todayIst();
    const r = resolveRange(today, args);
    const n = Math.floor(limit ?? RECENT_TRADES_DEFAULT);
    const max = Number.isFinite(n) ? Math.min(RECENT_TRADES_MAX, Math.max(1, n)) : RECENT_TRADES_DEFAULT;
    const p = await loadPeriod(ctx, journalId, r.fromDate, r.toDate);
    let incomplete = p.truncated.executions || p.truncated.history.length > 0;

    // Exits after the period still count toward a trade entered in it: read those instruments' later fills.
    const keys = [...new Set(p.opens.map((o) => o.instrumentKey))];
    const later: typeof p.executions = [];
    if (r.toDate < today) {
      for (const key of keys) {
        const rows = await ctx.db
          .query("executions")
          .withIndex("by_journalId_and_status_and_symbolKey_and_tradingDate", (q) =>
            q.eq("journalId", journalId).eq("status", "active").eq("symbolKey", key).gt("tradingDate", r.toDate),
          )
          .take(HISTORY_LIMIT_PER_INSTRUMENT + 1);
        if (rows.length > HISTORY_LIMIT_PER_INSTRUMENT) {
          rows.pop();
          incomplete = true;
        }
        later.push(...rows);
      }
    }
    const all = [...p.history, ...p.executions, ...later];
    const byId = new Map(all.map((e) => [e._id as string, e]));
    // Rerun the ledger over everything read (p.matches stop at toDate).
    const ledger = computeLedger(all.map(toFill));

    // Notes on any fill of the position (entry, adds or exits), up to today.
    const notes = [...p.notes];
    if (r.toDate < today && keys.length) {
      const more = await ctx.db
        .query("notes")
        .withIndex("by_journalId_and_deleted_and_tradingDate", (q) => q.eq("journalId", journalId).eq("deleted", false).gt("tradingDate", r.toDate))
        .take(PERIOD_NOTE_LIMIT + 1);
      if (more.length > PERIOD_NOTE_LIMIT) more.pop();
      notes.push(...more);
    }
    const noted = new Set(notes.flatMap((n) => n.executionIds as string[]));

    const opens = [...p.opens].sort((a, b) => compareFills(toFill(byId.get(b.executionId)!), toFill(byId.get(a.executionId)!)));
    const trades = opens.slice(0, max).map((o) => {
      const e = byId.get(o.executionId)!;
      const ms = ledger.matches.filter((m) => m.positionId === o.executionId);
      const still = ledger.openPositions.find((x) => x.positionId === o.executionId);
      const closedQuantity = ms.reduce((s, m) => s + m.quantity, 0);
      const openQuantity = still?.quantity ?? 0;
      const summary = summarize(ms);
      const status: TradeStatus =
        closedQuantity === 0 ? "open" : summary.unknownQuantity > 0 ? "unknown" : openQuantity > 0 ? "partial" : "closed";
      const paise = status === "open" || status === "unknown" ? null : summary.realizedPaise;
      const fills = new Set<string>([o.executionId, ...ms.flatMap((m) => [m.openExecutionId!, m.closeExecutionId]), ...(still?.lots.map((l) => l.executionId) ?? [])]);
      const exitDate = status === "closed" ? ms.reduce((d, m) => (m.closeDate > d ? m.closeDate : d), "") : null;
      return {
        executionId: o.executionId as Id<"executions">,
        symbol: o.symbol,
        exchange: e.exchange ?? null,
        side: o.direction,
        entryDate: o.tradingDate,
        entryTime: e.executedAt !== undefined ? istTimeOf(e.executedAt).slice(0, 5) : null,
        quantity: closedQuantity + openQuantity,
        openQuantity,
        realizedRupees: rupees(paise),
        status,
        statusLabel: { closed: "Closed", open: "Open", partial: "Partly closed", unknown: "Unknown P&L" }[status],
        /** The badge text: Win/Loss/Breakeven when closed, else the status label (see RESULT_TONES). */
        resultLabel: status === "closed" ? (paise! > 0 ? "Win" : paise! < 0 ? "Loss" : "Breakeven") : { open: "Open", partial: "Partly closed", unknown: "Unknown P&L" }[status],
        pnlLabel:
          status === "open"
            ? "Open · no P&L yet"
            : status === "unknown"
              ? "P&L unknown (contract size not on record)"
              : status === "partial"
                ? `${formatRupees(paise!)} before charges (partly closed)`
                : `${formatRupees(paise!)} before charges`,
        exitDate,
        reversal: o.reversal,
        assumedOpeningShort: o.assumedOpeningShort,
        hasNote: [...fills].some((id) => noted.has(id)),
      };
    });
    return {
      ...rangeFields(r, today),
      totalTrades: opens.length,
      trades,
      truncated: opens.length > max,
      mayBeIncomplete: incomplete,
      chargesIncluded: false,
    };
  },
});
