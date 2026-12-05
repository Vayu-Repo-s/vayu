// The Vayu MCP server's bridge into Convex (decided with the user 2026-11-28: a shared service secret, no admin
// key, and the trader's OAuth token is never passed on). The MCP server verifies the trader's Clerk OAuth token,
// then calls POST /mcp/v1 (http.ts) with MCP_SERVICE_SECRET and the verified owner (`<Clerk issuer>|<user id>`,
// the same tokenIdentifier the web app uses). Every op re-checks, on every call, that the journal belongs to that
// owner. Feature 1 (live visualization) is read-only. Feature 2 (tradebook import) writes a Zerodha tradebook CSV,
// through the same pipeline as the web import, into the verified owner's journal. Feature 3 (mcpNotes.ts) saves,
// corrects and reads one-line trade and day notes in the journal's existing notes. Nothing here builds
// or edits dashboards (AI actions stay in the Vayu app).
//
// Import arrives one of two ways, both files only (decided with the user 2026-11-28; the model never passes CSV
// text): the in-chat picker (an app-only tool, owner from the bearer token), or a one-time upload link
// (`uploadLinkCreate` for the verified owner; `uploadLinkInfo`/`uploadLinkImport` act for the owner and journal the
// link was made for, never for a caller-supplied owner).

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { env, internalMutation, internalQuery, type ActionCtx, type QueryCtx } from "./_generated/server";
import { importView, runImport, type ImportView } from "./imports";
import { dashboardContext, getDashboards, getOpenUIClient, openuiUserId } from "./lib/dashboards";
import { ensureDefaultJournal, journalsOf, journalView, type JournalRef, type JournalView } from "./lib/journals";
import { weekOf } from "./lib/review";
import { toConvexError, type MainView } from "./lib/mainDashboard";
import { noteCorrect, noteSave, notesGet } from "./mcpNotes";

/** Ops the HTTP route accepts. Anything else is bad_request. */
export const MCP_OPS = [
  "listJournals",
  "dashboardView",
  "dashboardQuery",
  "dashboardSession",
  "importFile",
  "importStatus",
  "uploadLinkCreate",
  "uploadLinkInfo",
  "uploadLinkImport",
  "noteSave",
  "noteCorrect",
  "notesGet",
] as const;
export type McpOp = (typeof MCP_OPS)[number];

/** Largest tradebook accepted over MCP (characters of CSV text): about a year of active trading. */
// 4 MB: the MCP server's HTTP transport refuses request bodies over 4 MiB, so a bigger file could never arrive.
export const MAX_CSV_CHARS = 4_000_000;
/** One-time upload links last 15 minutes. */
export const UPLOAD_LINK_TTL_MS = 15 * 60 * 1000;
/** A claimed link whose upload never finished (crash) can be used again after this. */
const CLAIM_STALE_MS = 5 * 60 * 1000;

const unauthenticated = (): never => {
  throw new ConvexError({ code: "unauthenticated", message: "Sign in to use your journal." });
};

/**
 * The owner the MCP server verified: a Clerk user of this deployment's issuer, or (dev only, with
 * MCP_ALLOW_DEV_OWNERS=true) an admin smoke-test owner `dev-smoke|<name>`.
 */
export function checkOwner(owner: unknown): string {
  if (typeof owner !== "string" || owner.length > 300) return unauthenticated();
  const issuer = env.CLERK_JWT_ISSUER_DOMAIN?.replace(/\/+$/, "");
  if (issuer && owner.startsWith(`${issuer}|`) && /^user_[A-Za-z0-9]+$/.test(owner.slice(issuer.length + 1))) return owner;
  if (env.MCP_ALLOW_DEV_OWNERS === "true" && /^dev-smoke\|[A-Za-z0-9_-]{1,40}$/.test(owner)) return owner;
  return unauthenticated();
}

const notFound = (): never => {
  throw new ConvexError({ code: "not_found", message: "Journal not found." });
};

/** The owner's journal: the one asked for (any id string is checked), or their default (oldest active). */
async function journalFor(ctx: QueryCtx, owner: string, journalId: string | null | undefined): Promise<Doc<"journals">> {
  if (journalId) {
    const id = ctx.db.normalizeId("journals", journalId);
    const journal = id ? await ctx.db.get("journals", id) : null;
    if (!journal || journal.ownerId !== owner || journal.status === "deleting") return notFound();
    return journal;
  }
  const active = await journalsOf(ctx, owner, "active");
  return active[0] ?? notFound();
}

/** The owner's journals, oldest first: active, then archived. */
export const journalsFor = internalQuery({
  args: { owner: v.string() },
  handler: async (ctx, { owner }): Promise<JournalView[]> => {
    const active = await journalsOf(ctx, owner, "active");
    const archived = await journalsOf(ctx, owner, "archived");
    const defaultId = active[0]?._id ?? null;
    return [...active, ...archived].sort((a, b) => a.createdAt - b.createdAt).map((j) => journalView(j, defaultId));
  },
});

type ResolvedJournal = JournalRef & { name: string; status: "active" | "archived" };
const resolved = (j: Doc<"journals">): ResolvedJournal => ({
  journalId: j._id,
  ownerId: j.ownerId,
  name: j.name,
  status: j.status === "archived" ? "archived" : "active",
});

/** Check ownership and resolve the journal (the default when omitted). */
export const resolveJournal = internalQuery({
  args: { owner: v.string(), journalId: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { owner, journalId }): Promise<ResolvedJournal> => resolved(await journalFor(ctx, owner, journalId)),
});

/**
 * For writes: the journal asked for (ownership checked), or the default, creating "My journal" for a trader who
 * has none yet (as the web app's ensureDefault does on first sign-in).
 */
export const resolveJournalForWrite = internalMutation({
  args: { owner: v.string(), journalId: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { owner, journalId }): Promise<ResolvedJournal> => {
    if (journalId) return resolved(await journalFor(ctx, owner, journalId));
    const { journalId: id } = await ensureDefaultJournal(ctx, owner);
    return resolved((await ctx.db.get("journals", id))!);
  },
});

type Period = { period: string | null; fromDate: string | null; toDate: string | null };

/**
 * Everything the chat result needs without running the layout: the journal, the saved main dashboard's status
 * and id, and the same period data the default layout's cards read (get_pnl, get_activity, get_trade_limit).
 * Read-only; never builds a dashboard (an AI action, done in the Vayu app).
 */
async function dashboardView(ctx: ActionCtx, j: ResolvedJournal, period: Period) {
  const range = { journalId: j.journalId, ...period };
  const [main, pnl, activity, tradeLimit] = await Promise.all([
    ctx.runQuery(internal.dashboards.mainFor, { journalId: j.journalId }),
    ctx.runQuery(internal.dashboardData.pnlRange, range),
    ctx.runQuery(internal.dashboardData.activity, range),
    ctx.runQuery(internal.dashboardData.tradeLimitRange, range),
  ]);
  return {
    journal: { id: j.journalId as string, name: j.name, status: j.status },
    dashboard: main as MainView,
    pnl,
    activity: { countingRuleText: activity.countingRuleText, totals: activity.totals, days: activity.days },
    tradeLimit,
  };
}

/** The saved layout's interpreter, exactly as the web renderer runs it (`dashboards.interpret`). */
async function dashboardQuery(ctx: ActionCtx, j: ResolvedJournal, request: { id?: string; version?: string; name: string; arguments?: Record<string, unknown> }) {
  try {
    return await getDashboards().interpreter.execute(request, dashboardContext(ctx, j), { timeoutMs: 30_000 });
  } catch (e) {
    toConvexError(e);
  }
}

/**
 * What the embedded view needs to open the saved layout at OpenUI Cloud: a short-lived frontend token for this
 * trader (as `dashboards.frontendToken`) and the dashboard id. App-only on the MCP side: never shown to the model.
 */
async function dashboardSession(ctx: ActionCtx, j: ResolvedJournal) {
  const main: MainView = await ctx.runQuery(internal.dashboards.mainFor, { journalId: j.journalId });
  try {
    const t = await getOpenUIClient().createFrontendToken({ userId: openuiUserId(j.ownerId) });
    return { journalId: j.journalId as string, dashboardId: main.dashboardId, status: main.status, token: t.token, expiresAt: t.expires_at };
  } catch (e) {
    toConvexError(e);
  }
}

// ---- Tradebook import (feature 2) -----------------------------------------------

/** The week to show after an import: the one holding the newest imported trading date, else this week. */
function weekAfter(imp: ImportView | null): Period {
  const last = imp?.tradingDates.at(-1);
  return last ? { period: null, ...weekOf(last) } : { period: "this_week", fromDate: null, toDate: null };
}

function csvArg(args: Record<string, unknown>): { csv: string; fileName: string | undefined } {
  const csv = args.csv;
  if (typeof csv !== "string" || !csv.trim()) throw new ConvexError({ code: "bad_request", message: "The file is empty." });
  if (csv.length > MAX_CSV_CHARS)
    throw new ConvexError({ code: "too_large", message: "This file is over 4 MB. Export a shorter date range from Zerodha Console and import it in parts." });
  const name = typeof args.fileName === "string" ? args.fileName.trim().slice(0, 200) : "";
  return { csv, fileName: name || undefined };
}

/** Import a tradebook picked in the chat's file picker into the verified owner's journal, then show its week. */
async function importFile(ctx: ActionCtx, j: ResolvedJournal, args: Record<string, unknown>) {
  const { csv, fileName } = csvArg(args);
  const imp = await runImport(ctx, j.journalId, csv, fileName ?? "tradebook.csv");
  logImport("picker", j, imp);
  return { import: imp, week: await dashboardView(ctx, j, weekAfter(imp)) };
}

/** The journal's latest import (any route) and the week it covers: what the model reports after a link upload. */
async function importStatus(ctx: ActionCtx, j: ResolvedJournal) {
  const imp: ImportView | null = await ctx.runQuery(internal.mcp.latestImport, { journalId: j.journalId });
  return { import: imp, week: await dashboardView(ctx, j, weekAfter(imp)) };
}

function logImport(route: string, j: ResolvedJournal, imp: ImportView) {
  console.log(JSON.stringify({ event: "mcp_import", route, journalId: j.journalId, status: imp.status, counts: imp.counts }));
}

export const latestImport = internalQuery({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }): Promise<ImportView | null> => {
    const d = await ctx.db.query("imports").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).order("desc").first();
    return d ? importView(d) : null;
  },
});

async function sha256(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Make a one-time upload link for the verified owner's journal. Only the token's hash is stored. */
async function uploadLinkCreate(ctx: ActionCtx, j: ResolvedJournal) {
  const token = newToken();
  const expiresAt = await ctx.runMutation(internal.mcp.storeUploadLink, { tokenHash: await sha256(token), ownerId: j.ownerId, journalId: j.journalId });
  return { token, expiresAt, journal: { id: j.journalId as string, name: j.name } };
}

export const storeUploadLink = internalMutation({
  args: { tokenHash: v.string(), ownerId: v.string(), journalId: v.id("journals") },
  handler: async (ctx, args): Promise<number> => {
    const now = Date.now();
    // Tidy this journal's expired links as new ones are made.
    for (const old of await ctx.db.query("mcpUploadLinks").withIndex("by_journalId", (q) => q.eq("journalId", args.journalId)).take(50))
      if (old.expiresAt < now - UPLOAD_LINK_TTL_MS) await ctx.db.delete("mcpUploadLinks", old._id);
    const expiresAt = now + UPLOAD_LINK_TTL_MS;
    await ctx.db.insert("mcpUploadLinks", { ...args, expiresAt });
    return expiresAt;
  },
});

type LinkState = "ready" | "used" | "expired";
const linkNotFound = (): never => {
  throw new ConvexError({ code: "not_found", message: "This upload link isn't valid. Ask Vayu in your chat for a new one." });
};

/** A link and its journal, if the journal still belongs to the trader the link was made for. */
async function linkFor(ctx: QueryCtx, tokenHash: string) {
  const link = await ctx.db.query("mcpUploadLinks").withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash)).unique();
  if (!link) return linkNotFound();
  const journal = await ctx.db.get("journals", link.journalId);
  if (!journal || journal.ownerId !== link.ownerId || journal.status === "deleting") return linkNotFound();
  const state: LinkState = link.usedAt ? "used" : link.expiresAt <= Date.now() ? "expired" : "ready";
  return { link, journal, state };
}

/** What the upload page shows before the trader picks a file. Reveals only the journal's name. */
export const uploadLinkState = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }) => {
    const { link, journal, state } = await linkFor(ctx, tokenHash);
    return { status: state, journalName: journal.name, expiresAt: link.expiresAt };
  },
});

/** Claim a ready link for one upload; refuses used, expired and in-progress links. */
export const claimUploadLink = internalMutation({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }): Promise<{ linkId: Id<"mcpUploadLinks">; journal: ResolvedJournal }> => {
    const { link, journal, state } = await linkFor(ctx, tokenHash);
    if (state === "used")
      throw new ConvexError({ code: "link_used", message: "This link has already imported a file. Ask Vayu in your chat for a new link to import another." });
    if (state === "expired") throw new ConvexError({ code: "link_expired", message: "This link has expired (links last 15 minutes). Ask Vayu in your chat for a new one." });
    if (link.claimedAt && link.claimedAt > Date.now() - CLAIM_STALE_MS)
      throw new ConvexError({ code: "conflict", message: "A file is already being imported with this link. Wait for it to finish." });
    await ctx.db.patch("mcpUploadLinks", link._id, { claimedAt: Date.now() });
    return { linkId: link._id, journal: resolved(journal) };
  },
});

/** Close the claim: a completed import uses the link up; a rejected file frees it to try again. */
export const releaseUploadLink = internalMutation({
  args: { linkId: v.id("mcpUploadLinks"), importId: v.optional(v.id("imports")), used: v.boolean() },
  handler: async (ctx, { linkId, importId, used }) => {
    await ctx.db.patch("mcpUploadLinks", linkId, used ? { usedAt: Date.now(), importId, claimedAt: undefined } : { claimedAt: undefined });
    return null;
  },
});

function tokenArg(args: Record<string, unknown>): string {
  const t = args.token;
  if (typeof t !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(t)) return linkNotFound();
  return t;
}

/** Import through a one-time link, for the owner and journal the link was made for. */
async function uploadLinkImport(ctx: ActionCtx, args: Record<string, unknown>) {
  const tokenHash = await sha256(tokenArg(args));
  const { csv, fileName } = csvArg(args);
  const { linkId, journal } = await ctx.runMutation(internal.mcp.claimUploadLink, { tokenHash });
  let imp: ImportView | null = null;
  try {
    checkOwner(journal.ownerId); // still an owner this deployment accepts (e.g. dev owners switched off since)
    imp = await runImport(ctx, journal.journalId, csv, fileName ?? "tradebook.csv");
  } finally {
    const used = imp?.status === "completed";
    await ctx.runMutation(internal.mcp.releaseUploadLink, { linkId, used, ...(used && imp ? { importId: imp.id } : {}) });
  }
  logImport("link", journal, imp!);
  return { import: imp!, journal: { name: journal.name } };
}

const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);

/** Run one op for a verified owner (http.ts). Errors are thrown as ConvexError. */
export async function runOp(ctx: ActionCtx, op: unknown, rawOwner: unknown, args: Record<string, unknown>): Promise<unknown> {
  if (!MCP_OPS.includes(op as McpOp)) throw new ConvexError({ code: "bad_request", message: `Unknown op: ${String(op)}` });
  // Link ops act for the link's own owner and journal; any owner sent with them is ignored.
  if (op === "uploadLinkInfo") return ctx.runQuery(internal.mcp.uploadLinkState, { tokenHash: await sha256(tokenArg(args)) });
  if (op === "uploadLinkImport") return uploadLinkImport(ctx, args);
  const owner = checkOwner(rawOwner);
  if (op === "listJournals") return ctx.runQuery(internal.mcp.journalsFor, { owner });
  if (op === "importFile" || op === "uploadLinkCreate" || op === "noteSave") {
    const w = await ctx.runMutation(internal.mcp.resolveJournalForWrite, { owner, journalId: str(args.journalId) });
    if (op === "noteSave") return noteSave(ctx, w, args);
    return op === "importFile" ? importFile(ctx, w, args) : uploadLinkCreate(ctx, w);
  }
  const j = await ctx.runQuery(internal.mcp.resolveJournal, { owner, journalId: str(args.journalId) });
  if (op === "dashboardView") return dashboardView(ctx, j, { period: str(args.period), fromDate: str(args.fromDate), toDate: str(args.toDate) });
  if (op === "dashboardSession") return dashboardSession(ctx, j);
  if (op === "importStatus") return importStatus(ctx, j);
  if (op === "noteCorrect") return noteCorrect(ctx, j, args);
  if (op === "notesGet") return notesGet(ctx, j, args);
  const r = args.request as Record<string, unknown> | undefined;
  if (!r || typeof r !== "object" || typeof r.name !== "string" || !r.name) throw new ConvexError({ code: "bad_request", message: "request.name is required." });
  return dashboardQuery(ctx, j, {
    name: r.name,
    ...(typeof r.id === "string" ? { id: r.id } : {}),
    ...(typeof r.version === "string" ? { version: r.version } : {}),
    ...(r.arguments && typeof r.arguments === "object" && !Array.isArray(r.arguments) ? { arguments: r.arguments as Record<string, unknown> } : {}),
  });
}
