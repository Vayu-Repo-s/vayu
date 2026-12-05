/// <reference types="vite/client" />
// Feature 6: memory (backend.md §7.17). The agent proposes a pattern on a card; nothing is saved until the
// trader approves it (card or a later typed yes). Patterns are shared across the trader's journals, cite trades
// and, with a week-review key, keep a live count. The agent gets a "[Memory]" note only when memory changed.
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setLanguageModelForTesting } from "./journalAgent";
import { toolRow } from "./lib/toolRows";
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
type S = Awaited<ReturnType<typeof setup>>;
type Client = S["asA"];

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
const textOf = (m: PromptMessage) => (typeof m.content === "string" ? m.content : m.content.map((p) => p.text ?? "").join(""));
function toolResults(model: ReturnType<typeof script>) {
  const prompt = model.doStreamCalls.at(-1)!.prompt;
  const lastUser = prompt.map((m) => m.role).lastIndexOf("user");
  return prompt
    .slice(lastUser + 1)
    .filter((m) => m.role === "tool")
    .flatMap((m) => (typeof m.content === "string" ? [] : m.content))
    .map((p) => p.output?.value ?? null) as Record<string, unknown>[];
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
const list = { paginationOpts: { numItems: 100, cursor: null }, streamArgs: { kind: "list" as const, startOrder: 0 } };

async function roundTrip(c: Client, symbol: string, date: string, open: string, buy: number, close: string, sell: number) {
  await c.mutation(api.journal.logTrade, { executions: [{ symbol, side: "buy", quantity: 10, price: buy, date, time: open }], forceNew: true });
  await c.mutation(api.journal.logTrade, { executions: [{ symbol, side: "sell", quantity: 10, price: sell, date, time: close }], forceNew: true });
}

/** INFY opened after 14:00 lost three times in the week of 16 Nov and three times in the week of 23 Nov. */
async function seeded() {
  const s = await setup();
  for (const d of ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-23", "2026-11-24", "2026-11-25"]) await roundTrip(s.asA, "INFY", d, "14:10", 200, "14:40", 190);
  await roundTrip(s.asA, "TCS", "2026-11-24", "09:20", 300, "09:40", 310);
  return s;
}

/** Opening fills of the INFY trades in the week of 23 Nov. */
async function infyOpens(c: Client) {
  const out: string[] = [];
  for (const d of ["2026-11-23", "2026-11-24", "2026-11-25"]) {
    const day = await c.query(api.journal.getDay, { date: d });
    out.push(day.executions.find((e: { symbol: string; side: string }) => e.symbol === "INFY" && e.side === "buy")!.id);
  }
  return out;
}

const TEXT = "I lose on INFY trades I open after 2pm";

/** The agent proposes a pattern in a topic session. */
async function agentProposes(s: S, input: object) {
  const session = await s.asA.mutation(api.sessions.create, { title: "Patterns" });
  const model = script([{ tool: "propose_pattern", input }, { text: "Shall I remember that? Approve it on the card, or reply yes." }]);
  await s.asA.mutation(api.chat.sendMessage, { prompt: "why do I keep losing in the afternoon?", threadId: session.threadId });
  await s.t.finishAllScheduledFunctions(() => {});
  return { result: toolResults(model)[0], threadId: session.threadId };
}

/** Send a message and return the prompt the model saw. */
async function turn(s: S, threadId: string, prompt: string, steps: Step[] = [{ text: "Ok." }], journalId?: Id<"journals">) {
  const model = script(steps);
  await s.asA.mutation(api.chat.sendMessage, journalId ? { prompt, threadId, journalId } : { prompt, threadId });
  await s.t.finishAllScheduledFunctions(() => {});
  return model;
}
const memoryNotes = (prompt: PromptMessage[]) => prompt.filter((m) => m.role === "system" && textOf(m).startsWith("[Memory]")).map(textOf);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T06:00:00Z")); // Saturday 28 Nov 2026, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("patterns", () => {
  test("proposed on a card, saved only when approved (edited), with evidence and a live count", async () => {
    const s = await seeded();
    const ids = await infyOpens(s.asA);
    const { result, threadId } = await agentProposes(s, { text: TEXT, executionIds: ids, key: "time:after_14" });
    expect(result).toMatchObject({ status: "proposed", text: TEXT, key: "time:after_14", trades: 3 });
    const proposalId = result.proposalId as Id<"proposals">;

    // A card, not a saved pattern.
    const card = await s.asA.query(api.proposals.get, { proposalId });
    expect(card).toMatchObject({ kind: "pattern", status: "pending", title: "Remember this pattern", summary: TEXT, details: { kind: "pattern", text: TEXT, key: "time:after_14", executionIds: ids }, threadId });
    expect((await s.asA.query(api.memory.list, {})).patterns).toEqual([]);
    // The tool row is hidden behind the card and points at it.
    expect(toolRow({ type: "tool-propose_pattern", state: "output-available", input: { text: TEXT, executionIds: ids }, output: result })).toMatchObject({
      hidden: true,
      evidence: { proposalId, executionIds: ids },
    });

    // Approve with the trader's own words.
    const r = await s.asA.mutation(api.proposals.approve, { proposalId, edits: { text: "  Afternoon INFY   trades lose " } });
    expect(r).toMatchObject({ status: "approved", proposal: { status: "approved", decidedVia: "card", summary: "Afternoon INFY trades lose", editedFrom: { text: TEXT } } });
    expect(r.patternId).not.toBeNull();
    expect(await s.asA.mutation(api.proposals.approve, { proposalId })).toMatchObject({ status: "already_decided" });

    const m = await s.asA.query(api.memory.list, {});
    expect(m.rules).toEqual([]);
    expect(m.patterns).toHaveLength(1);
    const p = m.patterns[0];
    expect(p).toMatchObject({ id: r.patternId, text: "Afternoon INFY trades lose", key: "time:after_14", evidenceRemoved: 0 });
    expect(p.evidence.map((e) => `${e.symbol} ${e.tradingDate} ${e.timeIst}`)).toEqual(["INFY 2026-11-23 14:10", "INFY 2026-11-24 14:10", "INFY 2026-11-25 14:10"]);
    expect(p.live).toMatchObject({ label: "trades opened after 14:00", unit: "losing_trades", count: 6, of: 6 });
    expect(p.live!.weeks.map((w) => `${w.fromDate} ${w.count}/${w.of}${w.inProgress ? " now" : ""}`)).toEqual([
      "2026-10-26 0/null",
      "2026-11-02 0/null",
      "2026-11-09 0/null",
      "2026-11-16 3/3",
      "2026-11-23 3/3 now",
    ]);

    // The agent hears about the card decision.
    const msgs = (await s.asA.query(api.chat.listMessages, { threadId, ...list })).page;
    expect(msgs.filter((x) => x.role === "system" && (x.text ?? "").startsWith("[Card]")).map((x) => x.text)).toEqual([
      `[Card] The trader edited and approved the pattern "Afternoon INFY trades lose" (reworded from the agent's "${TEXT}") on the card. Saved to memory.`,
    ]);

    // The count grows as new matching trades arrive; a win at that time adds to "of" only.
    await roundTrip(s.asA, "INFY", "2026-11-27", "14:30", 200, "14:50", 180);
    await roundTrip(s.asA, "TCS", "2026-11-27", "14:05", 100, "14:20", 120);
    const live = (await s.asA.query(api.memory.list, {})).patterns[0].live!;
    expect(live).toMatchObject({ count: 7, of: 8 });
    expect(live.weeks.at(-1)).toMatchObject({ count: 4, of: 5 });
  });

  test("a typed yes saves only after the trader replied; decline saves nothing", async () => {
    const s = await seeded();
    const ids = await infyOpens(s.asA);
    const { result, threadId } = await agentProposes(s, { text: TEXT, executionIds: ids, key: "time:after_14" });
    const proposalId = result.proposalId as Id<"proposals">;
    const journalId = await s.t.run(async (ctx) => (await ctx.db.get("proposals", proposalId))!.journalId);
    // The model can't confirm before the trader has replied to the proposal (as if in the same turn).
    expect(await s.t.mutation(internal.journalTools.confirmPattern, { journalId, threadId, proposalId })).toMatchObject({ status: "needs_confirmation" });
    expect((await s.asA.query(api.memory.list, {})).patterns).toEqual([]);

    // The trader says yes: saved via chat.
    const yes = await turn(s, threadId, "yes, remember that", [{ tool: "confirm_pattern", input: { proposalId } }, { text: "Saved." }]);
    expect(toolResults(yes)[0]).toMatchObject({ status: "saved", text: TEXT });
    expect(await s.asA.query(api.proposals.get, { proposalId })).toMatchObject({ status: "approved", decidedVia: "chat", editedFrom: null });
    expect((await s.asA.query(api.memory.list, {})).patterns.map((p) => p.text)).toEqual([TEXT]);

    // Proposing the same thing again: already saved, no card.
    const again = await agentProposes(s, { text: "something else", executionIds: ids, key: "time:after_14" });
    expect(again.result).toMatchObject({ status: "already_saved", proposalId: null });

    // Declining another proposal saves nothing.
    const tcs = (await s.asA.query(api.journal.getDay, { date: "2026-11-24" })).executions.find((e: { symbol: string }) => e.symbol === "TCS")!.id;
    const other = await agentProposes(s, { text: "TCS mornings work for me", executionIds: [tcs] });
    const declined = await s.asA.mutation(api.proposals.decline, { proposalId: other.result.proposalId as Id<"proposals"> });
    expect(declined).toMatchObject({ status: "declined", proposal: { status: "declined", decidedVia: "card", outcome: "Not saved." } });
    expect((await s.asA.query(api.memory.list, {})).patterns).toHaveLength(1);
  });

  test("bad input is refused: no trades, another trader's trade, an unknown key, too long", async () => {
    const s = await seeded();
    const ids = await infyOpens(s.asA);
    await roundTrip(s.asB, "SBIN", "2026-11-24", "10:00", 500, "10:30", 490);
    const bExec = (await s.asB.query(api.journal.getDay, { date: "2026-11-24" })).executions[0].id;
    const session = await s.asA.mutation(api.sessions.create, { title: "x" });
    const journalId = (await s.t.run(async (ctx) => (await ctx.db.query("chatThreads").collect()).find((c) => c.threadId === session.threadId)!.journalId));
    const propose = (args: { text: string; executionIds: string[]; key?: string }) =>
      codeOf(s.t.mutation(internal.journalTools.proposePattern, { journalId, threadId: session.threadId, ...args }));
    expect(await propose({ text: TEXT, executionIds: [] })).toBe("bad_request");
    expect(await propose({ text: TEXT, executionIds: [bExec] })).toBe("bad_request");
    expect(await propose({ text: TEXT, executionIds: ids, key: "time:lunch" })).toBe("bad_request");
    expect(await propose({ text: "x".repeat(201), executionIds: ids })).toBe("bad_request");
    expect(await propose({ text: "   ", executionIds: ids })).toBe("bad_request");
    expect(await s.t.run(async (ctx) => (await ctx.db.query("proposals").collect()).length)).toBe(0);
  });
});

describe("edit, delete, other traders, journals", () => {
  async function saved() {
    const s = await seeded();
    const ids = await infyOpens(s.asA);
    const { result, threadId } = await agentProposes(s, { text: TEXT, executionIds: ids, key: "time:after_14" });
    const r = await s.asA.mutation(api.proposals.approve, { proposalId: result.proposalId as Id<"proposals"> });
    return { ...s, threadId, patternId: r.patternId as Id<"patterns">, proposalId: result.proposalId as Id<"proposals"> };
  }

  test("edit and delete; another trader can't read, edit, delete or approve", async () => {
    const s = await saved();
    expect(await s.asA.mutation(api.memory.updatePattern, { patternId: s.patternId, text: "Late INFY trades lose" })).toMatchObject({ status: "updated", text: "Late INFY trades lose" });
    expect(await codeOf(s.asA.mutation(api.memory.updatePattern, { patternId: s.patternId, text: "" }))).toBe("bad_request");

    // Trader B sees nothing of A's and can't touch it, even through B's own journal.
    expect(await s.asB.query(api.memory.list, {})).toMatchObject({ rules: [], patterns: [] });
    expect(await codeOf(s.asB.mutation(api.memory.updatePattern, { patternId: s.patternId, text: "mine now" }))).toBe("not_found");
    expect(await codeOf(s.asB.mutation(api.memory.deletePattern, { patternId: s.patternId }))).toBe("not_found");
    expect(await codeOf(s.asB.query(api.proposals.get, { proposalId: s.proposalId }))).toBe("not_found");
    const aJournal = await s.t.run(async (ctx) => (await ctx.db.get("patterns", s.patternId))!.journalId);
    expect(await codeOf(s.asB.query(api.memory.list, { journalId: aJournal }))).toBe("not_found");
    expect((await s.asA.query(api.memory.list, {})).patterns[0].text).toBe("Late INFY trades lose");

    expect(await s.asA.mutation(api.memory.deletePattern, { patternId: s.patternId })).toEqual({ status: "deleted", text: "Late INFY trades lose" });
    expect((await s.asA.query(api.memory.list, {})).patterns).toEqual([]);
    expect(await codeOf(s.asA.mutation(api.memory.deletePattern, { patternId: s.patternId }))).toBe("not_found");
  });

  test("shared across journals: listed in another journal, with the evidence's journal named", async () => {
    const s = await saved();
    const { journalId: second } = await s.asA.mutation(api.journals.create, { name: "Options" });
    const m = await s.asA.query(api.memory.list, { journalId: second });
    expect(m.rules).toEqual([]);
    expect(m.patterns.map((p) => p.text)).toEqual([TEXT]);
    expect(m.patterns[0].evidence[0]).toMatchObject({ journalName: "My journal", symbol: "INFY" });
    // Matching trades in either journal add to the live count: one in the first journal, then one in this one.
    await roundTrip(s.asA, "NIFTY", "2026-11-27", "14:30", 100, "14:50", 90);
    expect((await s.asA.query(api.memory.list, { journalId: second })).patterns[0].live).toMatchObject({ count: 7, of: 7 });
    await s.asA.mutation(api.journal.logTrade, { journalId: second, executions: [{ symbol: "BANKNIFTY", side: "buy", quantity: 15, price: 100, date: "2026-11-27", time: "14:30" }], forceNew: true });
    await s.asA.mutation(api.journal.logTrade, { journalId: second, executions: [{ symbol: "BANKNIFTY", side: "sell", quantity: 15, price: 90, date: "2026-11-27", time: "14:45" }], forceNew: true });
    expect((await s.asA.query(api.memory.list, { journalId: second })).patterns[0].live).toMatchObject({ count: 8, of: 8 });

    // The agent in the other journal is told about it.
    const session = await s.asA.mutation(api.sessions.create, { journalId: second, title: "Options" });
    const model = await turn(s, session.threadId, "hi", [{ text: "Hi." }], second);
    expect(memoryNotes(model.doStreamCalls[0].prompt)).toEqual([
      [
        "[Memory] What the trader has set or confirmed. Use it; don't recite it unless it's relevant or they ask.",
        "Rule in this journal: none.",
        "Patterns the trader confirmed (shared across their journals; their words):",
        `- "${TEXT}" (tracks trades opened after 14:00)`,
        "For evidence or how often a pattern happened lately, call read_memory.",
      ].join("\n"),
    ]);
  });
});

describe("the [Memory] note and read_memory", () => {
  test("appended once per session, again only when memory changes; nothing for an empty memory", async () => {
    const s = await setup();
    const session = await s.asA.mutation(api.sessions.create, { title: "Chat" });
    let model = await turn(s, session.threadId, "hello");
    expect(memoryNotes(model.doStreamCalls[0].prompt)).toEqual([]);

    // A rule starts: the next message carries a note with it.
    await s.asA.mutation(api.habits.proposeTradeLimit, { limit: 2, startDate: "2026-11-23" });
    const { proposal } = await s.asA.query(api.habits.getTradeLimit, {});
    await s.asA.mutation(api.habits.confirmTradeLimit, { habitId: proposal!.id });
    model = await turn(s, session.threadId, "how am I doing?");
    const notes = memoryNotes(model.doStreamCalls[0].prompt);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("Rule in this journal: daily trade limit, at most 2 a day, tracked since 23 Nov.");

    // Unchanged memory: no new note (the prompt only grows by the new turn, so caching holds).
    model = await turn(s, session.threadId, "and now?");
    expect(memoryNotes(model.doStreamCalls[0].prompt)).toHaveLength(1);

    // The rule's weekly record is in memory.list.
    const rules = (await s.asA.query(api.memory.list, {})).rules;
    expect(rules).toMatchObject([{ kind: "daily_trade_limit", text: "At most 2 trades a day", limit: 2, status: "active", startDate: "2026-11-23" }]);
    expect(rules[0].weeks.at(-1)).toMatchObject({ fromDate: "2026-11-23", result: "in_progress", trackedDays: 6, daysOver: [] });
    expect(rules[0].weeks[0]).toMatchObject({ result: "not_tracked" });

    // Memory emptied: the session is told so once.
    await s.asA.mutation(api.habits.stopTradeLimit, {});
    model = await turn(s, session.threadId, "stop it");
    const after = memoryNotes(model.doStreamCalls[0].prompt);
    expect(after).toHaveLength(2);
    expect(after[1]).toBe("[Memory] Nothing is saved in memory now: no rule in this journal and no confirmed patterns.");
    model = await turn(s, session.threadId, "ok");
    expect(memoryNotes(model.doStreamCalls[0].prompt)).toHaveLength(2);
  });

  test("onboarding answers reach the agent in [Memory], only for that trader, and again only when they change", async () => {
    const s = await setup();
    const rawA = s.t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" });
    const journalId = await journalOf(s.asA);
    await rawA.mutation(api.onboarding.complete, {
      journalId,
      answers: { tradingStyle: "day_trading", instruments: ["options", "futures"], focus: "fewer_unplanned_trades" },
    });
    const session = await s.asA.mutation(api.sessions.create, { title: "Chat" });
    let model = await turn(s, session.threadId, "hello");
    let notes = memoryNotes(model.doStreamCalls[0].prompt);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(
      'About the trader (their onboarding answers, shared across their journals): style: day trading; trades: options, futures; working on: "Which entries were outside your plan?".',
    );
    expect(notes[0]).toContain("Rule in this journal: none.");

    // Unchanged: no new note. A preferences edit: one new note with the new answers.
    model = await turn(s, session.threadId, "again");
    expect(memoryNotes(model.doStreamCalls[0].prompt)).toHaveLength(1);
    await rawA.mutation(api.onboarding.updateProfile, { tradingStyle: "swing_trading", instruments: ["stocks"], focus: null });
    model = await turn(s, session.threadId, "and now");
    notes = memoryNotes(model.doStreamCalls[0].prompt);
    expect(notes).toHaveLength(2);
    expect(notes[1]).toContain("style: swing trading; trades: stocks.");
    expect(notes[1]).not.toContain("working on");

    // Trader B answered nothing: their session gets no note, and never sees A's answers.
    const sessionB = await s.asB.mutation(api.sessions.create, { title: "Chat" });
    model = await turn({ ...s, asA: s.asB }, sessionB.threadId, "hello");
    expect(memoryNotes(model.doStreamCalls[0].prompt)).toEqual([]);
  });

  test("read_memory gives the agent evidence lines and the live count", async () => {
    const s = await seeded();
    const ids = await infyOpens(s.asA);
    const { result, threadId } = await agentProposes(s, { text: TEXT, executionIds: ids, key: "time:after_14" });
    await s.asA.mutation(api.proposals.approve, { proposalId: result.proposalId as Id<"proposals"> });
    const model = await turn(s, threadId, "what do you remember about me?", [{ tool: "read_memory", input: {} }, { text: "..." }]);
    const out = toolResults(model)[0] as { patterns: { text: string; evidence: string[]; live: { count: number } }[] };
    expect(out.patterns[0]).toMatchObject({ text: TEXT, live: { count: 6 } });
    expect(out.patterns[0].evidence[0]).toMatch(/^Bought 10 INFY @ ₹200 on 2026-11-23 \(Monday\) at 14:10 \(execution /);
    // The next turn's prompt has the [Memory] note before the trader's message.
    const prompt = model.doStreamCalls[0].prompt;
    const noteAt = prompt.findIndex((m) => m.role === "system" && textOf(m).startsWith("[Memory]"));
    const userAt = prompt.map((m) => m.role).lastIndexOf("user");
    expect(noteAt).toBeGreaterThan(-1);
    expect(noteAt).toBeLessThan(userAt);
  });
});
