// Browser-facing dashboard endpoints. Each journal has one main dashboard. The renderer (LiveArtifactRenderer)
// calls `interpret` for each data query (scoped to the journal passed, checked against the Clerk identity) and
// `frontendToken` to open dashboards at OpenUI Cloud (keyed by trader). Neither takes a user id.

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalAction, internalMutation, internalQuery, query, type ActionCtx, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { JournalRef } from "./lib/journals";
import { scope } from "./lib/journals";
import { dashboardContext, getDashboards, getOpenUIClient, isDataTool, openuiUserId } from "./lib/dashboards";
import { parsePinnedScript } from "./lib/charts";
import { buildMain, ensureMain as ensureMainFor, mainView, STALE_PROVISION_MS, toConvexError, type BuildResult, type MainView } from "./lib/mainDashboard";

/** Check the signed-in trader owns the journal (actions: via an internal query, which sees the identity). */
const access = (ctx: { runQuery: ActionCtx["runQuery"] }, journalId: Id<"journals">): Promise<JournalRef> =>
  ctx.runQuery(internal.journals.access, { journalId });

// ---- The journal's main dashboard -------------------------------------------------------

const rowFor = (ctx: QueryCtx, journalId: Id<"journals">) =>
  ctx.db.query("dashboards").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).unique();

/**
 * The signed-in trader's main dashboard (reactive). status: none (never built; call ensureMain), provisioning
 * (a build is running; dashboardId is the old one during a reset, else null), ready, or failed (lastError says
 * why; call ensureMain to retry).
 */
export const getMain = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args): Promise<MainView> => mainView(await rowFor(ctx, await scope(ctx, args.journalId)), Date.now()),
});

/**
 * Make sure the trader has a main dashboard: returns it, or builds the default one (20–60 s; OpenUI Cloud runs
 * the model). Safe to call from several tabs: one builds, the others get status "provisioning" and can follow
 * getMain. `forceRebuild`: check the stored dashboard at OpenUI Cloud and rebuild it if it's gone (use it after
 * the renderer reports not found). Errors are ConvexError (not_configured, upstream_error, …); the failure is
 * recorded on getMain, and calling again retries.
 */
export const ensureMain = action({
  args: { journalId: v.id("journals"), forceRebuild: v.optional(v.boolean()) },
  handler: async (ctx, { journalId, forceRebuild }): Promise<BuildResult> =>
    ensureMainFor(ctx, await access(ctx, journalId), { verify: forceRebuild === true }),
});

/**
 * Replace the main dashboard with the default layout. The old one stays on screen (getMain.dashboardId) until
 * the new one is saved, then it's deleted at OpenUI Cloud. Returns status "provisioning" if a build is already running.
 */
export const resetMain = action({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }): Promise<BuildResult> => buildMain(ctx, await access(ctx, journalId), "reset"),
});

export const mainFor = internalQuery({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }): Promise<MainView> => mainView(await rowFor(ctx, journalId), Date.now()),
});

/** Take the build lock, unless a fresh build holds it or (create/rebuild) there's already a dashboard to use. */
export const claimMain = internalMutation({
  args: {
    journalId: v.id("journals"),
    kind: v.union(v.literal("create"), v.literal("rebuild"), v.literal("reset")),
    /** rebuild: the id that was found missing. If the row already points elsewhere, a racing rebuild won. */
    expectedId: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { journalId, kind, expectedId },
  ): Promise<{ kind: "busy"; dashboardId: string | null } | { kind: "ready"; dashboardId: string } | { kind: "claimed"; lockId: string; previousId: string | null }> => {
    const now = Date.now();
    const row = await rowFor(ctx, journalId);
    if (row?.status === "provisioning" && row.lockedAt !== undefined && now - row.lockedAt < STALE_PROVISION_MS)
      return { kind: "busy", dashboardId: row.mainDashboardId ?? null };
    if (row?.mainDashboardId && (kind === "create" || (kind === "rebuild" && expectedId !== undefined && row.mainDashboardId !== expectedId)))
      return { kind: "ready", dashboardId: row.mainDashboardId };
    const lockId = `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const lock = { status: "provisioning" as const, lockId, lockedAt: now, lockKind: kind };
    if (!row) await ctx.db.insert("dashboards", { journalId, createdAt: now, ...lock });
    else await ctx.db.patch(row._id, { ...lock, ...(kind === "rebuild" ? { mainDashboardId: undefined } : {}) });
    return { kind: "claimed", lockId, previousId: row?.mainDashboardId ?? null };
  },
});

/** Release the lock: store the new dashboard, or record the error. A build that lost its lock changes nothing. */
export const finishMain = internalMutation({
  args: { journalId: v.id("journals"), lockId: v.string(), dashboardId: v.optional(v.string()), error: v.optional(v.string()) },
  handler: async (ctx, { journalId, lockId, dashboardId, error }) => {
    const row = await rowFor(ctx, journalId);
    if (!row || row.lockId !== lockId) return;
    const unlock = { lockId: undefined, lockedAt: undefined, lockKind: undefined };
    if (dashboardId) await ctx.db.patch(row._id, { ...unlock, status: "ready", mainDashboardId: dashboardId, lastError: undefined, lastEditedAt: Date.now() });
    else await ctx.db.patch(row._id, { ...unlock, status: row.mainDashboardId ? "ready" : "failed", lastError: error ?? "The dashboard couldn't be built." });
  },
});

export const touchMain = internalMutation({
  args: { journalId: v.id("journals"), dashboardId: v.string() },
  handler: async (ctx, { journalId, dashboardId }) => {
    const row = await rowFor(ctx, journalId);
    if (row?.mainDashboardId === dashboardId) await ctx.db.patch(row._id, { lastEditedAt: Date.now(), lastError: undefined });
  },
});

// ---- Renderer endpoints ------------------------------------------------------------------

/**
 * The dashboard's interpreter: runs one data query (or a generated script) for the signed-in trader.
 * Pass it to LiveArtifactRenderer as `interpreter={(request) => runInterpret({ request })}`.
 */
export const interpret = action({
  args: {
    journalId: v.id("journals"),
    request: v.object({
      id: v.optional(v.string()),
      version: v.optional(v.string()),
      name: v.string(),
      arguments: v.optional(v.any()),
    }),
  },
  handler: async (ctx, { journalId, request }): Promise<unknown> => {
    const j = await access(ctx, journalId);
    const routed = await routePinnedScript(ctx, j, request);
    try {
      return await getDashboards().interpreter.execute(routed, dashboardContext(ctx, j), { timeoutMs: 30_000 });
    } catch (e) {
      toConvexError(e);
    }
  },
});

type InterpretRequest = { id?: string; version?: string; name: string; arguments?: unknown };

/**
 * A pinned chart's own generated script (`<key>__<script>`, backend.md §7.15) runs from the chart's artifact,
 * where OpenUI Cloud saved it; the main dashboard only holds the renamed Query. Anything else passes through.
 */
async function routePinnedScript(ctx: Pick<ActionCtx, "runQuery">, j: JournalRef, request: InterpretRequest) {
  const pinned = isDataTool(request.name) ? null : parsePinnedScript(request.name);
  if (!pinned) return request as InterpretRequest & { arguments?: Record<string, unknown> };
  const artifactId = await ctx.runQuery(internal.charts.scriptArtifact, { journalId: j.journalId, pinKey: pinned.key });
  if (!artifactId) throw new ConvexError({ code: "not_found", message: "That pinned chart is no longer available." });
  return { name: pinned.script, arguments: request.arguments as Record<string, unknown> | undefined, id: artifactId };
}

/**
 * A short-lived OpenUI Cloud frontend token for the signed-in trader: lets the browser open and list only
 * their own dashboards. Pass `token={async () => (await getToken({})).token}` to OpenUICloudProvider.
 */
export const frontendToken = action({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }): Promise<{ token: string; expires_at: number }> => {
    const j = await access(ctx, journalId);
    try {
      return await getOpenUIClient().createFrontendToken({ userId: openuiUserId(j.ownerId) });
    } catch (e) {
      toConvexError(e);
    }
  },
});

/**
 * Admin-only smoke test (dashboard or `npx convex run`): read a dev-smoke trader's dashboard and run one of
 * its data queries the way the renderer would, without a Clerk session.
 */
export const devCheckDashboard = internalAction({
  args: {
    id: v.string(),
    owner: v.optional(v.string()),
    /** Admin debugging only: any journal, e.g. to inspect a test account's dashboard. */
    journalId: v.optional(v.id("journals")),
    query: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const j = await devJournal(ctx, args);
    const c = dashboardContext(ctx, j);
    try {
      const d = await getDashboards().get({ id: args.id }, c);
      const content = typeof d.content === "string" ? d.content : JSON.stringify(d.content ?? "");
      // "source": the full OpenUI Lang layout (no journal numbers in it), e.g. for renderer test fixtures.
      if (args.query === "source") return { name: d.name ?? null, version: d.version ?? null, updatedAt: d.updatedAt ?? null, content };
      if (args.query === "none") return { name: d.name ?? null, version: d.version ?? null, contentChars: content.length, updatedAt: d.updatedAt ?? null, head: content.slice(0, 400) };
      const data = await getDashboards().interpreter.execute(await routePinnedScript(ctx, j, { name: args.query ?? "get_weekly_pnl", arguments: {}, id: args.id }), c);
      return {
        name: d.name ?? null,
        version: d.version ?? null,
        contentChars: content.length,
        usesTools: ["get_pnl", "get_activity", "get_trade_limit", "get_weekly_pnl", "get_trade_limit_week", "get_pnl_calendar"].filter((t) => content.includes(t)),
        usesTradeLimitFields: ["currentLimit", "shortResult", "limitChangeNote", "resultLabel"].filter((f) => content.includes(f)),
        data,
      };
    } catch (e) {
      toConvexError(e);
    }
  },
});

/** Admin-only smoke test: getMain / ensureMain / resetMain for a dev-smoke trader, without a Clerk session. */
export const devMainDashboard = internalAction({
  args: {
    owner: v.optional(v.string()),
    journalId: v.optional(v.id("journals")),
    op: v.union(v.literal("get"), v.literal("ensure"), v.literal("rebuild"), v.literal("reset")),
  },
  handler: async (ctx, args): Promise<MainView | BuildResult> => {
    const j = await devJournal(ctx, args);
    if (args.op === "get") return ctx.runQuery(internal.dashboards.mainFor, { journalId: j.journalId });
    if (args.op === "reset") return buildMain(ctx, j, "reset");
    return ensureMainFor(ctx, j, { verify: args.op === "rebuild" });
  },
});

/** Smoke tests: the given journal (admin), or the dev-smoke trader's default journal. */
async function devJournal(ctx: ActionCtx, args: { owner?: string; journalId?: Id<"journals"> }): Promise<JournalRef> {
  if (args.journalId) return { journalId: args.journalId, ownerId: await ctx.runQuery(internal.journals.ownerOf, { journalId: args.journalId }) };
  const { journalId, ownerId } = await ctx.runMutation(internal.journals.devEnsureDefault, { owner: args.owner });
  return { journalId, ownerId };
}
