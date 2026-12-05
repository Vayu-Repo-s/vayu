// Public journal API: the structured entry routes (for the manual form) and
// the user-scoped reactive reads. Every function derives the owner from the
// Clerk identity.

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { scope } from "./lib/journals";
import { executionView, noteView } from "./lib/executions";
import { parseTradingDate } from "./lib/ist";
import * as J from "./lib/journal";
import {
  addNoteArgs,
  correctExecutionArgs,
  logTradeArgs,
  recordStayedOutArgs,
  resolveQuestionArgs,
  updateNoteArgs,
} from "./validators";

// ---- Writes ------------------------------------------------------------------

/** Log one or more executions (with an optional note). See LogTradeResult. */
export const logTrade = mutation({
  args: { journalId: v.id("journals"), ...logTradeArgs },
  handler: async (ctx, { journalId, ...args }) => J.logTrade(ctx, await scope(ctx, journalId), "manual", args),
});

/** Record a decision to stay out of the market on a day. */
export const recordStayedOut = mutation({
  args: { journalId: v.id("journals"), ...recordStayedOutArgs },
  handler: async (ctx, { journalId, ...args }) =>
    J.addNote(ctx, await scope(ctx, journalId), "manual", {
      kind: "stayed_out",
      text: args.reason,
      date: args.date,
      feeling: args.feeling,
    }),
});

export const addNote = mutation({
  args: { journalId: v.id("journals"), ...addNoteArgs },
  handler: async (ctx, { journalId, ...args }) => J.addNote(ctx, await scope(ctx, journalId), "manual", args),
});

export const updateNote = mutation({
  args: { journalId: v.id("journals"), ...updateNoteArgs },
  handler: async (ctx, { journalId, ...args }) => J.updateNote(ctx, await scope(ctx, journalId), args),
});

export const deleteNote = mutation({
  args: { journalId: v.id("journals"), noteId: v.id("notes") },
  handler: async (ctx, { journalId, ...args }) => J.deleteNote(ctx, await scope(ctx, journalId), args.noteId),
});

export const correctExecution = mutation({
  args: { journalId: v.id("journals"), ...correctExecutionArgs },
  handler: async (ctx, { journalId, ...args }) => J.correctExecution(ctx, await scope(ctx, journalId), "manual", args),
});

export const deleteExecution = mutation({
  args: { journalId: v.id("journals"), executionId: v.id("executions") },
  handler: async (ctx, { journalId, ...args }) => J.deleteExecution(ctx, await scope(ctx, journalId), args.executionId),
});

export const resolveQuestion = mutation({
  args: { journalId: v.id("journals"), ...resolveQuestionArgs },
  handler: async (ctx, { journalId, ...args }) => J.resolveQuestion(ctx, await scope(ctx, journalId), args),
});

// ---- Reads (reactive) ------------------------------------------------------------

function checkDate(d: string) {
  const parsed = parseTradingDate(d);
  if (!parsed) throw new Error(`"${d}" is not a date (use YYYY-MM-DD).`);
  return parsed;
}

/** Everything recorded for one IST trading day. */
export const getDay = query({
  args: { journalId: v.id("journals"), date: v.string() },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const date = checkDate(args.date);
    const executions = await J.activeExecutionsOn(ctx, journalId, date);
    const notes = await J.notesOn(ctx, journalId, date);
    const open = await ctx.db
      .query("questions")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "open"))
      .take(100);
    executions.sort((a, b) => (a.executedAt ?? Infinity) - (b.executedAt ?? Infinity) || a._creationTime - b._creationTime);
    return {
      date,
      executions: executions.map(executionView),
      notes: notes.map(noteView),
      stayedOut: notes.some((n) => n.kind === "stayed_out"),
      openQuestions: open.filter((q) => q.tradingDate === date).map(questionView),
    };
  },
});

/** Active executions in a date range (inclusive), newest day first. */
export const listExecutions = query({
  args: { journalId: v.id("journals"), fromDate: v.string(), toDate: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const [from, to] = [checkDate(args.fromDate), checkDate(args.toDate)];
    const page = await ctx.db
      .query("executions")
      .withIndex("by_journalId_and_status_and_tradingDate", (q) =>
        q.eq("journalId", journalId).eq("status", "active").gte("tradingDate", from).lte("tradingDate", to),
      )
      .order("desc")
      .paginate(args.paginationOpts);
    return { ...page, page: page.page.map(executionView) };
  },
});

/** Notes and decisions in a date range (inclusive), newest day first. */
export const listNotes = query({
  args: { journalId: v.id("journals"), fromDate: v.string(), toDate: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const [from, to] = [checkDate(args.fromDate), checkDate(args.toDate)];
    const page = await ctx.db
      .query("notes")
      .withIndex("by_journalId_and_deleted_and_tradingDate", (q) =>
        q.eq("journalId", journalId).eq("deleted", false).gte("tradingDate", from).lte("tradingDate", to),
      )
      .order("desc")
      .paginate(args.paginationOpts);
    return { ...page, page: page.page.map(noteView) };
  },
});

/** One execution with its notes and correction history. */
export const getExecution = query({
  args: { journalId: v.id("journals"), executionId: v.id("executions") },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const exec = await ctx.db.get("executions", args.executionId);
    if (!exec || exec.journalId !== journalId) return null;
    const notes = (await J.notesOn(ctx, journalId, exec.tradingDate)).filter((n) => n.executionIds.includes(exec._id));
    const history = await ctx.db
      .query("executionCorrections")
      .withIndex("by_executionId", (q) => q.eq("executionId", exec._id))
      .order("desc")
      .take(50);
    return {
      execution: executionView(exec),
      notes: notes.map(noteView),
      corrections: history.map((h) => ({ at: h._creationTime, changes: h.changes, reason: h.reason ?? null, source: h.source })),
    };
  },
});

export const listOpenQuestions = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const open = await ctx.db
      .query("questions")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "open"))
      .take(100);
    return open.map(questionView);
  },
});

function questionView(q: { _id: string; kind: string; tradingDate: string; entryId: string; candidates: { executionIds: string[]; label: string }[]; prompt: string }) {
  return {
    id: q._id,
    kind: q.kind,
    tradingDate: q.tradingDate,
    entryId: q.entryId,
    prompt: q.prompt,
    options: q.candidates.map((c, i) => ({ choice: i, label: c.label, executionIds: c.executionIds })),
  };
}
