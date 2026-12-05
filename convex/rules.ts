// Public API for Feature 7, rules the trader writes themselves (backend.md §7.19). The agent proposes a rule on an
// approval card (proposals.approve / decline settle it); these reads show every rule, the daily trade limit
// included, with each IST day kept, broken or can't-check. Results are computed live from the journal, so
// corrections, deletions and reimports update them right away. All functions are scoped to the signed-in trader.

import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { badRequest } from "./lib/auth";
import { parseTradingDate } from "./lib/ist";
import { scope } from "./lib/journals";
import { addDays, loadPeriod, MAX_RANGE_DAYS, weekOf } from "./lib/review";
import { MAX_ACTIVE_RULES, rulesForPeriod, rulesWithStatus, ruleView, stopRule } from "./lib/rules";

function checkDate(d: string) {
  const parsed = parseTradingDate(d);
  if (!parsed) badRequest(`"${d}" is not a date (use YYYY-MM-DD).`);
  return parsed;
}

/** Active rules (oldest first) and proposals waiting for approval. `count` of `maxActive` (5) slots used. */
export const list = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const active = await rulesWithStatus(ctx, journalId, "active");
    const proposed = await rulesWithStatus(ctx, journalId, "proposed");
    return { active: active.map(ruleView), proposed: proposed.map(ruleView), count: active.length, maxActive: MAX_ACTIVE_RULES };
  },
});

/** Every rule that tracked a day of the Monday–Sunday week containing `date`: "kept on X of Y days it applied". */
export const week = query({
  args: { journalId: v.id("journals"), date: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const { fromDate, toDate } = weekOf(checkDate(args.date));
    return { fromDate, toDate, rules: await rulesForPeriod(ctx, journalId, await loadPeriod(ctx, journalId, fromDate, toDate)) };
  },
});

/** The same for any range of at most 62 days. */
export const days = query({
  args: { journalId: v.id("journals"), fromDate: v.string(), toDate: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const [from, to] = [checkDate(args.fromDate), checkDate(args.toDate)];
    if (from > to) badRequest("fromDate is after toDate.");
    if (addDays(from, MAX_RANGE_DAYS - 1) < to) badRequest(`At most ${MAX_RANGE_DAYS} days at a time.`);
    return { fromDate: from, toDate: to, rules: await rulesForPeriod(ctx, journalId, await loadPeriod(ctx, journalId, from, to)) };
  },
});

/**
 * Stop a rule (any kind, the trade limit included). Days up to `endDate` (default today) keep their result. A
 * proposed rule is declined instead. Safe to retry.
 */
export const stop = mutation({
  args: { journalId: v.id("journals"), ruleId: v.id("habits"), endDate: v.optional(v.string()) },
  handler: async (ctx, args) => stopRule(ctx, await scope(ctx, args.journalId), args.ruleId, { endDate: args.endDate }, "app"),
});
