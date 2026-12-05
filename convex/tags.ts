// Tags on fills (feature 9, backend.md §7.21). A strategy is a tag (decided with the user 2026-12-02). The trader
// tags fills directly in the Sheet (free, no card); the agent's tag_trades goes through the save card.

import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { scope } from "./lib/journals";
import { journalTags, setTags } from "./lib/tags";
import { tagTradesArgs } from "./validators";

/** The journal's tags, most recently used first (at most 200). Reactive. */
export const list = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }) => journalTags(ctx, await scope(ctx, journalId)),
});

/** Add, remove or replace (set) tags on up to 100 of the journal's active fills. Returns each fill's tags after. */
export const set = mutation({
  args: { journalId: v.id("journals"), ...tagTradesArgs },
  handler: async (ctx, { journalId, ...args }) => setTags(ctx, await scope(ctx, journalId), args),
});

/** For the agent's list_tags. */
export const forAgent = internalQuery({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }) => ({ tags: await journalTags(ctx, journalId) }),
});
