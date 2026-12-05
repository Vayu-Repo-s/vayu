"use node";
// The workbook download (feature 9, backend.md §7.21): renders the report the preview shows into an .xlsx with
// ExcelJS, stores it, and returns a link that lasts a day. Free: it's the trader's own data.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import { isExpected, reportError, telemetryUserId } from "./lib/telemetry";
import { requireOwner } from "./lib/auth";

import { renderXlsx, xlsxFilename } from "./lib/xlsx";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type Download = { url: string; filename: string; expiresAt: number; version: number };

async function download(ctx: ActionCtx, ownerId: string, journalId: Id<"journals">, workbookId: Id<"workbooks">): Promise<Download> {
  try {
    return await render(ctx, journalId, ownerId, workbookId);
  } catch (e) {
    if (!isExpected(e)) await reportError(e, { flow: "export", fn: "workbookXlsx:downloadXlsx", userId: telemetryUserId(ownerId), code: "export_failed" });
    throw e;
  }
}

async function render(ctx: ActionCtx, journalId: Id<"journals">, ownerId: string, workbookId: Id<"workbooks">): Promise<Download> {
  const { version, report } = await ctx.runQuery(internal.workbooks.reportForDownload, { ownerId, journalId, workbookId });
  const bytes = await renderXlsx(report);
  const storageId = await ctx.storage.store(new Blob([bytes as BlobPart], { type: XLSX_TYPE }));
  const { url, expiresAt } = await ctx.runMutation(internal.workbooks.recordFile, { journalId, workbookId, storageId, version });
  return { url, filename: xlsxFilename(report), expiresAt, version };
}

/** Make the .xlsx of a workbook from the journal's data now. Returns a download link valid for 24 hours. */
export const downloadXlsx = action({
  args: { journalId: v.id("journals"), workbookId: v.id("workbooks") },
  handler: async (ctx, { journalId, workbookId }): Promise<Download> => download(ctx, await requireOwner(ctx), journalId, workbookId),
});

/** Dev smoke (admin only): download a dev-smoke trader's workbook. */
export const devDownloadXlsx = internalAction({
  args: { owner: v.optional(v.string()), journalId: v.id("journals"), workbookId: v.id("workbooks") },
  handler: async (ctx, args): Promise<Download> => download(ctx, `dev-smoke|${args.owner ?? "default"}`, args.journalId, args.workbookId),
});
