// Public review API: the P&L calendar, day and week reviews, and saved
// reflections. All reads are reactive and scoped to the signed-in trader, so
// corrections, deletions and reimports show up in the review right away.

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { habitForPeriod, habitObservation } from "./lib/habits";
import { badRequest } from "./lib/auth";
import { requireJournal, scope } from "./lib/journals";
import { profileOf, reflectionPrompt } from "./lib/profiles";
import { parseTradingDate } from "./lib/ist";
import { describePnl, summarize } from "./lib/pnl";
import { latestReflection, periodFor, reflectionView } from "./lib/reflections";
import { addDays, buildReview, daySummaries, loadPeriod, MAX_RANGE_DAYS, PNL_LABEL, type PeriodData, type Review } from "./lib/review";
import { loadWeekReview } from "./lib/weekReview";
import { vPeriodKind } from "./schema";

/** The trader's reflection question (from their onboarding focus; the general one when unset). */
async function promptFor(ctx: QueryCtx, journalId: Id<"journals">) {
  const j = await requireJournal(ctx, journalId);
  return reflectionPrompt((await profileOf(ctx, j.ownerId))?.focus);
}

/** Adds the daily trade limit result (Feature 3) and its observation. P&L is untouched. */
async function withTradeLimit(ctx: QueryCtx, journalId: Id<"journals">, p: PeriodData, r: Review) {
  const tradeLimit = await habitForPeriod(ctx, journalId, p);
  const obs = tradeLimit ? habitObservation(tradeLimit) : null;
  return { ...r, observations: obs ? [...r.observations, obs] : r.observations, tradeLimit };
}

function checkDate(d: string) {
  const parsed = parseTradingDate(d);
  if (!parsed) badRequest(`"${d}" is not a date (use YYYY-MM-DD).`);
  return parsed;
}

/**
 * P&L calendar: one row per IST date in [fromDate, toDate] (at most 62 days), with realized P&L before
 * charges attributed to the date of the closing fill.
 */
export const getCalendar = query({
  args: { journalId: v.id("journals"), fromDate: v.string(), toDate: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const [from, to] = [checkDate(args.fromDate), checkDate(args.toDate)];
    if (from > to) badRequest("fromDate is after toDate.");
    if (addDays(from, MAX_RANGE_DAYS - 1) < to) badRequest(`At most ${MAX_RANGE_DAYS} days at a time.`);
    const p = await loadPeriod(ctx, journalId, from, to);
    const total = summarize(p.matches);
    return {
      fromDate: from,
      toDate: to,
      pnlLabel: PNL_LABEL,
      total,
      totalLabel: describePnl(total),
      days: daySummaries(p),
    };
  },
});

/** Review of one IST trading day: P&L, matched lots, missing data, notes, observations, latest reflection. */
export const getDayReview = query({
  args: { journalId: v.id("journals"), date: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const { fromDate, toDate } = periodFor("day", args.date);
    const p = await loadPeriod(ctx, journalId, fromDate, toDate);
    const saved = await latestReflection(ctx, journalId, "day", fromDate);
    return {
      ...(await withTradeLimit(ctx, journalId, p, buildReview(p, "day"))),
      reflection: saved ? await reflectionView(ctx, journalId, saved) : null,
      reflectionPrompt: await promptFor(ctx, journalId),
    };
  },
});

/** Review of the Monday–Sunday week containing `date`. Its day rows add up to the week totals. */
export const getWeekReview = query({
  args: { journalId: v.id("journals"), date: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const { fromDate, toDate } = periodFor("week", args.date);
    const p = await loadPeriod(ctx, journalId, fromDate, toDate);
    const saved = await latestReflection(ctx, journalId, "week", fromDate);
    return {
      ...(await withTradeLimit(ctx, journalId, p, buildReview(p, "week"))),
      reflection: saved ? await reflectionView(ctx, journalId, saved) : null,
      reflectionPrompt: await promptFor(ctx, journalId),
    };
  },
});

/** The latest reflection for a day or week, with each reference resolved (or null). */
export const getReflection = query({
  args: { journalId: v.id("journals"), kind: vPeriodKind, date: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const { fromDate } = periodFor(args.kind, args.date);
    const saved = await latestReflection(ctx, journalId, args.kind, fromDate);
    return saved ? await reflectionView(ctx, journalId, saved) : null;
  },
});

/**
 * The weekly review session's data (feature 5): rule result first, what worked by time of day / weekday /
 * instrument, patterns that repeat from the 4 earlier weeks, trades to ask "why" about, saved answers and the
 * agreed focus. `date` is any day of the week; omitted, the week just ending on Saturday/Sunday, otherwise last week.
 */
export const getWeekSession = query({
  args: { journalId: v.id("journals"), date: v.optional(v.string()) },
  handler: async (ctx, args) => loadWeekReview(ctx, await scope(ctx, args.journalId), args.date),
});
