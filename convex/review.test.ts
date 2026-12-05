/// <reference types="vite/client" />
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { setLanguageModelForTesting } from "./journalAgent";
import weeksCsv from "./fixtures/zerodha_review_weeks.csv?raw";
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

async function seeded() {
  const s = await setup();
  await s.asA.action(api.imports.importZerodhaCsv, { csv: weeksCsv });
  await s.asA.mutation(api.journal.recordStayedOut, { reason: "Expiry-day chop, no clean setup", date: "2026-11-26", feeling: "calm" });
  return s;
}

const day = (c: Client, date: string) => c.query(api.review.getDayReview, { date });
const week = (c: Client, date: string) => c.query(api.review.getWeekReview, { date });
async function execByTrade(c: Client, tradeId: string) {
  const w = await week(c, "2026-11-23");
  return w.executions.find((e) => e.broker?.tradeId === tradeId)!;
}

beforeEach(() => {
  // Saturday 28 Nov 2026, 11:30 IST
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T06:00:00Z"));
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("P&L calendar and weekly overview", () => {
  test("daily rows and the week agree; partial, assumed and unknown parts are labelled", async () => {
    const { asA } = await seeded();
    const w = await week(asA, "2026-11-25");
    expect([w.fromDate, w.toDate]).toEqual(["2026-11-23", "2026-11-29"]);

    const byDate = Object.fromEntries(w.days.map((d) => [d.date, d]));
    // Mon: RELIANCE +105.00, SBIN +100.00 (lot bought the week before).
    expect(byDate["2026-11-23"].realized).toMatchObject({ status: "complete", realizedPaise: 20500 });
    // Tue: INFY −505.00, RELIANCE −100.00, HDFCBANK sell with no earlier buy (unknown).
    expect(byDate["2026-11-24"].realized).toMatchObject({ status: "partial", realizedPaise: -60500, unknownQuantity: 15 });
    // Wed: NIFTY short +1,537.50 (assumed opening short), TATASTEEL intraday short +200.00, MCX unknown.
    expect(byDate["2026-11-25"].realized).toMatchObject({ status: "partial", realizedPaise: 173750, unknownQuantity: 1 });
    // Thu: stayed out. Unknown, none and zero are distinct.
    expect(byDate["2026-11-26"]).toMatchObject({ stayedOut: true, executionCount: 0, realized: { status: "none", realizedPaise: null } });

    const sum = w.days.reduce((s, d) => s + (d.realized.realizedPaise ?? 0), 0);
    expect(w.realized).toMatchObject({ status: "partial", realizedPaise: sum, beforeCharges: true });
    expect(sum).toBe(133750);
    expect(w.realizedLabel).toContain("₹1,337.50 before charges (partial");
    expect(w.charges).toBe("not_recorded");

    // Each day review gives the same numbers as the week's day row.
    for (const d of ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]) {
      expect((await day(asA, d)).realized).toEqual(byDate[d].realized);
    }

    // The calendar for the month agrees too.
    const cal = await asA.query(api.review.getCalendar, { fromDate: "2026-11-01", toDate: "2026-11-30" });
    expect(cal.days).toHaveLength(30);
    expect(cal.days.find((d) => d.date === "2026-11-24")!.realized).toEqual(byDate["2026-11-24"].realized);
    expect(cal.total).toMatchObject({ status: "partial", realizedPaise: 133750 });
  });

  test("partial fills and partial exits match FIFO; cross-period lots and open positions", async () => {
    const { asA } = await seeded();
    const tue = await day(asA, "2026-11-24");
    const infy = tue.matches.filter((m) => m.symbol === "INFY");
    // 50 sold: all from the first 60-share fill (oldest), none from the 40-share fill.
    expect(infy).toEqual([
      expect.objectContaining({ quantity: 50, openPrice: 1820.1, closePrice: 1810, pnlPaise: -50500, direction: "long" }),
    ]);
    expect(infy[0].open).toMatchObject({ symbol: "INFY", quantity: 60, tradingDate: "2026-11-23" });

    const mon = await day(asA, "2026-11-23");
    const sbin = mon.matches.find((m) => m.symbol === "SBIN")!;
    expect(sbin).toMatchObject({ quantity: 10, openDate: "2026-11-20", openPrice: 800, pnlPaise: 10000, openedBeforePeriod: true });
    // Drill-down to the opening fill from the previous week works.
    expect(sbin.open).toMatchObject({ symbol: "SBIN", quantity: 20, tradingDate: "2026-11-20", timeIst: "10:00:00" });

    const w = await week(asA, "2026-11-23");
    const open = Object.fromEntries(w.openPositions.map((o) => [o.symbol, o]));
    expect(open.INFY).toMatchObject({ direction: "long", quantity: 50, lots: [{ quantity: 10, price: 1820.1 }, { quantity: 40, price: 1820.3 }] });
    expect(open.SBIN).toMatchObject({ direction: "long", quantity: 10, avgPrice: 800 });
    expect(open.RELIANCE).toMatchObject({ direction: "long", quantity: 5, avgPrice: 2955 });

    // The previous week: only the SBIN buy, nothing closed.
    const prev = await week(asA, "2026-11-20");
    expect(prev.realized).toMatchObject({ status: "none", realizedPaise: null });
    expect(prev.openPositions).toEqual([expect.objectContaining({ symbol: "SBIN", quantity: 20 })]);
  });

  test("missing cost basis and contract size show the execution and what would resolve it", async () => {
    const { asA } = await seeded();
    const tue = await day(asA, "2026-11-24");
    const hdfc = await execByTrade(asA, "3003");
    expect(tue.issues).toEqual([
      expect.objectContaining({
        kind: "missing_cost_basis",
        executionId: hdfc.id,
        quantity: 15,
        missingHistory: { symbol: "HDFCBANK", side: "buy", quantity: 15, before: "2026-11-24" },
      }),
    ]);
    expect(tue.matches.find((m) => m.symbol === "HDFCBANK")).toMatchObject({ pnlPaise: null, openExecutionId: null });
    // The NIFTY short is an assumption, not a gap.
    expect(tue.assumptions).toEqual([expect.objectContaining({ kind: "opening_short", quantity: 75 })]);

    const wed = await day(asA, "2026-11-25");
    expect(wed.issues).toEqual([expect.objectContaining({ kind: "contract_multiplier_unknown", symbol: "CRUDEOIL26DECFUT" })]);
    expect(wed.matches.find((m) => m.symbol === "NIFTY26DEC24500CE")).toMatchObject({
      direction: "short",
      pnlPaise: 153750,
      assumedOpeningShort: true,
    });
    expect(wed.matches.find((m) => m.symbol === "TATASTEEL")).toMatchObject({ direction: "short", pnlPaise: 20000 });
    expect(wed.matches.find((m) => m.symbol === "TATASTEEL")!.assumedOpeningShort).toBeUndefined();

    // Logging the missing earlier buy resolves the basis: Tuesday becomes complete.
    await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "HDFCBANK", side: "buy", quantity: 15, price: 1650, date: "2026-11-19" }],
    });
    const fixed = await day(asA, "2026-11-24");
    expect(fixed.issues).toEqual([]);
    expect(fixed.realized).toMatchObject({ status: "complete", realizedPaise: -60500 + 75000 });
  });

  test("corrections, deletions and reimports flow through", async () => {
    const { asA } = await seeded();
    const infySell = await execByTrade(asA, "2003");
    await asA.mutation(api.journal.correctExecution, { executionId: infySell.id, changes: { price: 1830 } });
    expect((await day(asA, "2026-11-24")).matches.find((m) => m.symbol === "INFY")!.pnlPaise).toBe(49500);

    // Delete Tuesday's 10:00 RELIANCE buy. The 10:20 sell then has no open long. Of its 10 shares, 5 are bought
    // back at 10:40 (an intraday short); the other 5 have no cost basis on record.
    const relBuy = await execByTrade(asA, "1003");
    await asA.mutation(api.journal.deleteExecution, { executionId: relBuy.id });
    const rel = (await day(asA, "2026-11-24")).matches.filter((m) => m.symbol === "RELIANCE");
    expect(rel).toEqual([
      expect.objectContaining({ quantity: 5, pnlPaise: null, unknownReason: "missing_cost_basis" }),
      expect.objectContaining({ direction: "short", quantity: 5, openPrice: 2960, closePrice: 2955, pnlPaise: 2500 }),
    ]);

    // Reimporting the same file changes nothing: the correction and the deletion are kept.
    const before = await week(asA, "2026-11-23");
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: weeksCsv });
    expect(r.counts).toMatchObject({ inserted: 0, unchanged: 17 });
    expect((await week(asA, "2026-11-23")).realized).toEqual(before.realized);

    // A broker-side change on reimport flows through too (TATASTEEL cover at 147 instead of 148).
    await asA.action(api.imports.importZerodhaCsv, {
      csv: weeksCsv.replace("TATASTEEL,INE081A01020,2026-11-25,NSE,EQ,EQ,buy,false,100,148", "TATASTEEL,INE081A01020,2026-11-25,NSE,EQ,EQ,buy,false,100,147"),
    });
    expect((await day(asA, "2026-11-25")).matches.find((m) => m.symbol === "TATASTEEL")!.pnlPaise).toBe(30000);
  });

  test("an empty period is empty, not zero", async () => {
    const { asA } = await seeded();
    const w = await week(asA, "2026-11-10");
    expect(w.realized).toMatchObject({ status: "none", realizedPaise: null, closedQuantity: 0 });
    expect(w.days.every((d) => !d.hasActivity)).toBe(true);
    expect(w.observations).toEqual([expect.objectContaining({ kind: "empty_period" })]);
    expect(w.reflection).toBeNull();
  });

  test("observations point to entries; stayed-out decisions and unclear reasons are kept", async () => {
    const { asA } = await seeded();
    const relSell = await execByTrade(asA, "1004");
    const reentry = await execByTrade(asA, "1005");
    const w = await week(asA, "2026-11-23");
    expect(w.observations).toContainEqual(
      expect.objectContaining({ kind: "reentry_after_loss", basis: "observed", refs: [relSell.id, reentry.id] }),
    );
    expect(w.stayedOut).toEqual([expect.objectContaining({ date: "2026-11-26", reason: "Expiry-day chop, no clean setup" })]);
    expect(w.observations).toContainEqual(expect.objectContaining({ kind: "stayed_out", basis: "trader_said", refs: [w.stayedOut[0].noteId, "2026-11-26"] }));
    // Both INFY fills belong to one order: one question, not two.
    const infyQ = w.questions.filter((q) => q.text.includes("INFY") && q.text.includes("bought"));
    expect(infyQ).toHaveLength(1);
    expect(infyQ[0].refs).toHaveLength(2);
  });

  test("traders only see their own review", async () => {
    const { t, asA, asB } = await seeded();
    const w = await week(asB, "2026-11-23");
    expect(w.executions).toEqual([]);
    expect(w.realized.status).toBe("none");
    await expect(t.query(api.review.getWeekReview, { journalId: await journalOf(asA), date: "2026-11-23" })).rejects.toThrow();
  });
});

// ---- Review in chat -----------------------------------------------------------------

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

describe("review in chat", () => {
  test("the agent reads the period, citations are checked, and the reflection is saved with resolvable refs", async () => {
    const { t, asA, asB } = await seeded();
    const relSell = await execByTrade(asA, "1004");
    const reentry = await execByTrade(asA, "1005");
    const noteId = (await week(asA, "2026-11-23")).stayedOut[0].noteId;

    const model = script([
      { tool: "review_period", input: { kind: "week", date: "2026-11-25" } },
      // First attempt cites an unknown id and a trader_said point without a note: rejected.
      {
        tool: "save_review",
        input: {
          kind: "week",
          date: "2026-11-25",
          summary: "Mixed week.",
          points: [
            { text: "You were revenge trading.", basis: "trader_said", refs: [relSell.id] },
            { text: "Something", basis: "observed", refs: ["not-an-id"] },
          ],
        },
      },
      {
        tool: "save_review",
        input: {
          kind: "week",
          date: "2026-11-25",
          summary: "₹1,337.50 before charges, partial: HDFCBANK and crude P&L unknown.",
          points: [
            { text: "Re-entered RELIANCE 20 minutes after a losing exit on Tuesday.", basis: "observed", refs: [relSell.id, reentry.id] },
            { text: "Stayed out Thursday: \"Expiry-day chop, no clean setup\".", basis: "trader_said", refs: [noteId, "2026-11-26"] },
          ],
          questions: [{ text: "What made you re-enter RELIANCE at 10:40?", refs: [reentry.id] }],
        },
      },
      { text: "Week of 23 Nov: ₹1,337.50 before charges (partial). What made you re-enter RELIANCE at 10:40?" },
    ]);
    await asA.mutation(api.chat.requestReview, { kind: "week", date: "2026-11-25" });
    await t.finishAllScheduledFunctions(() => {});

    const [data, rejected, saved] = toolResults(model) as [
      { realized: string; realizedStatus: string; observations: unknown[]; reasonUnclear: unknown[] },
      { error: string },
      { id: string },
    ];
    expect(data.realized).toContain("before charges (partial");
    expect(data.realizedStatus).toBe("partial");
    expect(rejected.error).toMatch(/trader_said but cites no note/);
    expect(rejected.error).toMatch(/"not-an-id" is not an execution, note or date/);
    expect(saved.id).toBeDefined();

    const w = await week(asA, "2026-11-23");
    expect(w.reflection).toMatchObject({
      summary: expect.stringContaining("partial"),
      points: [
        { basis: "observed", refs: [{ type: "execution", id: relSell.id, stale: false }, { type: "execution", id: reentry.id, stale: false }] },
        { basis: "trader_said", refs: [{ type: "note", id: noteId, label: "Expiry-day chop, no clean setup" }, { type: "day", date: "2026-11-26" }] },
      ],
      questions: [{ refs: [{ type: "execution", id: reentry.id }] }],
    });

    expect(w.reflection).toMatchObject({ outdated: false, changedSince: { notes: 0, executions: 0 } });

    // Deleting a cited execution marks the reference stale instead of breaking it, and the reflection outdated.
    vi.setSystemTime(new Date("2026-11-28T07:00:00Z"));
    await asA.mutation(api.journal.deleteExecution, { executionId: reentry.id });
    const after = await asA.query(api.review.getReflection, { kind: "week", date: "2026-11-24" });
    expect(after!.points[0].refs[1]).toMatchObject({ id: reentry.id, stale: true });
    expect(after).toMatchObject({ outdated: true, changedSince: { notes: 0, executions: 1, earlierExecutions: 0 } });

    // Logging the missing earlier HDFCBANK buy (before the week) changes the week's cost basis: counted too.
    await asA.mutation(api.journal.logTrade, { executions: [{ symbol: "HDFCBANK", side: "buy", quantity: 15, price: 1650, date: "2026-11-19" }] });
    expect(await asA.query(api.review.getReflection, { kind: "week", date: "2026-11-24" })).toMatchObject({
      outdated: true,
      changedSince: { executions: 1, earlierExecutions: 1 },
    });

    // Another trader can't read it, and their agent can't cite A's executions.
    expect(await asB.query(api.review.getReflection, { kind: "week", date: "2026-11-24" })).toBeNull();
    const bModel = script([
      { tool: "save_review", input: { kind: "week", date: "2026-11-25", summary: "x", points: [{ text: "y", basis: "observed", refs: [relSell.id] }] } },
      { text: "Couldn't save." },
    ]);
    await asB.mutation(api.chat.sendMessage, { prompt: "review my week" });
    await t.finishAllScheduledFunctions(() => {});
    expect((toolResults(bModel)[0] as { error: string }).error).toMatch(/is not an execution, note or date from this period/);
  });

  test("a day review with no trades still preserves the stayed-out decision", async () => {
    const { t, asA } = await seeded();
    const model = script([{ tool: "review_period", input: { kind: "day", date: "2026-11-26" } }, { text: "You stayed out Thursday." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "How was Thursday?" });
    await t.finishAllScheduledFunctions(() => {});
    const r = toolResults(model)[0] as { realizedStatus: string; observations: { kind: string; text: string }[] };
    expect(r.realizedStatus).toBe("none");
    expect(r.observations).toContainEqual(expect.objectContaining({ kind: "stayed_out", text: expect.stringContaining("Expiry-day chop") }));
  });

  test("chat knows which trade is open: a note on 'this trade' attaches to it, and older reflections show as outdated", async () => {
    const { t, asA, asB } = await seeded();
    const reentry = await execByTrade(asA, "1005");
    const relSell = await execByTrade(asA, "1004");

    // A reflection for Tuesday, written before the note.
    script([
      { tool: "save_review", input: { kind: "day", date: "2026-11-24", summary: "Tuesday.", points: [{ text: "Re-entered RELIANCE.", basis: "observed", refs: [relSell.id, reentry.id] }] } },
      { text: "Saved." },
    ]);
    await asA.mutation(api.chat.requestReview, { kind: "day", date: "2026-11-24" });
    await t.finishAllScheduledFunctions(() => {});
    expect((await day(asA, "2026-11-24")).reflection).toMatchObject({ outdated: false });

    vi.setSystemTime(new Date("2026-11-28T07:00:00Z"));
    const model = script([
      { tool: "add_note", input: { kind: "trade_note", text: "Chased it after the stop-out", date: "2026-11-24", executionIds: [reentry.id] } },
      { text: "Added the note to your RELIANCE buy at 10:40." },
    ]);
    await asA.mutation(api.chat.sendMessage, {
      prompt: "add a note to this trade: chased it after the stop-out",
      context: { executionId: reentry.id, date: "2026-11-24" },
    });
    await t.finishAllScheduledFunctions(() => {});

    // The model saw the context line (with the execution id) just before the trader's message.
    const prompt = model.doStreamCalls[0].prompt;
    const lastUser = prompt.map((m) => m.role).lastIndexOf("user");
    const ctxMsg = prompt[lastUser - 1];
    expect(ctxMsg.role).toBe("system");
    expect(JSON.stringify(ctxMsg.content)).toContain(`execution id ${reentry.id}`);
    expect(JSON.stringify(ctxMsg.content)).toContain("Buy 5 RELIANCE @ ₹2955 on 2026-11-24 10:40 IST");

    const tue = await day(asA, "2026-11-24");
    expect(tue.notes).toContainEqual(expect.objectContaining({ text: "Chased it after the stop-out", executionIds: [reentry.id] }));
    expect(tue.reflection).toMatchObject({ outdated: true, changedSince: { notes: 1, executions: 0 } });
    // The week's reflection doesn't exist, so it can't be outdated.
    expect((await week(asA, "2026-11-24")).reflection).toBeNull();

    // The UI can hide the context message: it's listed with role "system".
    const threadId = (await asA.query(api.chat.getThread, {}))!;
    const msgs = await asA.query(api.chat.listMessages, { threadId, paginationOpts: { numItems: 50, cursor: null }, streamArgs: { kind: "list", startOrder: 0 } });
    expect(msgs.page.filter((m) => m.role === "system").map((m) => m.text)).toEqual([expect.stringContaining("[App context]")]);

    // Context must be the trader's own trade.
    await expect(asB.mutation(api.chat.sendMessage, { prompt: "note this", context: { executionId: reentry.id } })).rejects.toThrow(/Execution not found/);
    await expect(asA.mutation(api.chat.sendMessage, { prompt: "x", context: { date: "yesterday" } })).rejects.toThrow(/YYYY-MM-DD/);
  });
});
