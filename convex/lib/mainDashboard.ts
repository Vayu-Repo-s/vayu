// Each journal's one main dashboard. The row in `dashboards` holds its OpenUI Cloud id and a build lock, so
// two tabs (or a tab and the chat agent) never build two. Builds run in actions; the lock is taken and released
// by internal mutations in ../dashboards.ts. A build that crashes leaves a lock that goes stale after
// STALE_PROVISION_MS; a failed build always releases it and records lastError.

import { OpenUIApiError, ToolExecutionError } from "@openuidev/server";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { JournalRef } from "./journals";
import { applyPins, ChartShapeError, pinKeysIn, statements } from "./charts";
import { paymentRequired } from "./access";
import {
  artifactIdFrom,
  dashboardContext,
  getDashboards,
  getOpenUIClient,
  isDataTool,
  MAIN_DASHBOARD_PROMPT,
  MAIN_DASHBOARD_TITLE,
  openuiUserId,
} from "./dashboards";

/** OpenUI Cloud's tool rounds take 20–45 s; a lock older than this belongs to a build that died. */
export const STALE_PROVISION_MS = 5 * 60_000;

type Ctx = Pick<ActionCtx, "runQuery" | "runMutation">;

/** Building or editing a dashboard uses AI: trial or Pro only. Viewing an existing one stays free. */
export async function requireAiFor(ctx: Ctx, j: JournalRef) {
  if (!(await ctx.runQuery(internal.access.hasAi, { ownerId: j.ownerId }))) paymentRequired();
}

export type MainStatus = "none" | "provisioning" | "ready" | "failed";
export type MainView = {
  status: MainStatus;
  /** The dashboard to render (`<LiveArtifactRenderer id>`). During a reset it's still the old one. */
  dashboardId: string | null;
  lastError: string | null;
  /** What the build in progress is doing, while status is provisioning. */
  building: "create" | "rebuild" | "reset" | null;
  provisioningSince: number | null;
  createdAt: number | null;
  lastEditedAt: number | null;
};

export function mainView(row: Doc<"dashboards"> | null, now: number): MainView {
  if (!row) return { status: "none", dashboardId: null, lastError: null, building: null, provisioningSince: null, createdAt: null, lastEditedAt: null };
  const building = row.status === "provisioning" && row.lockedAt !== undefined && now - row.lockedAt < STALE_PROVISION_MS;
  const status: MainStatus = building ? "provisioning" : row.mainDashboardId ? "ready" : row.status === "provisioning" ? "failed" : row.status;
  const lastError =
    row.status === "provisioning" && !building ? "The last dashboard build didn't finish. Try again." : (row.lastError ?? null);
  return {
    status,
    dashboardId: row.mainDashboardId ?? null,
    lastError,
    building: building ? (row.lockKind ?? "create") : null,
    provisioningSince: building ? row.lockedAt! : null,
    createdAt: row.createdAt,
    lastEditedAt: row.lastEditedAt ?? null,
  };
}

export function isNotFound(e: unknown) {
  if (e instanceof ConvexError) return (e.data as { code?: string } | undefined)?.code === "not_found";
  return (e instanceof OpenUIApiError || e instanceof ToolExecutionError) && e.status === 404;
}

export function toConvexError(e: unknown): never {
  if (e instanceof ConvexError) throw e;
  if (e instanceof ToolExecutionError || e instanceof OpenUIApiError) {
    const status = e.status ?? 500;
    const code = status === 404 ? "not_found" : status === 403 ? "forbidden" : status >= 500 ? "upstream_error" : "bad_request";
    throw new ConvexError({ code, message: e.message, openuiCode: e.code, status });
  }
  throw new ConvexError({ code: "upstream_error", message: e instanceof Error ? e.message : String(e) });
}

const errorText = (e: unknown) =>
  e instanceof ConvexError ? String((e.data as { message?: string })?.message ?? e.message) : e instanceof Error ? e.message : String(e);

export type BuildResult =
  | { status: "ready"; dashboardId: string; created: boolean; response: string | null }
  | { status: "provisioning"; dashboardId: string | null };

/**
 * Build the main dashboard under the lock. `kind`:
 * - create: only when there's none yet;
 * - rebuild: the stored one is gone at OpenUI Cloud (`expectedId`); a racing rebuild that already replaced it wins;
 * - reset: replace the layout with the default, keeping the old one on screen until the new one is saved.
 * `extraPrompt` adds the trader's own request (chat asked for a change before there was a dashboard).
 */
export async function buildMain(
  ctx: Ctx,
  j: JournalRef,
  kind: "create" | "rebuild" | "reset",
  opts: { expectedId?: string; extraPrompt?: string } = {},
): Promise<BuildResult> {
  await requireAiFor(ctx, j);
  const claim = await ctx.runMutation(internal.dashboards.claimMain, { journalId: j.journalId, kind, expectedId: opts.expectedId });
  if (claim.kind === "busy") return { status: "provisioning", dashboardId: claim.dashboardId };
  if (claim.kind === "ready") return { status: "ready", dashboardId: claim.dashboardId, created: false, response: null };

  const c = dashboardContext(ctx, j);
  let response: string;
  let id: string | null;
  try {
    const prompt = opts.extraPrompt ? `${MAIN_DASHBOARD_PROMPT}\n\nThe trader also asked for: ${opts.extraPrompt}` : MAIN_DASHBOARD_PROMPT;
    response = await getDashboards().create({ title: MAIN_DASHBOARD_TITLE, prompt }, c);
    id = artifactIdFrom(response);
    if (!id) {
      // The response format is OpenUI Cloud's; fall back to the trader's newest dashboard.
      const page = await getOpenUIClient().artifacts.list({ userId: c.userId, kind: "dashboard", isOwner: true, limit: 1 });
      id = page.data[0]?.id ?? null;
    }
    if (!id) throw new ConvexError({ code: "upstream_error", message: "OpenUI Cloud didn't return the new dashboard's id." });
  } catch (e) {
    await ctx.runMutation(internal.dashboards.finishMain, { journalId: j.journalId, lockId: claim.lockId, error: errorText(e).slice(0, 500) });
    toConvexError(e);
  }
  await ctx.runMutation(internal.dashboards.finishMain, { journalId: j.journalId, lockId: claim.lockId, dashboardId: id });

  // Pinned charts: a rebuild (the old one was lost) and a reset put them back (decided with the user 2026-12-01:
  // clearing them is its own action, charts.clearPinned); a first build has none.
  if (kind === "rebuild" || kind === "reset") {
    try {
      // A new artifact's layout is saved a moment after create answers; writing pins before it reads no layout
      // (QA 2026-12-01: a reset dropped every pin with "The dashboard has no layout.").
      const { pins } = await ctx.runQuery(internal.charts.pinState, { journalId: j.journalId });
      if (pins.length > 0) await savedLayout(id, j.ownerId, "dashboard");
      await writePins(ctx, j);
    } catch (e) {
      console.warn(JSON.stringify({ event: "dashboard_repin_failed", message: errorText(e) }));
      await ctx.runMutation(internal.charts.dropPins, { journalId: j.journalId });
    }
  } else await ctx.runMutation(internal.charts.dropPins, { journalId: j.journalId });

  // A reset replaces the old layout; remove it so the trader's saved list has one main dashboard.
  if (kind === "reset" && claim.previousId && claim.previousId !== id) {
    try {
      await getOpenUIClient().artifacts.delete(claim.previousId, { userId: openuiUserId(j.ownerId) });
    } catch (e) {
      console.warn(JSON.stringify({ event: "dashboard_reset_delete_failed", message: errorText(e) }));
    }
  }
  return { status: "ready", dashboardId: id, created: true, response };
}

/**
 * The main dashboard, building it if there's none. With `verify`, the stored id is checked at OpenUI Cloud
 * and rebuilt if it's gone (the renderer got a 404). Other errors are passed through, never "fixed" by a rebuild.
 */
export async function ensureMain(ctx: Ctx, j: JournalRef, opts: { verify?: boolean; extraPrompt?: string } = {}): Promise<BuildResult> {
  const view: MainView = await ctx.runQuery(internal.dashboards.mainFor, { journalId: j.journalId });
  if (view.status === "provisioning") return { status: "provisioning", dashboardId: view.dashboardId };
  if (!view.dashboardId) return buildMain(ctx, j, "create", { extraPrompt: opts.extraPrompt });
  if (opts.verify) {
    try {
      await getDashboards().get({ id: view.dashboardId }, dashboardContext(ctx, j));
    } catch (e) {
      if (isNotFound(e)) return buildMain(ctx, j, "rebuild", { expectedId: view.dashboardId, extraPrompt: opts.extraPrompt });
      toConvexError(e);
    }
  }
  return { status: "ready", dashboardId: view.dashboardId, created: false, response: null };
}

/**
 * Chat's edit: changes the main dashboard in place (or `id`, when the trader has another dashboard open).
 * No main dashboard yet: builds it with the request folded in. The stored one is gone: rebuilds it the same way.
 * Returns OpenUI Cloud's response string unchanged, for the chat to render.
 */
export async function editMain(ctx: Ctx, j: JournalRef, args: { prompt: string; id?: string }): Promise<string> {
  await requireAiFor(ctx, j);
  const view: MainView = await ctx.runQuery(internal.dashboards.mainFor, { journalId: j.journalId });
  const target = args.id ?? view.dashboardId;
  const isMain = !!target && target === view.dashboardId;
  if (!target || (!args.id && view.status === "provisioning")) {
    if (view.status === "provisioning")
      throw new ConvexError({ code: "busy", message: "The dashboard is still being built. Try the change again in a minute." });
    return fromBuild(await buildMain(ctx, j, "create", { extraPrompt: args.prompt }));
  }
  try {
    const response = await getDashboards().edit({ id: target, prompt: args.prompt }, dashboardContext(ctx, j));
    if (isMain) {
      await ctx.runMutation(internal.dashboards.touchMain, { journalId: j.journalId, dashboardId: target });
      await reconcilePins(ctx, j, target);
    }
    return response;
  } catch (e) {
    if (isMain && isNotFound(e)) return fromBuild(await buildMain(ctx, j, "rebuild", { expectedId: target, extraPrompt: args.prompt }));
    toConvexError(e);
  }
}

function fromBuild(r: BuildResult): string {
  if (r.status === "provisioning")
    throw new ConvexError({ code: "busy", message: "The dashboard is still being built. Try the change again in a minute." });
  if (r.response === null) throw new ConvexError({ code: "busy", message: "The dashboard was just rebuilt. Ask for the change again." });
  return r.response;
}

// ---- Pinned charts (backend.md §7.15) ---------------------------------------------------------------------------

/**
 * An artifact's saved program. OpenUI Cloud answers create a moment before the program is saved (seen on dev
 * 2026-12-01: about 0.7 s), so read until it has a layout (a `root` statement), for up to ~30 s.
 */
export async function savedLayout(artifactId: string, ownerId: string, what: "chart" | "dashboard"): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const { content } = await getOpenUIClient().artifacts.get(artifactId, { userId: openuiUserId(ownerId) });
    if (typeof content === "string" && statements(content).some((x) => x.name === "root")) return content;
    if (attempt >= 14) throw new Error(`OpenUI Cloud didn't save the ${what}'s layout.`);
    await new Promise((resolve) => setTimeout(resolve, Math.min(500 * 2 ** attempt, 2_000)));
  }
}

/**
 * Write the main dashboard's Pinned section from the charts marked pinned. Two pins at once could each write
 * the list they saw, so it reads the list again after writing and writes once more if it changed.
 */
export async function writePins(ctx: Ctx, j: JournalRef): Promise<void> {
  const userId = openuiUserId(j.ownerId);
  let written: string | null = null;
  for (let round = 0; round < 3; round++) {
    const state = await ctx.runQuery(internal.charts.pinState, { journalId: j.journalId });
    const keys = state.pins.map((p) => p.key).join(",");
    if (keys === written) return;
    if (!state.dashboardId) {
      if (state.pins.length === 0) return;
      throw new ConvexError({ code: "no_dashboard", message: "There's no dashboard to pin it to yet." });
    }
    let content: string;
    try {
      const current = await getOpenUIClient().artifacts.get(state.dashboardId, { userId });
      content = applyPins(current.content, state.pins, isDataTool);
      if (content !== current.content) await getOpenUIClient().artifacts.update(state.dashboardId, { content }, { userId });
    } catch (e) {
      if (e instanceof ChartShapeError) throw new ConvexError({ code: "bad_layout", message: e.message });
      toConvexError(e);
    }
    await ctx.runMutation(internal.dashboards.touchMain, { journalId: j.journalId, dashboardId: state.dashboardId });
    written = keys;
  }
}

/** After a chat edit: charts whose statements the edit removed are no longer pinned. Best effort. */
async function reconcilePins(ctx: Ctx, j: JournalRef, dashboardId: string) {
  try {
    const state = await ctx.runQuery(internal.charts.pinState, { journalId: j.journalId });
    if (state.pins.length === 0) return;
    const { content } = await getOpenUIClient().artifacts.get(dashboardId, { userId: openuiUserId(j.ownerId) });
    const keep = pinKeysIn(content, state.pins.map((p) => p.key));
    if (keep.size < state.pins.length) await ctx.runMutation(internal.charts.dropPins, { journalId: j.journalId, keep: [...keep] });
  } catch (e) {
    console.warn(JSON.stringify({ event: "dashboard_pin_reconcile_failed", message: errorText(e) }));
  }
}
