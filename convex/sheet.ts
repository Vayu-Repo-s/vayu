// The Sheet (feature 9, backend.md §7.21): the journal's fills and notes as rows, for the spreadsheet view. Reads only;
// every edit goes through the existing flows (journal.correctExecution keeps the broker original, journal.addNote /
// updateNote / deleteNote, journal.resolveQuestion for an ambiguous match, tags.set for tags). Free.

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { badRequest } from "./lib/auth";
import { executionView, noteView } from "./lib/executions";
import { parseTradingDate } from "./lib/ist";
import { scope } from "./lib/journals";
import { summarize, type Match } from "./lib/pnl";
import { PNL_LABEL, addDays, loadPeriod } from "./lib/review";
import { journalTags, normalizeTag, tagKey } from "./lib/tags";
import { MAX_WORKBOOK_DAYS, positionTags } from "./lib/workbooks";

const QUESTION_LIMIT = 200;

/** Fills in an IST date range (at most 366 days), optionally only some symbols or tags, with their P&L and notes. */
export const rows = query({
  args: {
    journalId: v.id("journals"),
    fromDate: v.string(),
    toDate: v.string(),
    symbols: v.optional(v.array(v.string())),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const from = parseTradingDate(args.fromDate);
    const to = parseTradingDate(args.toDate);
    if (!from || !to) badRequest("Dates are YYYY-MM-DD (IST).");
    if (from > to) badRequest("fromDate is after toDate.");
    if (addDays(from, MAX_WORKBOOK_DAYS - 1) < to) badRequest(`The Sheet shows at most ${MAX_WORKBOOK_DAYS} days at a time.`);

    const p = await loadPeriod(ctx, journalId, from, to);
    const tagsOf = positionTags(p);
    const symbols = new Set((args.symbols ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean));
    const wantTags = new Set((args.tags ?? []).map((t) => tagKey(normalizeTag(t))).filter(Boolean));
    const fills = p.executions
      .filter((e) => !symbols.size || symbols.has(e.symbol.toUpperCase()) || symbols.has(e.symbolKey.toUpperCase()))
      .filter((e) => !wantTags.size || tagsOf(e).some((t) => wantTags.has(tagKey(t))))
      .sort((a, b) => (a.tradingDate < b.tradingDate ? -1 : a.tradingDate > b.tradingDate ? 1 : (a.executedAt ?? Infinity) - (b.executedAt ?? Infinity) || a._creationTime - b._creationTime));
    const included = new Set(fills.map((e) => e._id as string));
    const filtered = symbols.size > 0 || wantTags.size > 0;

    const perClose = new Map<string, Match[]>();
    for (const m of p.matches) perClose.set(m.closeExecutionId, [...(perClose.get(m.closeExecutionId) ?? []), m]);
    const opens = new Set(p.opens.map((o) => o.executionId as string));
    const issues = new Map<string, string[]>();
    for (const i of [...p.issues, ...p.assumptions]) issues.set(i.executionId, [...(issues.get(i.executionId) ?? []), i.message]);

    const notes = p.notes.filter((n) => (n.executionIds.length ? n.executionIds.some((id) => included.has(id)) : !filtered));
    const noteIdsOn = new Map<string, string[]>();
    for (const n of notes) for (const id of n.executionIds) noteIdsOn.set(id, [...(noteIdsOn.get(id) ?? []), n._id]);

    const questions = (
      await ctx.db
        .query("questions")
        .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "open"))
        .take(QUESTION_LIMIT)
    ).filter((q) => q.tradingDate >= from && q.tradingDate <= to);
    const questionOn = new Map(questions.map((q) => [q.entryId as string, q._id]));

    const fillRow = (e: Doc<"executions">) => {
      const ms = perClose.get(e._id) ?? [];
      const s = summarize(ms);
      const all = tagsOf(e);
      const own = new Set((e.tags ?? []).map(tagKey));
      return {
        ...executionView(e),
        /** Tags on this fill. */
        tags: e.tags ?? [],
        /** Tags it gets from the fill that opened its position (an exit of a tagged entry). */
        inheritedTags: all.filter((t) => !own.has(tagKey(t))),
        opensTrade: opens.has(e._id),
        /** Realized P&L in rupees on this closing fill, before charges; null when nothing closed or it's unknown. */
        realized: ms.length && s.realizedPaise !== null ? s.realizedPaise / 100 : null,
        pnlStatus: ms.length ? s.status : ("no_exit" as const),
        pnlIssues: issues.get(e._id) ?? [],
        noteIds: noteIdsOn.get(e._id) ?? [],
        /** An open ambiguous-match question about this entry: answer it with journal.resolveQuestion. */
        questionId: questionOn.get(e._id) ?? null,
      };
    };

    return {
      fromDate: from,
      toDate: to,
      fills: fills.map(fillRow),
      notes: notes.map(noteView),
      questions: questions.map((q) => ({ id: q._id, entryId: q.entryId, tradingDate: q.tradingDate, prompt: q.prompt, candidates: q.candidates })),
      tags: await journalTags(ctx, journalId),
      pnlLabel: PNL_LABEL,
      truncated: p.truncated.executions || p.truncated.history.length > 0 || p.truncated.notes,
    };
  },
});
