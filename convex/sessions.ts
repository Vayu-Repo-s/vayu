// Public sessions API for the harness sidebar (backend.md §7.12). Every function takes the open journal's
// journalId; a session from another journal is not_found. Messages are sent with api.chat.sendMessage({ threadId })
// and read with api.chat.listMessages. Opening or creating a session doesn't call the model, so it isn't billing-gated.

import { v } from "convex/values";
import { track } from "./lib/telemetry";
import { internalMutation, mutation, query } from "./_generated/server";
import { badRequest } from "./lib/auth";
import { parseTradingDate } from "./lib/ist";
import { todayIst } from "./lib/journal";
import { ensureDefaultJournal, scope } from "./lib/journals";
import { defaultReviewDate } from "./lib/weekReview";
import {
  cleanTitle,
  createTopic,
  ensureDay,
  ensureGeneral,
  ensureWeekReview,
  listSessions,
  requireSession,
  sessionView,
} from "./lib/sessions";

/** Sessions, most recent activity first (at most 100). With archived: true, only archived ones. */
export const list = query({
  args: { journalId: v.id("journals"), archived: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    return (await listSessions(ctx, journalId, args.archived === true)).map(sessionView);
  },
});

export const get = query({
  args: { journalId: v.id("journals"), threadId: v.string() },
  handler: async (ctx, args) => sessionView(await requireSession(ctx, await scope(ctx, args.journalId), args.threadId)),
});

/** The journal's general session ("Journal"), created if needed. */
export const openGeneral = mutation({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => sessionView(await ensureGeneral(ctx, await scope(ctx, args.journalId))),
});

/** Today's session (IST date), or another day's with `date`. Idempotent: one session per date. */
export const openDay = mutation({
  args: { journalId: v.id("journals"), date: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const date = checkDate(args.date);
    const { session, created } = await ensureDay(ctx, journalId, date);
    return { session: sessionView(session), created };
  },
});

/**
 * The weekly review session for the week containing `date` (default: the week just ending on Saturday or Sunday,
 * otherwise last week). Idempotent: one per week. To start
 * the review in it, call api.chat.requestReview({ kind: "week", date, threadId }).
 */
export const openWeekReview = mutation({
  args: { journalId: v.id("journals"), date: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    // Without a date: the week just ending on Saturday/Sunday, otherwise last week (user, 2026-12-01).
    const date = args.date === undefined ? defaultReviewDate(todayIst()) : checkDate(args.date);
    const { session, created } = await ensureWeekReview(ctx, journalId, date);
    await track(ctx, journalId, "week_review_opened", { created });
    return { session: sessionView(session), created };
  },
});

/** A new free session ("topic"). */
export const create = mutation({
  args: { journalId: v.id("journals"), title: v.optional(v.string()) },
  handler: async (ctx, args) => sessionView(await createTopic(ctx, await scope(ctx, args.journalId), args.title)),
});

export const rename = mutation({
  args: { journalId: v.id("journals"), threadId: v.string(), title: v.string() },
  handler: async (ctx, args) => {
    const row = await requireSession(ctx, await scope(ctx, args.journalId), args.threadId);
    await ctx.db.patch("chatThreads", row._id, { title: cleanTitle(args.title) });
    return sessionView((await ctx.db.get("chatThreads", row._id))!);
  },
});

/** Archive (hide from the list) or restore a session. The general session can't be archived. */
export const setArchived = mutation({
  args: { journalId: v.id("journals"), threadId: v.string(), archived: v.boolean() },
  handler: async (ctx, args) => {
    const row = await requireSession(ctx, await scope(ctx, args.journalId), args.threadId);
    if (args.archived && (row.kind === "general" || !row.kind)) badRequest("The Journal session can't be archived.");
    await ctx.db.patch("chatThreads", row._id, { archived: args.archived });
    return sessionView((await ctx.db.get("chatThreads", row._id))!);
  },
});

/** The trader has seen the session's latest reply (clears `unread`). */
export const markRead = mutation({
  args: { journalId: v.id("journals"), threadId: v.string() },
  handler: async (ctx, args) => {
    const row = await requireSession(ctx, await scope(ctx, args.journalId), args.threadId);
    await ctx.db.patch("chatThreads", row._id, { lastReadAt: Date.now() });
    return null;
  },
});

/** Default today (IST). A future date is bad_request: there's nothing to log or review yet. */
function checkDate(date: string | undefined) {
  const today = todayIst();
  if (date === undefined) return today;
  const d = parseTradingDate(date);
  if (!d) badRequest(`"${date}" is not a date (use YYYY-MM-DD).`);
  if (d > today) badRequest("That date is in the future.");
  return d;
}

/** Admin-only smoke test: open a weekly review session for a dev-smoke trader (`dev-smoke|<owner>`), like openWeekReview. */
export const devOpenWeekReview = internalMutation({
  args: { owner: v.optional(v.string()), date: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { journalId } = await ensureDefaultJournal(ctx, `dev-smoke|${args.owner ?? "default"}`);
    const date = args.date === undefined ? defaultReviewDate(todayIst()) : checkDate(args.date);
    const { session, created } = await ensureWeekReview(ctx, journalId, date);
    return { session: sessionView(session), created, journalId };
  },
});
