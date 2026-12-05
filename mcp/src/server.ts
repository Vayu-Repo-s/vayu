// Vayu MCP server. Feature 1: live visualization (read-only). Feature 2: Zerodha tradebook import, files only (the
// model never passes CSV text, decided with the user 2026-11-28): an in-chat file picker where the host shows MCP
// Apps, and a one-time upload link (15 minutes, one import, bound to the trader and journal) served on this server.
//
// - vayu_list_journals, vayu_show_dashboard: visible to the model. Results carry journal figures and a link to the
//   web app; never a credential.
// - vayu_dashboard_session, vayu_dashboard_query: app-only (hidden from the model), called by the embedded
//   dashboard view to open the saved OpenUI layout and run its data tools, exactly as the web renderer does.
// - vayu_save_note, vayu_correct_note, vayu_get_notes (feature 3): one-line trade and day notes in the trader's
//   words, in the journal's existing notes. Trades are resolved in Convex, in IST; an unclear trade writes nothing.
// Every call is for the owner verified from the bearer token, and Convex re-checks journal ownership per request.

import { existsSync, readFileSync } from "node:fs";
import { FastMCP, ResourceResult, ToolResult } from "@prefecthq/fastmcp-ts/server";
import { z } from "zod";
import { makeAuth, ownerOf } from "./auth.js";
import { loadConfig } from "./config.js";
import { BridgeError, bridge } from "./convex.js";
import { dashboardText, importText, type DashboardView, type ImportView } from "./format.js";
import { choiceText, correctText, notesText, saveText, type CorrectResult, type NotesResult, type SaveResult } from "./notes.js";
import { uploadRoutes } from "./upload.js";

const config = loadConfig();
const call = bridge(config);
const VIEW_URI = "ui://vayu/dashboard.html";
const VIEW_MIME = "text/html;profile=mcp-app";
const hasView = existsSync(config.viewFile);
const hasImportView = existsSync(config.importViewFile);
const IMPORT_VIEW_URI = "ui://vayu/import.html";

const server = new FastMCP({
  name: "Vayu",
  version: "0.1.0",
  instructions:
    "Vayu is the trader's journal for Indian markets. Use vayu_show_dashboard to show their saved dashboard for a period " +
    "(default this week). P&L is realized, FIFO, before charges, in INR; when P&L is partial or unknown, say so: never " +
    "treat unknown as zero. To import trades, call vayu_import_tradebook: the trader picks their Zerodha tradebook CSV " +
    "in the chat or opens the one-time link it returns. Never pass file contents to a tool. After a link upload, call " +
    "vayu_import_status to report what was added and show the week. When the trader states a note about a trade or a day " +
    "(why they entered, a mistake, that they stayed out), save it with vayu_save_note in their own words, unchanged. If " +
    "it returns needs_choice, nothing was saved: ask the trader which trade they meant, then save with that executionId. " +
    "Correct a note only when the trader asks, with vayu_correct_note. Use vayu_get_notes to recall notes in a new chat. " +
    "Only the import and note tools write to the journal; nothing deletes notes.",
  auth: makeAuth(config),
});

const owner = () => ownerOf(server.getContext().auth);

/** A tool error the model and the trader can read; keeps internal detail out. */
function failure(e: unknown): ToolResult {
  const message = e instanceof BridgeError ? e.message : "Vayu couldn't complete that request.";
  if (!(e instanceof BridgeError)) console.error(JSON.stringify({ event: "mcp_tool_failed", message: e instanceof Error ? e.message : String(e) }));
  return new ToolResult({ isError: true, content: [{ type: "text", text: message }] });
}

const journalId = z.string().min(1).max(64).optional().describe("Journal id from vayu_list_journals. Omit for the default journal.");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodInput = {
  journalId,
  period: z
    .string()
    .max(32)
    .optional()
    .describe("this_week (default), last_week, this_month, last_month, last_7d / last_30d (any Nd up to 92), or a month YYYY-MM."),
  fromDate: isoDate.optional().describe("Custom range start, YYYY-MM-DD (IST). Use with toDate instead of period. At most 92 days."),
  toDate: isoDate.optional().describe("Custom range end, YYYY-MM-DD (IST)."),
};

server.tool(
  {
    name: "vayu_list_journals",
    title: "List my Vayu journals",
    description: "List the trader's Vayu journals (up to 3), with which one is the default. Read-only.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({}),
  },
  async () => {
    try {
      const journals = await call<{ id: string; name: string; status: string; isDefault: boolean }[]>("listJournals", owner());
      const text = journals.length
        ? journals.map((j) => `- ${j.name}${j.isDefault ? " (default)" : ""}${j.status === "archived" ? " (archived)" : ""}: \`${j.id}\``).join("\n")
        : "No journals yet. Open Vayu to start one.";
      return new ToolResult({ content: [{ type: "text", text }], structuredContent: { journals } });
    } catch (e) {
      return failure(e);
    }
  },
);

server.tool(
  {
    name: "vayu_show_dashboard",
    title: "Show my Vayu dashboard",
    description:
      "Show the trader's saved Vayu dashboard for a period (default this week): realized P&L per day (FIFO, before " +
      "charges, INR, with partial and unknown P&L marked), trades opened and the daily trade limit. Read-only. " +
      "Re-run it to refresh after the journal changes. The view already draws the charts, so don't redraw them in the reply.",
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    input: z.object({ ...periodInput, metric: z.enum(["pnl", "activity", "limit"]).optional().describe("Only when the trader asks for exactly one chart (e.g. \"just my P&L\"). Omit it for the dashboard, a week or any overview: one call then shows every card side by side. Never call this tool once per metric.") }),
    ...(hasView ? { ui: { resourceUri: VIEW_URI } } : {}),
  },
  async (args) => {
    try {
      const view = await call<DashboardView>("dashboardView", owner(), args);
      const webUrl = `${config.appUrl}/?view=dashboard`;
      return new ToolResult({
        content: [{ type: "text", text: dashboardText(view, webUrl, hasView && view.dashboard.status === "ready") }],
        structuredContent: { ...view, webUrl, request: { metric: args.metric, period: args.period ?? null, fromDate: args.fromDate ?? null, toDate: args.toDate ?? null } },
      });
    } catch (e) {
      return failure(e);
    }
  },
);

server.tool(
  {
    name: "vayu_dashboard_session",
    title: "Open the saved dashboard (view only)",
    description: "App-only. A short-lived OpenUI frontend token and the saved dashboard id, for the embedded view.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({ journalId }),
    ui: { visibility: ["app"] },
  },
  async (args) => {
    try {
      const s = await call<Record<string, unknown>>("dashboardSession", owner(), args);
      return new ToolResult({ content: [{ type: "text", text: "Dashboard session ready." }], structuredContent: s });
    } catch (e) {
      return failure(e);
    }
  },
);

server.tool(
  {
    name: "vayu_dashboard_query",
    title: "Load dashboard data (view only)",
    description: "App-only. Runs one of the saved layout's read-only data tools (the OpenUI interpreter request).",
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: z.object({
      journalId,
      request: z.object({
        name: z.string().min(1).max(64),
        id: z.string().max(128).optional(),
        version: z.string().max(64).optional(),
        arguments: z.record(z.string(), z.unknown()).optional(),
      }),
    }),
    ui: { visibility: ["app"] },
  },
  async (args) => {
    try {
      const result = await call<unknown>("dashboardQuery", owner(), args);
      return new ToolResult({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: { result } });
    } catch (e) {
      return failure(e);
    }
  },
);

const webUrl = () => `${config.appUrl}/?view=dashboard`;
type WeekResult = { import: ImportView | null; week: DashboardView };

/** Text and structured result for an import and the week it covers (the dashboard view renders the week). */
function importResult(r: WeekResult): ToolResult {
  const w = r.week;
  const head = r.import ? importText(r.import, w.journal.name) : `No imports into ${w.journal.name} yet.`;
  return new ToolResult({
    content: [{ type: "text", text: `${head}\n\n${dashboardText(w, webUrl(), hasView && w.dashboard.status === "ready")}` }],
    structuredContent: {
      ...w,
      webUrl: webUrl(),
      request: { period: w.pnl.period === "custom" ? null : w.pnl.period, fromDate: w.pnl.fromDate, toDate: w.pnl.toDate },
      import: r.import,
    },
  });
}

server.tool(
  {
    name: "vayu_import_tradebook",
    title: "Import my Zerodha tradebook",
    description:
      "Start importing the trader's Zerodha tradebook CSV (Zerodha Console → Reports → Tradebook) into their Vayu " +
      "journal. Shows a file picker in the chat where supported and returns a one-time upload link (15 minutes, one " +
      "import) as a fallback. Do not pass file contents: the trader chooses the file. Fills already in the journal " +
      "aren't added twice.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    input: z.object({ journalId }),
    ...(hasImportView ? { ui: { resourceUri: IMPORT_VIEW_URI } } : {}),
  },
  async (args) => {
    try {
      const link = await call<{ token: string; expiresAt: number; journal: { id: string; name: string } }>("uploadLinkCreate", owner(), args);
      const url = `${config.baseUrl}/upload?t=${link.token}`;
      const text = [
        `Ready to import a Zerodha tradebook into **${link.journal.name}**.`,
        "",
        "1. Download the tradebook CSV from Zerodha Console → Reports → Tradebook.",
        `2. ${hasImportView ? "Choose the file in the picker shown with this message, or open" : "Open"} this one-time upload link in your browser: ${url}`,
        "   It works once, for 15 minutes, on this computer.",
        "",
        "After uploading through the link, ask me to check the import.",
      ].join("\n");
      return new ToolResult({
        content: [{ type: "text", text }],
        structuredContent: { journal: link.journal, upload: { url, expiresAt: link.expiresAt }, maxBytes: 4_000_000 },
      });
    } catch (e) {
      return failure(e);
    }
  },
);

server.tool(
  {
    name: "vayu_import_file",
    title: "Import the chosen tradebook (view only)",
    description: "App-only. Imports the CSV the trader picked in the import view, then returns the import report and its week.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    input: z.object({ journalId, csv: z.string().min(1).max(4_000_000), fileName: z.string().max(200).optional() }),
    ui: { visibility: ["app"] },
  },
  async (args) => {
    try {
      return importResult(await call<WeekResult>("importFile", owner(), args));
    } catch (e) {
      return failure(e);
    }
  },
);

server.tool(
  {
    name: "vayu_import_status",
    title: "Check my latest Vayu import",
    description:
      "Report the trader's latest tradebook import (fills added, already present, rows that need attention) and show " +
      "the week it covers on their saved dashboard. Read-only. Use it after an upload through the one-time link.",
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    input: z.object({ journalId }),
    ...(hasView ? { ui: { resourceUri: VIEW_URI } } : {}),
  },
  async (args) => {
    try {
      return importResult(await call<WeekResult>("importStatus", owner(), args));
    } catch (e) {
      return failure(e);
    }
  },
);

// ---- Feature 3: notes ------------------------------------------------------------------

const noteText = z
  .string()
  .min(1)
  .max(1000)
  .describe("The trader's words, exactly as they said them: don't summarise, fix or translate. e.g. \"I entered before my setup formed\".");
const day = z
  .string()
  .max(32)
  .optional()
  .describe("The day it's about, in IST: YYYY-MM-DD, today, yesterday, or a weekday (Thursday = the most recent Thursday). Default today.");
const tradeTarget = {
  symbol: z.string().max(40).optional().describe("The instrument the trader named, e.g. NIFTY (matches NIFTY contracts, not BANKNIFTY), RELIANCE."),
  tradeNumber: z
    .number()
    .int()
    .min(-50)
    .max(50)
    .optional()
    .describe("Its place among that day's trades in that symbol (all trades if no symbol), by entry time: 1 first, 2 second, -1 last."),
  executionId: z.string().max(64).optional().describe("The exact trade, from a needs_choice list or vayu_get_notes. Use it after the trader picks."),
};

server.tool(
  {
    name: "vayu_save_note",
    title: "Save a note to my Vayu journal",
    description:
      "Save a one-line note in the trader's own words. kind trade: about one trade, e.g. \"On Thursday's second NIFTY " +
      "trade, I entered before my setup formed\" → day Thursday, symbol NIFTY, tradeNumber 2, text \"I entered before my " +
      "setup formed\". kind day: about the day. kind stayed_out: they chose not to trade, e.g. \"My setup never appeared " +
      "today, so I stayed out\" (saved even with no trades). Vayu finds the trade in IST. If it isn't clear which trade, " +
      "the result is needs_choice with the candidates and NOTHING is saved: ask the trader, then call again with " +
      "executionId. Saving the same words again returns the note already saved, never a copy.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    input: z.object({ journalId, kind: z.enum(["trade", "day", "stayed_out"]), text: noteText, day, ...tradeTarget }),
  },
  async (args) => {
    try {
      const r = await call<SaveResult>("noteSave", owner(), args);
      const text = r.status === "needs_choice" ? choiceText(r, "vayu_save_note") : saveText(r);
      return new ToolResult({ content: [{ type: "text", text }], structuredContent: r });
    } catch (e) {
      return failure(e);
    }
  },
);

server.tool(
  {
    name: "vayu_correct_note",
    title: "Correct a note in my Vayu journal",
    description:
      "Correct a saved note, only when the trader asks: replace its words (text, in their words), and/or move a trade " +
      "note to the right trade (executionId, or day + symbol + tradeNumber) or a day note to the right day (day). " +
      "noteId comes from vayu_save_note or vayu_get_notes. An unclear trade returns needs_choice and changes nothing.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    input: z.object({ journalId, noteId: z.string().min(1).max(64), text: noteText.optional(), day, ...tradeTarget }),
  },
  async (args) => {
    try {
      const r = await call<CorrectResult>("noteCorrect", owner(), args);
      const text = r.status === "needs_choice" ? choiceText(r, "vayu_correct_note") : correctText(r);
      return new ToolResult({ content: [{ type: "text", text }], structuredContent: r });
    } catch (e) {
      return failure(e);
    }
  },
);

server.tool(
  {
    name: "vayu_get_notes",
    title: "Read my Vayu journal notes",
    description:
      "Read the trader's saved notes, each with the trade (symbol, side, entry time IST, P&L) or day it's on. Use it to " +
      "recall what they wrote, e.g. in a new chat. Default the last 7 days; at most 31. Read-only; no analysis.",
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    input: z.object({
      journalId,
      day: z.string().max(32).optional().describe("One day: YYYY-MM-DD, today, yesterday or a weekday."),
      fromDate: z.string().max(32).optional().describe("Range start (YYYY-MM-DD or a weekday), IST."),
      toDate: z.string().max(32).optional().describe("Range end, default today."),
      symbol: z.string().max(40).optional().describe("Only notes on trades in this instrument, e.g. NIFTY."),
    }),
  },
  async (args) => {
    try {
      const r = await call<NotesResult>("notesGet", owner(), args);
      return new ToolResult({ content: [{ type: "text", text: notesText(r) }], structuredContent: r });
    } catch (e) {
      return failure(e);
    }
  },
);

if (hasImportView) {
  server.resource(
    {
      uri: IMPORT_VIEW_URI,
      name: "vayu-import",
      title: "Import a Zerodha tradebook",
      mimeType: VIEW_MIME,
      ui: { csp: { connectDomains: ["https://api.thesys.dev"], resourceDomains: ["https://api.thesys.dev"] }, prefersBorder: false },
    },
    async () => new ResourceResult([{ uri: IMPORT_VIEW_URI, mimeType: VIEW_MIME, text: readFileSync(config.importViewFile, "utf8") }]),
  );
}

for (const r of uploadRoutes(config, call)) server.customRoute(r.config, r.handler);

if (hasView) {
  server.resource(
    {
      uri: VIEW_URI,
      name: "vayu-dashboard",
      title: "Vayu dashboard",
      mimeType: VIEW_MIME,
      ui: { csp: { connectDomains: ["https://api.thesys.dev"], resourceDomains: ["https://api.thesys.dev"] }, prefersBorder: false },
    },
    async () => new ResourceResult([{ uri: VIEW_URI, mimeType: VIEW_MIME, text: readFileSync(config.viewFile, "utf8") }]),
  );
} else {
  console.error(JSON.stringify({ event: "mcp_view_missing", note: "Dashboard view bundle not built; text results only." }));
}

await server.run({ transport: "http", host: config.host, port: config.port, path: config.mcpPath });
