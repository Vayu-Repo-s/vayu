// Public memory API (feature 6, backend.md §7.17): the Memory tab. Rules are this journal's (change them through
// the trade-limit and proposals APIs); patterns are the trader's, shared across their journals. Patterns are
// only ever added by approving a "pattern" proposal (proposals.approve); here the trader edits or deletes them.
// No model calls, so nothing here is billing-gated.

import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireJournal } from "./lib/journals";
import { deletePattern as deletePattern_, memoryFor, updatePattern as updatePattern_ } from "./lib/memory";

/** Reactive: `{ rules, patterns, limits }` for this journal (patterns from every journal of the trader). */
export const list = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => memoryFor(ctx, await requireJournal(ctx, args.journalId)),
});

/** Reword a confirmed pattern (1–200 characters). Evidence and live count stay. */
export const updatePattern = mutation({
  args: { journalId: v.id("journals"), patternId: v.id("patterns"), text: v.string() },
  handler: async (ctx, args) => {
    const j = await requireJournal(ctx, args.journalId);
    return await updatePattern_(ctx, j.ownerId, args.patternId, args.text);
  },
});

/** Forget a confirmed pattern. The agent is told on the trader's next message in each session. */
export const deletePattern = mutation({
  args: { journalId: v.id("journals"), patternId: v.id("patterns") },
  handler: async (ctx, args) => {
    const j = await requireJournal(ctx, args.journalId);
    return await deletePattern_(ctx, j.ownerId, args.patternId);
  },
});
