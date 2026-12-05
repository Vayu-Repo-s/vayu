// Automations API (feature 8, backend.md §7.20). See lib/automations.ts for the rules.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import {
  AUTOMATION_KINDS,
  DEFAULTS,
  RUNS_LIMIT,
  automationOf,
  automationView,
  reminderMessage,
  reschedule,
  runView,
  saveAutomation,
  sessionPath,
  type AutomationKind,
} from "./lib/automations";
import { notFound } from "./lib/auth";
import { istDateOf } from "./lib/ist";
import { requireJournal } from "./lib/journals";
import { ensureDay, ensureWeekReview, sessionView } from "./lib/sessions";
import { defaultReviewDate } from "./lib/weekReview";
import { pushPublicKey } from "./lib/push";

const vKind = v.union(v.literal("daily_log"), v.literal("week_review"));

/** The journal's two automations (null = not set up), the defaults for setting one up, and push readiness. */
export const list = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    const [daily, week] = await Promise.all(AUTOMATION_KINDS.map((k) => automationOf(ctx, journal._id, k)));
    const devices = await ctx.db.query("pushSubscriptions").withIndex("by_ownerId", (q) => q.eq("ownerId", journal.ownerId)).take(50);
    return {
      dailyLog: daily ? automationView(daily) : null,
      weekReview: week ? automationView(week) : null,
      defaults: DEFAULTS,
      timezone: "Asia/Kolkata" as const,
      /** The trader's subscribed browsers (user-wide). 0 = a run is recorded as no_devices. */
      devices: devices.length,
      /** VAPID public key for PushManager.subscribe; null = push isn't configured on this deployment. */
      pushPublicKey: pushPublicKey(),
    };
  },
});

/** Set up or change one automation's schedule. A new one starts active; a paused one stays paused. */
export const save = mutation({
  args: { journalId: v.id("journals"), kind: vKind, weekdays: v.array(v.number()), time: v.string() },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    const existing = await automationOf(ctx, journal._id, args.kind);
    const a = await saveAutomation(ctx, journal._id, args.kind, args, existing?.paused ?? false);
    return automationView(a);
  },
});

/** Pause or resume. While paused, each run that comes due is recorded as skipped and sends nothing. */
export const setPaused = mutation({
  args: { journalId: v.id("journals"), kind: vKind, paused: v.boolean() },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    const a = await automationOf(ctx, journal._id, args.kind);
    if (!a) notFound("Automation");
    if (a.paused !== args.paused)
      await ctx.db.patch("automations", a._id, { paused: args.paused, pausedAt: args.paused ? Date.now() : undefined, updatedAt: Date.now() });
    return automationView((await ctx.db.get("automations", a._id))!);
  },
});

/** Turn an automation off for good (its run history goes with it). Idempotent. */
export const remove = mutation({
  args: { journalId: v.id("journals"), kind: vKind },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    const a = await automationOf(ctx, journal._id, args.kind);
    if (a) await deleteAutomation(ctx, a);
    return null;
  },
});

/** Run history, newest first (≤ 50). With `kind`, only that automation's runs. */
export const runs = query({
  args: { journalId: v.id("journals"), kind: v.optional(vKind) },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    if (args.kind) {
      const a = await automationOf(ctx, journal._id, args.kind);
      if (!a) return [];
      const rows = await ctx.db
        .query("automationRuns")
        .withIndex("by_automationId_and_scheduledFor", (q) => q.eq("automationId", a._id))
        .order("desc")
        .take(RUNS_LIMIT);
      return rows.map(runView);
    }
    const rows = await ctx.db.query("automationRuns").withIndex("by_journalId", (q) => q.eq("journalId", journal._id)).order("desc").take(RUNS_LIMIT);
    return rows.map(runView);
  },
});

export async function deleteAutomation(ctx: MutationCtx, a: Doc<"automations">) {
  if (a.jobId) {
    const job = await ctx.db.system.get("_scheduled_functions", a.jobId);
    if (job && job.state.kind === "pending") await ctx.scheduler.cancel(a.jobId);
  }
  for (const r of await ctx.db
    .query("automationRuns")
    .withIndex("by_automationId_and_scheduledFor", (q) => q.eq("automationId", a._id))
    .take(500))
    await ctx.db.delete("automationRuns", r._id);
  await ctx.db.delete("automations", a._id);
}

/** One run: open the session and send the reminder, or record why it was skipped. */
async function runOnce(ctx: MutationCtx, a: Doc<"automations">, journal: Doc<"journals">, at: number) {
  const date = istDateOf(at);
  const base = { automationId: a._id, journalId: journal._id, kind: a.kind, scheduledFor: at, date };
  if (a.paused) return await ctx.db.insert("automationRuns", { ...base, status: "skipped_paused", finishedAt: Date.now() });
  if (journal.status !== "active") return await ctx.db.insert("automationRuns", { ...base, status: "skipped_archived", finishedAt: Date.now() });

  const { session, created } =
    a.kind === "daily_log"
      ? await ensureDay(ctx, journal._id, date, "automation")
      : await ensureWeekReview(ctx, journal._id, defaultReviewDate(date), "automation");
  if (!created) {
    // The trader opened it already: it waits for them again and moves to the top of the list.
    const now = Date.now();
    await ctx.db.patch("chatThreads", session._id, { lastReplyAt: now, lastActivityAt: now });
  }
  const view = sessionView(session);
  const runId = await ctx.db.insert("automationRuns", { ...base, status: "sending", threadId: view.threadId, sessionCreated: created });
  const msg = reminderMessage(a.kind, view);
  await ctx.scheduler.runAfter(0, internal.pushSend.send, {
    ownerId: journal.ownerId,
    runId,
    payload: {
      ...msg,
      url: sessionPath(journal._id, view.threadId),
      tag: `vayu-${a.kind}-${journal._id}`,
      journalId: journal._id,
      threadId: view.threadId,
      kind: a.kind,
    },
  });
  return runId;
}

/** Scheduled by reschedule(): runs the automation at `at`, then schedules the next one. Stale fires do nothing. */
export const fire = internalMutation({
  args: { automationId: v.id("automations"), at: v.number() },
  handler: async (ctx, { automationId, at }) => {
    const a = await ctx.db.get("automations", automationId);
    if (!a || a.nextRunAt !== at) return null;
    const journal = await ctx.db.get("journals", a.journalId);
    if (!journal || journal.status === "deleting") return null;
    await reschedule(ctx, a, at);
    await runOnce(ctx, (await ctx.db.get("automations", a._id))!, journal, at);
    return null;
  },
});

/** Hourly safety net: an active chain that missed its time (no pending job) is put back on schedule. */
export const repair = internalMutation({
  args: {},
  handler: async (ctx) => {
    const late = Date.now() - 10 * 60_000;
    let fixed = 0;
    for await (const a of ctx.db.query("automations")) {
      if (a.nextRunAt > late) continue;
      const job = a.jobId ? await ctx.db.system.get("_scheduled_functions", a.jobId) : null;
      if (job && (job.state.kind === "pending" || job.state.kind === "inProgress")) continue;
      await reschedule(ctx, a);
      fixed++;
    }
    if (fixed) console.log(JSON.stringify({ event: "automations_repaired", fixed }));
    return null;
  },
});

export const subscriptionsFor = internalQuery({
  args: { ownerId: v.string() },
  handler: async (ctx, { ownerId }) =>
    (await ctx.db.query("pushSubscriptions").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).take(50)).map((s) => ({
      endpoint: s.endpoint,
      p256dh: s.p256dh,
      auth: s.auth,
    })),
});

/** The push action's outcome: the run's status, and subscriptions the push service says are gone. */
export const recordDelivery = internalMutation({
  args: {
    runId: v.optional(v.id("automationRuns")),
    devices: v.number(),
    delivered: v.number(),
    error: v.optional(v.string()),
    sent: v.array(v.string()),
    failed: v.array(v.object({ endpoint: v.string(), error: v.string() })),
    gone: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const sub = (endpoint: string) => ctx.db.query("pushSubscriptions").withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint)).unique();
    for (const e of args.gone) {
      const s = await sub(e);
      if (s) await ctx.db.delete("pushSubscriptions", s._id);
    }
    for (const e of args.sent) {
      const s = await sub(e);
      if (s) await ctx.db.patch("pushSubscriptions", s._id, { lastSentAt: now, lastError: undefined });
    }
    for (const f of args.failed) {
      const s = await sub(f.endpoint);
      if (s) await ctx.db.patch("pushSubscriptions", s._id, { lastError: f.error.slice(0, 200) });
    }
    if (args.runId) {
      const status = args.devices === 0 ? "no_devices" : args.delivered > 0 ? "sent" : "failed";
      await ctx.db.patch("automationRuns", args.runId, {
        status,
        devices: args.devices,
        delivered: args.delivered,
        error: args.error?.slice(0, 200),
        finishedAt: now,
      });
    }
    return null;
  },
});

/** Purge helper for journals.purgeJournal: deletes the journal's automations (cancelling their jobs). */
export async function purgeAutomations(ctx: MutationCtx, journalId: Id<"journals">) {
  let n = 0;
  for (const k of AUTOMATION_KINDS) {
    const a = await automationOf(ctx, journalId, k as AutomationKind);
    if (a) {
      await deleteAutomation(ctx, a);
      n++;
    }
  }
  const runsLeft = await ctx.db.query("automationRuns").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(100);
  for (const r of runsLeft) await ctx.db.delete("automationRuns", r._id);
  return n + runsLeft.length;
}

// ---- Dev smoke helpers (admin only: dashboard or `npx convex run`) ----

/** Run a dev-smoke trader's automation now, as if it came due (the schedule doesn't move). */
export const devFireNow = internalMutation({
  args: { owner: v.optional(v.string()), kind: vKind },
  handler: async (ctx, args) => {
    const ownerId = `dev-smoke|${args.owner ?? "default"}`;
    const journal = await ctx.db
      .query("journals")
      .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", ownerId).eq("status", "active"))
      .first();
    if (!journal) notFound("Journal");
    const a = await automationOf(ctx, journal._id, args.kind);
    if (!a) notFound("Automation");
    const runId = await runOnce(ctx, a, journal, Date.now());
    return runView((await ctx.db.get("automationRuns", runId))!);
  },
});

/** Set up a dev-smoke trader's automation (default journal), e.g. a time a minute or two ahead. */
export const devSave = internalMutation({
  args: { owner: v.optional(v.string()), kind: vKind, weekdays: v.array(v.number()), time: v.string(), paused: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const ownerId = `dev-smoke|${args.owner ?? "default"}`;
    const journal = await ctx.db
      .query("journals")
      .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", ownerId).eq("status", "active"))
      .first();
    if (!journal) notFound("Journal");
    return automationView(await saveAutomation(ctx, journal._id, args.kind, args, args.paused ?? false));
  },
});
