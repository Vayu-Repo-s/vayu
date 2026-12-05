// Public journals API: list, create, rename, archive, unarchive, and permanently delete a trader's journals.
// A permanent delete marks the journal "deleting" (it disappears and every call with its id gets not_found),
// then purgeJournal removes its data in batches, its chat thread and its OpenUI Cloud dashboard.

import { purgeAttachments } from "./lib/attachments";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requireOwner } from "./lib/auth";
import { onFirstJournal } from "./lib/access";
import { getOpenUIClient, openuiUserId } from "./lib/dashboards";
import { purgeAutomations } from "./automations";
import { purgeCharts } from "./charts";
import { purgeWorkbooks } from "./workbooks";
import { purgeUndo } from "./lib/undo";
import {
  assertNotLastActive,
  createJournal,
  defaultJournal,
  ensureDefaultJournal,
  journalsOf,
  journalView,
  renameJournal,
  requireJournal,
  type JournalView,
} from "./lib/journals";

/** The signed-in trader's journals, oldest first (reactive). Archived ones only with includeArchived. */
export const list = query({
  args: { includeArchived: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<JournalView[]> => {
    const ownerId = await requireOwner(ctx);
    const active = await journalsOf(ctx, ownerId, "active");
    const archived = args.includeArchived ? await journalsOf(ctx, ownerId, "archived") : [];
    const defaultId = active[0]?._id ?? null;
    return [...active, ...archived].sort((a, b) => a.createdAt - b.createdAt).map((j) => journalView(j, defaultId));
  },
});

/** One journal (reactive); not_found if it isn't the trader's. */
export const get = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args): Promise<JournalView> => {
    const journal = await requireJournal(ctx, args.journalId);
    return journalView(journal, (await defaultJournal(ctx, journal.ownerId))?._id ?? null);
  },
});

/** The trader's default journal, created as "My journal" on first use. Call it after sign-in.
 * Creating a new trader's first journal calls the plan provider (hosted Vayu: starts the 3-day Pro trial, once). */
export const ensureDefault = mutation({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireOwner(ctx);
    const result = await ensureDefaultJournal(ctx, ownerId);
    if (result.created) await onFirstJournal(ctx, ownerId);
    return result;
  },
});

/** New journal. Errors: bad_request (name empty / over 40), conflict (name taken), limit_reached (10 journals). */
export const create = mutation({
  args: { name: v.string() },
  handler: async (ctx, args): Promise<{ journalId: Id<"journals"> }> => ({
    journalId: await createJournal(ctx, await requireOwner(ctx), args.name),
  }),
});

export const rename = mutation({
  args: { journalId: v.id("journals"), name: v.string() },
  handler: async (ctx, args) => {
    await renameJournal(ctx, await requireJournal(ctx, args.journalId), args.name);
    return null;
  },
});

/** Hide a journal from the default list. Its data stays and its id keeps working. Refused for the only active one. */
export const archive = mutation({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    if (journal.status === "archived") return null;
    await assertNotLastActive(ctx, journal);
    await ctx.db.patch("journals", journal._id, { status: "archived", archivedAt: Date.now() });
    return null;
  },
});

export const unarchive = mutation({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    if (journal.status === "active") return null;
    await ctx.db.patch("journals", journal._id, { status: "active", archivedAt: undefined });
    return null;
  },
});

/**
 * Permanently delete a journal and everything in it. `confirmName` must be the journal's exact name. Refused for the
 * trader's only active journal (last_journal). Takes effect at once; the data is purged in the background.
 */
export const remove = mutation({
  args: { journalId: v.id("journals"), confirmName: v.string() },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    if (args.confirmName.trim() !== journal.name)
      throw new ConvexError({ code: "bad_request", message: "Type the journal's name exactly to delete it." });
    await assertNotLastActive(ctx, journal);
    await ctx.db.patch("journals", journal._id, { status: "deleting" });
    await ctx.scheduler.runAfter(0, internal.journals.purgeJournal, { journalId: journal._id });
    return null;
  },
});

// ---- Internal --------------------------------------------------------------------------

/** For actions: check the signed-in trader owns the journal (auth carries into runQuery). */
export const access = internalQuery({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args): Promise<{ journalId: Id<"journals">; ownerId: string }> => {
    const journal = await requireJournal(ctx, args.journalId);
    return { journalId: journal._id, ownerId: journal.ownerId };
  },
});

/** The trader a journal belongs to (no auth check: for internal callers that already hold the journal id). */
export const ownerOf = internalQuery({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args): Promise<string> => {
    const journal = await ctx.db.get("journals", args.journalId);
    if (!journal) throw new ConvexError({ code: "not_found", message: "Journal not found." });
    return journal.ownerId;
  },
});

/** Admin smoke tests: the default journal of a dev-smoke trader, created if needed. */
export const devEnsureDefault = internalMutation({
  args: { owner: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const ownerId = `dev-smoke|${args.owner ?? "default"}`;
    return { ...(await ensureDefaultJournal(ctx, ownerId)), ownerId };
  },
});

const PURGE_BATCH = 100;

/** Delete a "deleting" journal's data, a batch per run, rescheduling itself until it's gone. */
export const purgeJournal = internalMutation({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }): Promise<null> => {
    const journal = await ctx.db.get("journals", journalId);
    if (!journal || journal.status !== "deleting") return null;
    const again = async (): Promise<null> => {
      await ctx.scheduler.runAfter(0, internal.journals.purgeJournal, { journalId });
      return null;
    };

    const executions = await ctx.db
      .query("executions")
      .withIndex("by_journalId_and_dedupeKey", (q) => q.eq("journalId", journalId))
      .take(PURGE_BATCH);
    if (executions.length) {
      for (const e of executions) {
        for (const c of await ctx.db.query("executionCorrections").withIndex("by_executionId", (q) => q.eq("executionId", e._id)).take(50))
          await ctx.db.delete("executionCorrections", c._id);
        await ctx.db.delete("executions", e._id);
      }
      return await again();
    }
    const corrections = await ctx.db.query("executionCorrections").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(PURGE_BATCH);
    const notes = await ctx.db.query("notes").withIndex("by_journalId_and_deleted_and_tradingDate", (q) => q.eq("journalId", journalId)).take(PURGE_BATCH);
    const questions = await ctx.db.query("questions").withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId)).take(PURGE_BATCH);
    const reflections = await ctx.db.query("reflections").withIndex("by_journalId_and_kind_and_fromDate", (q) => q.eq("journalId", journalId)).take(PURGE_BATCH);
    const habits = await ctx.db.query("habits").withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId)).take(PURGE_BATCH);
    const imports = await ctx.db.query("imports").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(PURGE_BATCH);
    const uploadLinks = await ctx.db.query("mcpUploadLinks").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(PURGE_BATCH);
    const proposals = await ctx.db
      .query("proposals")
      .withIndex("by_journalId_and_status_and_createdAt", (q) => q.eq("journalId", journalId))
      .take(PURGE_BATCH);
    for (const r of corrections) await ctx.db.delete("executionCorrections", r._id);
    for (const r of notes) await ctx.db.delete("notes", r._id);
    for (const r of questions) await ctx.db.delete("questions", r._id);
    for (const r of reflections) await ctx.db.delete("reflections", r._id);
    for (const r of habits) await ctx.db.delete("habits", r._id);
    for (const r of uploadLinks) await ctx.db.delete("mcpUploadLinks", r._id);
    for (const r of proposals) await ctx.db.delete("proposals", r._id);
    for (const r of imports) {
      if (r.storageId) await ctx.storage.delete(r.storageId).catch(() => undefined);
      await ctx.db.delete("imports", r._id);
    }
    if (corrections.length + notes.length + questions.length + reflections.length + habits.length + imports.length + uploadLinks.length + proposals.length > 0)
      return await again();

    // A journal has several sessions now: delete them in batches (each schedules its own message cleanup).
    const threads = await ctx.db.query("chatThreads").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(10);
    for (const t of threads) {
      await ctx.runMutation(components.agent.threads.deleteAllForThreadIdAsync, { threadId: t.threadId });
      await ctx.db.delete("chatThreads", t._id);
    }
    if (threads.length) return await again();
    if ((await purgeAutomations(ctx, journalId)) > 0) return await again();
    if ((await purgeAttachments(ctx, journalId, PURGE_BATCH)) > 0) return await again();
    if ((await purgeWorkbooks(ctx, journalId, PURGE_BATCH)) > 0) return await again();
    if ((await purgeUndo(ctx, journalId, PURGE_BATCH)) > 0) return await again();
    const charts = await purgeCharts(ctx, journalId, PURGE_BATCH);
    for (const c of charts)
      if (c.artifactId) await ctx.scheduler.runAfter(0, internal.journals.deleteDashboardArtifact, { ownerId: journal.ownerId, dashboardId: c.artifactId });
    if (charts.length) return await again();
    for (const d of await ctx.db.query("dashboards").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(5)) {
      if (d.mainDashboardId)
        await ctx.scheduler.runAfter(0, internal.journals.deleteDashboardArtifact, { ownerId: journal.ownerId, dashboardId: d.mainDashboardId });
      await ctx.db.delete("dashboards", d._id);
    }
    await ctx.db.delete("journals", journalId);
    console.log(JSON.stringify({ event: "journal_purged", journalId }));
    return null;
  },
});

/** Remove a deleted journal's dashboard at OpenUI Cloud. Best effort: a failure is logged, not retried. */
export const deleteDashboardArtifact = internalAction({
  args: { ownerId: v.string(), dashboardId: v.string() },
  handler: async (_ctx, args) => {
    try {
      await getOpenUIClient().artifacts.delete(args.dashboardId, { userId: openuiUserId(args.ownerId) });
    } catch (e) {
      console.warn(JSON.stringify({ event: "journal_dashboard_delete_failed", message: e instanceof Error ? e.message : String(e) }));
    }
    return null;
  },
});
