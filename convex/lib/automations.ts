// Automations (feature 8, backend.md §7.20, decided with the user 2026-12-02): two fixed kinds per journal.
// - daily_log: "log today" on the weekdays and IST time the trader picks; opens that day's session.
// - week_review: the weekly review on one weekday and time; opens the review session (defaultReviewDate).
// A run opens the session (unread, createdBy "automation") and sends a reminder to the trader's devices by web push.
// No model call runs, so automations aren't billing-gated. A paused automation keeps its schedule: each time it
// comes due, the run is recorded as skipped and no reminder is sent.

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { badRequest } from "./auth";
import { istDateOf, istToEpoch, istWeekday, shortDate } from "./ist";
import { addDays } from "./review";

export const AUTOMATION_KINDS = ["daily_log", "week_review"] as const;
export type AutomationKind = (typeof AUTOMATION_KINDS)[number];

export const DEFAULTS: Record<AutomationKind, { weekdays: number[]; time: string }> = {
  daily_log: { weekdays: [1, 2, 3, 4, 5], time: "15:45" },
  week_review: { weekdays: [0], time: "10:00" },
};
export const RUNS_LIMIT = 50;

/** Validated weekdays (0 = Sun … 6, sorted, unique) and IST "HH:mm". The weekly review runs on exactly one day. */
export function checkSchedule(kind: AutomationKind, weekdays: number[], time: string) {
  const days = [...new Set(weekdays)].sort((a, b) => a - b);
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) badRequest("Weekdays are 0 (Sunday) to 6 (Saturday).");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) badRequest("The time must be HH:mm (IST, 24-hour).");
  if (kind === "week_review" && days.length !== 1) badRequest("The weekly review runs on exactly one day.");
  if (days.length === 0) badRequest("Pick at least one day.");
  return { weekdays: days, time };
}

/** The first run strictly after `after` (ms) on one of the weekdays at the IST time. */
export function nextRunAt(weekdays: number[], time: string, after: number): number {
  const [h, m] = time.split(":").map(Number);
  let date = istDateOf(after);
  for (let i = 0; i < 8; i++, date = addDays(date, 1)) {
    const at = istToEpoch(date, h * 3600 + m * 60);
    if (at > after && weekdays.includes(istWeekday(date))) return at;
  }
  throw new Error("No run day in the schedule.");
}

export async function automationOf(ctx: QueryCtx, journalId: Id<"journals">, kind: AutomationKind) {
  return await ctx.db
    .query("automations")
    .withIndex("by_journalId_and_kind", (q) => q.eq("journalId", journalId).eq("kind", kind))
    .unique();
}

/** Point the automation at its next run and schedule it, cancelling the one it replaces. */
export async function reschedule(ctx: MutationCtx, a: Doc<"automations">, after = Date.now()) {
  if (a.jobId) {
    const job = await ctx.db.system.get("_scheduled_functions", a.jobId);
    if (job && job.state.kind === "pending") await ctx.scheduler.cancel(a.jobId);
  }
  const at = nextRunAt(a.weekdays, a.time, after);
  const jobId = await ctx.scheduler.runAt(at, internal.automations.fire, { automationId: a._id, at });
  await ctx.db.patch("automations", a._id, { nextRunAt: at, jobId });
  return at;
}

/** Create or change the journal's automation of this kind; it starts (or stays) active. */
export async function saveAutomation(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  kind: AutomationKind,
  schedule: { weekdays: number[]; time: string },
  paused = false,
) {
  const s = checkSchedule(kind, schedule.weekdays, schedule.time);
  const now = Date.now();
  const existing = await automationOf(ctx, journalId, kind);
  let id: Id<"automations">;
  if (existing) {
    await ctx.db.patch("automations", existing._id, { ...s, paused, pausedAt: paused ? (existing.pausedAt ?? now) : undefined, updatedAt: now });
    id = existing._id;
  } else {
    id = await ctx.db.insert("automations", { journalId, kind, ...s, paused, pausedAt: paused ? now : undefined, nextRunAt: 0, createdAt: now, updatedAt: now });
  }
  await reschedule(ctx, (await ctx.db.get("automations", id))!, now);
  return (await ctx.db.get("automations", id))!;
}

/** What a run's reminder says, and the session it opens. */
export function reminderMessage(kind: AutomationKind, session: { title: string; date: string | null }) {
  if (kind === "daily_log")
    return { title: "Log today in Vayu", body: `Your ${session.title} session is open. Add today's trades and a line on how it went.` };
  return {
    title: "Your weekly review is ready",
    body: `${session.title}${session.date ? ` (from ${shortDate(session.date)})` : ""}: did your rule hold, and what repeats?`,
  };
}

/** Where a reminder opens the session in the web app. */
export const sessionPath = (journalId: Id<"journals">, threadId: string) =>
  `/harness?journal=${encodeURIComponent(journalId)}&session=${encodeURIComponent(threadId)}`;

export function automationView(a: Doc<"automations">) {
  return {
    id: a._id,
    kind: a.kind,
    weekdays: a.weekdays,
    time: a.time,
    timezone: "Asia/Kolkata" as const,
    status: a.paused ? ("paused" as const) : ("active" as const),
    /** The next time it comes due (ms). While paused that run is skipped. */
    nextRunAt: a.nextRunAt,
    nextRunDate: istDateOf(a.nextRunAt),
    pausedAt: a.pausedAt ?? null,
    updatedAt: a.updatedAt,
  };
}
export type AutomationView = ReturnType<typeof automationView>;

export function runView(r: Doc<"automationRuns">) {
  return {
    id: r._id,
    kind: r.kind,
    scheduledFor: r.scheduledFor,
    date: r.date,
    status: r.status,
    threadId: r.threadId ?? null,
    sessionCreated: r.sessionCreated ?? false,
    devices: r.devices ?? 0,
    delivered: r.delivered ?? 0,
    error: r.error ?? null,
    finishedAt: r.finishedAt ?? null,
  };
}
export type RunView = ReturnType<typeof runView>;
