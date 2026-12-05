// Undo for direct writes (backend.md §7.22). Public: status (reactive) and undo. Internal: cleanup of old rows.

import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import { scope } from "./lib/journals";
import { UNDO_KEEP_MS, undoStatuses, undoWrite } from "./lib/undo";

/**
 * Statuses for up to 50 undo ids (from a tool row's `evidence.undoId` or a tool result's `undo.undoId`), in the
 * order given; ids that aren't this journal's are left out. Reactive: a later edit, import or note flips an
 * available undo to `conflict`. `expired` turns over at `expiresAt` with no database change, so count down to it.
 */
export const status = query({
  args: { journalId: v.id("journals"), undoIds: v.array(v.string()) },
  handler: async (ctx, { journalId, undoIds }) => undoStatuses(ctx, await scope(ctx, journalId), undoIds),
});

/** Undo one write, all or nothing; idempotent. Errors: not_found, undo_expired, undo_conflict. Not billing-gated. */
export const undo = mutation({
  args: { journalId: v.id("journals"), undoId: v.string() },
  handler: async (ctx, { journalId, undoId }) => undoWrite(ctx, await scope(ctx, journalId), undoId),
});

/** Daily: delete undo rows that expired more than 30 days ago (an id that old just stops being listed). */
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("undoableWrites")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", Date.now() - UNDO_KEEP_MS))
      .take(500);
    for (const r of rows) await ctx.db.delete("undoableWrites", r._id);
    if (rows.length === 500) await ctx.scheduler.runAfter(0, internal.undo.cleanup, {});
    return rows.length;
  },
});

/** Dev smoke (no Clerk session): status and undo for a journal of `dev-smoke|<owner>`. */
async function devJournal(ctx: QueryCtx, owner: string | undefined, journalId: Id<"journals">) {
  const j = await ctx.db.get("journals", journalId);
  if (!j || j.ownerId !== `dev-smoke|${owner ?? "default"}`) throw new ConvexError({ code: "not_found", message: "Not that smoke trader's journal." });
  return j._id;
}
export const devStatus = internalQuery({
  args: { owner: v.optional(v.string()), journalId: v.id("journals"), undoIds: v.array(v.string()) },
  handler: async (ctx, { owner, journalId, undoIds }) => undoStatuses(ctx, await devJournal(ctx, owner, journalId), undoIds),
});
export const devUndo = internalMutation({
  args: { owner: v.optional(v.string()), journalId: v.id("journals"), undoId: v.string() },
  handler: async (ctx, { owner, journalId, undoId }) => undoWrite(ctx, await devJournal(ctx, owner, journalId), undoId),
});
