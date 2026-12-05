/// <reference types="vite/client" />
// Harness shell (backend.md §7.14): quiet tool rows and their evidence, "@" mentions (search, and passing them to
// the agent as a "[Mentions]" note), and the /import note in a session. Another trader is refused everywhere.
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";
import { setLanguageModelForTesting, systemForNow, tools } from "./journalAgent";
import { distinctLabels, parseDayWord } from "./lib/mentions";
import { TOOL_ROW_NAMES, toolRow } from "./lib/toolRows";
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

type PromptMessage = { role: string; content: { type: string; text?: string }[] | string };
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

const list = { paginationOpts: { numItems: 50, cursor: null }, streamArgs: { kind: "list" as const, startOrder: 0 } };
type Part = { type: string; state?: string; input?: unknown; output?: unknown; errorText?: string };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wed 25 Nov, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("tool rows", () => {
  test("every agent tool has a row; running and failed rows read plainly", () => {
    expect(Object.keys(tools).sort()).toEqual([...TOOL_ROW_NAMES].sort());
    expect(toolRow({ type: "tool-find_day", state: "input-available", input: { date: "2026-11-26" } })).toMatchObject({
      label: "Looking up 26 Nov…",
      status: "running",
      kind: "read",
    });
    expect(toolRow({ type: "tool-add_note", state: "output-error", input: {}, errorText: "Execution not found." })).toMatchObject({
      label: "Saving note didn't work",
      status: "failed",
      error: "Execution not found.",
    });
    expect(toolRow({ type: "tool-add_note", state: "output-available", input: {}, output: { error: "Note text is empty." } })).toMatchObject({
      status: "failed",
      error: "Note text is empty.",
    });
    expect(toolRow({ type: "tool-set_trade_limit", state: "output-available", output: { status: "proposed", proposalId: "p1", habit: { limit: 3 } } })).toMatchObject({
      label: "Proposed a limit of 3 trades a day",
      hidden: true,
      evidence: { proposalId: "p1" },
    });
    expect(toolRow({ type: "tool-mystery", state: "output-available", output: 1 })).toMatchObject({ label: "Done", status: "done" });
  });

  test("rows from a real conversation carry labels and evidence the trader can open; not another trader", async () => {
    const { t, asA, asB } = await setup();
    script([
      { tool: "log_trade", input: { executions: [{ symbol: "BANKNIFTY", side: "buy", quantity: 30, price: 48210, time: "11:02" }], note: { text: "Breakout" } } },
      { tool: "find_day", input: { date: "2026-11-25", symbol: "BANKNIFTY" } },
      { tool: "correct_execution", input: { executionId: "not-an-id", changes: { quantity: 15 }, reason: "typo" } },
      { text: "Saved." },
    ]);
    const { threadId } = await asA.mutation(api.chat.sendMessage, { prompt: "Bought 30 BANKNIFTY at 48210, 11:02, breakout" });
    await t.finishAllScheduledFunctions(() => {});

    const msgs = (await asA.query(api.chat.listMessages, { threadId, ...list })).page;
    const parts = msgs.flatMap((m) => (m.parts as Part[]).filter((p) => p.type.startsWith("tool-")));
    const rows = parts.map(toolRow);
    expect(rows.map((r) => [r.label, r.status, r.kind])).toEqual([
      ["Logged 11:02 BANKNIFTY with a note", "done", "write"],
      ["Looked up BANKNIFTY 25 Nov · 1 fill", "done", "read"],
      ["Correcting a trade didn't work", "failed", "write"],
    ]);
    expect(rows[2].error).toBeTruthy();
    for (const r of rows) expect(r.label).not.toMatch(/log_trade|find_day|correct_execution|[a-z0-9]{20,}/);

    const { executionIds, noteIds, dates } = rows[0].evidence;
    expect(executionIds).toHaveLength(1);
    expect(noteIds).toHaveLength(1);
    expect(dates).toEqual(["2026-11-25"]);
    const ev = await asA.query(api.harness.evidence, { executionIds: executionIds as Id<"executions">[], noteIds: noteIds as Id<"notes">[] });
    expect(ev.executions).toEqual([expect.objectContaining({ symbol: "BANKNIFTY", quantity: 30, timeIst: "11:02:00" })]);
    expect(ev.notes).toEqual([expect.objectContaining({ text: "Breakout", kind: "trade_note" })]);

    // Another trader gets nothing for A's ids.
    expect(await asB.query(api.harness.evidence, { executionIds: executionIds as Id<"executions">[], noteIds: noteIds as Id<"notes">[] })).toEqual({
      executions: [null],
      notes: [null],
    });
    const aJournal = await journalOf(asA);
    expect(await codeOf(asB.query(api.harness.evidence, { journalId: aJournal, executionIds: [], noteIds: [] }))).toBe("not_found");
  });
});

describe("week reviews (QA 2026-12-01)", () => {
  test("running rows stay neutral until the date arrives, then name the week's Monday", () => {
    const running = (input: unknown) => toolRow({ type: "tool-review_period", state: "input-streaming", input }).label;
    expect(running({ kind: "week" })).toBe("Reading the week…");
    expect(running({})).toBe("Reading the day…");
    expect(running({ kind: "week", date: "2026-11-24" })).toBe("Reading the week of 23 Nov…");
    expect(running({ kind: "day", date: "2026-11-24" })).toBe("Reading 24 Nov…");
  });

  test("read and saved rows name the same week and open every day in it that has fills or notes", async () => {
    const { t, asA } = await setup();
    script([
      { tool: "log_trade", input: { executions: [{ symbol: "INFY", side: "buy", quantity: 10, price: 1500, date: "2026-11-23", time: "10:00" }] } },
      { tool: "log_trade", input: { executions: [{ symbol: "INFY", side: "sell", quantity: 10, price: 1520, date: "2026-11-24", time: "11:00" }] } },
      { tool: "record_stayed_out", input: { date: "2026-11-25", reason: "No setup" } },
      { tool: "review_period", input: { kind: "week", date: "2026-11-24" } },
      {
        tool: "save_review",
        input: { kind: "week", date: "2026-11-24", summary: "One round trip.", points: [{ text: "Closed INFY on Tue.", basis: "observed", refs: ["2026-11-23", "2026-11-24"] }] },
      },
      { text: "Done." },
    ]);
    const { threadId } = await asA.mutation(api.chat.sendMessage, { prompt: "Log these and review last week" });
    await t.finishAllScheduledFunctions(() => {});
    const msgs = (await asA.query(api.chat.listMessages, { threadId, ...list })).page;
    const parts = msgs.flatMap((m) => (m.parts as Part[]).filter((p) => p.type.startsWith("tool-")));
    const byType = (type: string) => toolRow(parts.find((p) => p.type === type)!);

    const read = byType("tool-review_period");
    expect(read.label).toBe("Read the week of 23 Nov · 2 fills");
    expect(read.evidence.dates).toEqual(["2026-11-23", "2026-11-24", "2026-11-25"]);
    expect(read.evidence.executionIds).toHaveLength(2);
    expect(read.evidence.noteIds).toHaveLength(1);

    const saved = byType("tool-save_review");
    expect(saved.label).toBe("Saved the review of the week of 23 Nov");
    expect(saved.evidence.dates).toEqual(["2026-11-23", "2026-11-24"]);
  });

  test("the agent is given today's weekday and this and last week's dates", () => {
    expect(systemForNow(Date.parse("2026-11-25T06:00:00Z"))).toMatch(
      /Current date in India \(IST\): 2026-11-25 \(Wednesday\)\. This week: 2026-11-23 to 2026-11-29\. Last week: 2026-11-16 to 2026-11-22\.$/,
    );
    // On a weekend a review of "last week" means the week just ending (week_review's default).
    expect(systemForNow(Date.parse("2026-11-28T06:00:00Z"))).toMatch(
      /Last week: 2026-11-16 to 2026-11-22\. It's the weekend, so a review of "last week" means the week just ending \(2026-11-23 to 2026-11-29\)\.$/,
    );
  });
});

describe("@ mentions", () => {
  test("trade labels stay distinct when partial fills collide", () => {
    const at = (hms: string, date = "2026-11-30") => Date.parse(`${date}T${hms}+05:30`);
    const fill = (hms: string, extra: Partial<{ side: string; quantity: number; tradingDate: string }> = {}) => ({
      symbol: "INFY",
      executedAt: at(hms, extra.tradingDate),
      tradingDate: "2026-11-30",
      side: "buy",
      quantity: 5,
      ...extra,
    });
    expect(distinctLabels([fill("11:00:01"), fill("11:00:02"), fill("12:15:00")])).toEqual(["INFY 11:00:01", "INFY 11:00:02", "INFY 12:15"]);
    expect(distinctLabels([fill("11:00:01"), fill("11:00:01", { quantity: 7 })])).toEqual([
      "INFY 11:00:01 30 Nov buy 5",
      "INFY 11:00:01 30 Nov buy 7",
    ]);
    expect(distinctLabels([fill("11:00:01"), fill("11:00:01")])).toEqual(["INFY 11:00:01 30 Nov buy 5", "INFY 11:00:01 30 Nov buy 5 (2)"]);
  });

  test("day words resolve to the latest such day on or before today", () => {
    const today = "2026-11-25"; // a Wednesday
    expect(parseDayWord("today", today)).toBe("2026-11-25");
    expect(parseDayWord("Yesterday", today)).toBe("2026-11-24");
    expect(parseDayWord("wed", today)).toBe("2026-11-25");
    expect(parseDayWord("thursday", today)).toBe("2026-11-19");
    expect(parseDayWord("mon", today)).toBe("2026-11-23");
    expect(parseDayWord("20 nov", today)).toBe("2026-11-20");
    expect(parseDayWord("Nov 20", today)).toBe("2026-11-20");
    expect(parseDayWord("26 November", today)).toBe("2025-11-26");
    expect(parseDayWord("2026-11-02", today)).toBe("2026-11-02");
    expect(parseDayWord("th", today)).toBeNull();
    expect(parseDayWord("nifty", today)).toBeNull();
  });

  test("search finds days, weeks, symbols, trades and rules in the trader's own journal only", async () => {
    const { asA, asB } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv, fileName: "equity.csv" });

    const any = await asA.query(api.harness.searchMentions, { text: "" });
    expect(any.filter((o) => o.kind === "day").map((o) => [o.label, "date" in o && o.date])).toEqual([
      ["today", "2026-11-25"],
      ["yesterday", "2026-11-24"],
      ["Mon 23 Nov", "2026-11-23"],
    ]);
    expect(any.filter((o) => o.kind === "week").map((o) => [o.label, "date" in o && o.date, o.detail])).toEqual([
      ["this week", "2026-11-23", "23 Nov – 29 Nov"],
      ["last week", "2026-11-16", "16 Nov – 22 Nov"],
    ]);
    expect(any.filter((o) => o.kind === "symbol").map((o) => o.label).sort()).toEqual(["INFY", "RELIANCE", "TCS"]);

    expect(await asA.query(api.harness.searchMentions, { text: "rel" })).toEqual([
      { kind: "symbol", label: "RELIANCE", symbol: "RELIANCE", detail: "Last traded 23 Nov" },
    ]);
    expect((await asA.query(api.harness.searchMentions, { text: "thu" })).map((o) => o.kind === "day" && o.date)).toContain("2026-11-19");

    const tcs = await asA.query(api.harness.searchMentions, { text: "tcs", kind: "trade" });
    expect(tcs.map((o) => [o.label, o.detail])).toEqual([
      ["TCS 10:30", "Buy 5 TCS @ ₹4001 · 24 Nov 10:30"],
      ["TCS 10:00", "Buy 5 TCS @ ₹4000 · 24 Nov 10:00"],
    ]);
    expect(await asA.query(api.harness.searchMentions, { text: "mon", kind: "trade" })).toHaveLength(4);
    expect((await asA.query(api.harness.searchMentions, { text: "trade" })).filter((o) => o.kind === "trade")).toHaveLength(6);

    expect(await asA.query(api.harness.searchMentions, { text: "", kind: "rule" })).toEqual([]);
    const p = await asA.mutation(api.habits.proposeTradeLimit, { startDate: "2026-11-25" });
    expect(await asA.query(api.harness.searchMentions, { text: "lim" })).toContainEqual({
      kind: "rule",
      label: "max 3 trades",
      habitId: p.habit.id,
      detail: "Daily trade limit · proposed, from 25 Nov",
    });

    // B's journal is empty: no symbols, trades or rules of A's.
    const b = await asB.query(api.harness.searchMentions, { text: "" });
    expect(b.filter((o) => o.kind !== "day" && o.kind !== "week")).toEqual([]);
    expect(await asB.query(api.harness.searchMentions, { text: "tcs", kind: "trade" })).toEqual([]);
    const aJournal = await journalOf(asA);
    expect(await codeOf(asB.query(api.harness.searchMentions, { journalId: aJournal, text: "" }))).toBe("not_found");
  });

  test("mentions reach the agent as a [Mentions] note before the message; another trader's ids are refused", async () => {
    const { t, asA, asB } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv, fileName: "equity.csv" });
    const [trade] = await asA.query(api.harness.searchMentions, { text: "tcs", kind: "trade" });
    const p = await asA.mutation(api.habits.proposeTradeLimit, { startDate: "2026-11-25" });
    if (trade.kind !== "trade") throw new Error("expected a trade");

    const model = script([{ text: "Monday was busy." }]);
    const { threadId } = await asA.mutation(api.chat.sendMessage, {
      prompt: "How did @Monday go for @RELIANCE, and was @TCS 10:30 against @max 3 trades? Same @this week?",
      mentions: [
        { kind: "day", label: "Monday", date: "2026-11-23" },
        { kind: "symbol", label: "RELIANCE", symbol: "RELIANCE" },
        { kind: "trade", label: "TCS 10:30", executionId: trade.executionId },
        { kind: "rule", label: "max 3 trades", habitId: p.habit.id },
        { kind: "week", label: "this week", date: "2026-11-25" },
      ],
    });
    await t.finishAllScheduledFunctions(() => {});

    const prompt = model.doStreamCalls[0].prompt;
    const i = prompt.findIndex((m) => m.role === "system" && textOf(m).startsWith("[Mentions]"));
    expect(i).toBeGreaterThan(0);
    expect(prompt[i + 1].role).toBe("user");
    expect(textOf(prompt[i])).toBe(
      "[Mentions] In the next message the trader refers to: @Monday = the day 2026-11-23 (Mon); @RELIANCE = the instrument RELIANCE; " +
        `@TCS 10:30 = the trade Buy 5 TCS @ ₹4001 on 24 Nov 10:30 IST (execution id ${trade.executionId}); ` +
        "@max 3 trades = the daily trade limit of 3 (proposed, from 2026-11-25); @this week = the week 2026-11-23 to 2026-11-29.",
    );
    // The UI can hide it like the other system notes.
    const msgs = (await asA.query(api.chat.listMessages, { threadId, ...list })).page;
    expect(msgs.filter((m) => m.role === "system").map((m) => m.text?.slice(0, 10))).toEqual(["[Mentions]"]);

    // B can't mention A's trade or rule; nothing is saved for B.
    expect(await codeOf(asB.mutation(api.chat.sendMessage, { prompt: "@x", mentions: [{ kind: "trade", label: "x", executionId: trade.executionId }] }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.chat.sendMessage, { prompt: "@x", mentions: [{ kind: "rule", label: "x", habitId: p.habit.id }] }))).toBe("not_found");
    expect((await asB.query(api.sessions.list, {})).every((s: { lastActivityAt?: number | null }) => !s.lastActivityAt)).toBe(true);

    expect(await codeOf(asA.mutation(api.chat.sendMessage, { prompt: "@", mentions: [{ kind: "day", label: " ", date: "2026-11-23" }] }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.chat.sendMessage, { prompt: "@x", mentions: [{ kind: "day", label: "x", date: "Monday" }] }))).toBe("bad_request");
    const many = Array.from({ length: 11 }, () => ({ kind: "symbol" as const, label: "TCS", symbol: "TCS" }));
    expect(await codeOf(asA.mutation(api.chat.sendMessage, { prompt: "@TCS", mentions: many }))).toBe("bad_request");
  });
});

describe("/import in a session", () => {
  test("the import's result is saved in the session as an [Import] note; not into another trader's session", async () => {
    const { t, asA, asB } = await setup();
    const session = await asA.mutation(api.sessions.create, { title: "Monday" });
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv, fileName: "equity.csv", threadId: session.threadId });
    expect(r.status).toBe("completed");

    const msgs = (await asA.query(api.chat.listMessages, { threadId: session.threadId, ...list })).page;
    const notes = msgs.filter((m) => m.role === "system").map((m) => m.text ?? "");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^\[Import\] The trader imported a tradebook equity\.csv: 6 fills \(6 new\) for 23 Nov to 24 Nov; 1 row skipped as invalid \(import id .+\)\.$/);

    // The agent sees it on the next turn.
    const model = script([{ text: "Six fills came in." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "what came in?", threadId: session.threadId });
    await t.finishAllScheduledFunctions(() => {});
    expect(model.doStreamCalls[0].prompt.some((m) => m.role === "system" && textOf(m).startsWith("[Import]"))).toBe(true);

    // A failed import says so.
    const s2 = await asA.mutation(api.sessions.create, { title: "Bad file" });
    await asA.action(api.imports.importZerodhaCsv, { csv: "hello,world\n1,2", fileName: "x.csv", threadId: s2.threadId });
    const bad = (await asA.query(api.chat.listMessages, { threadId: s2.threadId, ...list })).page.filter((m) => m.role === "system");
    expect(bad[0].text).toMatch(/^\[Import\] The tradebook x\.csv could not be imported: /);

    // B can't post an import into A's session, and nothing is imported for B.
    expect(await codeOf(asB.action(api.imports.importZerodhaCsv, { csv: equityCsv, threadId: session.threadId }))).toBe("not_found");
    expect(await asB.query(api.imports.listImports, {})).toEqual([]);
  });
});
