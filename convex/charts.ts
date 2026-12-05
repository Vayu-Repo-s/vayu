// Inline charts (feature 4, backend.md §7.15): the chat agent's show_chart makes one small live chart at OpenUI
// Cloud; the trader can pin up to 4 to the main dashboard, where they follow its period picker. Builds run in
// the background (20–45 s), so the chat reply never waits: the app follows `get` until the chart is ready.

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, internalMutation, internalQuery, query, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { artifactIdFrom, dashboardContext, getDashboards } from "./lib/dashboards";
import { chartPrompt, MAX_BUILDING, MAX_PINNED, pinKeyFor, STALE_CHART_MS } from "./lib/charts";
import { scope, type JournalRef } from "./lib/journals";
import { savedLayout, STALE_PROVISION_MS, writePins } from "./lib/mainDashboard";

export type ChartStatus = "building" | "ready" | "failed";
export type ChartView = {
  chartId: Id<"charts">;
  title: string;
  /** building (show a placeholder), ready (render `artifactId` with LiveArtifactRenderer) or failed (lastError). */
  status: ChartStatus;
  artifactId: string | null;
  lastError: string | null;
  /** The period it opens on in chat, e.g. "this_month". Pinned, it follows the dashboard's picker. */
  period: string;
  pinned: boolean;
  createdAt: number;
};

function chartView(c: Doc<"charts">, now: number): ChartView {
  const stale = c.status === "building" && now - c.createdAt > STALE_CHART_MS;
  return {
    chartId: c._id,
    title: c.title,
    status: stale ? "failed" : c.status,
    artifactId: c.status === "ready" ? (c.artifactId ?? null) : null,
    lastError: stale ? "The chart took too long to build. Ask for it again." : (c.lastError ?? null),
    period: c.period,
    pinned: c.pinnedAt !== undefined,
    createdAt: c.createdAt,
  };
}

const pinnedRows = (ctx: QueryCtx, journalId: Id<"journals">) =>
  ctx.db
    .query("charts")
    .withIndex("by_journalId_and_pinnedAt", (q) => q.eq("journalId", journalId).gt("pinnedAt", 0))
    .take(MAX_PINNED + 2);

/** Check the signed-in trader owns the journal (actions: via an internal query, which sees the identity). */
const access = (ctx: { runQuery: ActionCtx["runQuery"] }, journalId: Id<"journals">): Promise<JournalRef> =>
  ctx.runQuery(internal.journals.access, { journalId });

// ---- Public reads ---------------------------------------------------------------------------------------------

/** One chart (reactive), for the chart card in chat. Null if it isn't this journal's. */
export const get = query({
  args: { journalId: v.id("journals"), chartId: v.string() },
  handler: async (ctx, args): Promise<ChartView | null> => {
    const journalId = await scope(ctx, args.journalId);
    const id = ctx.db.normalizeId("charts", args.chartId);
    const c = id ? await ctx.db.get("charts", id) : null;
    return c && c.journalId === journalId ? chartView(c, Date.now()) : null;
  },
});

/** The charts pinned to the journal's main dashboard (reactive), oldest pin first; at most 4. */
export const listPinned = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args): Promise<ChartView[]> => {
    const journalId = await scope(ctx, args.journalId);
    const now = Date.now();
    return (await pinnedRows(ctx, journalId)).sort((a, b) => a.pinnedAt! - b.pinnedAt!).map((c) => chartView(c, now));
  },
});

// ---- Pin and unpin -----------------------------------------------------------------------------------------------

export type PinDone = { status: "ok"; chartId: Id<"charts">; pinned: boolean; pinnedCount: number; dashboardId: string };
/** A 5th pin: nothing changed; `pinned` lists the 4, so the app can offer one to unpin. Returned, not thrown. */
export type PinLimit = { status: "pin_limit"; chartId: Id<"charts">; message: string; pinned: { chartId: Id<"charts">; title: string }[]; pinnedCount: number };
export type PinResult = PinDone | PinLimit;

/**
 * Pin a ready chart to the main dashboard (not billing-gated: no AI runs). Returns `{ status: "pin_limit", pinned }`
 * when 4 are pinned already. Errors (ConvexError code): not_found, not_ready (still building or failed),
 * no_dashboard, busy (the dashboard is being built), bad_layout, upstream_error.
 */
export const pin = action({
  args: { journalId: v.id("journals"), chartId: v.string() },
  handler: async (ctx, args): Promise<PinResult> => setPinned(ctx, await access(ctx, args.journalId), args.chartId, true),
});

/** Take a chart off the main dashboard. Unpinning one that isn't pinned does nothing. */
export const unpin = action({
  args: { journalId: v.id("journals"), chartId: v.string() },
  handler: async (ctx, args): Promise<PinResult> => setPinned(ctx, await access(ctx, args.journalId), args.chartId, false),
});

/**
 * Take every chart off the main dashboard (the "Clear pinned charts" button; reset keeps pins). Not billing-gated.
 * Errors: busy (the dashboard is being built), bad_layout, upstream_error; on an error nothing changes.
 */
export const clearPinned = action({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args): Promise<ClearResult> => clearPinnedFor(ctx, await access(ctx, args.journalId)),
});

export type ClearResult = { unpinned: number; dashboardId: string | null };

export async function clearPinnedFor(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, j: JournalRef): Promise<ClearResult> {
  const cleared = await ctx.runMutation(internal.charts.unmarkAll, { journalId: j.journalId });
  if (cleared.charts.length > 0) {
    try {
      await writePins(ctx, j);
    } catch (e) {
      for (const c of cleared.charts) await ctx.runMutation(internal.charts.mark, { journalId: j.journalId, chartId: c.chartId, on: true, restoreAt: c.pinnedAt });
      throw e;
    }
  }
  return { unpinned: cleared.charts.length, dashboardId: cleared.dashboardId };
}

export const unmarkAll = internalMutation({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }) => {
    const main = await ctx.db.query("dashboards").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).unique();
    if (main) assertNotBuilding(main);
    const pinned = await pinnedRows(ctx, journalId);
    for (const c of pinned) await ctx.db.patch("charts", c._id, { pinnedAt: undefined });
    return { dashboardId: main?.mainDashboardId ?? null, charts: pinned.map((c) => ({ chartId: c._id, pinnedAt: c.pinnedAt! })) };
  },
});

/** Mark the chart, then write the Pinned section; if the write fails, the mark is put back. */
export async function setPinned(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, j: JournalRef, chartId: string, on: boolean): Promise<PinResult> {
  const marked = await ctx.runMutation(internal.charts.mark, { journalId: j.journalId, chartId, on });
  if (marked.limit) return { status: "pin_limit", chartId: marked.chartId, message: marked.limit.message, pinned: marked.limit.pinned, pinnedCount: marked.pinnedCount };
  if (marked.changed) {
    try {
      await writePins(ctx, j);
    } catch (e) {
      await ctx.runMutation(internal.charts.mark, { journalId: j.journalId, chartId, on: !on, restoreAt: marked.previousPinnedAt ?? undefined });
      throw e;
    }
  }
  return { status: "ok", chartId: marked.chartId, pinned: on, pinnedCount: marked.pinnedCount, dashboardId: marked.dashboardId };
}

export const mark = internalMutation({
  args: { journalId: v.id("journals"), chartId: v.string(), on: v.boolean(), restoreAt: v.optional(v.number()) },
  handler: async (ctx, { journalId, chartId, on, restoreAt }) => {
    const id = ctx.db.normalizeId("charts", chartId);
    const c = id ? await ctx.db.get("charts", id) : null;
    if (!c || c.journalId !== journalId) throw new ConvexError({ code: "not_found", message: "That chart isn't in this journal." });
    const main = await ctx.db.query("dashboards").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).unique();
    const pinned = await pinnedRows(ctx, journalId);
    const result = (changed: boolean, count: number, limit: { message: string; pinned: { chartId: Id<"charts">; title: string }[] } | null = null) => ({
      changed,
      limit,
      chartId: c._id,
      pinnedCount: count,
      dashboardId: main?.mainDashboardId ?? "",
      previousPinnedAt: c.pinnedAt ?? null,
    });
    if (on === (c.pinnedAt !== undefined)) return result(false, pinned.length);
    if (on) {
      if (restoreAt === undefined) {
        if (c.status !== "ready" || !c.source) throw new ConvexError({ code: "not_ready", message: "The chart isn't ready to pin yet." });
        if (!main?.mainDashboardId) throw new ConvexError({ code: "no_dashboard", message: "There's no dashboard to pin it to yet." });
        assertNotBuilding(main);
        if (pinned.length >= MAX_PINNED)
          return result(false, pinned.length, {
            message: `The dashboard already has ${MAX_PINNED} pinned charts. Unpin one first.`,
            pinned: pinned.sort((a, b) => a.pinnedAt! - b.pinnedAt!).map((p) => ({ chartId: p._id, title: p.title })),
          });
      }
      const pinKey = c.pinKey ?? pinKeyFor(c._id, pinned.map((p) => p.pinKey ?? ""));
      await ctx.db.patch("charts", c._id, { pinnedAt: restoreAt ?? Date.now(), pinKey });
      return result(true, pinned.length + 1);
    }
    if (restoreAt === undefined && main) assertNotBuilding(main);
    await ctx.db.patch("charts", c._id, { pinnedAt: undefined });
    return result(true, pinned.length - 1);
  },
});

function assertNotBuilding(main: Doc<"dashboards">) {
  if (main.status === "provisioning" && main.lockedAt !== undefined && Date.now() - main.lockedAt < STALE_PROVISION_MS)
    throw new ConvexError({ code: "busy", message: "The dashboard is being built. Try again in a minute." });
}

/**
 * The chart artifact a pinned chart's generated script lives on (dashboards.interpret runs `<key>__<script>`
 * from it). Prefers the chart pinned now; a just-unpinned one still answers while a renderer shows the old version.
 */
export const scriptArtifact = internalQuery({
  args: { journalId: v.id("journals"), pinKey: v.string() },
  handler: async (ctx, { journalId, pinKey }): Promise<string | null> => {
    const rows = await ctx.db
      .query("charts")
      .withIndex("by_journalId_and_pinKey", (q) => q.eq("journalId", journalId).eq("pinKey", pinKey))
      .take(10);
    const ready = rows.filter((c) => c.status === "ready" && c.artifactId);
    const best = ready.find((c) => c.pinnedAt !== undefined) ?? ready.sort((a, b) => b.createdAt - a.createdAt)[0];
    return best?.artifactId ?? null;
  },
});

/** What writePins needs: the main dashboard and every pinned chart's key and source, oldest pin first. */
export const pinState = internalQuery({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }) => {
    const main = await ctx.db.query("dashboards").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).unique();
    const pins = (await pinnedRows(ctx, journalId))
      .filter((c) => c.pinKey && c.source)
      .sort((a, b) => a.pinnedAt! - b.pinnedAt!)
      .map((c) => ({ chartId: c._id, key: c.pinKey!, source: c.source! }));
    return { dashboardId: main?.mainDashboardId ?? null, pins };
  },
});

/** Clear pins whose statements a chat edit removed (keys still on the dashboard stay), or every pin (reset). */
export const dropPins = internalMutation({
  args: { journalId: v.id("journals"), keep: v.optional(v.array(v.string())) },
  handler: async (ctx, { journalId, keep }) => {
    let dropped = 0;
    for (const c of await pinnedRows(ctx, journalId)) {
      if (keep && c.pinKey && keep.includes(c.pinKey)) continue;
      await ctx.db.patch("charts", c._id, { pinnedAt: undefined });
      dropped++;
    }
    return dropped;
  },
});

// ---- Building ----------------------------------------------------------------------------------------------------

/** Start a chart for the agent's show_chart (the caller checked the plan). Returns at once; the build runs behind. */
export const start = internalMutation({
  args: { journalId: v.id("journals"), threadId: v.optional(v.string()), title: v.string(), prompt: v.string(), period: v.string() },
  handler: async (ctx, args): Promise<{ chartId: Id<"charts"> }> => {
    const now = Date.now();
    const building = await ctx.db
      .query("charts")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", args.journalId).eq("status", "building"))
      .take(20);
    if (building.filter((c) => now - c.createdAt < STALE_CHART_MS).length >= MAX_BUILDING)
      throw new ConvexError({ code: "busy", message: "A few charts are still being made. Try again once they're done." });
    const chartId = await ctx.db.insert("charts", {
      journalId: args.journalId,
      threadId: args.threadId,
      title: args.title.trim().slice(0, 120) || "Chart",
      prompt: args.prompt.slice(0, 2000),
      period: args.period.trim().slice(0, 40) || "this_week",
      status: "building",
      createdAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.charts.build, { chartId });
    return { chartId };
  },
});

export const forBuild = internalQuery({
  args: { chartId: v.id("charts") },
  handler: async (ctx, { chartId }) => {
    const c = await ctx.db.get("charts", chartId);
    if (!c) return null;
    const journal = await ctx.db.get("journals", c.journalId);
    return journal ? { chart: c, ownerId: journal.ownerId } : null;
  },
});

/** Build one chart at OpenUI Cloud, keep its id and layout, and mark it ready (or failed, with the reason). */
export const build = internalAction({
  args: { chartId: v.id("charts") },
  handler: async (ctx, { chartId }) => {
    const found = await ctx.runQuery(internal.charts.forBuild, { chartId });
    if (!found || found.chart.status !== "building") return null;
    const { chart, ownerId } = found;
    const j: JournalRef = { journalId: chart.journalId, ownerId };
    try {
      const response = await getDashboards().create({ title: chart.title, prompt: chartPrompt(chart) }, dashboardContext(ctx, j));
      const artifactId = artifactIdFrom(response);
      if (!artifactId) throw new Error("OpenUI Cloud didn't return the chart's id.");
      const source = await savedLayout(artifactId, ownerId, "chart");
      await ctx.runMutation(internal.charts.finish, { chartId, artifactId, source });
    } catch (e) {
      const message = e instanceof ConvexError ? String((e.data as { message?: string })?.message ?? e.message) : e instanceof Error ? e.message : String(e);
      console.warn(JSON.stringify({ event: "chart_build_failed", message }));
      await ctx.runMutation(internal.charts.finish, { chartId, error: "The chart couldn't be made. Ask for it again." });
    }
    return null;
  },
});

export const finish = internalMutation({
  args: { chartId: v.id("charts"), artifactId: v.optional(v.string()), source: v.optional(v.string()), error: v.optional(v.string()) },
  handler: async (ctx, { chartId, artifactId, source, error }) => {
    const c = await ctx.db.get("charts", chartId);
    if (!c) return;
    if (artifactId) await ctx.db.patch("charts", chartId, { status: "ready", artifactId, source, readyAt: Date.now(), lastError: undefined });
    else await ctx.db.patch("charts", chartId, { status: "failed", lastError: error ?? "The chart couldn't be made." });
  },
});

/** For the agent: the journal's pinned charts, oldest pin first (ids and titles only). */
export const pinnedFor = internalQuery({
  args: { journalId: v.id("journals") },
  handler: async (ctx, { journalId }) =>
    (await pinnedRows(ctx, journalId)).sort((a, b) => a.pinnedAt! - b.pinnedAt!).map((c) => ({ chartId: c._id, title: c.title })),
});

/** Journal purge: delete a batch of its charts (their OpenUI Cloud artifacts are removed by the caller). */
export async function purgeCharts(ctx: MutationCtx, journalId: Id<"journals">, limit: number) {
  const rows = await ctx.db.query("charts").withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId)).take(limit);
  for (const r of rows) await ctx.db.delete("charts", r._id);
  return rows;
}

/** Admin-only smoke test: make a chart for a dev-smoke trader (no Clerk session), as show_chart would. */
export const devShowChart = internalAction({
  args: { owner: v.optional(v.string()), title: v.string(), prompt: v.string(), period: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ chartId: Id<"charts">; journalId: Id<"journals"> }> => {
    const { journalId } = await ctx.runMutation(internal.journals.devEnsureDefault, { owner: args.owner });
    const { chartId } = await ctx.runMutation(internal.charts.start, { journalId, title: args.title, prompt: args.prompt, period: args.period ?? "this_week" });
    return { chartId, journalId };
  },
});

/** Admin-only smoke test: pin or unpin a dev-smoke trader's chart. */
export const devPin = internalAction({
  args: { owner: v.optional(v.string()), chartId: v.string(), on: v.boolean() },
  handler: async (ctx, args): Promise<PinResult> => {
    const { journalId, ownerId } = await ctx.runMutation(internal.journals.devEnsureDefault, { owner: args.owner });
    return setPinned(ctx, { journalId, ownerId }, args.chartId, args.on);
  },
});
