/// <reference types="vite/client" />
// Rules the trader writes (backend.md §7.19): the agent proposes a checkable rule on a card, it starts only after
// approval (card or typed yes), at most 5 active rules a journal (the trade limit counts), and each IST day is kept,
// broken or can't-check from the fills. Another trader can't see or touch them.
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setLanguageModelForTesting } from "./journalAgent";
import { activateRule, checkRule, expiryOf, proposeRule, underlyingOf, type RuleInput } from "./lib/rules";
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
type Setup = Awaited<ReturnType<typeof setup>>;

type PromptMessage = { role: string; content: { type: string; text?: string; output?: { value: unknown } }[] | string };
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
    .map((p) => p.output?.value ?? null) as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
}
async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ConvexError) return (e.data as { code?: string }).code;
    const m = /"code":"(\w+)"/.exec(String((e as Error).message));
    return m?.[1] ?? `non-convex: ${String(e)}`;
  }
  return undefined;
}

const HEADER = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time,expiry_date";
let tradeId = 0;
function row(date: string, time: string, symbol: string, side: "buy" | "sell", qty: number, price: number, exchange = "NSE", expiry = "") {
  const id = ++tradeId;
  return `${symbol},,${date},${exchange},${exchange === "NFO" ? "FO" : "EQ"},,${side},false,${qty},${price},T${id},O${id},${date}T${time},${expiry}`;
}
const NFO = "NFO";
// Week of Mon 23 Nov 2026; "today" is Fri 27 Nov.
const CSV = [
  HEADER,
  // Mon 23: two NIFTY trades, the second 10 min after a losing exit; RELIANCE opened at 14:45.
  row("2026-11-23", "09:20:00", "NIFTY26DEC24500CE", "buy", 75, 100, NFO, "29-12-2026"),
  row("2026-11-23", "09:40:00", "NIFTY26DEC24500CE", "sell", 75, 80, NFO, "29-12-2026"), // loss
  row("2026-11-23", "09:50:00", "NIFTY26DEC24600CE", "buy", 75, 90, NFO, "29-12-2026"),
  row("2026-11-23", "10:30:00", "NIFTY26DEC24600CE", "sell", 75, 95, NFO, "29-12-2026"),
  row("2026-11-23", "14:45:00", "RELIANCE", "buy", 10, 2950),
  row("2026-11-23", "14:50:00", "RELIANCE", "sell", 10, 2960),
  // Tue 24: 2 NIFTY lots; INFY re-entered 30 min after a loss.
  row("2026-11-24", "10:00:00", "NIFTY26DEC24500CE", "buy", 150, 100, NFO, "29-12-2026"),
  row("2026-11-24", "11:00:00", "NIFTY26DEC24500CE", "sell", 150, 110, NFO, "29-12-2026"),
  row("2026-11-24", "11:05:00", "INFY", "buy", 10, 1800),
  row("2026-11-24", "12:00:00", "INFY", "sell", 10, 1790), // loss
  row("2026-11-24", "12:30:00", "INFY", "buy", 10, 1792),
  row("2026-11-24", "13:00:00", "INFY", "sell", 10, 1795),
  // Wed 25: a monthly future with no expiry date; a 15:00 sell with no earlier buy (may have opened a short).
  row("2026-11-25", "11:00:00", "BANKNIFTY26DECFUT", "buy", 30, 52000, NFO),
  row("2026-11-25", "15:00:00", "HDFCBANK", "sell", 15, 1700),
  // Thu 26: a weekly NIFTY option on its expiry day (read from the symbol), 2 lots.
  row("2026-11-26", "10:00:00", "NIFTY26N2624000PE", "buy", 150, 50, NFO),
  row("2026-11-26", "10:30:00", "NIFTY26N2624000PE", "sell", 150, 40, NFO),
].join("\n");

const NIFTY = { match: "underlying" as const, value: "NIFTY" };

/** Start a rule directly (as an approved card would), from Mon 23 Nov. */
async function startRule(s: Setup, input: RuleInput, startDate = "2026-11-23") {
  const journalId = await journalOf(s.asA);
  return await s.t.run(async (ctx) => {
    const r = await proposeRule(ctx, journalId, "manual", input, { startDate });
    if (r.status !== "proposed") throw new Error(`not proposed: ${r.status}`);
    return (await activateRule(ctx, journalId, r.habit._id, "app")).rule.id;
  });
}
const ruleIn = async (s: Setup, id: Id<"habits">, date = "2026-11-23") =>
  (await s.asA.query(api.rules.week, { date })).rules.find((r) => r.rule.id === id)!;
const statuses = (r: { days: { date: string; status: string }[] }) => Object.fromEntries(r.days.map((d) => [d.date, d.status]));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-27T06:00:00Z")); // Fri 27 Nov, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("rule parts", () => {
  test("missing parts ask one question; impossible values are refused; lots need a confirmed lot size", () => {
    expect(checkRule({ kind: "time_cutoff" })).toMatchObject({ status: "needs_info", missing: ["time"] });
    expect(checkRule({ kind: "loss_cooldown" })).toMatchObject({ status: "needs_info", missing: ["minutes"] });
    expect(checkRule({ kind: "max_size", lots: 2, instrument: NIFTY })).toMatchObject({ status: "needs_info", missing: ["lotSize"] });
    expect(checkRule({ kind: "max_size", lots: 2, lotSize: 75 })).toMatchObject({ status: "needs_info", missing: ["instrument"] });
    expect(checkRule({ kind: "max_size", lots: 2, lotSize: 75, instrument: NIFTY })).toMatchObject({
      status: "ok",
      parts: { limit: 150, lotSize: 75, title: "Position size at most 150 units (2 lots of 75) in any NIFTY instrument" },
    });
    expect(checkRule({ kind: "time_cutoff", after: "14:30", words: "nothing after 2:30" })).toMatchObject({
      status: "ok",
      parts: { time: { after: "14:30" }, title: "No new trades after 14:30 (IST)", words: "nothing after 2:30" },
    });
    expect(() => checkRule({ kind: "instrument_trade_limit", limit: 2 })).toThrow(/set_trade_limit/);
    expect(() => checkRule({ kind: "loss_cooldown", limit: 500 })).toThrow(/1 to 240/);
    expect(() => checkRule({ kind: "time_cutoff", after: "09:30", before: "15:00" })).toThrow(/later than/);
    expect(() => checkRule({ kind: "time_cutoff", after: "25:00" })).toThrow(/isn't a time/);
  });

  test("underlying and expiry come from the contract", () => {
    expect(underlyingOf("NIFTY26DEC24500CE", "NFO")).toBe("NIFTY");
    expect(underlyingOf("BANKNIFTY2612324500PE", "NFO")).toBe("BANKNIFTY");
    expect(underlyingOf("NIFTYNXT5026DECFUT", "NFO")).toBe("NIFTYNXT50");
    expect(underlyingOf("RELIANCE-EQ", "NSE")).toBe("RELIANCE");
    expect(expiryOf({ symbol: "NIFTY26N2624000PE", broker: undefined })).toBe("2026-11-26");
    expect(expiryOf({ symbol: "NIFTY2612324500PE", broker: undefined })).toBe("2026-01-23");
    expect(expiryOf({ symbol: "NIFTY26DEC24500CE", broker: undefined })).toBeNull();
    expect(expiryOf({ symbol: "NIFTY26DEC24500CE", broker: { source: "zerodha", expiryDate: "2026-12-29" } as never })).toBe("2026-12-29");
  });
});

describe("checking rules per IST day", () => {
  test("instrument trade limit, time cut-off, loss cool-down and size: kept, broken, can't check, with evidence", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: CSV });

    const nifty = await startRule(s, { kind: "instrument_trade_limit", instrument: NIFTY, limit: 1 });
    const cutoff = await startRule(s, { kind: "time_cutoff", after: "14:30", title: "No trades after 2:30" });
    const cooldown = await startRule(s, { kind: "loss_cooldown", limit: 15 });
    const size = await startRule(s, { kind: "max_size", instrument: NIFTY, lots: 1, lotSize: 75 });

    const n = await ruleIn(s, nifty);
    expect(statuses(n)).toEqual({ "2026-11-23": "broken", "2026-11-24": "kept", "2026-11-25": "no_trades", "2026-11-26": "kept", "2026-11-27": "no_trades" });
    expect(n.summary).toMatchObject({ keptDays: 2, appliedDays: 3, label: "Kept on 2 of 3 days it applied." });
    expect(n.days[0].broken).toMatchObject([{ symbol: "NIFTY26DEC24600CE", timeIst: "09:50", why: "Trade 2 of the day; the limit is 1." }]);

    const c = await ruleIn(s, cutoff);
    expect(c.rule).toMatchObject({ title: "No trades after 2:30", sentence: "No new trades after 14:30 (IST)" });
    expect(statuses(c)).toMatchObject({ "2026-11-23": "broken", "2026-11-24": "kept", "2026-11-25": "unknown", "2026-11-26": "kept" });
    expect(c.days[0].broken).toMatchObject([{ symbol: "RELIANCE", why: "Opened at 14:45, after 14:30." }]);
    expect(c.days[2].unknownReasons[0]).toContain("HDFCBANK sell 15 at 15:00");
    expect(c.summary).toMatchObject({ keptDays: 2, appliedDays: 3, unknownDays: 1, label: "Kept on 2 of 3 days it applied; 1 day can't be checked." });

    const cd = await ruleIn(s, cooldown);
    expect(statuses(cd)).toMatchObject({ "2026-11-23": "broken", "2026-11-24": "kept", "2026-11-25": "kept", "2026-11-26": "kept" });
    expect(cd.days[0].broken).toMatchObject([{ symbol: "NIFTY26DEC24600CE", why: expect.stringContaining("10 min after a losing exit") }]);

    const sz = await ruleIn(s, size);
    expect(statuses(sz)).toMatchObject({ "2026-11-23": "kept", "2026-11-24": "broken", "2026-11-25": "no_trades", "2026-11-26": "broken" });
    expect(sz.rule).toMatchObject({ limit: 75, lots: 1, lotSize: 75 });
    expect(sz.days[1].broken[0].why).toBe("Position reached 150 units (2 lots); the most allowed is 75.");

    // The trade limit (none here) and the rules list.
    const list = await s.asA.query(api.rules.list, {});
    expect(list).toMatchObject({ count: 4, maxActive: 5, proposed: [] });
    expect(list.active.map((r) => r.id)).toEqual([nifty, cutoff, cooldown, size]);

    // Corrections update results live: the 14:45 RELIANCE buy was really at 14:20.
    const rel = (await s.asA.query(api.journal.getDay, { date: "2026-11-23" })).executions.find((e) => e.symbol === "RELIANCE" && e.side === "buy")!;
    await s.asA.mutation(api.journal.correctExecution, { executionId: rel.id, changes: { time: "14:20" } });
    expect(statuses(await ruleIn(s, cutoff))["2026-11-23"]).toBe("kept");
  });

  test("size on expiry day only: expiry from the import or a weekly symbol; unknown expiry can't be checked", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    const id = await startRule(s, { kind: "max_size", limit: 75, expiryDayOnly: true });
    const r = await ruleIn(s, id);
    // Mon/Tue: NIFTY Dec contracts expire 29 Dec (not those days); Wed: BANKNIFTY future has no known expiry; Thu: the weekly option expires that day.
    expect(statuses(r)).toMatchObject({ "2026-11-23": "no_trades", "2026-11-24": "no_trades", "2026-11-25": "unknown", "2026-11-26": "broken" });
    expect(r.days[2].unknownReasons[0]).toContain("expiry date of BANKNIFTY26DECFUT isn't known");
    expect(r.rule.sentence).toBe("Position size at most 75 units in any instrument on its expiry day");
  });

  test("dashboard get_rules, review_period and the weekly review carry the rules", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    await startRule(s, { kind: "time_cutoff", after: "14:30" });
    const journalId = await journalOf(s.asA);
    const d = await s.t.query(internal.dashboardData.rulesRange, { journalId, period: "this_week" });
    expect(d).toMatchObject({ tracking: true, rules: [{ rule: "No new trades after 14:30 (IST)", keptDays: 2, appliedDays: 3, cantCheckDays: 1 }] });
    expect(d.rules[0].days.find((x) => x.date === "2026-11-23")).toMatchObject({ status: "broken", broken: [{ symbol: "RELIANCE", time: "14:45" }] });
    const rp = await s.t.query(internal.journalTools.reviewPeriod, { journalId, kind: "week", date: "2026-11-23" });
    expect(rp).toMatchObject({ rules: [{ rule: "No new trades after 14:30 (IST)", keptDays: 2, appliedDays: 3 }] });
    const memory = await s.asA.query(api.memory.list, {});
    expect(memory.rules).toMatchObject([{ kind: "time_cutoff", text: "No new trades after 14:30 (IST)", status: "active" }]);
  });
});

describe("proposing and approving rules", () => {
  test("the agent proposes on a card; edit and approve starts it; decline tracks nothing", async () => {
    const s = await setup();
    const session = await s.asA.mutation(api.sessions.create, { title: "Rules" });
    let model = script([
      { tool: "propose_rule", input: { kind: "time_cutoff", after: "14:30", title: "No trades after 2:30", words: "no trades after 2:30" } },
      { text: "Approve it on the card, or reply yes." },
    ]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "/rule no trades after 2:30", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    const r = toolResults(model)[0];
    expect(r).toMatchObject({ status: "proposed", rule: { status: "proposed", title: "No trades after 2:30" } });

    const card = await s.asA.query(api.proposals.get, { proposalId: r.proposalId });
    expect(card).toMatchObject({
      kind: "rule",
      status: "pending",
      title: "New rule: No trades after 2:30",
      details: { kind: "rule", habitId: r.rule.id, rule: { ruleKind: "time_cutoff", sentence: "No new trades after 14:30 (IST)", words: "no trades after 2:30" }, startDate: "2026-11-27" },
    });
    // Not tracked before approval.
    expect((await s.asA.query(api.rules.list, {})).active).toEqual([]);

    const approved = await s.asA.mutation(api.proposals.approve, { proposalId: r.proposalId, edits: { after: "15:00", title: "No trades after 3" } });
    expect(approved).toMatchObject({
      status: "approved",
      rule: { status: "active", title: "No trades after 3", time: { after: "15:00" } },
      proposal: { status: "approved", decidedVia: "card", editedFrom: { rule: { sentence: "No new trades after 14:30 (IST)" } } },
    });
    expect((await s.asA.query(api.rules.list, {})).active).toHaveLength(1);

    // A second proposal, declined on the card.
    model = script([{ tool: "propose_rule", input: { kind: "loss_cooldown", limit: 15 } }, { text: "Approve it on the card, or reply yes." }]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "no revenge trades", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    const second = toolResults(model)[0];
    expect(await s.asA.mutation(api.proposals.decline, { proposalId: second.proposalId })).toMatchObject({ status: "declined" });
    expect(await s.asA.query(api.rules.list, {})).toMatchObject({ count: 1, proposed: [] });
  });

  test("a typed yes starts the rule only in a later message; needs_info and the agent tools", async () => {
    const s = await setup();
    const session = await s.asA.mutation(api.sessions.create, { title: "Rules" });
    let model = script([
      { tool: "propose_rule", input: { kind: "max_size", instrument: NIFTY, lots: 2 } },
      { tool: "propose_rule", input: { kind: "max_size", instrument: NIFTY, lots: 2, lotSize: 75 } },
      { text: "Approve it on the card, or reply yes." },
    ]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "never more than 2 lots of nifty", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    const [ask, proposed] = toolResults(model);
    expect(ask).toMatchObject({ status: "needs_info", missing: ["lotSize"] });
    expect(proposed).toMatchObject({ status: "proposed", rule: { limit: 150, lots: 2, lotSize: 75 } });

    // Same turn: refused.
    model = script([{ tool: "confirm_rule", input: { ruleId: proposed.rule.id } }, { text: "ok" }]);
    const journalId = await journalOf(s.asA);
    expect(await s.t.mutation(internal.journalTools.confirmRule, { journalId, ruleId: proposed.rule.id, threadId: session.threadId })).toMatchObject({
      status: "needs_confirmation",
    });
    // The trader's yes, in a later message.
    await s.asA.mutation(api.chat.sendMessage, { prompt: "yes", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toMatchObject({ status: "activated", rule: { status: "active" } });
    expect(await s.asA.query(api.proposals.get, { proposalId: proposed.proposalId })).toMatchObject({ status: "approved", decidedVia: "chat" });

    model = script([{ tool: "rules_status", input: {} }, { tool: "stop_rule", input: { ruleId: proposed.rule.id } }, { text: "Stopped." }]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "how am I doing, then stop it", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    const [status, stopped] = toolResults(model);
    expect(status).toMatchObject({ maxActive: 5, active: [{ ruleId: proposed.rule.id }], week: { rules: [{ ruleId: proposed.rule.id }] } });
    expect(stopped).toMatchObject({ status: "stopped", rule: { endDate: "2026-11-27" } });
  });

  test("changing an active rule stops the old one the day before; its days keep their result", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    const old = await startRule(s, { kind: "time_cutoff", after: "14:30" });
    const journalId = await journalOf(s.asA);
    const next = await s.t.run(async (ctx) => {
      const r = await proposeRule(ctx, journalId, "manual", { kind: "time_cutoff", after: "15:00" }, { replacesRuleId: old, startDate: "2026-11-28" });
      if (r.status !== "proposed") throw new Error(r.status);
      return (await activateRule(ctx, journalId, r.habit._id, "app")).replaced;
    });
    expect(next).toMatchObject({ id: old, status: "stopped", endDate: "2026-11-27" });
    expect(statuses(await ruleIn(s, old))["2026-11-23"]).toBe("broken");
    const week = await s.asA.query(api.rules.week, { date: "2026-11-23" });
    expect(week.rules.map((r) => r.rule.sentence)).toEqual(["No new trades after 14:30 (IST)", "No new trades after 15:00 (IST)"]);
  });
});

describe("the 5-rule cap and the trade limit as a rule", () => {
  test("5 active rules a journal, the trade limit counting as one", async () => {
    const s = await setup();
    const p = await s.asA.mutation(api.habits.proposeTradeLimit, { limit: 3 });
    await s.asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
    for (const after of ["14:00", "14:30", "15:00"]) await startRule(s, { kind: "time_cutoff", after });

    // A pending card made with one slot left can't start once the slot is taken.
    const session = await s.asA.mutation(api.sessions.create, { title: "Rules" });
    let model = script([{ tool: "propose_rule", input: { kind: "loss_cooldown", limit: 10 } }, { text: "Card." }]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "wait 10 min after a loss", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    const pending = toolResults(model)[0];
    expect(pending.status).toBe("proposed");
    await startRule(s, { kind: "instrument_trade_limit", instrument: NIFTY, limit: 2 });
    expect(await codeOf(s.asA.mutation(api.proposals.approve, { proposalId: pending.proposalId }))).toBe("bad_request");

    model = script([{ tool: "propose_rule", input: { kind: "loss_cooldown", limit: 20 } }, { text: "Full." }]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "wait 20 min after a loss", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toMatchObject({ status: "rule_limit" });
    expect(toolResults(model)[0].active).toHaveLength(5);

    const list = await s.asA.query(api.rules.list, {});
    expect(list.count).toBe(5);
    expect(list.active[0]).toMatchObject({ kind: "daily_trade_limit", title: "Max 3 trades a day", limit: 3 });

    // Changing the trade limit's number still works at the cap (it replaces itself).
    const change = await s.asA.mutation(api.habits.proposeTradeLimit, { limit: 4, startDate: "2026-11-28" });
    expect((await s.asA.mutation(api.habits.confirmTradeLimit, { habitId: change.habit.id })).habit).toMatchObject({ limit: 4 });

    // Stopping the trade limit through the rules API frees a slot; a new trade limit then can't start past the cap.
    const tl = (await s.asA.query(api.rules.list, {})).active.find((r) => r.kind === "daily_trade_limit")!;
    expect(await s.asA.mutation(api.rules.stop, { ruleId: tl.id })).toMatchObject({ status: "stopped" });
    expect((await s.asA.query(api.habits.getTradeLimit, {})).active).toBeNull();
    await startRule(s, { kind: "loss_cooldown", limit: 30 });
    expect(await codeOf(s.asA.mutation(api.habits.proposeTradeLimit, { limit: 3 }))).toBe("bad_request");
  });

  test("the trade limit shows in the rules' week with its own counting", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    const p = await s.asA.mutation(api.habits.proposeTradeLimit, { limit: 1, startDate: "2026-11-23" });
    await s.asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
    const r = (await s.asA.query(api.rules.week, { date: "2026-11-23" })).rules[0];
    expect(r.rule).toMatchObject({ kind: "daily_trade_limit", title: "Max 1 trade a day" });
    // Mon: NIFTY ×2 + RELIANCE = 3 opens (over); Tue: NIFTY + INFY ×2 (over); Wed: BANKNIFTY + a no-basis sell (can't check); Thu: 1 (kept).
    expect(statuses(r)).toMatchObject({ "2026-11-23": "broken", "2026-11-24": "broken", "2026-11-25": "unknown", "2026-11-26": "kept" });
    expect(r.tradeLimitLabel).toBeTruthy();
  });
});

describe("another trader", () => {
  test("can't see, approve, stop or check someone else's rules", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: CSV });
    const id = await startRule(s, { kind: "time_cutoff", after: "14:30" });
    const session = await s.asA.mutation(api.sessions.create, { title: "Rules" });
    const model = script([{ tool: "propose_rule", input: { kind: "loss_cooldown", limit: 15 } }, { text: "Card." }]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "cool down", threadId: session.threadId });
    await s.t.finishAllScheduledFunctions(() => {});
    const { proposalId } = toolResults(model)[0];

    expect(await s.asB.query(api.rules.list, {})).toMatchObject({ active: [], proposed: [], count: 0 });
    expect((await s.asB.query(api.rules.week, { date: "2026-11-23" })).rules).toEqual([]);
    expect(await codeOf(s.asB.mutation(api.rules.stop, { ruleId: id }))).toBe("not_found");
    expect(await codeOf(s.asB.mutation(api.proposals.approve, { proposalId }))).toBe("not_found");
    expect(await codeOf(s.asB.mutation(api.proposals.decline, { proposalId }))).toBe("not_found");
    // B's agent can't stop A's rule either.
    const bJournal = await journalOf(s.asB);
    expect(await codeOf(s.t.mutation(internal.journalTools.stopRule, { journalId: bJournal, ruleId: id }))).toBe("not_found");
    expect((await s.asA.query(api.rules.list, {})).count).toBe(1);
  });
});
