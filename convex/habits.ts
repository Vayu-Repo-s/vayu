// Public API for Feature 3, the daily trade limit (3 by default, 1–20). Setting it up is a two-step, trader-confirmed flow
// (propose, then confirm); counts are computed live from the journal, so corrections, deletions and
// reimports update them right away. All functions are scoped to the signed-in trader.

import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { badRequest } from "./lib/auth";
import { scope } from "./lib/journals";
import {
  activateTradeLimit,
  activeHabit,
  habitForPeriod,
  habitView,
  pendingProposal,
  proposeTradeLimit as propose,
  stopTradeLimit as stop,
  cancelTradeLimitProposal as cancelProposal,
  RULE_TEXT,
} from "./lib/habits";
import { parseTradingDate } from "./lib/ist";
import { addDays, loadPeriod, MAX_RANGE_DAYS, weekOf } from "./lib/review";

/** The active habit and any proposal waiting for confirmation. */
export const getTradeLimit = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const active = await activeHabit(ctx, journalId);
    const proposal = await pendingProposal(ctx, journalId);
    return { active: active ? habitView(active) : null, proposal: proposal ? habitView(proposal) : null, ruleText: RULE_TEXT };
  },
});

/** Propose the limit (step 1 of 2). Nothing is tracked until confirmTradeLimit. */
export const proposeTradeLimit = mutation({
  args: { journalId: v.id("journals"), startDate: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => propose(ctx, await scope(ctx, args.journalId), "manual", args),
});

/** Confirm a proposal (step 2 of 2), e.g. from a "Start tracking" button. Safe to retry. */
export const confirmTradeLimit = mutation({
  args: { journalId: v.id("journals"), habitId: v.id("habits") },
  handler: async (ctx, args) => activateTradeLimit(ctx, await scope(ctx, args.journalId), args.habitId),
});

/** Cancel an open proposal (e.g. a pending change of the number); the active limit keeps running. Safe to retry. */
export const cancelTradeLimitProposal = mutation({
  args: { journalId: v.id("journals"), habitId: v.optional(v.id("habits")) },
  handler: async (ctx, args) => cancelProposal(ctx, await scope(ctx, args.journalId), args),
});

export const stopTradeLimit = mutation({
  args: { journalId: v.id("journals"), endDate: v.optional(v.string()) },
  handler: async (ctx, args) => stop(ctx, await scope(ctx, args.journalId), args),
});

function checkDate(d: string) {
  const parsed = parseTradingDate(d);
  if (!parsed) badRequest(`"${d}" is not a date (use YYYY-MM-DD).`);
  return parsed;
}

/** Daily trade counts for a date range (at most 62 days), with the executions that counted. null when no habit covers it. */
export const getTradeLimitDays = query({
  args: { journalId: v.id("journals"), fromDate: v.string(), toDate: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const [from, to] = [checkDate(args.fromDate), checkDate(args.toDate)];
    if (from > to) badRequest("fromDate is after toDate.");
    if (addDays(from, MAX_RANGE_DAYS - 1) < to) badRequest(`At most ${MAX_RANGE_DAYS} days at a time.`);
    return await habitForPeriod(ctx, journalId, await loadPeriod(ctx, journalId, from, to));
  },
});

/** The Monday–Sunday week containing `date`: "stopped at the limit on X of Y days you reached it", with day links. */
export const getTradeLimitWeek = query({
  args: { journalId: v.id("journals"), date: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const { fromDate, toDate } = weekOf(checkDate(args.date));
    return await habitForPeriod(ctx, journalId, await loadPeriod(ctx, journalId, fromDate, toDate));
  },
});
