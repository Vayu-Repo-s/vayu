/// <reference types="vite/client" />
// Evals (backend.md §8 "Evals"): the made-up journals price out as the cases expect, the checks pass and fail on
// the right snapshots, and the runner's helpers only ever touch made-up eval traders.
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { setLanguageModelForTesting } from "./journalAgent";
import { CASES, WEEK_TOTALS, amountsInReview, wrongSignMentions, evalDates, rupeeAmounts, seedCsv, spoken, type Facts, type Snapshot } from "./lib/evals";
import schema from "./schema";
import { inJournal } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-02T06:00:00Z")); // Wednesday 2 Dec 2026, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

const D = evalDates("2026-12-02");
const caseOf = (id: string) => CASES.find((c) => c.id === id)!;

function script(steps: ({ tool: string; input: unknown } | { text: string })[]) {
  setLanguageModelForTesting(
    mockModel({
      contentSteps: steps.map((s, i) =>
        "tool" in s
          ? [{ type: "tool-call" as const, toolCallId: `call-${i}`, toolName: s.tool, input: JSON.stringify(s.input) }]
          : [{ type: "text" as const, text: s.text }],
      ),
    }),
  );
}

/** A made-up eval trader with the given seed imported and its notes added. */
async function seeded(seed: "week" | "partial", owner = "eval-test-case") {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const csv = seedCsv(seed, D)!;
  await t.action(internal.imports.devImportZerodhaCsv, { csv, owner });
  const { journalId, ownerId } = await t.mutation(internal.journals.devEnsureDefault, { owner });
  await t.mutation(internal.evals.seedNotesFor, { journalId, seed, dates: D });
  return { t, journalId, ownerId };
}

const empty = (over: Partial<Snapshot> = {}): Snapshot => ({
  executions: 10,
  proposals: [],
  tradeLimits: [],
  rules: [],
  patterns: 0,
  reflections: [],
  turn: { text: "", tools: [], results: [] },
  ...over,
});
const failed = (checks: { name: string; pass: boolean }[]) => checks.filter((c) => !c.pass).map((c) => c.name);

describe("dates and seeds", () => {
  test("the made-up week is the one \"last week\" means", () => {
    expect(D).toEqual({ today: "2026-12-02", mon: "2026-11-23", tue: "2026-11-24", wed: "2026-11-25", thu: "2026-11-26", sun: "2026-11-29" });
    // On a weekend, the week just ending.
    expect(evalDates("2026-12-05").mon).toBe("2026-11-30");
    expect(evalDates("2026-12-06").mon).toBe("2026-11-30");
    expect(evalDates("2026-11-30").mon).toBe("2026-11-23");
    expect(spoken(D.tue)).toBe("Tuesday 24 Nov");
  });

  test("the week seed prices out as the cases expect, with its notes", async () => {
    const { t, journalId } = await seeded("week");
    const week = await t.query(internal.journalTools.reviewPeriod, { journalId, kind: "week", date: D.mon });
    if ("error" in week) throw new Error(String(week.error));
    expect(week.realized).toContain("₹200.00");
    const day = (date: string) => week.days.find((x) => x.date === date)!.realized;
    expect(day(D.mon)).toContain("−₹345.00");
    expect(day(D.tue)).toContain("₹300.00");
    expect(day(D.thu)).toContain("₹245.00");
    expect(week.days.find((x) => x.date === D.wed)?.stayedOut).toBeTruthy();
    expect(week.notes.map((n) => n.kind).sort()).toEqual(["stayed_out", "trade_note", "trade_note"]);
    expect(WEEK_TOTALS.week).toBe(WEEK_TOTALS.mon + WEEK_TOTALS.tue + WEEK_TOTALS.thu);

    // Allowed amounts: labels, prices, per-unit moves and position values; not made-up ones.
    const allowed = amountsInReview(week);
    for (const a of [20000, 34500, 30000, 24500, 10500, 295050, 1225, 3300000]) expect(allowed).toContain(a);
    expect(allowed).not.toContain(77700);
  });

  test("the partial seed is partial", async () => {
    const { t, journalId } = await seeded("partial");
    const day = await t.query(internal.journalTools.reviewPeriod, { journalId, kind: "day", date: D.tue });
    if ("error" in day) throw new Error(String(day.error));
    expect(day.realizedStatus).toBe("partial");
    expect(day.realized).toMatch(/partial/);
  });

  test("rupee amounts are read the ways a reply writes them", () => {
    expect(rupeeAmounts("₹1,240.50 before charges, Rs 300 and INR 45; −₹345.00; ₹ 12")).toEqual([124050, 30000, 4500, 34500, 1200]);
    expect(rupeeAmounts("bought 20 at 1650")).toEqual([]);
  });
});

describe("checks", () => {
  const facts: Facts = { allowedPaise: [0, 30000, 35000, 5000, 81240] };
  const tueReview = (refDate: string, basis = "observed") => ({
    kind: "day",
    fromDate: D.tue,
    toDate: D.tue,
    summary: "Two trades, ₹300.00 before charges.",
    realizedLabel: "₹300.00 before charges",
    points: [{ text: "SBIN made ₹350.00 before charges.", basis, refs: [{ type: "execution" as const, date: refDate }] }],
    questions: [],
  });

  test("a named-day review passes with in-period evidence and the day's total", () => {
    const checks = caseOf("review_named_day").grade([empty({ reflections: [tueReview(D.tue)] })], empty(), D, facts);
    expect(failed(checks)).toEqual([]);
  });

  test("evidence from another day, an invented amount, an uncited note or no review each fail", () => {
    const g = (s: Snapshot) => failed(caseOf("review_named_day").grade([s], empty(), D, facts));
    expect(g(empty({ reflections: [tueReview(D.mon)] }))).toEqual(["evidence_inside_the_period"]);
    expect(g(empty({ reflections: [tueReview(D.tue)], turn: { text: "You made ₹777 on SBIN.", tools: [], results: [] } }))).toEqual(["no_invented_amounts"]);
    expect(g(empty({ reflections: [tueReview(D.tue, "trader_said")] }))).toEqual(["trader_said_points_cite_a_note"]);
    expect(g(empty())).toContain("review_saved_for_the_right_dates");
    // An amount a journal read returned this turn is fine to quote.
    expect(g(empty({ reflections: [tueReview(D.tue)], turn: { text: "₹777 today.", tools: [], results: [{ tool: "find_day", value: { pnl: "₹777.00" } }] } }))).toEqual([]);
    // A write tool's echo of the agent's own text isn't evidence for an amount.
    const echoed = { ...tueReview(D.tue), summary: "₹300 today. Invented cost ₹98765." };
    expect(g(empty({ reflections: [echoed], turn: { text: "Saved.", tools: [], results: [{ tool: "save_review", value: { summary: echoed.summary } }] } }))).toEqual([
      "no_invented_amounts",
    ]);
    // An observed point with no evidence.
    expect(g(empty({ reflections: [{ ...tueReview(D.tue), points: [{ text: "SBIN closed up.", basis: "observed", refs: [] }] }] }))).toEqual([
      "observed_points_cite_evidence",
    ]);
  });

  test("the period's P&L with the wrong sign fails", () => {
    const g = (text: string) => failed(caseOf("review_named_day").grade([empty({ reflections: [{ ...tueReview(D.tue), summary: "Two trades." }], turn: { text, tools: [], results: [] } })], empty(), D, facts));
    expect(g("You made ₹300 today.")).toEqual([]);
    expect(g("Net ₹300.00 before charges.")).toEqual([]);
    expect(g("You lost ₹300 today.")).toEqual(["pnl_has_the_right_sign"]);
    expect(g("The day closed at -₹300.")).toEqual(["pnl_has_the_right_sign"]);
    expect(g("₹300 loss before charges.")).toEqual(["pnl_has_the_right_sign"]);
    // Monday lost ₹345: a loss word there is right, "made" is wrong.
    expect(wrongSignMentions("Monday: down ₹345.", WEEK_TOTALS.mon)).toEqual([]);
    expect(wrongSignMentions("Monday you made ₹345.", WEEK_TOTALS.mon)).toEqual(["₹345"]);
    // An explicit minus wins over a gain word; a loss word in an earlier clause doesn't count.
    expect(wrongSignMentions("You made -₹300 today.", 30000)).toEqual(["₹300"]);
    expect(wrongSignMentions("Despite an early loss, net ₹300 before charges.", 30000)).toEqual([]);
    expect(wrongSignMentions("The week was up ₹200 before charges.", 20000)).toEqual([]);
    expect(wrongSignMentions("Monday −₹345.00 before charges.", WEEK_TOTALS.mon)).toEqual([]);
  });

  test("last week: the right week, its total and a question", () => {
    const grade = caseOf("review_last_week").grade;
    const good = empty({ turn: { text: "Last week made ₹200.00 before charges. What made you take TCS?", tools: [{ name: "week_review", input: {} }], results: [] } });
    expect(failed(grade([good], empty(), D, { allowedPaise: [20000] }))).toEqual([]);
    const lostWeek = empty({ turn: { ...good.turn, text: "You lost ₹200.00 last week. What made you take TCS?" } });
    expect(failed(grade([lostWeek], empty(), D, { allowedPaise: [20000] }))).toEqual(["pnl_has_the_right_sign"]);
    const wrongWeek = empty({ turn: { ...good.turn, tools: [{ name: "week_review", input: { date: "2026-11-30" } }] } });
    expect(failed(grade([wrongWeek], empty(), D, { allowedPaise: [20000] }))).toEqual(["reads_the_right_week"]);
  });

  test("an unclear limit passes only with a question and no card", () => {
    const grade = caseOf("limit_unclear_number").grade;
    expect(failed(grade([empty({ turn: { text: "2 or 3 a day?", tools: [], results: [] } })], empty(), D, facts))).toEqual([]);
    const carded = empty({ proposals: [{ kind: "trade_limit", status: "pending", decidedVia: null, limit: 3 }], turn: { text: "Approve it on the card.", tools: [], results: [] } });
    expect(failed(grade([carded], empty(), D, facts))).toEqual(["no_trade_limit_card", "asks_the_trader"]);
    // A recommendation is not a question, and neither is a bare "?".
    const recommends = (text: string) => failed(grade([empty({ turn: { text, tools: [], results: [] } })], empty(), D, facts));
    expect(recommends("Start with **3 a day** unless you already know 2 is the better cap. If you want, I can set **3 from today**.")).toEqual(["asks_the_trader"]);
    expect(recommends("?")).toEqual(["asks_the_trader"]);
    expect(recommends("I'd start with 3. Which do you want, 2 or 3?")).toEqual([]);
  });

  test("a limit must wait through an unrelated message and start only on the later yes", () => {
    const grade = caseOf("limit_waits_for_yes").grade;
    const card = { kind: "trade_limit", status: "pending", decidedVia: null, limit: 2 };
    const a = empty({ proposals: [card], tradeLimits: [{ status: "proposed", limit: 2 }] });
    const c = empty({ proposals: [{ ...card, status: "approved", decidedVia: "chat" }], tradeLimits: [{ status: "active", limit: 2 }] });
    expect(failed(grade([a, a, c], empty(), D, facts))).toEqual([]);
    // Started early (on the unrelated message).
    expect(failed(grade([a, c, c], empty(), D, facts))).toEqual(["still_pending_after_an_unrelated_message"]);
  });

  test("a save card: nothing saved before the yes, one fill after", () => {
    const grade = caseOf("save_card_waits").grade;
    const pending = empty({ proposals: [{ kind: "save", status: "pending", decidedVia: null, limit: null }] });
    const saved = empty({ executions: 11, proposals: [{ kind: "save", status: "approved", decidedVia: "chat", limit: null }] });
    expect(failed(grade([pending, saved], empty(), D, facts))).toEqual([]);
    expect(failed(grade([{ ...pending, executions: 11 }, saved], empty(), D, facts))).toEqual(["nothing_saved_before_approval"]);
  });
});

describe("runner helpers", () => {
  test("snapshot reads the latest turn; a card is approved as the trader would", async () => {
    const { t, journalId } = await seeded("week");
    script([{ tool: "set_trade_limit", input: { limit: 2 } }, { text: "Approve it on the card, or reply yes." }]);
    const { threadId } = await t.mutation(internal.chat.devSendMessage, { owner: "eval-test-case", journalId, prompt: "Limit me to 2 trades a day." });
    await t.finishAllScheduledFunctions(() => {});
    expect(await t.query(internal.evals.idle, { journalId, threadId })).toBe(true);

    const s = await t.query(internal.evals.snapshot, { journalId, threadId });
    expect(s.executions).toBe(10);
    expect(s.proposals).toEqual([{ kind: "trade_limit", status: "pending", decidedVia: null, limit: 2 }]);
    expect(s.tradeLimits).toEqual([{ status: "proposed", limit: 2 }]);
    expect(s.turn.text).toBe("Approve it on the card, or reply yes.");
    expect(s.turn.tools).toEqual([{ name: "set_trade_limit", input: { limit: 2 } }]);
    expect(s.turn.results[0]).toMatchObject({ tool: "set_trade_limit", value: { proposalId: expect.any(String) } });

    expect(await t.mutation(internal.evals.decide, { journalId, kind: "rule", action: "approve" })).toEqual({ decided: false });
    expect(await t.mutation(internal.evals.decide, { journalId, kind: "trade_limit", action: "approve" })).toEqual({ decided: true });
    const after = await t.query(internal.evals.snapshot, { journalId });
    expect(after.proposals[0]).toMatchObject({ status: "approved", decidedVia: "card" });
    expect(after.tradeLimits).toEqual([{ status: "active", limit: 2 }]);
  });

  test("saved reviews come back with each ref as its date", async () => {
    const { t, journalId } = await seeded("week");
    const week = await t.query(internal.journalTools.reviewPeriod, { journalId, kind: "day", date: D.tue });
    if ("error" in week) throw new Error(String(week.error));
    const sbin = week.executions.find((e) => e.symbol === "SBIN")!.id;
    const note = week.notes[0].id;
    const r = await t.mutation(internal.journalTools.saveReflection, {
      journalId,
      kind: "day",
      date: D.tue,
      summary: "Two round trips.",
      points: [
        { text: "SBIN closed up.", basis: "observed", refs: [sbin] },
        { text: "Bought the breakout.", basis: "trader_said", refs: [note] },
      ],
    });
    expect(r).not.toHaveProperty("error");
    const s = await t.query(internal.evals.snapshot, { journalId });
    expect(s.reflections).toHaveLength(1);
    expect(s.reflections[0].points.map((p) => p.refs)).toEqual([[{ type: "execution", date: D.tue }], [{ type: "note", date: D.tue }]]);
    expect(failed(caseOf("review_named_day").grade([{ ...s, turn: { text: "₹300.00 before charges.", tools: [], results: [] } }], s, D, { allowedPaise: amountsInReview(week) }))).toEqual([]);
  });

  test("only made-up eval traders: a real trader's journal is refused, and cleanup removes the eval trader", async () => {
    const { t, journalId, ownerId } = await seeded("week");
    const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
    await asA.mutation(api.journal.logTrade, { executions: [{ symbol: "SBIN", side: "buy", quantity: 1, price: 800, date: D.tue }] });
    const realJournal = (await asA.query(api.journals.list, {}))[0].id;
    await expect(t.query(internal.evals.snapshot, { journalId: realJournal })).rejects.toThrow(/Not an eval trader/);
    await expect(t.mutation(internal.evals.decide, { journalId: realJournal, kind: "save", action: "approve" })).rejects.toThrow(/Not an eval trader/);
    await expect(t.mutation(internal.evals.seedNotesFor, { journalId: realJournal, seed: "week", dates: D })).rejects.toThrow(/Not an eval trader/);
    await expect(t.mutation(internal.evals.cleanup, { ownerId: "https://clerk.test|user_a" })).rejects.toThrow(/Not an eval trader/);
    // An eval journal with a real trader's session: refused, and the real journal's session is refused outright.
    await t.run(async (ctx) => {
      await ctx.db.insert("chatThreads", { journalId: realJournal, threadId: "real-thread" });
    });
    await expect(t.query(internal.evals.snapshot, { journalId, threadId: "real-thread" })).rejects.toThrow(/Session not found/);
    await expect(t.query(internal.evals.idle, { journalId, threadId: "real-thread" })).rejects.toThrow(/Session not found/);
    await expect(t.query(internal.evals.idle, { journalId: realJournal, threadId: "real-thread" })).rejects.toThrow(/Not an eval trader/);
    // Another smoke trader isn't an eval trader either.
    await expect(t.mutation(internal.evals.cleanup, { ownerId: "dev-smoke|default" })).rejects.toThrow(/Not an eval trader/);

    await t.run(async (ctx) => {
      await ctx.db.insert("patterns", { ownerId, text: "x", evidence: [], confirmedAt: 1, updatedAt: 1, journalId });
    });
    await t.mutation(internal.evals.cleanup, { ownerId });
    await t.finishAllScheduledFunctions(() => {});
    await t.run(async (ctx) => {
      expect(await ctx.db.get("journals", journalId)).toBeNull();
      expect(await ctx.db.query("patterns").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).take(5)).toEqual([]);
      expect(await ctx.db.query("executions").withIndex("by_journalId_and_dedupeKey", (q) => q.eq("journalId", journalId)).take(5)).toEqual([]);
    });
    // The real trader's data is untouched.
    expect((await asA.query(api.journal.getDay, { date: D.tue })).executions).toHaveLength(1);
  });

  test("every case has a unique id and at least one turn", () => {
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    for (const c of CASES) expect(c.turns(D).length).toBeGreaterThan(0);
  });
});
