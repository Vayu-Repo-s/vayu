// Trader profile and onboarding (decided with the user 2026-11-27). Style, instruments, focus and the reminder
// schedule belong to the trader (all journals); the trade limit and loss limit belong to a journal. Browser
// notification permission is per device and lives in the frontend; reminder delivery doesn't exist yet, so a
// reminder is at most "requested". Billing/entitlement is deferred: onboarding is open to every signed-in trader.

import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest } from "./auth";
import { journalsOf } from "./journals";

export const TRADING_STYLES = ["day_trading", "scalping", "swing_trading", "position_trading", "mixed"] as const;
export const INSTRUMENTS = ["stocks", "options", "futures", "exploring"] as const;
export const FOCUSES = ["fewer_unplanned_trades", "log_consistently", "review_setups", "follow_exit_rules"] as const;
export const ONBOARDING_STEPS = 8; // 8 since 2026-12-05: "bring your trades" (CSV import) after instruments

export const vTradingStyle = v.union(
  v.literal("day_trading"),
  v.literal("scalping"),
  v.literal("swing_trading"),
  v.literal("position_trading"),
  v.literal("mixed"),
);
export const vInstrument = v.union(v.literal("stocks"), v.literal("options"), v.literal("futures"), v.literal("exploring"));
export const vFocus = v.union(
  v.literal("fewer_unplanned_trades"),
  v.literal("log_consistently"),
  v.literal("review_setups"),
  v.literal("follow_exit_rules"),
);
export type TradingStyle = (typeof TRADING_STYLES)[number];
export type Instrument = (typeof INSTRUMENTS)[number];
export type Focus = (typeof FOCUSES)[number];

/** Post-session journal reminder the trader asked for. weekdays: 0 (Sun) to 6 (Sat), like DayRow.weekday; time: IST "HH:mm". */
export const vReminder = v.object({ enabled: v.boolean(), weekdays: v.array(v.number()), time: v.string() });
export type Reminder = Infer<typeof vReminder>;

/** Onboarding answers. A missing field = the question was skipped (unset), which is different from "exploring". */
export const vAnswers = v.object({
  tradingStyle: v.optional(vTradingStyle),
  instruments: v.optional(v.array(vInstrument)),
  focus: v.optional(vFocus),
  /** Daily trade limit for the journal (1–20). Tracked only when completion confirms it (startTradeLimit). */
  tradeLimit: v.optional(v.number()),
  /** Re-edit with an active trade limit: true = stop tracking it on completion (past days keep their result). */
  stopTradeLimit: v.optional(v.boolean()),
  /** Daily loss limit for the journal, in rupees. Saved only: not tracked until P&L after charges exists. */
  lossLimitRupees: v.optional(v.number()),
  reminder: v.optional(vReminder),
});
export type Answers = Infer<typeof vAnswers>;

export const vOnboardingStatus = v.union(v.literal("not_started"), v.literal("in_progress"), v.literal("completed"), v.literal("skipped"));

// ---- Validation ----

export function checkInstruments(xs: readonly Instrument[]): Instrument[] {
  const set = [...new Set(xs)];
  if (set.length === 0) badRequest("Pick at least one instrument, or Still exploring.");
  if (set.includes("exploring") && set.length > 1) badRequest("Still exploring can't be combined with other instruments.");
  return INSTRUMENTS.filter((i) => set.includes(i));
}

export function checkReminder(r: Reminder): Reminder {
  const weekdays = [...new Set(r.weekdays)].sort((a, b) => a - b);
  if (weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) badRequest("Reminder weekdays are 0 (Sunday) to 6 (Saturday).");
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(r.time);
  if (!m) badRequest("Reminder time must be HH:mm (IST, 24-hour).");
  if (r.enabled && weekdays.length === 0) badRequest("Pick at least one weekday for the reminder, or keep reminders off.");
  return { enabled: r.enabled, weekdays, time: r.time };
}

export const MAX_LOSS_LIMIT_RUPEES = 1_00_00_000; // ₹1 crore

/** Rupees (up to 2 decimals) to integer paise. */
export function lossLimitPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees <= 0) badRequest("The daily loss limit must be a positive amount in rupees.");
  if (rupees > MAX_LOSS_LIMIT_RUPEES) badRequest("The daily loss limit can be at most ₹1,00,00,000.");
  const paise = Math.round(rupees * 100);
  if (Math.abs(paise - rupees * 100) > 1e-6) badRequest("Use at most two decimals (paise) for the loss limit.");
  return paise;
}

export function checkTradeLimitNumber(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 20) badRequest("The daily trade limit must be a whole number from 1 to 20 trades.");
  return n;
}

/** Validates and normalizes every given answer. */
export function checkAnswers(a: Answers): Answers {
  const out: Answers = { ...a };
  if (a.instruments) out.instruments = checkInstruments(a.instruments);
  if (a.reminder) out.reminder = checkReminder(a.reminder);
  if (a.tradeLimit !== undefined) checkTradeLimitNumber(a.tradeLimit);
  if (a.stopTradeLimit && a.tradeLimit !== undefined) badRequest("Choose either a new trade limit or stop tracking, not both.");
  if (a.stopTradeLimit === false) delete out.stopTradeLimit;
  if (a.lossLimitRupees !== undefined) out.lossLimitRupees = lossLimitPaise(a.lossLimitRupees) / 100;
  return out;
}

// ---- Views ----

const PROMPTS: Record<Focus, string> = {
  fewer_unplanned_trades: "Which entries were outside your plan?",
  log_consistently: "Did you log every trade, with your reason for it?",
  review_setups: "Which setups worked, and which didn't?",
  follow_exit_rules: "Did each exit match your plan?",
};
export const GENERAL_REFLECTION_PROMPT = "What influenced your decisions?";

/** The reflection question for the trader's focus, or the general one when none is set. */
export function reflectionPrompt(focus: Focus | undefined | null) {
  return { focus: focus ?? null, question: focus ? PROMPTS[focus] : GENERAL_REFLECTION_PROMPT };
}

export function reminderView(r: Reminder | undefined) {
  return {
    /** "requested": the trader asked for it. Never "active": reminder delivery isn't built yet. */
    status: r?.enabled ? ("requested" as const) : ("off" as const),
    weekdays: r?.weekdays ?? [],
    time: r?.time ?? null,
    timezone: "Asia/Kolkata" as const,
    delivery: "not_available" as const,
  };
}

export function profileView(p: Doc<"profiles"> | null) {
  return {
    tradingStyle: p?.tradingStyle ?? null,
    /** null = not answered; ["exploring"] = the trader chose Still exploring. */
    instruments: p?.instruments ?? null,
    focus: p?.focus ?? null,
    reflectionPrompt: reflectionPrompt(p?.focus),
    reminder: reminderView(p?.reminder),
    /** Chat permission mode (backend.md §7.18): "ask" (default) puts the agent's journal writes on an approval card; "auto" saves directly. */
    saveMode: p?.saveMode ?? ("ask" as const),
    updatedAt: p?.updatedAt ?? null,
  };
}
export type ProfileView = ReturnType<typeof profileView>;

export function lossLimitView(j: Doc<"journals">) {
  return {
    rupees: j.dailyLossLimitPaise === undefined ? null : j.dailyLossLimitPaise / 100,
    setAt: j.dailyLossLimitSetAt ?? null,
    tracking: "unavailable" as const,
    trackingNote: "Saved. Vayu can't track a loss limit yet: P&L is before charges, so a net daily loss isn't known.",
  };
}
export type LossLimitView = ReturnType<typeof lossLimitView>;

// ---- Storage ----

export async function profileOf(ctx: QueryCtx, ownerId: string): Promise<Doc<"profiles"> | null> {
  return await ctx.db
    .query("profiles")
    .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
    .unique();
}

export async function ensureProfile(ctx: MutationCtx, ownerId: string): Promise<Doc<"profiles">> {
  const existing = await profileOf(ctx, ownerId);
  if (existing) return existing;
  const id = await ctx.db.insert("profiles", { ownerId, onboarding: { status: "not_started" }, updatedAt: Date.now() });
  return (await ctx.db.get("profiles", id))!;
}

/**
 * Whether the trader already used Vayu before onboarding existed (trades, notes, imports or a trade limit in any journal). Such traders
 * aren't sent into onboarding automatically; they can open it themselves (onboarding.begin).
 */
export async function hasJournalData(ctx: QueryCtx, ownerId: string): Promise<boolean> {
  const journals = [...(await journalsOf(ctx, ownerId, "active")), ...(await journalsOf(ctx, ownerId, "archived"))];
  for (const j of journals) if (await journalHasActivity(ctx, j._id)) return true;
  return false;
}

/** Any trade, note, import or trade limit (active or past) in this journal. */
export async function journalHasActivity(ctx: QueryCtx, journalId: Id<"journals">): Promise<boolean> {
  const exec = await ctx.db
    .query("executions")
    .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", journalId).eq("status", "active"))
    .first();
  if (exec) return true;
  const note = await ctx.db
    .query("notes")
    .withIndex("by_journalId_and_deleted_and_tradingDate", (q) => q.eq("journalId", journalId).eq("deleted", false))
    .first();
  if (note) return true;
  if (await ctx.db.query("imports").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).first()) return true;
  for (const status of ["active", "stopped"] as const) {
    const h = await ctx.db
      .query("habits")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", status))
      .first();
    if (h) return true;
  }
  return false;
}

/** The draft's journal if it's still one of the trader's usable journals. */
export async function usableJournal(ctx: QueryCtx, ownerId: string, id: Id<"journals"> | undefined) {
  if (!id) return null;
  const j = await ctx.db.get("journals", id);
  return j && j.ownerId === ownerId && j.status !== "deleting" ? j : null;
}
