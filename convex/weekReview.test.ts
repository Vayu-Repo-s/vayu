/// <reference types="vite/client" />
// Feature 5: the weekly review session (backend.md §7.16).
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setLanguageModelForTesting } from "./journalAgent";
import { compareWeeks, defaultReviewDate, normalizeWords } from "./lib/weekReview";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { withAutoSave } from "../test/saves";
import { inJournal, journalOf } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  await withAutoSave(t);
  return { t, asA, asB };
}
type Client = Awaited<ReturnType<typeof setup>>["asA"];

/** One round trip: buy at `open`, sell at `close` the same day. */
async function roundTrip(c: Client, symbol: string, date: string, open: string, buy: number, close: string, sell: number) {
  await c.mutation(api.journal.logTrade, { executions: [{ symbol, side: "buy", quantity: 10, price: buy, date, time: open }], forceNew: true });
  await c.mutation(api.journal.logTrade, { executions: [{ symbol, side: "sell", quantity: 10, price: sell, date, time: close }], forceNew: true });
}

/**
 * Week of 9 Nov: winning TCS mornings. Week of 16 Nov: INFY after 14:00 lost three times, TCS before 10:00 lost
 * three times. Week of 23 Nov: INFY after 14:00 lost three times again (a repeat); no TCS mornings (stopped).
 */
async function seeded() {
  const s = await setup();
  for (const d of ["2026-11-10", "2026-11-11", "2026-11-12"]) await roundTrip(s.asA, "TCS", d, "09:30", 100, "09:50", 110);
  for (const d of ["2026-11-16", "2026-11-17", "2026-11-18"]) {
    await roundTrip(s.asA, "INFY", d, "14:10", 200, "14:40", 190);
    await roundTrip(s.asA, "TCS", d, "09:20", 300, "09:40", 295);
  }
  await roundTrip(s.asA, "INFY", "2026-11-23", "14:05", 200, "14:30", 180);
  await roundTrip(s.asA, "INFY", "2026-11-24", "14:15", 200, "14:45", 195);
  await roundTrip(s.asA, "INFY", "2026-11-25", "14:20", 200, "15:00", 190);
  return s;
}

const weekSession = (c: Client, date?: string) => c.query(api.review.getWeekSession, date === undefined ? {} : { date });

function setNow(iso: string) {
  vi.setSystemTime(new Date(iso));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setNow("2026-11-28T06:00:00Z"); // Saturday 28 Nov 2026, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("which week", () => {
  test("default: the week just ending on Saturday/Sunday, otherwise last week", () => {
    expect(defaultReviewDate("2026-11-28")).toBe("2026-11-28"); // Saturday
    expect(defaultReviewDate("2026-11-29")).toBe("2026-11-29"); // Sunday
    expect(defaultReviewDate("2026-11-30")).toBe("2026-11-23"); // Monday: last week
    expect(defaultReviewDate("2026-12-04")).toBe("2026-11-27"); // Friday: last week
  });

  test("openWeekReview and getWeekSession without a date pick the same week", async () => {
    const { asA } = await setup();
    expect((await weekSession(asA)).fromDate).toBe("2026-11-23");
    setNow("2026-12-02T06:00:00Z"); // Wednesday
    expect((await weekSession(asA)).fromDate).toBe("2026-11-23");
    const { session } = await asA.mutation(api.sessions.openWeekReview, {});
    expect(session).toMatchObject({ kind: "week_review", date: "2026-11-23", title: "Week of 23 Nov" });
    // An explicit date still wins; a week that hasn't started is refused.
    expect((await weekSession(asA, "2026-12-01")).fromDate).toBe("2026-11-30");
    await expect(weekSession(asA, "2026-12-08")).rejects.toThrow(/hasn't started/);
  });
});

describe("week review data", () => {
  test("splits, repeats against earlier weeks, what stopped, and trades to ask about", async () => {
    const { asA } = await seeded();
    const w = await weekSession(asA, "2026-11-25");
    expect(w).toMatchObject({ fromDate: "2026-11-23", toDate: "2026-11-29", fromWeekday: "Monday", trades: 3, realized: "−₹350.00 before charges" });
    expect(w.ruleResult).toEqual({ tradeLimit: null, rules: [], lastWeekFocus: null });

    const after14 = w.whatWorked.byTimeOfDay.find((s) => s.key === "time:after_14")!;
    expect(after14).toMatchObject({ trades: 3, wins: 0, losses: 3, realized: "−₹350.00 before charges" });
    expect(after14.executionIds).toHaveLength(6); // each trade's opening and closing fill
    expect(w.whatWorked.byInstrument.map((s) => s.label)).toEqual(["INFY trades"]);

    const c = w.comparedWithEarlierWeeks;
    expect(c.weeks).toEqual(["2026-11-16", "2026-11-09", "2026-11-02", "2026-10-26"]);
    const repeat = c.repeats.find((r) => r.key === "time:after_14")!;
    expect(repeat).toMatchObject({
      label: "trades opened after 14:00 lost",
      streak: 2,
      weeksWithIt: 2,
      weeksCompared: 5,
      total: { count: 6, of: 6 },
      thisWeek: { count: 3, of: 3 },
      earlierWeeks: [{ weekOf: "2026-11-16", count: 3, of: 3, realized: "−₹300.00 before charges" }],
    });
    expect(c.repeats.map((r) => r.key).sort()).toEqual(["instrument:INFY", "time:after_14"]);
    expect(c.newThisWeek).toEqual([]);
    expect(c.stopped.map((p) => p.key).sort()).toEqual(["instrument:TCS", "time:before_10"]);

    // Biggest loss first: 23 Nov (−₹200), then 25 Nov (−₹100), then 24 Nov (−₹50).
    expect(w.askAbout.map((a) => [a.opened, a.realized])).toEqual([
      ["2026-11-23 14:05", "−₹200.00 before charges"],
      ["2026-11-25 14:20", "−₹100.00 before charges"],
      ["2026-11-24 14:15", "−₹50.00 before charges"],
    ]);
    expect(w).toMatchObject({ whyAnswers: [], nextWeekFocus: null, reviewSaved: false });
  });

  test("the trade limit result comes first, with the days over the limit as a pattern", async () => {
    const { asA } = await seeded();
    await roundTrip(asA, "SBIN", "2026-11-23", "11:00", 500, "11:30", 510);
    const p = await asA.mutation(api.habits.proposeTradeLimit, { startDate: "2026-11-23", limit: 1 });
    await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
    const w = await weekSession(asA, "2026-11-23");
    expect(w.ruleResult.tradeLimit).toMatchObject({
      limits: [1],
      overLimitDates: [{ date: "2026-11-23", weekday: "Monday", count: 2, limit: 1 }],
      result: expect.stringContaining("of"),
    });
    const over = w.comparedWithEarlierWeeks.newThisWeek.find((x) => x.key === "over_trade_limit")!;
    expect(over).toMatchObject({ count: 1, refs: expect.arrayContaining(["2026-11-23"]) });
  });

  test("repeat streaks stop at the first week without the pattern", () => {
    const pat = (key: string) => ({ key, kind: "losing_split" as const, label: key, count: 3, of: 3, realized: null, refs: [] });
    const r = compareWeeks({ fromDate: "w0", patterns: [pat("a")] }, [
      { fromDate: "w1", patterns: [] },
      { fromDate: "w2", patterns: [pat("a")] },
      { fromDate: "w3", patterns: [pat("a")] },
    ]);
    expect(r.repeats[0]).toMatchObject({ streak: 1, weeksWithIt: 3, weeksCompared: 4 });
  });

  test("traders only see their own week", async () => {
    const { t, asA, asB } = await seeded();
    expect(await weekSession(asB, "2026-11-25")).toMatchObject({ trades: 0, askAbout: [], comparedWithEarlierWeeks: { repeats: [] } });
    await expect(t.query(api.review.getWeekSession, { journalId: await journalOf(asA), date: "2026-11-25" })).rejects.toThrow();
    await expect(asB.query(api.review.getWeekSession, { journalId: await journalOf(asA), date: "2026-11-25" })).rejects.toThrow();
  });
});

// ---- Why answers and the week's focus ------------------------------------------------------------

type PromptMessage = { role: string; content: { type: string; output?: { value: unknown } }[] | string };
type Step = { tool: string; input: unknown } | { text: string };
function script(steps: Step[]) {
  const model = mockModel({
    contentSteps: steps.map((s, i) =>
      "tool" in s
        ? [{ type: "tool-call" as const, toolCallId: `call-${i}`, toolName: s.tool, input: JSON.stringify(s.input) }]
        : [{ type: "text" as const, text: s.text }],
    ),
  });
  setLanguageModelForTesting(model);
  return model as typeof model & { doStreamCalls: { prompt: PromptMessage[] }[] };
}
function toolResults(model: ReturnType<typeof script>) {
  const prompt = model.doStreamCalls.at(-1)!.prompt;
  const lastUser = prompt.map((m) => m.role).lastIndexOf("user");
  return prompt
    .slice(lastUser + 1)
    .filter((m) => m.role === "tool")
    .flatMap((m) => (typeof m.content === "string" ? [] : m.content))
    .map((p) => p.output?.value ?? null);
}

describe("why answers", () => {
  test("words compare ignoring case, quotes, spacing and end punctuation", () => {
    expect(normalizeWords(" “Bored,  and Wanted action.” ")).toBe("bored, and wanted action");
  });

  test("saved in the trader's own words as a note on the trade; a paraphrase is refused", async () => {
    const { t, asA } = await seeded();
    const w = await weekSession(asA, "2026-11-25");
    const trade = w.askAbout[0].executionIds;
    const { session } = await asA.mutation(api.sessions.openWeekReview, { date: "2026-11-25" });

    const model = script([
      { tool: "week_review", input: { date: "2026-11-23" } },
      { tool: "save_why_answer", input: { weekDate: "2026-11-23", question: "What made you take the 14:05 INFY trade?", answer: "Felt bored after lunch", executionIds: trade } },
      {
        tool: "save_why_answer",
        input: { weekDate: "2026-11-23", question: "What made you take the 14:05 INFY trade?", answer: "Honestly I was bored and wanted some action after lunch", executionIds: trade },
      },
      { text: "Saved." },
    ]);
    await asA.mutation(api.chat.sendMessage, { threadId: session.threadId, prompt: "Honestly I was bored and wanted some action after lunch." });
    await t.finishAllScheduledFunctions(() => {});
    const [read, paraphrase, saved] = toolResults(model) as [{ fromDate: string }, { error: string }, { note: { id: Id<"notes">; kind: string; tradingDate: string; reviewQuestion: unknown } }];
    expect(read.fromDate).toBe("2026-11-23");
    expect(paraphrase.error).toMatch(/own words/);
    expect(saved.note).toMatchObject({ kind: "trade_note", tradingDate: "2026-11-23", reviewQuestion: { weekOf: "2026-11-23", question: "What made you take the 14:05 INFY trade?" } });

    const after = await weekSession(asA, "2026-11-23");
    expect(after.whyAnswers).toEqual([
      { noteId: saved.note.id, question: "What made you take the 14:05 INFY trade?", answer: "Honestly I was bored and wanted some action after lunch", executionIds: trade, date: "2026-11-23" },
    ]);
    // The answered trade is no longer one to ask about; the week's review quotes the note like any other.
    expect(after.askAbout.map((a) => a.opened)).toEqual(["2026-11-25 14:20", "2026-11-24 14:15"]);
    const review = await asA.query(api.review.getWeekReview, { date: "2026-11-23" });
    expect(review.notes.find((n) => n.id === saved.note.id)?.reviewQuestion).toMatchObject({ weekOf: "2026-11-23" });
  });

  test("only trades or days from the reviewed week", async () => {
    const { t, asA } = await seeded();
    const journalId = await journalOf(asA);
    const earlier = (await weekSession(asA, "2026-11-16")).askAbout[0].executionIds as Id<"executions">[];
    const { session } = await asA.mutation(api.sessions.openWeekReview, { date: "2026-11-25" });
    script([{ text: "ok" }]);
    await asA.mutation(api.chat.sendMessage, { threadId: session.threadId, prompt: "I chased the move" });
    await t.finishAllScheduledFunctions(() => {});
    const save = (extra: object) =>
      t.mutation(internal.journalTools.saveWhyAnswer, { journalId, threadId: session.threadId, weekDate: "2026-11-23", question: "Why?", answer: "I chased the move", ...extra });
    await expect(save({ executionIds: earlier })).rejects.toThrow(/reviewed week/);
    await expect(save({})).rejects.toThrow(/a date in the reviewed week/);
    await expect(save({ date: "2026-11-30" })).rejects.toThrow(/a date in the reviewed week/);
    expect(await save({ date: "2026-11-24" })).toMatchObject({ note: expect.objectContaining({ kind: "day_note", tradingDate: "2026-11-24" }) });
  });
});

describe("next week's focus", () => {
  test("saved on the week's review, kept when it's saved again, and read first in next week's review", async () => {
    const { t, asA, asB } = await seeded();
    const journalId = await journalOf(asA);
    const focus = (text: string) => t.mutation(internal.journalTools.setWeekFocus, { journalId, date: "2026-11-25", text });
    await expect(focus("No new trades after 14:00")).rejects.toThrow(/review first/);

    const ref = (await weekSession(asA, "2026-11-25")).askAbout[0].executionIds[0];
    const saveReview = () =>
      t.mutation(internal.journalTools.saveReflection, {
        journalId,
        kind: "week",
        date: "2026-11-23",
        summary: "Three INFY trades after 14:00, all losses.",
        points: [{ text: "All three trades after 14:00 lost.", basis: "observed", refs: [ref] }],
      });
    await saveReview();
    await expect(focus("   ")).rejects.toThrow(/empty/);
    await expect(focus("x".repeat(201))).rejects.toThrow(/200/);
    expect(await focus("  No new trades   after 14:00 ")).toEqual({ weekOf: "2026-11-23", focus: "No new trades after 14:00", forWeekOf: "2026-11-30" });

    await saveReview();
    const reflection = await asA.query(api.review.getReflection, { kind: "week", date: "2026-11-23" });
    expect(reflection?.nextWeekFocus).toMatchObject({ text: "No new trades after 14:00" });
    expect(await weekSession(asA, "2026-11-23")).toMatchObject({ nextWeekFocus: "No new trades after 14:00", reviewSaved: true });

    setNow("2026-12-05T06:00:00Z"); // Saturday: next week's review
    expect((await weekSession(asA)).ruleResult.lastWeekFocus).toEqual({ text: "No new trades after 14:00", agreedInReviewOf: "2026-11-23" });
    // Another trader never sees it.
    expect((await weekSession(asB)).ruleResult.lastWeekFocus).toBeNull();
  });
});

describe("tool rows", () => {
  test("plain labels for the weekly review tools", async () => {
    const { toolRow } = await import("./lib/toolRows");
    const done = (name: string, input: object, output: unknown) => toolRow({ type: `tool-${name}`, state: "output-available", input, output });
    expect(done("week_review", {}, { fromDate: "2026-11-23", trades: 3, comparedWithEarlierWeeks: { repeats: [{}, {}] } }).label).toBe(
      "Read the week of 23 Nov · 3 closed trades · 2 repeats",
    );
    expect(toolRow({ type: "tool-week_review", state: "input-available", input: {} }).label).toBe("Reading the week…");
    expect(done("save_why_answer", {}, { note: { id: "n1", executionIds: ["e1", "e2"], tradingDate: "2026-11-23" } })).toMatchObject({
      label: "Saved your answer to 2 trades",
      kind: "write",
      evidence: { noteIds: ["n1"], executionIds: ["e1", "e2"], dates: ["2026-11-23"] },
    });
    expect(done("save_why_answer", {}, { note: { id: "n2", executionIds: [], tradingDate: "2026-11-24" } }).label).toBe("Saved your answer for 24 Nov");
    expect(done("set_week_focus", {}, { focus: "No new trades after 14:00" }).label).toBe("Set next week's focus: No new trades after 14:00");
  });
});
