// Zerodha tradebook CSV import. Parsing happens in an action; fills are
// upserted in chunked mutations keyed by (exchange, trade_id), so reimporting
// the same file is idempotent and never overwrites the trader's corrections
// or notes. After ingestion, chat/form entries on the same days are
// reconciled with the imported orders.

import { saveMessage } from "@convex-dev/agent";
import { isExpected, reportError, telemetryUserId, track } from "./lib/telemetry";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx } from "./_generated/server";
import { requireOwner } from "./lib/auth";
import { scope } from "./lib/journals";
import { shortDate } from "./lib/ist";
import { requireSession } from "./lib/sessions";
import * as J from "./lib/journal";
import { parseZerodhaTradebook, TradebookFormatError, type ZerodhaFill } from "./lib/zerodha";
import { vSide } from "./schema";

const CHUNK = 200;
const MAX_ROW_ERRORS = 200;

const vFill = v.object({
  rowNumber: v.number(),
  symbol: v.string(),
  isin: v.optional(v.string()),
  tradingDate: v.string(),
  exchange: v.string(),
  segment: v.optional(v.string()),
  series: v.optional(v.string()),
  side: vSide,
  quantity: v.number(),
  price: v.number(),
  tradeId: v.string(),
  orderId: v.optional(v.string()),
  executedAt: v.optional(v.number()),
  expiryDate: v.optional(v.string()),
  auction: v.optional(v.boolean()),
});

const vRowError = v.object({ rowNumber: v.number(), message: v.string() });

export function importView(d: Doc<"imports">) {
  return {
    id: d._id,
    broker: d.broker,
    fileName: d.fileName ?? null,
    status: d.status,
    error: d.error ?? null,
    counts: d.counts,
    rowErrors: d.rowErrors,
    tradingDates: d.tradingDates,
    startedAt: d._creationTime,
    completedAt: d.completedAt ?? null,
  };
}
export type ImportView = ReturnType<typeof importView>;

// ---- Public API ---------------------------------------------------------------

/** Step 1 of a file upload: POST the CSV to this URL, then call importZerodhaFile. Not tied to a journal. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireOwner(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Import a tradebook CSV uploaded to Convex storage. With `threadId` (the `/import` command in a session), the
 * result is also saved in that session as an "[Import] …" system note, so the agent knows about it.
 */
export const importZerodhaFile = action({
  args: { journalId: v.id("journals"), storageId: v.id("_storage"), fileName: v.optional(v.string()), threadId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<ImportView> => {
    const { journalId } = await ctx.runQuery(internal.journals.access, { journalId: args.journalId });
    if (args.threadId) await ctx.runQuery(internal.imports.checkSession, { journalId, threadId: args.threadId });
    const blob = await ctx.storage.get(args.storageId);
    if (!blob) throw new Error("Uploaded file not found.");
    return await withSessionNote(ctx, journalId, args.threadId, await runImport(ctx, journalId, await blob.text(), args.fileName, args.storageId));
  },
});

/** Import tradebook CSV text directly (small files, tests, paste-in). `threadId` as for importZerodhaFile. */
export const importZerodhaCsv = action({
  args: { journalId: v.id("journals"), csv: v.string(), fileName: v.optional(v.string()), threadId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<ImportView> => {
    const { journalId } = await ctx.runQuery(internal.journals.access, { journalId: args.journalId });
    if (args.threadId) await ctx.runQuery(internal.imports.checkSession, { journalId, threadId: args.threadId });
    return await withSessionNote(ctx, journalId, args.threadId, await runImport(ctx, journalId, args.csv, args.fileName));
  },
});

async function withSessionNote(ctx: ActionCtx, journalId: Id<"journals">, threadId: string | undefined, result: ImportView) {
  if (threadId) await ctx.runMutation(internal.imports.noteInSession, { journalId, threadId, importId: result.id });
  return result;
}

/** The "[Import]" line for a session: what came in, which days, what needs the trader. */
export function importNote(d: ImportView) {
  const file = d.fileName ? ` ${d.fileName}` : "";
  if (d.status === "failed") return `[Import] The tradebook${file} could not be imported: ${d.error ?? "unknown error"} (import id ${d.id}).`;
  const c = d.counts;
  const fills = c.inserted + c.updated + c.unchanged;
  const parts = [`${c.inserted} new`, c.updated ? `${c.updated} updated` : null, c.unchanged ? `${c.unchanged} already in the journal` : null]
    .filter(Boolean)
    .join(", ");
  const dates = d.tradingDates;
  const span = dates.length === 0 ? "" : dates.length === 1 ? ` for ${shortDate(dates[0])}` : ` for ${shortDate(dates[0])} to ${shortDate(dates[dates.length - 1])}`;
  const extra = [
    c.mergedEntries ? `${c.mergedEntries} chat entr${c.mergedEntries === 1 ? "y" : "ies"} matched to broker fills` : null,
    c.questions ? `${c.questions} open question${c.questions === 1 ? "" : "s"} about matching` : null,
    c.invalidRows ? `${c.invalidRows} row${c.invalidRows === 1 ? "" : "s"} skipped as invalid` : null,
  ].filter(Boolean);
  return `[Import] The trader imported a tradebook${file}: ${fills} fills (${parts})${span}${extra.length ? `; ${extra.join("; ")}` : ""} (import id ${d.id}).`;
}

export const checkSession = internalQuery({
  args: { journalId: v.id("journals"), threadId: v.string() },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.journalId, args.threadId);
    return null;
  },
});

/** Save the import's result in the session as a system note. It doesn't start a reply. */
export const noteInSession = internalMutation({
  args: { journalId: v.id("journals"), threadId: v.string(), importId: v.id("imports") },
  handler: async (ctx, args): Promise<string | null> => {
    const session = await requireSession(ctx, args.journalId, args.threadId);
    const doc = await ctx.db.get("imports", args.importId);
    if (!doc || doc.journalId !== args.journalId) return null;
    const { messageId } = await saveMessage(ctx, components.agent, {
      threadId: session.threadId,
      userId: args.journalId,
      message: { role: "system", content: importNote(importView(doc)) },
    });
    // The trader ran /import in this session, so it isn't unread for them.
    const now = Date.now();
    await ctx.db.patch("chatThreads", session._id, { lastActivityAt: now, lastReadAt: now, archived: false });
    return messageId;
  },
});

/**
 * Admin-only smoke test (dashboard or `npx convex run`): import as the `dev-smoke|<owner>` trader used by
 * chat.devSendMessage, without a Clerk session.
 */
export const devImportZerodhaCsv = internalAction({
  args: { csv: v.string(), owner: v.optional(v.string()) },
  handler: async (ctx, args): Promise<ImportView> => {
    const { journalId } = await ctx.runMutation(internal.journals.devEnsureDefault, { owner: args.owner });
    return await runImport(ctx, journalId, args.csv, "dev-smoke.csv");
  },
});

export const listImports = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const docs = await ctx.db
      .query("imports")
      .withIndex("by_journalId", (q) => q.eq("journalId", journalId))
      .order("desc")
      .take(50);
    return docs.map(importView);
  },
});

export const getImport = query({
  args: { journalId: v.id("journals"), importId: v.id("imports") },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const doc = await ctx.db.get("imports", args.importId);
    return doc && doc.journalId === journalId ? importView(doc) : null;
  },
});

// ---- Pipeline -----------------------------------------------------------------

export async function runImport(
  ctx: ActionCtx,
  journalId: Id<"journals">,
  csv: string,
  fileName?: string,
  storageId?: Id<"_storage">,
): Promise<ImportView> {
  let parsed: ReturnType<typeof parseZerodhaTradebook>;
  try {
    parsed = parseZerodhaTradebook(csv);
  } catch (e) {
    if (!(e instanceof TradebookFormatError)) throw e;
    return await ctx.runMutation(internal.imports.recordFailedImport, { journalId, fileName, storageId, error: e.message });
  }
  const importId: Id<"imports"> = await ctx.runMutation(internal.imports.startImport, {
    journalId,
    fileName,
    storageId,
    rows: parsed.totalRows,
  });
  const totals = { inserted: 0, updated: 0, unchanged: 0 };
  try {
    for (let i = 0; i < parsed.fills.length; i += CHUNK) {
      const c = await ctx.runMutation(internal.imports.ingestChunk, {
        journalId,
        importId,
        fills: parsed.fills.slice(i, i + CHUNK),
      });
      totals.inserted += c.inserted;
      totals.updated += c.updated;
      totals.unchanged += c.unchanged;
    }
  } catch (e) {
    await ctx.runMutation(internal.imports.markFailed, {
      importId,
      error: e instanceof Error ? e.message : String(e),
    });
    if (!isExpected(e)) {
      const ownerId = await ctx.runQuery(internal.journals.ownerOf, { journalId });
      await reportError(e, { flow: "import", fn: "imports:runImport", userId: telemetryUserId(ownerId), code: "ingest_failed" });
    }
    throw e;
  }
  const dates = [...new Set(parsed.fills.map((f: ZerodhaFill) => f.tradingDate))].sort();
  return await ctx.runMutation(internal.imports.finishImport, {
    journalId,
    importId,
    ...totals,
    duplicateRowsInFile: parsed.duplicateRowsInFile,
    rowErrors: parsed.errors,
    tradingDates: dates,
  });
}

const emptyCounts = {
  rows: 0,
  inserted: 0,
  updated: 0,
  unchanged: 0,
  duplicateRowsInFile: 0,
  invalidRows: 0,
  mergedEntries: 0,
  questions: 0,
};

export const recordFailedImport = internalMutation({
  args: { journalId: v.id("journals"), fileName: v.optional(v.string()), storageId: v.optional(v.id("_storage")), error: v.string() },
  handler: async (ctx, args) => {
    const id = await ctx.db.insert("imports", {
      journalId: args.journalId,
      broker: "zerodha",
      fileName: args.fileName,
      storageId: args.storageId,
      status: "failed",
      error: args.error,
      counts: emptyCounts,
      rowErrors: [],
      tradingDates: [],
      completedAt: Date.now(),
    });
    return importView((await ctx.db.get("imports", id))!);
  },
});

export const startImport = internalMutation({
  args: { journalId: v.id("journals"), fileName: v.optional(v.string()), storageId: v.optional(v.id("_storage")), rows: v.number() },
  handler: async (ctx, args) => {
    return await ctx.db.insert("imports", {
      journalId: args.journalId,
      broker: "zerodha",
      fileName: args.fileName,
      storageId: args.storageId,
      status: "processing",
      counts: { ...emptyCounts, rows: args.rows },
      rowErrors: [],
      tradingDates: [],
    });
  },
});

export const ingestChunk = internalMutation({
  args: { journalId: v.id("journals"), importId: v.id("imports"), fills: v.array(vFill) },
  handler: async (ctx, args) => {
    const counts = { inserted: 0, updated: 0, unchanged: 0 };
    for (const fill of args.fills) {
      counts[await J.upsertZerodhaFill(ctx, args.journalId, args.importId, fill)]++;
    }
    return counts;
  },
});

export const markFailed = internalMutation({
  args: { importId: v.id("imports"), error: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch("imports", args.importId, { status: "failed", error: args.error, completedAt: Date.now() });
    return null;
  },
});

export const finishImport = internalMutation({
  args: {
    journalId: v.id("journals"),
    importId: v.id("imports"),
    inserted: v.number(),
    updated: v.number(),
    unchanged: v.number(),
    duplicateRowsInFile: v.number(),
    rowErrors: v.array(vRowError),
    tradingDates: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const doc = (await ctx.db.get("imports", args.importId))!;
    const rec = await J.reconcileDates(ctx, args.journalId, args.tradingDates, args.importId);
    await ctx.db.patch("imports", args.importId, {
      status: "completed",
      counts: {
        rows: doc.counts.rows,
        inserted: args.inserted,
        updated: args.updated,
        unchanged: args.unchanged,
        duplicateRowsInFile: args.duplicateRowsInFile,
        invalidRows: args.rowErrors.length,
        mergedEntries: rec.merged,
        questions: rec.questions,
      },
      rowErrors: args.rowErrors.slice(0, MAX_ROW_ERRORS),
      tradingDates: args.tradingDates,
      completedAt: Date.now(),
    });
    await track(ctx, args.journalId, "tradebook_imported", {
      broker: "zerodha",
      rows: doc.counts.rows,
      inserted: args.inserted,
      updated: args.updated,
      unchanged: args.unchanged,
      invalid_rows: args.rowErrors.length,
      merged_entries: rec.merged,
      questions: rec.questions,
      trading_days: args.tradingDates.length,
    });
    return importView((await ctx.db.get("imports", args.importId))!);
  },
});
