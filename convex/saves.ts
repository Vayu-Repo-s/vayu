// Ask before saving (backend.md §7.18): internal entry points. The public side is the profile setting
// (onboarding.updateProfile { saveMode }) and the card (proposals.approve / decline).

import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { dryRunBody } from "./lib/saves";
import { vSaveAction, vSaveMode } from "./schema";

/**
 * The real write for a staged item, always rolled back: it throws a "dry_run" error carrying what the write
 * returned and the card item describing it. Called only as a nested mutation from lib/saves.saveOrStage.
 */
export const dryRun = internalMutation({
  args: { journalId: v.id("journals"), threadId: v.string(), action: vSaveAction },
  handler: async (ctx, { journalId, threadId, action }): Promise<null> => {
    await dryRunBody(ctx, journalId, threadId, action);
    return null;
  },
});

/** Dev smoke (no Clerk session): set `dev-smoke|<owner>`'s save mode, e.g. "auto" to try undo (§7.22). */
export const devSetSaveMode = internalMutation({
  args: { owner: v.optional(v.string()), mode: vSaveMode },
  handler: async (ctx, { owner, mode }): Promise<null> => {
    const ownerId = `dev-smoke|${owner ?? "default"}`;
    const p = await ctx.db.query("profiles").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).unique();
    if (p) await ctx.db.patch("profiles", p._id, { saveMode: mode, updatedAt: Date.now() });
    else await ctx.db.insert("profiles", { ownerId, saveMode: mode, onboarding: { status: "not_started" }, updatedAt: Date.now() });
    return null;
  },
});
