// Onboarding and the trader profile (decided with the user 2026-11-27): seven optional screens, a draft kept on the
// server so Back/reload resume where the trader left off, and one idempotent completion. Open to every signed-in
// trader; billing/entitlement is deferred, so nothing here checks a plan.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { badRequest, requireOwner } from "./lib/auth";
import { activateTradeLimit, activeHabit, habitView, pendingProposal, proposeTradeLimit, RULE_TEXT, stopTradeLimit, type HabitView } from "./lib/habits";
import { ConvexError } from "convex/values";
import { automationOf, saveAutomation } from "./lib/automations";
import { requireJournal } from "./lib/journals";
import { checklistOf, type ChecklistView } from "./lib/checklist";
import { vSaveMode } from "./schema";
import {
  checkAnswers,
  checkInstruments,
  checkReminder,
  ensureProfile,
  hasJournalData,
  journalHasActivity,
  lossLimitPaise,
  lossLimitView,
  ONBOARDING_STEPS,
  profileOf,
  profileView,
  usableJournal,
  vAnswers,
  vFocus,
  vInstrument,
  vReminder,
  vTradingStyle,
  type Answers,
  type LossLimitView,
} from "./lib/profiles";

/** Onboarding state and the trader's profile (reactive). Read on every authenticated entry to route the trader. */
export const get = query({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireOwner(ctx);
    const p = await profileOf(ctx, ownerId);
    const status = p?.onboarding.status ?? "not_started";
    const existingTrader = status === "not_started" ? await hasJournalData(ctx, ownerId) : false;
    const o = p?.onboarding;
    const journal = o?.status === "in_progress" ? await usableJournal(ctx, ownerId, o.journalId) : null;
    return {
      status,
      /** true: show onboarding (a new trader, or one with a draft in progress). false: open home. */
      shouldOnboard: status === "in_progress" || (status === "not_started" && !existingTrader),
      /** Has trades or notes from before onboarding existed: not sent into onboarding automatically. */
      existingTrader,
      draft:
        o?.status === "in_progress"
          ? { step: o.step ?? 1, journalId: journal?._id ?? null, answers: o.draft ?? {}, updatedAt: o.draftUpdatedAt ?? null }
          : null,
      startedAt: o?.startedAt ?? null,
      completedAt: o?.completedAt ?? null,
      skippedAt: o?.skippedAt ?? null,
      profile: profileView(p),
    };
  },
});

const vStep = v.number();
function checkStep(step: number) {
  if (!Number.isInteger(step) || step < 1 || step > ONBOARDING_STEPS) badRequest(`step must be 1 to ${ONBOARDING_STEPS}.`);
  return step;
}

async function checkedJournal(ctx: MutationCtx, journalId: Id<"journals"> | undefined) {
  if (!journalId) return undefined;
  return (await requireJournal(ctx, journalId))._id;
}

/**
 * (Re)open onboarding, e.g. "Edit my setup" from settings. Prefills the draft from the profile (and the journal's
 * limits when journalId is given). A draft already in progress is kept as is. Idempotent.
 */
export const begin = mutation({
  args: { journalId: v.optional(v.id("journals")) },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const journalId = await checkedJournal(ctx, args.journalId);
    const p = await ensureProfile(ctx, ownerId);
    if (p.onboarding.status === "in_progress") return { status: "in_progress" as const, resumed: true };
    const draft: Answers = {};
    if (p.tradingStyle) draft.tradingStyle = p.tradingStyle;
    if (p.instruments) draft.instruments = p.instruments;
    if (p.focus) draft.focus = p.focus;
    if (p.reminder) draft.reminder = p.reminder;
    if (journalId) {
      const habit = await activeHabit(ctx, journalId);
      if (habit) draft.tradeLimit = habit.limit;
      const j = (await ctx.db.get("journals", journalId))!;
      if (j.dailyLossLimitPaise !== undefined) draft.lossLimitRupees = j.dailyLossLimitPaise / 100;
    }
    const now = Date.now();
    await ctx.db.patch("profiles", p._id, {
      onboarding: { ...p.onboarding, status: "in_progress", step: 1, journalId, draft, startedAt: now, draftUpdatedAt: now },
      updatedAt: now,
    });
    return { status: "in_progress" as const, resumed: false };
  },
});

/**
 * Save the draft after each screen (the full answers so far; a missing field = skipped). Starts onboarding if it
 * hadn't started. Refused once onboarding is completed or skipped (call begin to edit again).
 */
export const saveDraft = mutation({
  args: { step: vStep, journalId: v.optional(v.id("journals")), answers: vAnswers },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const step = checkStep(args.step);
    const journalId = await checkedJournal(ctx, args.journalId);
    const answers = checkAnswers(args.answers);
    const p = await ensureProfile(ctx, ownerId);
    const { status } = p.onboarding;
    if (status === "completed" || status === "skipped") badRequest(`Onboarding is already ${status}. Call onboarding.begin to edit it again.`);
    const now = Date.now();
    await ctx.db.patch("profiles", p._id, {
      onboarding: {
        ...p.onboarding,
        status: "in_progress",
        step,
        journalId: journalId ?? p.onboarding.journalId,
        draft: answers,
        startedAt: p.onboarding.startedAt ?? now,
        draftUpdatedAt: now,
      },
      updatedAt: now,
    });
    return { status: "in_progress" as const };
  },
});

/**
 * Skip setup: onboarding won't show again. Leaves the profile and journals untouched (a new trader stays unset with
 * reminders off). Safe to retry; does nothing once completed. During a re-edit of a completed onboarding (begin after
 * complete) it cancels the edit: the draft is dropped and the status goes back to "completed".
 */
export const skip = mutation({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireOwner(ctx);
    const p = await ensureProfile(ctx, ownerId);
    if (p.onboarding.status === "completed" || p.onboarding.status === "skipped") return { status: p.onboarding.status };
    const now = Date.now();
    const { startedAt, completedAt, journalId } = p.onboarding;
    if (completedAt !== undefined) {
      await ctx.db.patch("profiles", p._id, { onboarding: { status: "completed", startedAt, completedAt, journalId }, updatedAt: now });
      return { status: "completed" as const };
    }
    await ctx.db.patch("profiles", p._id, { onboarding: { status: "skipped", startedAt, skippedAt: now }, updatedAt: now });
    return { status: "skipped" as const };
  },
});

type TradeLimitOutcome = {
  status: "activated" | "already_active" | "kept" | "stopped" | "not_requested" | "not_confirmed";
  habit: HabitView | null;
  replaced: HabitView | null;
};

/**
 * Finish onboarding from the review screen, in one transaction:
 * - profile: style, instruments, focus and reminder are set exactly from `answers` (missing = unset / reminders off);
 * - journal (`journalId`): `tradeLimit` starts tracking from today only with `startTradeLimit: true` (the trader's
 *   explicit confirmation); `lossLimitRupees` is saved. Limits left out of `answers` are left as they are.
 * Idempotent: once completed, a repeat call changes nothing and returns `already_completed`.
 */
export const complete = mutation({
  args: { journalId: v.id("journals"), answers: vAnswers, startTradeLimit: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const journal = await requireJournal(ctx, args.journalId);
    const p = await ensureProfile(ctx, ownerId);
    if (p.onboarding.status === "completed") {
      return {
        status: "already_completed" as const,
        profile: profileView(p),
        tradeLimit: await currentLimit(ctx, journal._id),
        lossLimit: lossLimitView(journal),
      };
    }
    const a = checkAnswers(args.answers);
    const now = Date.now();

    let tradeLimit: TradeLimitOutcome;
    const active = await activeHabit(ctx, journal._id);
    if (a.stopTradeLimit) {
      // The trader chose "Stop tracking" on the review screen; completing is the confirmation.
      const r = await stopTradeLimit(ctx, journal._id, {});
      tradeLimit = r.status === "stopped" ? { status: "stopped", habit: r.habit, replaced: null } : { status: "not_requested", habit: null, replaced: null };
    } else if (a.tradeLimit === undefined || (active && active.limit === a.tradeLimit)) {
      // Left out, or unchanged from the active limit: keep it as it is.
      tradeLimit = active ? { status: "kept", habit: habitView(active), replaced: null } : { status: "not_requested", habit: null, replaced: null };
    } else if (!args.startTradeLimit) tradeLimit = { status: "not_confirmed", habit: active ? habitView(active) : null, replaced: null };
    else {
      const proposed = await proposeTradeLimit(ctx, journal._id, "manual", { limit: a.tradeLimit });
      if (proposed.status === "already_active") tradeLimit = { status: "already_active", habit: proposed.habit, replaced: null };
      else {
        const r = await activateTradeLimit(ctx, journal._id, proposed.habit.id);
        tradeLimit = { status: r.status, habit: r.habit, replaced: r.replaced };
      }
    }

    let lossLimit: LossLimitView = lossLimitView(journal);
    if (a.lossLimitRupees !== undefined) {
      await ctx.db.patch("journals", journal._id, { dailyLossLimitPaise: lossLimitPaise(a.lossLimitRupees), dailyLossLimitSetAt: now });
      lossLimit = lossLimitView((await ctx.db.get("journals", journal._id))!);
    }

    const profile: Partial<Doc<"profiles">> = {
      tradingStyle: a.tradingStyle,
      instruments: a.instruments,
      focus: a.focus,
      reminder: a.reminder,
      onboarding: { status: "completed", startedAt: p.onboarding.startedAt ?? now, completedAt: now, journalId: journal._id },
      updatedAt: now,
    };
    await ctx.db.patch("profiles", p._id, profile);
    // The reminder asked for in onboarding becomes the journal's "log today" automation (feature 8), unless the
    // trader already set one up on the Automations page.
    if (a.reminder?.enabled && !(await automationOf(ctx, journal._id, "daily_log")))
      await saveAutomation(ctx, journal._id, "daily_log", a.reminder);
    return { status: "completed" as const, profile: profileView((await ctx.db.get("profiles", p._id))!), tradeLimit, lossLimit };
  },
});

async function currentLimit(ctx: MutationCtx, journalId: Id<"journals">): Promise<TradeLimitOutcome> {
  const h = await activeHabit(ctx, journalId);
  return { status: h ? "kept" : "not_requested", habit: h ? habitView(h) : null, replaced: null };
}

/** Journal-scoped setup (reactive): trade limit, loss limit, and whether the journal has any activity yet. */
export const journalSetup = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    const [active, proposal] = [await activeHabit(ctx, journal._id), await pendingProposal(ctx, journal._id)];
    return {
      journalId: journal._id,
      tradeLimit: { active: active ? habitView(active) : null, proposal: proposal ? habitView(proposal) : null, ruleText: RULE_TEXT },
      lossLimit: lossLimitView(journal),
      /** false: show the "Import your Zerodha tradebook / log a trade in chat" starter on Home. */
      hasActivity: await journalHasActivity(ctx, journal._id),
    };
  },
});

/**
 * Getting-started checklist for a journal (reactive, backend.md §7.9). Steps: trades (any trade), chat (first
 * message), rule (an active trade limit or rule), review (a saved review). Open to every plan; `needsPro` marks the
 * AI steps.
 */
export const checklist = query({
  args: { journalId: v.id("journals") },
  handler: async (ctx, args): Promise<ChecklistView> => checklistOf(ctx, await requireJournal(ctx, args.journalId)),
});

/** The pop-up opened by itself: it won't auto-open again for this journal. Idempotent. */
export const checklistShown = mutation({
  args: { journalId: v.id("journals") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    if (journal.checklistShownAt === undefined) await ctx.db.patch("journals", journal._id, { checklistShownAt: Date.now() });
    return null;
  },
});

/** The trader dismissed the checklist: hidden for this journal on every device. Idempotent. */
export const dismissChecklist = mutation({
  args: { journalId: v.id("journals") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    const now = Date.now();
    await ctx.db.patch("journals", journal._id, {
      checklistDismissedAt: journal.checklistDismissedAt ?? now,
      checklistShownAt: journal.checklistShownAt ?? now,
    });
    return null;
  },
});

/** Set or clear (null) the journal's daily loss limit in rupees. Saved only; never tracked yet. */
export const setLossLimit = mutation({
  args: { journalId: v.id("journals"), rupees: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const journal = await requireJournal(ctx, args.journalId);
    if (args.rupees === null) await ctx.db.patch("journals", journal._id, { dailyLossLimitPaise: undefined, dailyLossLimitSetAt: undefined });
    else await ctx.db.patch("journals", journal._id, { dailyLossLimitPaise: lossLimitPaise(args.rupees), dailyLossLimitSetAt: Date.now() });
    return lossLimitView((await ctx.db.get("journals", journal._id))!);
  },
});

/**
 * Edit profile answers later (settings). A field left out is kept; null clears it. Doesn't change onboarding status.
 * expectedUpdatedAt (profile.updatedAt as last read) refuses the edit with `conflict` if the profile changed since.
 */
export const updateProfile = mutation({
  args: {
    expectedUpdatedAt: v.optional(v.union(v.number(), v.null())),
    tradingStyle: v.optional(v.union(vTradingStyle, v.null())),
    instruments: v.optional(v.union(v.array(vInstrument), v.null())),
    focus: v.optional(v.union(vFocus, v.null())),
    reminder: v.optional(v.union(vReminder, v.null())),
    /** "ask" (default): the agent's journal writes wait on an approval card; "auto": saved directly (§7.18). */
    saveMode: v.optional(vSaveMode),
  },
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const p = await ensureProfile(ctx, ownerId);
    if (args.expectedUpdatedAt !== undefined && args.expectedUpdatedAt !== null && args.expectedUpdatedAt !== p.updatedAt)
      throw new ConvexError({ code: "conflict", message: "Your profile changed since you opened it. Reload and try again." });
    const patch: Partial<Doc<"profiles">> = { updatedAt: Date.now() };
    if (args.tradingStyle !== undefined) patch.tradingStyle = args.tradingStyle ?? undefined;
    if (args.instruments !== undefined) patch.instruments = args.instruments === null ? undefined : checkInstruments(args.instruments);
    if (args.focus !== undefined) patch.focus = args.focus ?? undefined;
    if (args.reminder !== undefined) patch.reminder = args.reminder === null ? undefined : checkReminder(args.reminder);
    if (args.saveMode !== undefined) patch.saveMode = args.saveMode;
    await ctx.db.patch("profiles", p._id, patch);
    return profileView((await ctx.db.get("profiles", p._id))!);
  },
});
