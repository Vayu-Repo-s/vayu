/// <reference types="vite/client" />
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { setLanguageModelForTesting } from "./journalAgent";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { withAutoSave } from "../test/saves";
import { inJournal } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");

/**
 * autoSave: "Save automatically" mode, so the agent's writes land directly (§7.18). The reply-queue tests leave it
 * off: the extra profile row shifts convex-test's ids so the agent component's scheduled job collides with itself
 * ("A mutation cannot cancel itself"), a test-harness artifact unrelated to the queue.
 */
async function setup({ autoSave = true } = {}) {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  if (autoSave) await withAutoSave(t);
  return { t, asA, asB };
}

type PromptMessage = { role: string; content: { type: string; output?: { value: unknown } }[] | string };
type Step = { tool: string; input: unknown } | { text: string };
/** A scripted model: each step is one model call (tool call or final text). */
function script(steps: Step[]) {
  const model = mockModel({
    contentSteps: steps.map((s, i) =>
      "tool" in s
        ? [{ type: "tool-call" as const, toolCallId: `call-${i}`, toolName: s.tool, input: JSON.stringify(s.input) }]
        : [{ type: "text" as const, text: s.text }],
    ),
  });
  setLanguageModelForTesting(model);
  // mockModel returns a MockLanguageModel, which records each call's prompt.
  return model as typeof model & { doStreamCalls: { prompt: PromptMessage[] }[] };
}

async function send(t: Awaited<ReturnType<typeof setup>>["t"], as: Awaited<ReturnType<typeof setup>>["asA"], prompt: string) {
  const r = await as.mutation(api.chat.sendMessage, { prompt });
  await t.finishAllScheduledFunctions(() => {});
  return r;
}

function toolResults(model: ReturnType<typeof script>) {
  // The prompt of each later call carries the tool results of earlier steps.
  // Only this turn: tool messages after the latest user message.
  const prompt = model.doStreamCalls.at(-1)!.prompt;
  const lastUser = prompt.map((m) => m.role).lastIndexOf("user");
  return prompt
    .slice(lastUser + 1)
    .filter((m) => m.role === "tool")
    .flatMap((m) => (typeof m.content === "string" ? [] : m.content))
    .map((p) => p.output?.value ?? null);
}

const page = { numItems: 50, cursor: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("conversational capture", () => {
  test("asks only for the missing fact, then saves, then applies a correction", async () => {
    const { t, asA } = await setup();

    // 1. Trader leaves out the price: tool reports it missing, nothing saved.
    let model = script([
      { tool: "log_trade", input: { executions: [{ symbol: "SBIN", side: "buy", quantity: 100 }], note: { text: "Gap fill" } } },
      { text: "At what price did you buy the 100 SBIN?" },
    ]);
    const { threadId } = await send(t, asA, "Bought 100 SBIN this morning, gap fill setup");
    expect(toolResults(model)[0]).toMatchObject({ status: "needs_info", problems: [{ missing: ["price"] }] });
    expect((await asA.query(api.journal.getDay, { date: "2026-11-25" })).executions).toHaveLength(0);

    // 2. Trader answers: saved with the note.
    model = script([
      {
        tool: "log_trade",
        input: { executions: [{ symbol: "SBIN", side: "buy", quantity: 100, price: 812.4, time: "09:40" }], note: { text: "Gap fill" } },
      },
      { text: "Saved: bought 100 SBIN @ ₹812.40 at 09:40 IST today. Note: Gap fill." },
    ]);
    await send(t, asA, "812.40, around 9:40");
    const saved = toolResults(model)[0] as { status: string; created: { id: string }[] };
    expect(saved.status).toBe("saved");
    let day = await asA.query(api.journal.getDay, { date: "2026-11-25" });
    expect(day.executions).toEqual([expect.objectContaining({ symbol: "SBIN", quantity: 100, price: 812.4, timeIst: "09:40:00", source: "chat" })]);
    expect(day.notes[0]).toMatchObject({ text: "Gap fill", executionIds: [day.executions[0].id] });

    // 3. Follow-up correction in chat.
    const execId = day.executions[0].id;
    model = script([
      { tool: "find_day", input: { date: "2026-11-25", symbol: "SBIN" } },
      { tool: "correct_execution", input: { executionId: execId, changes: { quantity: 50 }, reason: "trader said 50" } },
      { text: "Updated: 50 SBIN, not 100." },
    ]);
    await send(t, asA, "Actually it was only 50 shares");
    day = await asA.query(api.journal.getDay, { date: "2026-11-25" });
    expect(day.executions).toEqual([expect.objectContaining({ id: execId, quantity: 50, correctedFields: ["quantity"] })]);

    // The conversation is readable through the reactive message list.
    const msgs = await asA.query(api.chat.listMessages, { threadId, paginationOpts: page, streamArgs: { kind: "list", startOrder: 0 } });
    const texts = msgs.page.map((m) => m.text).join("\n");
    expect(texts).toContain("Bought 100 SBIN this morning");
    expect(texts).toContain("Updated: 50 SBIN");
  });

  test("records a decision to stay out", async () => {
    const { t, asA } = await setup();
    script([
      { tool: "record_stayed_out", input: { reason: "No setup; market was choppy", date: "2026-11-24" } },
      { text: "Noted that you stayed out yesterday." },
    ]);
    await send(t, asA, "Didn't trade yesterday, no setup, too choppy");
    const day = await asA.query(api.journal.getDay, { date: "2026-11-24" });
    expect(day).toMatchObject({ stayedOut: true, notes: [{ kind: "stayed_out", source: "chat" }] });
  });

  test("chat entry matching an imported fill attaches the note instead of duplicating", async () => {
    const { t, asA } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const model = script([
      {
        tool: "log_trade",
        input: { executions: [{ symbol: "RELIANCE", side: "buy", quantity: 10, price: 2950.5, date: "2026-11-23" }], note: { text: "ORB" } },
      },
      { text: "Linked your note to the imported RELIANCE buy." },
    ]);
    await send(t, asA, "On Monday I bought 10 RELIANCE at 2950.5 on the opening range breakout");
    expect(toolResults(model)[0]).toMatchObject({ status: "saved", created: [], matchedExisting: [{ broker: { tradeId: "1001" } }] });
    expect((await asA.query(api.journal.getDay, { date: "2026-11-23" })).executions).toHaveLength(4);
  });

  test("tools act only on the thread owner's journal", async () => {
    const { t, asA, asB } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const aExec = (await asA.query(api.journal.getDay, { date: "2026-11-23" })).executions[0];

    const model = script([
      { tool: "correct_execution", input: { executionId: aExec.id, changes: { quantity: 1 } } },
      { text: "I couldn't find that trade." },
    ]);
    const { threadId: bThread } = await send(t, asB, `change ${aExec.id} to 1 share`);
    expect(toolResults(model)[0]).toEqual({ error: "Execution not found." });
    expect((await asA.query(api.journal.getDay, { date: "2026-11-23" })).executions[0].quantity).toBe(aExec.quantity);

    await expect(
      asA.query(api.chat.listMessages, { threadId: bThread, paginationOpts: page, streamArgs: { kind: "list", startOrder: 0 } }),
    ).rejects.toThrow(/Session not found/);
  });

  test("without an API key the trader gets a clear in-thread message", async () => {
    const { t, asA } = await setup();
    const { threadId } = await send(t, asA, "hello");
    const msgs = await asA.query(api.chat.listMessages, { threadId, paginationOpts: page, streamArgs: { kind: "list", startOrder: 0 } });
    expect(msgs.page.map((m) => m.text).join("\n")).toContain("OPENAI_API_KEY is not set");
  });
});

function promptText(msgs: PromptMessage[]) {
  return msgs
    .map((m) => `${m.role}: ${typeof m.content === "string" ? m.content : m.content.map((c) => ("text" in c ? (c as { text: string }).text : "")).join(" ")}`)
    .join("\n");
}

describe("reply queue (one reply per thread at a time)", () => {
  test("messages sent during a reply wait, then get one batched reply that sees the earlier answer", async () => {
    const { t, asA } = await setup({ autoSave: false });
    const model = script([{ text: "Reply one." }, { text: "Reply two." }]);

    const m1 = await asA.mutation(api.chat.sendMessage, { prompt: "first message" });
    const m2 = await asA.mutation(api.chat.sendMessage, { prompt: "second message" });
    const m3 = await asA.mutation(api.chat.sendMessage, { prompt: "third message" });
    expect([m1.queued, m2.queued, m3.queued]).toEqual([false, true, true]);

    await t.finishAllScheduledFunctions(() => {});

    // Two model calls, not three: the 2nd and 3rd messages are answered together.
    expect(model.doStreamCalls).toHaveLength(2);
    const first = promptText(model.doStreamCalls[0].prompt);
    expect(first).toContain("first message");
    expect(first).not.toContain("second message");
    const second = promptText(model.doStreamCalls[1].prompt);
    expect(second).toMatch(/first message[\s\S]*Reply one\.[\s\S]*second message[\s\S]*third message/);

    // The queue goes idle, so the next message starts right away.
    const thread = await t.run(async (ctx) => ctx.db.query("chatThreads").first());
    expect(thread).toMatchObject({ replyRunning: false });
    expect((await asA.mutation(api.chat.sendMessage, { prompt: "later" })).queued).toBe(false);
  });

  test("a failed reply still releases the queue", async () => {
    const { t, asA } = await setup({ autoSave: false });
    setLanguageModelForTesting(mockModel({ fail: true }));
    await asA.mutation(api.chat.sendMessage, { prompt: "this will fail" });
    await t.finishAllScheduledFunctions(() => {});
    const thread = await t.run(async (ctx) => ctx.db.query("chatThreads").first());
    expect(thread).toMatchObject({ replyRunning: false });
  });

  test("a reply stuck longer than the stale limit no longer blocks new messages", async () => {
    const { t, asA } = await setup({ autoSave: false });
    const threadId = (await asA.mutation(api.chat.sendMessage, { prompt: "x" })).threadId;
    await t.finishAllScheduledFunctions(() => {});
    // Simulate a crashed run: still marked running, started 11 minutes ago.
    await t.run(async (ctx) => {
      const th = (await ctx.db.query("chatThreads").first())!;
      await ctx.db.patch("chatThreads", th._id, { replyRunning: true, replyStartedAt: Date.now() - 11 * 60_000 });
    });
    const r = await asA.mutation(api.chat.sendMessage, { prompt: "y" });
    expect(r).toMatchObject({ threadId, queued: false });
    // The stale run finishing late doesn't disturb the new run's state.
    const th = (await t.run(async (ctx) => ctx.db.query("chatThreads").first()))!;
    await t.mutation(internal.chat.finishReply, { threadId, runId: th.replyRunId! - 1 });
    expect((await t.run(async (ctx) => ctx.db.query("chatThreads").first()))!.replyRunning).toBe(true);
    await t.finishAllScheduledFunctions(() => {});
  });
});
