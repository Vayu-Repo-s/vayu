/// <reference types="vite/client" />
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { istToEpoch, parseTimeOfDay } from "./lib/ist";
import { plansEnabled } from "./lib/access";
import schema from "./schema";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  const asA = t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" });
  const asB = t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" });
  return { t, asA, asB };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ConvexError ? (e.data as { code: string }).code : String(e);
  }
};
type Client = ReturnType<typeof setup>["asA"];
const journalOf = async (c: Client): Promise<Id<"journals">> => (await c.mutation(api.journals.ensureDefault, {})).journalId;

afterEach(() => vi.useRealTimers());

describe("onboarding", () => {
  test("a new trader is sent into onboarding; drafts resume; completion saves everything once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(istToEpoch("2026-11-27", parseTimeOfDay("10:00")!));
    const { asA } = setup();
    expect(await asA.query(api.onboarding.get, {})).toMatchObject({
      status: "not_started",
      shouldOnboard: true,
      existingTrader: false,
      draft: null,
      profile: { tradingStyle: null, instruments: null, focus: null, reminder: { status: "off", delivery: "not_available" } },
    });
    const journalId = await journalOf(asA);

    expect(await asA.mutation(api.onboarding.saveDraft, { step: 3, journalId, answers: { tradingStyle: "swing_trading", instruments: ["options", "stocks"] } })).toEqual({ status: "in_progress" });
    const mid = await asA.query(api.onboarding.get, {});
    expect(mid).toMatchObject({ status: "in_progress", shouldOnboard: true, draft: { step: 3, journalId, answers: { tradingStyle: "swing_trading", instruments: ["stocks", "options"] } } });
    expect(mid.profile.tradingStyle).toBeNull(); // nothing saved to the profile until completion

    const answers = {
      tradingStyle: "swing_trading" as const,
      instruments: ["exploring" as const],
      focus: "follow_exit_rules" as const,
      tradeLimit: 4,
      lossLimitRupees: 2500.5,
      reminder: { enabled: true, weekdays: [5, 1, 2, 3, 4], time: "16:30" },
    };
    const done = await asA.mutation(api.onboarding.complete, { journalId, answers, startTradeLimit: true });
    expect(done).toMatchObject({
      status: "completed",
      profile: {
        tradingStyle: "swing_trading",
        instruments: ["exploring"],
        focus: "follow_exit_rules",
        reflectionPrompt: { focus: "follow_exit_rules", question: "Did each exit match your plan?" },
        reminder: { status: "requested", weekdays: [1, 2, 3, 4, 5], time: "16:30", delivery: "not_available" },
      },
      tradeLimit: { status: "activated", habit: { limit: 4, startDate: "2026-11-27", status: "active" } },
      lossLimit: { rupees: 2500.5, tracking: "unavailable" },
    });

    // Retry (double-click, lost response): nothing changes.
    const again = await asA.mutation(api.onboarding.complete, { journalId, answers: { ...answers, tradeLimit: 9 }, startTradeLimit: true });
    expect(again).toMatchObject({ status: "already_completed", tradeLimit: { habit: { limit: 4 } } });
    expect(await asA.query(api.onboarding.get, {})).toMatchObject({ status: "completed", shouldOnboard: false, draft: null });
    expect(await code(asA.mutation(api.onboarding.saveDraft, { step: 1, answers: {} }))).toBe("bad_request");

    // Focus feeds the review question; the journal setup shows both limits.
    const week = await asA.query(api.review.getWeekReview, { journalId, date: "2026-11-27" });
    expect(week.reflectionPrompt.question).toBe("Did each exit match your plan?");
    expect(await asA.query(api.onboarding.journalSetup, { journalId })).toMatchObject({
      tradeLimit: { active: { limit: 4 } },
      lossLimit: { rupees: 2500.5 },
      hasActivity: true, // the trade limit counts as activity
    });
  });

  test("a trade limit needs explicit confirmation; a missing limit leaves an active one alone", async () => {
    const { asA } = setup();
    const journalId = await journalOf(asA);
    const r = await asA.mutation(api.onboarding.complete, { journalId, answers: { tradeLimit: 3 } });
    expect(r.tradeLimit).toEqual({ status: "not_confirmed", habit: null, replaced: null });
    expect((await asA.query(api.habits.getTradeLimit, { journalId })).active).toBeNull();

    // Edit again: replace with 5, then re-complete without a limit: 5 keeps running.
    await asA.mutation(api.onboarding.begin, { journalId });
    const five = await asA.mutation(api.onboarding.complete, { journalId, answers: { tradeLimit: 5 }, startTradeLimit: true });
    expect(five.tradeLimit.status).toBe("activated");
    await asA.mutation(api.onboarding.begin, { journalId });
    const keep = await asA.mutation(api.onboarding.complete, { journalId, answers: {} });
    expect(keep.tradeLimit).toMatchObject({ status: "kept", habit: { limit: 5, status: "active" } });
  });

  test("re-edit with an active limit: keep it, cancel, or explicitly stop tracking on confirmation", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(istToEpoch("2026-11-23", parseTimeOfDay("10:00")!));
    const { asA } = setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.onboarding.complete, { journalId, answers: { tradeLimit: 3 }, startTradeLimit: true });

    vi.setSystemTime(istToEpoch("2026-11-27", parseTimeOfDay("10:00")!));
    // Unchanged prefilled limit, no flag: kept (not "not_confirmed").
    await asA.mutation(api.onboarding.begin, { journalId });
    const draft = (await asA.query(api.onboarding.get, {})).draft!;
    expect(draft.answers.tradeLimit).toBe(3);
    const kept = await asA.mutation(api.onboarding.complete, { journalId, answers: draft.answers });
    expect(kept.tradeLimit).toMatchObject({ status: "kept", habit: { limit: 3, status: "active" } });

    // Choose "Stop tracking", then cancel: nothing changes and the status goes back to completed.
    await asA.mutation(api.onboarding.begin, { journalId });
    await asA.mutation(api.onboarding.saveDraft, { step: 5, journalId, answers: { stopTradeLimit: true, focus: "review_setups" } });
    expect((await asA.query(api.onboarding.get, {})).draft!.answers).toEqual({ stopTradeLimit: true, focus: "review_setups" });
    expect(await asA.mutation(api.onboarding.skip, {})).toEqual({ status: "completed" });
    expect((await asA.query(api.habits.getTradeLimit, { journalId })).active).toMatchObject({ limit: 3 });
    expect((await asA.query(api.onboarding.get, {})).profile.focus).toBeNull();

    // Choose it again and confirm: stopped today; the tracked days stay in the history.
    await asA.mutation(api.onboarding.begin, { journalId });
    expect(await code(asA.mutation(api.onboarding.saveDraft, { step: 5, journalId, answers: { stopTradeLimit: true, tradeLimit: 4 } }))).toBe("bad_request");
    const stopped = await asA.mutation(api.onboarding.complete, { journalId, answers: { stopTradeLimit: true } });
    expect(stopped.tradeLimit).toMatchObject({ status: "stopped", habit: { limit: 3, status: "stopped", startDate: "2026-11-23", endDate: "2026-11-27" } });
    expect((await asA.query(api.habits.getTradeLimit, { journalId })).active).toBeNull();
    const week = await asA.query(api.review.getWeekReview, { journalId, date: "2026-11-24" });
    expect(week.tradeLimit).not.toBeNull();
  });

  test("begin prefills the draft from the profile and journal; updateProfile edits with a stale check", async () => {
    const { asA } = setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.onboarding.complete, {
      journalId,
      answers: { focus: "review_setups", lossLimitRupees: 1000, tradeLimit: 2 },
      startTradeLimit: true,
    });
    await asA.mutation(api.onboarding.begin, { journalId });
    const g = await asA.query(api.onboarding.get, {});
    expect(g).toMatchObject({ status: "in_progress", shouldOnboard: true, draft: { step: 1, journalId, answers: { focus: "review_setups", lossLimitRupees: 1000, tradeLimit: 2 } } });
    expect(await asA.mutation(api.onboarding.begin, { journalId })).toEqual({ status: "in_progress", resumed: true });

    const stale = g.profile.updatedAt! - 1;
    expect(await code(asA.mutation(api.onboarding.updateProfile, { focus: null, expectedUpdatedAt: stale }))).toBe("conflict");
    const fresh = (await asA.query(api.onboarding.get, {})).profile.updatedAt;
    const p = await asA.mutation(api.onboarding.updateProfile, { focus: null, tradingStyle: "scalping", expectedUpdatedAt: fresh });
    expect(p).toMatchObject({ focus: null, tradingStyle: "scalping", reflectionPrompt: { focus: null, question: "What influenced your decisions?" } });
    expect(await asA.mutation(api.onboarding.setLossLimit, { journalId, rupees: null })).toMatchObject({ rupees: null });
  });

  test("skip leaves preferences unset and reminders off, and keeps prior data", async () => {
    const { asA } = setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.onboarding.saveDraft, { step: 2, journalId, answers: { tradingStyle: "day_trading", reminder: { enabled: true, weekdays: [1], time: "16:30" } } });
    expect(await asA.mutation(api.onboarding.skip, {})).toEqual({ status: "skipped" });
    expect(await asA.mutation(api.onboarding.skip, {})).toEqual({ status: "skipped" });
    const g = await asA.query(api.onboarding.get, {});
    expect(g).toMatchObject({ status: "skipped", shouldOnboard: false, draft: null, profile: { tradingStyle: null, reminder: { status: "off" } } });
    expect((await asA.query(api.habits.getTradeLimit, { journalId })).active).toBeNull();

    // A trader who completed, then skips a re-edit, keeps their answers.
    await asA.mutation(api.onboarding.begin, {});
    await asA.mutation(api.onboarding.complete, { journalId, answers: { focus: "log_consistently" } });
    expect(await asA.mutation(api.onboarding.skip, {})).toEqual({ status: "completed" });
    await asA.mutation(api.onboarding.begin, {});
    await asA.mutation(api.onboarding.saveDraft, { step: 4, answers: { focus: "review_setups" } });
    expect(await asA.mutation(api.onboarding.skip, {})).toEqual({ status: "completed" }); // cancels the re-edit
    expect(await asA.query(api.onboarding.get, {})).toMatchObject({ status: "completed", shouldOnboard: false, draft: null, profile: { focus: "log_consistently" } });
  });

  test("existing traders aren't sent into onboarding but can opt in", async () => {
    const { asA } = setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.journal.recordStayedOut, { journalId, reason: "No setup today", date: "2026-11-26" });
    expect(await asA.query(api.onboarding.get, {})).toMatchObject({ status: "not_started", shouldOnboard: false, existingTrader: true });
    await asA.mutation(api.onboarding.begin, {});
    expect(await asA.query(api.onboarding.get, {})).toMatchObject({ status: "in_progress", shouldOnboard: true });
  });

  test("validation: exclusive exploring, weekdays, time, limits, step", async () => {
    const { asA } = setup();
    const journalId = await journalOf(asA);
    const bad = (answers: object, step = 1) => code(asA.mutation(api.onboarding.saveDraft, { step, journalId, answers }));
    expect(await bad({ instruments: ["exploring", "stocks"] })).toBe("bad_request");
    expect(await bad({ instruments: [] })).toBe("bad_request");
    expect(await bad({ reminder: { enabled: true, weekdays: [], time: "16:30" } })).toBe("bad_request");
    expect(await bad({ reminder: { enabled: true, weekdays: [7], time: "16:30" } })).toBe("bad_request");
    expect(await bad({ reminder: { enabled: false, weekdays: [], time: "24:00" } })).toBe("bad_request");
    expect(await bad({ tradeLimit: 21 })).toBe("bad_request");
    expect(await bad({ tradeLimit: 2.5 })).toBe("bad_request");
    expect(await bad({ lossLimitRupees: 0 })).toBe("bad_request");
    expect(await bad({ lossLimitRupees: 10.555 })).toBe("bad_request");
    expect(await bad({}, 8)).toBe("ok"); // step 8 since the CSV step (2026-12-05)
    expect(await bad({}, 9)).toBe("bad_request");
    expect(await bad({ reminder: { enabled: false, weekdays: [], time: "16:30" } })).toBe("ok");
    // A reminder kept off keeps its picked schedule for resume, but reads as off.
    await asA.mutation(api.onboarding.saveDraft, { step: 6, journalId, answers: { reminder: { enabled: false, weekdays: [1, 3], time: "17:00" } } });
    const r = await asA.mutation(api.onboarding.complete, { journalId, answers: { reminder: { enabled: false, weekdays: [1, 3], time: "17:00" } } });
    expect(r.profile.reminder).toMatchObject({ status: "off", weekdays: [1, 3], time: "17:00" });
  });

  test("a tradebook imported during onboarding (the CSV step) keeps the trader in the flow until they finish", async () => {
    const { asA } = setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.onboarding.begin, { journalId });
    await asA.mutation(api.onboarding.saveDraft, { step: 3, journalId, answers: { instruments: ["stocks"] } });
    const imported = await asA.action(api.imports.importZerodhaCsv, { journalId, csv: equityCsv });
    expect(imported.status).toBe("completed");
    // The draft in progress keeps onboarding open and resumable after the import.
    expect(await asA.query(api.onboarding.get, {})).toMatchObject({ status: "in_progress", shouldOnboard: true, draft: { step: 3 } });
    expect((await asA.query(api.onboarding.journalSetup, { journalId })).hasActivity).toBe(true);
    await asA.mutation(api.onboarding.saveDraft, { step: 8, journalId, answers: { instruments: ["stocks"] } });
    await asA.mutation(api.onboarding.complete, { journalId, answers: { instruments: ["stocks"] } });
    expect(await asA.query(api.onboarding.get, {})).toMatchObject({ status: "completed", shouldOnboard: false });
  });

  test("getting-started checklist ticks itself off, pops up once, and a dismissal holds for the journal", async () => {
    const { t, asA, asB } = setup();
    agentTest.register(t);
    const journalId = await journalOf(asA);
    const steps = async () =>
      Object.fromEntries((await asA.query(api.onboarding.checklist, { journalId })).steps.map((s) => [s.id, s.done]));
    expect(await asA.query(api.onboarding.checklist, { journalId })).toEqual({
      steps: [
        { id: "trades", done: false, needsPro: false },
        { id: "chat", done: false, needsPro: plansEnabled() },
        { id: "rule", done: false, needsPro: false },
        { id: "review", done: false, needsPro: plansEnabled() },
      ],
      doneCount: 0,
      allDone: false,
      dismissed: false,
      visible: true,
      autoOpen: true,
    });
    // Pops up by itself only once.
    await asA.mutation(api.onboarding.checklistShown, { journalId });
    await asA.mutation(api.onboarding.checklistShown, { journalId });
    expect(await asA.query(api.onboarding.checklist, { journalId })).toMatchObject({ autoOpen: false, visible: true });

    // Trades: an import. Chat: the first message (the new trader is on the automatic trial).
    expect((await asA.action(api.imports.importZerodhaCsv, { journalId, csv: equityCsv })).status).toBe("completed");
    await asA.mutation(api.chat.sendMessage, { journalId, prompt: "hi" });
    expect(await steps()).toEqual({ trades: true, chat: true, rule: false, review: false });

    // Rule: an active trade limit or rule (a proposal doesn't count). Review: a saved review.
    await t.run(async (ctx) => {
      const base = { journalId, kind: "daily_trade_limit" as const, limit: 3, countingRule: "position_open_v1" as const, startDate: "2026-12-05", proposedAt: 1, source: "manual" as const };
      await ctx.db.insert("habits", { ...base, status: "proposed" });
    });
    expect((await steps()).rule).toBe(false);
    await t.run(async (ctx) => {
      await ctx.db.insert("habits", { journalId, kind: "daily_trade_limit", limit: 3, countingRule: "position_open_v1", startDate: "2026-12-05", proposedAt: 1, status: "active", source: "manual" });
      await ctx.db.insert("reflections", { journalId, kind: "day", fromDate: "2026-12-04", toDate: "2026-12-04", summary: "s", points: [], questions: [], realizedLabel: "₹0.00", source: "chat" });
    });
    expect(await asA.query(api.onboarding.checklist, { journalId })).toMatchObject({ doneCount: 4, allDone: true, visible: false, autoOpen: false });

    // A dismissal is saved on the journal (every device) and never auto-opens it again.
    const second = (await asA.mutation(api.journals.create, { name: "Options" })).journalId;
    expect(await asA.query(api.onboarding.checklist, { journalId: second })).toMatchObject({ doneCount: 0, autoOpen: true });
    await asA.mutation(api.onboarding.dismissChecklist, { journalId: second });
    expect(await asA.query(api.onboarding.checklist, { journalId: second })).toMatchObject({ dismissed: true, visible: false, autoOpen: false });

    // Other traders are refused.
    await journalOf(asB);
    expect(await code(asB.query(api.onboarding.checklist, { journalId }))).toBe("not_found");
    expect(await code(asB.mutation(api.onboarding.checklistShown, { journalId }))).toBe("not_found");
    expect(await code(asB.mutation(api.onboarding.dismissChecklist, { journalId }))).toBe("not_found");
    expect(await code(t.query(api.onboarding.checklist, { journalId }))).toBe("unauthenticated");
  });

  test("other traders are refused; sign-in is required", async () => {
    const { t, asA, asB } = setup();
    const journalId = await journalOf(asA);
    await journalOf(asB);
    expect(await code(asB.mutation(api.onboarding.complete, { journalId, answers: {} }))).toBe("not_found");
    expect(await code(asB.mutation(api.onboarding.saveDraft, { step: 1, journalId, answers: {} }))).toBe("not_found");
    expect(await code(asB.query(api.onboarding.journalSetup, { journalId }))).toBe("not_found");
    expect(await code(asB.mutation(api.onboarding.setLossLimit, { journalId, rupees: 100 }))).toBe("not_found");
    expect(await code(asB.mutation(api.onboarding.begin, { journalId }))).toBe("not_found");
    expect(await code(t.query(api.onboarding.get, {}))).toBe("unauthenticated");
    // B's own state is separate from A's.
    await asA.mutation(api.onboarding.skip, {});
    expect((await asB.query(api.onboarding.get, {})).status).toBe("not_started");
  });
});
