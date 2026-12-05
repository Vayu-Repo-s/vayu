// Workbooks (feature 9, backend.md §7.21): custom reports the agent makes from chat. The spec is saved; every read
// rebuilds the report from the journal's current data, and the .xlsx (workbookXlsx.download) renders that same
// report. Reading and downloading are free; making or changing one through the agent needs Pro or the trial.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { badRequest, notFound } from "./lib/auth";
import { todayIst } from "./lib/journal";
import { requireJournal } from "./lib/journals";
import { loadPeriod } from "./lib/review";
import { journalTags, matchTags, tagKey } from "./lib/tags";
import { buildReport, checkSpec, describeFilters, type Report, type WorkbookSpec } from "./lib/workbooks";
import { vWorkbookSpecInput } from "./validators";

export const LIST_LIMIT = 50;
/** A download link (and its file) lasts a day (decided with the user 2026-12-02). */
export const FILE_TTL_MS = 24 * 60 * 60 * 1000;

async function ownWorkbook(ctx: QueryCtx, journalId: Id<"journals">, workbookId: Id<"workbooks">) {
  const w = await ctx.db.get("workbooks", workbookId);
  if (!w || w.journalId !== journalId) notFound("Workbook");
  return w;
}

export async function reportOf(ctx: QueryCtx, journal: Doc<"journals">, spec: WorkbookSpec, now = Date.now()): Promise<Report> {
  return buildReport(spec, await loadPeriod(ctx, journal._id, spec.fromDate, spec.toDate), journal.name, now);
}

function listView(w: Doc<"workbooks">) {
  return {
    id: w._id,
    title: w.spec.title,
    fromDate: w.spec.fromDate,
    toDate: w.spec.toDate,
    filtersLabel: describeFilters(w.spec.filters),
    sheets: w.spec.sheets.map((s) => s.name),
    version: w.version,
    threadId: w.threadId ?? null,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}

// ---- Public (free: the trader's own data) ----

/** The journal's workbooks, most recently changed first. Reactive. */
export const list = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }) => {
    const j = await requireJournal(ctx, journalId);
    const rows = await ctx.db
      .query("workbooks")
      .withIndex("by_journalId_and_updatedAt", (q) => q.eq("journalId", j._id))
      .order("desc")
      .take(LIST_LIMIT);
    return rows.map(listView);
  },
});

/** One workbook: its spec and the report built from the journal's data now. Reactive: a correction re-renders it. */
export const get = query({
  args: { journalId: v.id("journals"), workbookId: v.id("workbooks") },
  handler: async (ctx, { journalId, workbookId }) => {
    const j = await requireJournal(ctx, journalId);
    const w = await ownWorkbook(ctx, j._id, workbookId);
    return { ...listView(w), spec: w.spec, report: await reportOf(ctx, j, w.spec) };
  },
});

/** Delete a workbook and its generated files. */
export const remove = mutation({
  args: { journalId: v.id("journals"), workbookId: v.id("workbooks") },
  handler: async (ctx, { journalId, workbookId }) => {
    const j = await requireJournal(ctx, journalId);
    const w = await ownWorkbook(ctx, j._id, workbookId);
    await deleteFiles(ctx, w._id);
    await ctx.db.delete("workbooks", w._id);
    return null;
  },
});

async function deleteFiles(ctx: MutationCtx, workbookId: Id<"workbooks">) {
  for (const f of await ctx.db.query("workbookFiles").withIndex("by_workbookId", (q) => q.eq("workbookId", workbookId)).take(100)) {
    await ctx.storage.delete(f.storageId);
    await ctx.db.delete("workbookFiles", f._id);
  }
}

// ---- Download pipeline (workbookXlsx.download) ----

/** The report to render, for the owner the action checked (the public action passes the caller's identity). */
export const reportForDownload = internalQuery({
  args: { ownerId: v.string(), journalId: v.id("journals"), workbookId: v.id("workbooks") },
  handler: async (ctx, { ownerId, journalId, workbookId }) => {
    const j = await ctx.db.get("journals", journalId);
    if (!j || j.ownerId !== ownerId || j.status === "deleting") notFound("Journal");
    const w = await ownWorkbook(ctx, j._id, workbookId);
    return { version: w.version, report: await reportOf(ctx, j, w.spec) };
  },
});

export const recordFile = internalMutation({
  args: { journalId: v.id("journals"), workbookId: v.id("workbooks"), storageId: v.id("_storage"), version: v.number() },
  handler: async (ctx, args) => {
    const w = await ctx.db.get("workbooks", args.workbookId);
    if (!w || w.journalId !== args.journalId) {
      // Deleted while the file was being made.
      await ctx.storage.delete(args.storageId);
      notFound("Workbook");
    }
    const now = Date.now();
    const fileId = await ctx.db.insert("workbookFiles", { ...args, createdAt: now, expiresAt: now + FILE_TTL_MS });
    await ctx.scheduler.runAfter(FILE_TTL_MS, internal.workbooks.expireFile, { fileId });
    const url = await ctx.storage.getUrl(args.storageId);
    if (!url) badRequest("The file couldn't be stored. Try again.");
    return { url, expiresAt: now + FILE_TTL_MS };
  },
});

export const expireFile = internalMutation({
  args: { fileId: v.id("workbookFiles") },
  handler: async (ctx, { fileId }) => {
    const f = await ctx.db.get("workbookFiles", fileId);
    if (!f) return null;
    await ctx.storage.delete(f.storageId);
    await ctx.db.delete("workbookFiles", f._id);
    return null;
  },
});

// ---- Agent (create_workbook) ----

/**
 * Make or refine a workbook from the agent's spec. Tags in the filters must be tags the journal uses: a name that
 * isn't one, or could be several, comes back as needs_choice with the candidates so the agent asks the trader.
 */
export const saveFromAgent = internalMutation({
  args: {
    journalId: v.id("journals"),
    threadId: v.optional(v.string()),
    workbookId: v.optional(v.id("workbooks")),
    spec: vWorkbookSpecInput,
  },
  handler: async (ctx, args) => {
    const j = await ctx.db.get("journals", args.journalId);
    if (!j || j.status === "deleting") notFound("Journal");
    const existing = args.workbookId ? await ownWorkbook(ctx, j._id, args.workbookId) : null;
    const spec = checkSpec(args.spec, todayIst());

    const known = await journalTags(ctx, j._id);
    const unclear: { asked: string; candidates: string[] }[] = [];
    const tags: string[] = [];
    for (const t of spec.filters.tags) {
      const m = matchTags(known, t);
      if (m.exact) tags.push(m.exact);
      else unclear.push({ asked: t, candidates: m.candidates });
    }
    if (unclear.length)
      return {
        status: "needs_choice" as const,
        message: "These strategy names aren't tags in this journal. Ask the trader which tag they mean, or to tag the trades first.",
        unclear,
        knownTags: known.slice(0, 50),
      };
    spec.filters.tags = [...new Map(tags.map((t) => [tagKey(t), t])).values()];

    const now = Date.now();
    let workbookId: Id<"workbooks">;
    let version = 1;
    if (existing) {
      version = existing.version + 1;
      await ctx.db.patch("workbooks", existing._id, { spec, version, updatedAt: now });
      workbookId = existing._id;
    } else {
      workbookId = await ctx.db.insert("workbooks", { journalId: j._id, threadId: args.threadId, spec, version, createdAt: now, updatedAt: now });
    }
    const r = await reportOf(ctx, j, spec, now);
    return {
      status: "saved" as const,
      workbookId,
      version,
      spec,
      title: r.title,
      fromDate: r.fromDate,
      toDate: r.toDate,
      filtersLabel: r.filtersLabel,
      tradeCount: r.tradeCount,
      fillCount: r.fillCount,
      noteCount: r.noteCount,
      realizedLabel: r.realizedLabel,
      caveats: r.caveats.slice(0, 5),
      sheets: r.sheets.map((s) => ({ name: s.name, kind: s.kind, groupBy: s.groupBy, rows: s.rows.length, truncated: s.truncated })),
    };
  },
});

/** Purge a deleted journal's workbooks, files and tags in batches; returns how many rows went. */
export async function purgeWorkbooks(ctx: MutationCtx, journalId: Id<"journals">, batch: number) {
  let n = 0;
  for (const f of await ctx.db.query("workbookFiles").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(batch)) {
    await ctx.storage.delete(f.storageId);
    await ctx.db.delete("workbookFiles", f._id);
    n++;
  }
  for (const w of await ctx.db
    .query("workbooks")
    .withIndex("by_journalId_and_updatedAt", (q) => q.eq("journalId", journalId))
    .take(batch)) {
    await ctx.db.delete("workbooks", w._id);
    n++;
  }
  for (const t of await ctx.db
    .query("journalTags")
    .withIndex("by_journalId_and_lastUsedAt", (q) => q.eq("journalId", journalId))
    .take(batch)) {
    await ctx.db.delete("journalTags", t._id);
    n++;
  }
  return n;
}
