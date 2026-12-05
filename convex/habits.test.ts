/// <reference types="vite/client" />
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setLanguageModelForTesting } from "./journalAgent";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal, journalOf } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  return { t, asA, asB };
}
type Client = Awaited<ReturnType<typeof setup>>["asA"];

const HEADER = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time";
let tradeId = 0;
/** One tradebook row. `order` groups fills of one order. */
function row(date: string, time: string, symbol: string, side: "buy" | "sell", qty: number, price: number, order?: string, exchange = "NSE") {
  const id = ++tradeId;
  const seg = exchange === "NFO" ? "FO" : "EQ";
  return `${symbol},,${date},${exchange},${seg},,${side},false,${qty},${price},T${id},${order ?? `O${id}`},${date}T${time}`;
}

// Week of Mon 23 Nov 2026; "today" is Thu 26 Nov. Tracking starts Mon 23.
const ROWS = [
  // Fri 20 (before tracking): SBIN carried into the tracked period.
  row("2026-11-20", "10:00:00", "SBIN", "buy", 20, 800),
  // Mon 23: exactly three.
  row("2026-11-23", "09:20:00", "RELIANCE", "buy", 5, 2950, "A"), // 1 (two fills of one order)
  row("2026-11-23", "09:20:01", "RELIANCE", "buy", 5, 2950.5, "A"), //   same order: no
  row("2026-11-23", "10:00:00", "RELIANCE", "sell", 10, 2960), //   closes: no
  row("2026-11-23", "10:30:00", "RELIANCE", "buy", 5, 2955), // 2 (re-entry after flat)
  row("2026-11-23", "11:00:00", "SBIN", "buy", 5, 805), //   adds to carried-in SBIN: no
  row("2026-11-23", "11:30:00", "SBIN", "sell", 25, 810), //   closes: no
  row("2026-11-23", "12:00:00", "INFY", "buy", 10, 1820), // 3
  // Tue 24: four, with a reversal and a sell with no basis.
  row("2026-11-24", "09:30:00", "TCS", "buy", 10, 4000), // 1
  row("2026-11-24", "09:45:00", "TCS", "sell", 20, 4010), // 2 (reversal: long 10 → short 10)
  row("2026-11-24", "10:30:00", "TCS", "buy", 10, 4005), //   covers the short: no
  row("2026-11-24", "13:00:00", "HDFCBANK", "sell", 15, 1700), //   no buy on record: no, day may be incomplete
  row("2026-11-24", "13:30:00", "WIPRO", "buy", 1, 300), // 3
  row("2026-11-24", "14:00:00", "ITC", "buy", 1, 400), // 4 (over the limit)
  // Wed 25: two (an assumed F&O short counts).
  row("2026-11-25", "09:30:00", "NIFTY26DEC24500CE", "sell", 75, 120, undefined, "NFO"), // 1
  row("2026-11-25", "10:00:00", "ITC", "sell", 1, 405), //   closes: no
  row("2026-11-25", "11:00:00", "BHEL", "buy", 1, 250), // 2
  // Thu 26 (today): three so far.
  row("2026-11-26", "09:30:00", "AAA", "buy", 1, 10), // 1
  row("2026-11-26", "09:40:00", "BBB", "buy", 1, 10), // 2
  row("2026-11-26", "09:50:00", "CCC", "buy", 1, 10), // 3
];
const CSV = [HEADER, ...ROWS].join("\n");

async function activate(c: Client, startDate: string) {
  const p = await c.mutation(api.habits.proposeTradeLimit, { startDate });
  return await c.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
}
async function seeded() {
  const s = await setup();
  await s.asA.action(api.imports.importZerodhaCsv, { csv: CSV });
  await activate(s.asA, "2026-11-23");
  return s;
}
const weekOf = (c: Client, date = "2026-11-23") => c.query(api.habits.getTradeLimitWeek, { date });
const tradeIdOf = async (c: Client, symbol: string, date: string, side: "buy" | "sell") =>
  (await c.query(api.journal.getDay, { date })).executions.find((e) => e.symbol === symbol && e.side === side)!;

beforeEach(() => {
  // Thursday 26 Nov 2026, 11:30 IST
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-26T06:00:00Z"));
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("counting trades", () => {
  test("new positions count; same-order fills, adds, exits and carried-in positions don't", async () => {
    const { asA } = await seeded();
    const w = (await weekOf(asA))!;
    const day = (d: string) => w.days.find((x) => x.date === d)!;

    const mon = day("2026-11-23");
    expect(mon.counted.map((c) => `${c.ordinal} ${c.side} ${c.symbol} ${c.timeIst}`)).toEqual([
      "1 buy RELIANCE 09:20:00",
      "2 buy RELIANCE 10:30:00",
      "3 buy INFY 12:00:00",
    ]);
    expect(mon).toMatchObject({ count: 3, status: "stopped_at_limit", mayBeIncomplete: false, executionCount: 7 });
    expect(mon.evidence.filter((e) => !e.counted).map((e) => `${e.symbol} ${e.side} ${e.role}`)).toEqual([
      "RELIANCE buy added_or_same_order",
      "RELIANCE sell closed_or_reduced",
      "SBIN buy added_or_same_order",
      "SBIN sell closed_or_reduced",
    ]);

    const tue = day("2026-11-24");
    expect(tue).toMatchObject({ count: 4, status: "exceeded", mayBeIncomplete: true });
    expect(tue.counted.map((c) => [c.symbol, c.direction, c.reversal, c.overLimit])).toEqual([
      ["TCS", "long", false, false],
      ["TCS", "short", true, false],
      ["WIPRO", "long", false, false],
      ["ITC", "long", false, true],
    ]);
    expect(tue.evidence.find((e) => e.symbol === "HDFCBANK")).toMatchObject({ counted: false, role: "closed_without_basis" });
    expect(tue.incompleteReasons[0]).toMatch(/no earlier buy on record \(HDFCBANK sell 15 at 13:00\)/);

    const wed = day("2026-11-25");
    expect(wed).toMatchObject({ count: 2, status: "under_limit" });
    expect(wed.counted[0]).toMatchObject({ symbol: "NIFTY26DEC24500CE", direction: "short", assumedOpeningShort: true });

    expect(day("2026-11-26")).toMatchObject({ count: 3, status: "at_limit_in_progress", inProgress: true });
    // Days after today aren't tracked yet.
    expect(w.days.map((d) => d.date)).toEqual(["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);
  });

  test("weekly result: exactly three is X, more counts only toward Y, today at three waits", async () => {
    const { asA } = await seeded();
    const w = (await weekOf(asA))!;
    expect(w.summary).toMatchObject({
      stoppedAtLimitDays: 1,
      reachedLimitDays: 2,
      inProgressAtLimitDays: 1,
      reachedDates: [
        { date: "2026-11-23", count: 3, status: "stopped_at_limit" },
        { date: "2026-11-24", count: 4, status: "exceeded" },
      ],
      pendingDates: ["2026-11-26"],
    });
    expect(w.summary.label).toBe("Stopped at three on 1 of 2 days you reached three. Today is at 3 and still in progress.");

    // A fourth trade today settles it as past the limit right away.
    await asA.mutation(api.journal.logTrade, { executions: [{ symbol: "DDD", side: "buy", quantity: 1, price: 10, time: "11:00" }] });
    const after = (await weekOf(asA))!;
    expect(after.summary).toMatchObject({ stoppedAtLimitDays: 1, reachedLimitDays: 3, inProgressAtLimitDays: 0 });
  });

  test("today at exactly three is counted once the IST day is over", async () => {
    const { asA } = await seeded();
    vi.setSystemTime(new Date("2026-11-26T18:31:00Z")); // Fri 27 Nov 00:01 IST
    const w = (await weekOf(asA))!;
    expect(w.days.find((d) => d.date === "2026-11-26")).toMatchObject({ status: "stopped_at_limit", inProgress: false });
    expect(w.summary).toMatchObject({ stoppedAtLimitDays: 2, reachedLimitDays: 3, inProgressAtLimitDays: 0 });
    expect(w.summary.label).toBe("Stopped at three on 2 of 3 days you reached three.");
  });

  test("empty denominators and periods outside tracking", async () => {
    const { asA } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    await activate(asA, "2026-11-25");
    const w = (await weekOf(asA))!;
    expect(w.trackedFrom).toBe("2026-11-25");
    expect(w.summary).toMatchObject({ stoppedAtLimitDays: 0, reachedLimitDays: 0, inProgressAtLimitDays: 1 });
    expect(w.summary.label).toBe("No finished day reached 3 trades yet; today is at 3 (in progress).");

    // A week before tracking began has no habit result.
    expect(await weekOf(asA, "2026-11-16")).toBeNull();
  });

  test("no day reached three: an empty denominator, not 0 of 0", async () => {
    vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wed: only Wed (2 trades) is tracked so far
    const { asA } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    await activate(asA, "2026-11-25");
    const w = (await weekOf(asA))!;
    expect(w.days.map((d) => [d.date, d.count])).toEqual([["2026-11-25", 2]]);
    expect(w.summary).toMatchObject({ stoppedAtLimitDays: 0, reachedLimitDays: 0, inProgressAtLimitDays: 0 });
    expect(w.summary.label).toBe("You didn't reach 3 trades on any tracked day.");
  });

  test("corrections, deletions and reimports update counts and evidence", async () => {
    const { asA } = await seeded();
    // Delete Tuesday's fourth trade: Tuesday is now exactly three.
    const itc = await tradeIdOf(asA, "ITC", "2026-11-24", "buy");
    await asA.mutation(api.journal.deleteExecution, { executionId: itc.id });
    let w = (await weekOf(asA))!;
    expect(w.summary).toMatchObject({ stoppedAtLimitDays: 2, reachedLimitDays: 2 });
    // Wednesday's ITC sell now has no buy on record.
    expect(w.days.find((d) => d.date === "2026-11-25")).toMatchObject({ count: 2, mayBeIncomplete: true });

    // Correct Monday's INFY buy to RELIANCE: it adds to the open RELIANCE position, so Monday drops to two.
    const infy = await tradeIdOf(asA, "INFY", "2026-11-23", "buy");
    await asA.mutation(api.journal.correctExecution, { executionId: infy.id, changes: { symbol: "RELIANCE" } });
    w = (await weekOf(asA))!;
    const mon = w.days.find((d) => d.date === "2026-11-23")!;
    expect(mon).toMatchObject({ count: 2, status: "under_limit" });
    expect(mon.evidence.find((e) => e.executionId === infy.id)).toMatchObject({ counted: false, role: "added_or_same_order" });
    expect(w.summary).toMatchObject({ stoppedAtLimitDays: 1, reachedLimitDays: 1 });

    // Reimport: the deletion and correction are kept.
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    expect(r.counts).toMatchObject({ inserted: 0 });
    expect((await weekOf(asA))!.summary).toMatchObject({ stoppedAtLimitDays: 1, reachedLimitDays: 1 });

    // A broker-side change on reimport flows through: Monday's 10:30 RELIANCE re-entry becomes WIPRO, so the
    // corrected 12:00 RELIANCE buy opens a new position again.
    const changed = CSV.replace("RELIANCE,,2026-11-23,NSE,EQ,,buy,false,5,2955", "WIPRO,,2026-11-23,NSE,EQ,,buy,false,5,2955");
    await asA.action(api.imports.importZerodhaCsv, { csv: changed });
    expect((await weekOf(asA))!.days.find((d) => d.date === "2026-11-23")!.counted.map((c) => c.symbol)).toEqual(["RELIANCE", "WIPRO", "RELIANCE"]);
  });

  test("the review carries the result, separate from P&L, with day links the reflection can cite", async () => {
    const { asA } = await seeded();
    const review = await asA.query(api.review.getWeekReview, { date: "2026-11-24" });
    expect(review.tradeLimit!.summary.stoppedAtLimitDays).toBe(1);
    expect(review.observations).toContainEqual(
      expect.objectContaining({ kind: "trade_limit", refs: ["2026-11-23", "2026-11-24", "2026-11-26"] }),
    );
    expect(review.realized).toBeDefined();
    const day = await asA.query(api.review.getDayReview, { date: "2026-11-24" });
    expect(day.tradeLimit!.days).toEqual([expect.objectContaining({ date: "2026-11-24", count: 4 })]);
  });

  test("stopping keeps the tracked history; restarting is a new habit", async () => {
    const { asA } = await seeded();
    expect(await asA.mutation(api.habits.stopTradeLimit, { endDate: "2026-11-24" })).toMatchObject({ status: "stopped" });
    expect(await asA.mutation(api.habits.stopTradeLimit, {})).toEqual({ status: "not_tracking" });
    const w = (await weekOf(asA))!;
    expect(w.days.map((d) => d.date)).toEqual(["2026-11-23", "2026-11-24"]);
    expect(w.summary).toMatchObject({ stoppedAtLimitDays: 1, reachedLimitDays: 2, inProgressAtLimitDays: 0 });
    expect((await asA.query(api.habits.getTradeLimit, {})).active).toBeNull();
  });

  test("setup is two-step, retry-safe and private", async () => {
    const { asA, asB } = await setup();
    const p = await asA.mutation(api.habits.proposeTradeLimit, { startDate: "2026-11-23" });
    expect(p).toMatchObject({ status: "proposed", habit: { limit: 3, startDate: "2026-11-23", status: "proposed" } });
    expect(await asA.query(api.habits.getTradeLimitWeek, { date: "2026-11-23" })).toBeNull(); // not active yet

    await expect(asB.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).rejects.toThrow(/not found/i);
    expect(await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).toMatchObject({ status: "activated" });
    expect(await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).toMatchObject({ status: "already_active" });
    expect(await asA.mutation(api.habits.proposeTradeLimit, {})).toMatchObject({ status: "already_active" });
    expect(await asB.query(api.habits.getTradeLimit, {})).toMatchObject({ active: null, proposal: null });
    expect(await asB.query(api.habits.getTradeLimitWeek, { date: "2026-11-23" })).toBeNull();
    await expect(asA.mutation(api.habits.proposeTradeLimit, { startDate: "2027-03-01" })).rejects.toThrow(/at most 30 days ahead/);
  });
});

describe("choosing the limit", () => {
  test("a limit of 10 is proposed, confirmed and used for counting", async () => {
    const { asA, asB } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    const p = await asA.mutation(api.habits.proposeTradeLimit, { startDate: "2026-11-23", limit: 10 });
    expect(p).toMatchObject({ status: "proposed", replaces: null, habit: { limit: 10, startDate: "2026-11-23" } });
    await expect(asB.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).rejects.toThrow(/not found/i);
    expect(await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).toMatchObject({ status: "activated", replaced: null });
    const w = (await weekOf(asA))!;
    expect(w.days.every((d) => d.limit === 10 && d.status === "under_limit")).toBe(true);
    expect(w.summary.label).toBe("You didn't reach 10 trades on any tracked day.");
    expect(await asA.mutation(api.habits.proposeTradeLimit, { limit: 10 })).toMatchObject({ status: "already_active", replaces: null });
    expect(await asB.query(api.habits.getTradeLimit, {})).toMatchObject({ active: null, proposal: null });
  });

  test("the limit must be a whole number from 1 to 20", async () => {
    const { asA } = await setup();
    for (const limit of [0, 21, 2.5, -3]) {
      await expect(asA.mutation(api.habits.proposeTradeLimit, { limit })).rejects.toThrow(/whole number from 1 to 20/);
    }
    expect(await asA.mutation(api.habits.proposeTradeLimit, { limit: 1 })).toMatchObject({ status: "proposed", habit: { limit: 1 } });
    expect(await asA.mutation(api.habits.proposeTradeLimit, { limit: 20 })).toMatchObject({ status: "proposed", habit: { limit: 20 } });
    expect((await asA.query(api.habits.getTradeLimit, {})).proposal).toMatchObject({ limit: 20 }); // the older proposal was cancelled
  });

  test("changing 3 to 10 stops the old limit yesterday; past days keep 3", async () => {
    const { asA, asB } = await seeded();
    await expect(asA.mutation(api.habits.proposeTradeLimit, { limit: 10, startDate: "2026-11-25" })).rejects.toThrow(/today or a later date/);
    const p = await asA.mutation(api.habits.proposeTradeLimit, { limit: 10 });
    expect(p).toMatchObject({ status: "proposed", habit: { limit: 10, startDate: "2026-11-26" }, replaces: { limit: 3, startDate: "2026-11-23" } });
    // Still the old limit until the trader confirms.
    expect((await weekOf(asA))!.days.every((d) => d.limit === 3)).toBe(true);
    await expect(asB.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).rejects.toThrow(/not found/i);

    const c = await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
    expect(c).toMatchObject({
      status: "activated",
      habit: { limit: 10, startDate: "2026-11-26", status: "active", replacesHabitId: p.replaces!.id },
      replaced: { limit: 3, status: "stopped", endDate: "2026-11-25" },
    });
    const w = (await weekOf(asA))!;
    expect(w.days.map((d) => `${d.date} ${d.limit} ${d.status}`)).toEqual([
      "2026-11-23 3 stopped_at_limit",
      "2026-11-24 3 exceeded",
      "2026-11-25 3 under_limit",
      "2026-11-26 10 under_limit",
    ]);
    expect(w.summary).toMatchObject({ stoppedAtLimitDays: 1, reachedLimitDays: 2 });
    expect(w.summary.label).toBe(
      "Stopped at the limit on 1 of 2 days you reached it. The limit changed in this period (3 until 2026-11-25, then 10 from 2026-11-26).",
    );
    expect(w.summary).toMatchObject({ shortLabel: "Stopped at the limit on 1 of 2 days you reached it", limitChangeNote: "Was 3 until 25 Nov" });
    expect(w.habits.map((h) => h.limit).sort((a, b) => a - b)).toEqual([3, 10]);
    expect((await asA.query(api.habits.getTradeLimit, {})).active).toMatchObject({ limit: 10, startDate: "2026-11-26" });
    expect(await asB.query(api.habits.getTradeLimitWeek, { date: "2026-11-23" })).toBeNull();
  });

  test("cancelling a pending change keeps the active limit; retry-safe and private", async () => {
    const { asA, asB } = await seeded();
    const p = await asA.mutation(api.habits.proposeTradeLimit, { limit: 10 });
    await expect(asB.mutation(api.habits.cancelTradeLimitProposal, { habitId: p.habit.id })).rejects.toThrow(/not found/i);
    expect(await asB.mutation(api.habits.cancelTradeLimitProposal, {})).toMatchObject({ status: "no_proposal", active: null });
    expect((await asA.query(api.habits.getTradeLimit, {})).proposal).toMatchObject({ id: p.habit.id }); // B changed nothing

    const c = await asA.mutation(api.habits.cancelTradeLimitProposal, { habitId: p.habit.id });
    expect(c).toMatchObject({ status: "cancelled", habit: { limit: 10, status: "cancelled" }, active: { limit: 3, status: "active" } });
    expect(await asA.mutation(api.habits.cancelTradeLimitProposal, { habitId: p.habit.id })).toMatchObject({ status: "no_proposal", habit: null });
    expect(await asA.mutation(api.habits.cancelTradeLimitProposal, {})).toMatchObject({ status: "no_proposal" });
    expect(await asA.query(api.habits.getTradeLimit, {})).toMatchObject({ active: { limit: 3, startDate: "2026-11-23" }, proposal: null });
    await expect(asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).rejects.toThrow(/no longer open/);
    expect((await weekOf(asA))!.days.every((d) => d.limit === 3)).toBe(true);

    // Without an id it cancels the open proposal; an active habit's id is not a proposal.
    const q = await asA.mutation(api.habits.proposeTradeLimit, { limit: 5 });
    const active = (await asA.query(api.habits.getTradeLimit, {})).active!;
    expect(await asA.mutation(api.habits.cancelTradeLimitProposal, { habitId: active.id })).toMatchObject({ status: "no_proposal" });
    expect(await asA.mutation(api.habits.cancelTradeLimitProposal, {})).toMatchObject({ status: "cancelled", habit: { id: q.habit.id } });
  });

  test("a change confirmed a day after it was proposed starts on the day of confirmation", async () => {
    const { asA } = await seeded();
    const p = await asA.mutation(api.habits.proposeTradeLimit, { limit: 5 });
    vi.setSystemTime(new Date("2026-11-27T06:00:00Z")); // Fri 27
    const c = await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
    expect(c).toMatchObject({ habit: { limit: 5, startDate: "2026-11-27" }, replaced: { limit: 3, endDate: "2026-11-26" } });
    const w = (await weekOf(asA))!;
    expect(w.days.find((d) => d.date === "2026-11-26")).toMatchObject({ limit: 3, status: "stopped_at_limit" }); // a finished day now
  });
});

// ---- Chat setup --------------------------------------------------------------------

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

describe("setting the limit in chat", () => {
  test("the agent proposes, the trader confirms in a later message, and activation is retry-safe", async () => {
    const { t, asA } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: CSV });

    let model = script([
      { tool: "set_trade_limit", input: { startDate: "2026-11-23" } },
      { text: "Here's how I'd count trades … Start on Mon 23 Nov?" },
    ]);
    const { threadId } = await asA.mutation(api.chat.sendMessage, { prompt: "I want to stop at three trades a day, starting this Monday" });
    await t.finishAllScheduledFunctions(() => {});
    const proposed = toolResults(model)[0] as { status: string; habit: { id: Id<"habits">; rule: string; startDate: string } };
    expect(proposed).toMatchObject({ status: "proposed", habit: { startDate: "2026-11-23", rule: expect.stringContaining("open a new position") } });

    // The model can't activate before the trader replies.
    expect(
      await t.mutation(internal.journalTools.confirmTradeLimit, { journalId: await journalOf(asA), habitId: proposed.habit.id, threadId }),
    ).toMatchObject({ status: "needs_confirmation" });
    expect((await asA.query(api.habits.getTradeLimit, {})).proposal).toMatchObject({ id: proposed.habit.id });

    vi.setSystemTime(new Date("2026-11-26T06:05:00Z"));
    model = script([
      { tool: "confirm_trade_limit", input: { habitId: proposed.habit.id } },
      { tool: "confirm_trade_limit", input: { habitId: proposed.habit.id } },
      { tool: "trade_limit_status", input: {} },
      { text: "Tracking from Mon 23 Nov. Stopped at three on 1 of 2 days so far; today is at three." },
    ]);
    await asA.mutation(api.chat.sendMessage, { prompt: "yes, that's right" });
    await t.finishAllScheduledFunctions(() => {});
    const [first, retry, status] = toolResults(model) as [{ status: string }, { status: string }, { active: unknown; week: { result: string; days: { date: string; counted: string[] }[] } }];
    expect(first.status).toBe("activated");
    expect(retry.status).toBe("already_active");
    expect(status.week.result).toBe("Stopped at three on 1 of 2 days you reached three. Today is at 3 and still in progress.");
    const tueStatus = status.week.days.find((d) => d.date === "2026-11-24")! as unknown as { counted: string[]; incompleteReasons: string[]; notCounted: string[] };
    expect(tueStatus.counted[3]).toMatch(/^4\. buy 1 ITC at 14:00 \[/);
    expect(tueStatus.incompleteReasons[0]).toContain("HDFCBANK sell 15 at 13:00");
    expect(tueStatus.notCounted).toContain("sell 15 HDFCBANK at 13:00: closed_without_basis");
    expect((await asA.query(api.habits.getTradeLimit, {})).active).toMatchObject({ startDate: "2026-11-23", status: "active" });
  });

  test("the agent can change an active limit to 10 after the trader's yes", async () => {
    const { t, asA } = await seeded();
    let model = script([{ tool: "set_trade_limit", input: { limit: 10 } }, { text: "Switch to 10 a day from today?" }]);
    const { threadId } = await asA.mutation(api.chat.sendMessage, { prompt: "make my daily limit 10 trades" });
    await t.finishAllScheduledFunctions(() => {});
    const proposed = toolResults(model)[0] as { status: string; habit: { id: Id<"habits">; limit: number }; replaces: { limit: number } };
    expect(proposed).toMatchObject({ status: "proposed", habit: { limit: 10 }, replaces: { limit: 3 } });
    expect(
      await t.mutation(internal.journalTools.confirmTradeLimit, { journalId: await journalOf(asA), habitId: proposed.habit.id, threadId }),
    ).toMatchObject({ status: "needs_confirmation" });

    model = script([
      { tool: "confirm_trade_limit", input: { habitId: proposed.habit.id } },
      { tool: "trade_limit_status", input: {} },
      { text: "Done: 10 a day from today." },
    ]);
    await asA.mutation(api.chat.sendMessage, { prompt: "yes" });
    await t.finishAllScheduledFunctions(() => {});
    const [confirmed, status] = toolResults(model) as [{ status: string }, { active: { limit: number; startDate: string }; proposal: unknown }];
    expect(confirmed.status).toBe("activated");
    expect(status).toMatchObject({ active: { limit: 10, startDate: "2026-11-26" }, proposal: null });
  });

  test("backing out of a change in chat cancels the proposal, not the active limit", async () => {
    const { t, asA } = await seeded();
    let model = script([{ tool: "set_trade_limit", input: { limit: 10 } }, { text: "Switch to 10?" }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "make it 10 a day" });
    await t.finishAllScheduledFunctions(() => {});
    model = script([{ tool: "cancel_trade_limit_proposal", input: {} }, { text: "Kept your 3-trade limit." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "actually never mind, keep 3" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toEqual({ status: "cancelled", cancelled: { limit: 10, startDate: "2026-11-26" }, active: { limit: 3, startDate: "2026-11-23" } });
    expect(await asA.query(api.habits.getTradeLimit, {})).toMatchObject({ active: { limit: 3 }, proposal: null });
  });

  test("review_period includes the limit result", async () => {
    const { t, asA } = await seeded();
    const model = script([{ tool: "review_period", input: { kind: "week", date: "2026-11-24" } }, { text: "ok" }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "review my week" });
    await t.finishAllScheduledFunctions(() => {});
    const r = toolResults(model)[0] as { tradeLimit: { stoppedAtLimitDays: number; reachedLimitDays: number } };
    expect(r.tradeLimit).toMatchObject({ stoppedAtLimitDays: 1, reachedLimitDays: 2 });
  });
});

describe("several limit changes", () => {
  test("limits never overlap and never store an inverted range; one that covered no day is cancelled", async () => {
    const { t, asA } = await setup(); // today: Thu 26 Nov
    const set = async (limit: number, startDate: string) => {
      const p = await asA.mutation(api.habits.proposeTradeLimit, { limit, startDate });
      return (await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id })).habit.id as Id<"habits">;
    };
    const three = await set(3, "2026-11-24");
    const four = await set(4, "2026-11-27"); // 3 tracks 24–26 Nov
    const eight = await set(8, "2026-11-26"); // replaces 4 before it started; 3 now ends 25 Nov
    const two = await set(2, "2026-11-26"); // replaces 8 on its first day
    const rows = await t.run(async (ctx) => await ctx.db.query("habits").collect());
    const byId = new Map(rows.map((h) => [h._id, h]));
    expect(byId.get(three)).toMatchObject({ status: "stopped", startDate: "2026-11-24", endDate: "2026-11-25" });
    expect(byId.get(four)).toMatchObject({ status: "cancelled", startDate: "2026-11-27" });
    expect(byId.get(four)!.activatedAt).toBeDefined();
    expect(byId.get(eight)).toMatchObject({ status: "cancelled" });
    expect(byId.get(two)).toMatchObject({ status: "active", startDate: "2026-11-26" });
    for (const id of [four, eight, two]) expect(byId.get(id)!.endDate).toBeUndefined();
    for (const h of rows) if (h.endDate !== undefined) expect(h.endDate >= h.startDate).toBe(true);

    // Stopping a limit before its first day also cancels it rather than storing an inverted range.
    const later = await set(5, "2026-11-28");
    await asA.mutation(api.habits.stopTradeLimit, {});
    const cancelled = await t.run(async (ctx) => await ctx.db.get("habits", later));
    expect(cancelled).toMatchObject({ status: "cancelled" });
    expect(cancelled!.endDate).toBeUndefined();
    expect(await t.run(async (ctx) => await ctx.db.get("habits", two))).toMatchObject({ status: "stopped", endDate: "2026-11-27" });
  });
});
