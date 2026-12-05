/// <reference types="vite/client" />
// Ask before saving (backend.md §7.18). In "ask" mode (the default) the agent's journal writes go on one approval
// card per reply; nothing is written until the trader approves it on the card or with a later typed yes.
// "auto" mode saves directly. Approving writes every item in one transaction, or nothing.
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
import { inJournal } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const rawA = t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" });
  const rawB = t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" });
  await withAiAccess(t);
  // raw*: for user-wide calls (onboarding) that take no journalId.
  return { t, asA: inJournal(rawA), asB: inJournal(rawB), rawA, rawB };
}
type S = Awaited<ReturnType<typeof setup>>;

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

/** Send a message (in the given thread, or the journal's main one) and run the scripted reply. */
async function turn(s: S, prompt: string, steps: Step[], threadId?: string) {
  const model = script(steps);
  const r = await s.asA.mutation(api.chat.sendMessage, threadId ? { prompt, threadId } : { prompt });
  await s.t.finishAllScheduledFunctions(() => {});
  return { model, threadId: r.threadId as string, results: toolResults(model) };
}

const BUY = { executions: [{ symbol: "SBIN", side: "buy", quantity: 100, price: 812.4, date: "2026-11-25", time: "09:40" }], note: { text: "Gap fill" } };
const STAYED_OUT = { reason: "No setup; market was choppy", date: "2026-11-24" };

const executionsOn = async (s: S, date: string) => (await s.asA.query(api.journal.getDay, { date })).executions;
const proposal = (s: S, id: unknown) => s.t.run(async (ctx) => ctx.db.get("proposals", id as Id<"proposals">));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wednesday 25 Nov 2026, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("ask before saving (default)", () => {
  test("the agent's writes in one reply go on one card and nothing is written", async () => {
    const s = await setup();
    const { results } = await turn(s, "Bought 100 SBIN at 812.40 at 9:40, gap fill. Didn't trade yesterday, too choppy.", [
      { tool: "log_trade", input: BUY },
      { tool: "record_stayed_out", input: STAYED_OUT },
      { text: "The card saves your SBIN buy and yesterday's stay-out. Approve it on the card, or reply yes." },
    ]);
    expect(results[0]).toMatchObject({ status: "pending_approval", itemNumber: 1, title: "Trade" });
    expect(results[1]).toMatchObject({ status: "pending_approval", itemNumber: 2, title: "Stayed out", proposalId: results[0].proposalId });
    expect(results[0].lines).toContain("Bought 100 SBIN @ ₹812.4 on 25 Nov at 09:40");

    // Nothing written: the dry run rolled back.
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(0);
    expect(await s.asA.query(api.journal.getDay, { date: "2026-11-24" })).toMatchObject({ stayedOut: false, notes: [] });

    const card = await proposal(s, results[0].proposalId);
    expect(card).toMatchObject({ kind: "save", status: "pending", title: "Save to your journal" });
    expect(card!.summary).toBe("Saves 1 trade entry and 1 stayed-out day. Nothing is written until you approve.");
    expect(card!.details).toMatchObject({ kind: "save", items: [{ action: { kind: "log_trade" }, text: "Gap fill" }, { action: { kind: "record_stayed_out" } }] });

    // The tool rows for staged writes are hidden behind the card.
    const row = toolRow({ type: "tool-log_trade", state: "output-available", input: BUY, output: results[0] });
    expect(row).toMatchObject({ hidden: true, label: "Added to the approval card", evidence: { proposalId: results[0].proposalId } });
  });

  test("approving on the card saves the kept items with the trader's edits, in one go", async () => {
    const s = await setup();
    const { results, threadId } = await turn(s, "Bought 100 SBIN at 812.40 at 9:40, gap fill. Didn't trade yesterday.", [
      { tool: "log_trade", input: BUY },
      { tool: "record_stayed_out", input: STAYED_OUT },
      { text: "Approve it on the card, or reply yes." },
    ]);
    const proposalId = results[0].proposalId as Id<"proposals">;
    const r = await s.asA.mutation(api.proposals.approve, {
      proposalId,
      edits: { items: [{ index: 0, text: "Gap fill, entered late" }, { index: 1, skip: true }] },
    });
    expect(r.status).toBe("approved");

    const execs = await executionsOn(s, "2026-11-25");
    expect(execs).toEqual([expect.objectContaining({ symbol: "SBIN", quantity: 100, price: 812.4, source: "chat" })]);
    expect((await s.asA.query(api.journal.getDay, { date: "2026-11-25" })).notes[0]).toMatchObject({ text: "Gap fill, entered late" });
    expect(await s.asA.query(api.journal.getDay, { date: "2026-11-24" })).toMatchObject({ stayedOut: false });

    const card = (await proposal(s, proposalId))!;
    expect(card).toMatchObject({ status: "approved", decidedVia: "card", outcome: "Saved 1 of 2 to your journal (1 trade entry)." });
    expect(card.details.kind === "save" && card.details.items.map((i) => [i.saved ?? false, i.skipped ?? false])).toEqual([
      [true, false],
      [false, true],
    ]);

    // The agent hears about the decision and the edits on its next turn.
    const { model } = await turn(s, "thanks", [{ text: "Done." }], threadId);
    const notes = model.doStreamCalls[0].prompt.filter((m) => m.role === "system" && textOf(m).startsWith("[Card]")).map(textOf);
    expect(notes.join("\n")).toMatch(/save card \(reworded item 1 from "Gap fill" to "Gap fill, entered late"; left out item 2 \(stayed out\)\)/);

    // Deciding twice changes nothing.
    expect((await s.asA.mutation(api.proposals.approve, { proposalId })).status).toBe("already_decided");
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(1);
  });

  test("a typed yes only counts in a later message", async () => {
    const s = await setup();
    const first = await turn(s, "Bought 100 SBIN at 812.40 at 9:40", [{ tool: "log_trade", input: BUY }, { text: "Approve it on the card, or reply yes." }]);
    const proposalId = first.results[0].proposalId as string;
    const journalId = (await proposal(s, proposalId))!.journalId;

    // Confirming before the trader has replied (what the agent would do in the same reply) is refused.
    const early = await s.t.mutation(internal.journalTools.confirmSave, { journalId, threadId: first.threadId, proposalId });
    expect(early).toMatchObject({ status: "needs_confirmation" });
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(0);

    const yes = await turn(s, "yes", [{ tool: "confirm_save", input: { proposalId } }, { text: "Saved." }], first.threadId);
    expect(yes.results[0]).toMatchObject({ status: "saved", outcome: "Saved 1 trade entry to your journal." });
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(1);
    expect((await proposal(s, proposalId))!).toMatchObject({ status: "approved", decidedVia: "chat" });
  });

  test("a write that needs more facts goes back to the agent, not on a card", async () => {
    const s = await setup();
    const { results } = await turn(s, "Bought 100 SBIN this morning", [
      { tool: "log_trade", input: { executions: [{ symbol: "SBIN", side: "buy", quantity: 100 }] } },
      { text: "At what price?" },
    ]);
    expect(results[0]).toMatchObject({ status: "needs_info", problems: [{ missing: ["price"] }] });
    expect(await s.t.run(async (ctx) => ctx.db.query("proposals").collect())).toHaveLength(0);
  });

  test("if any item can no longer be saved, nothing is saved and the card stays open", async () => {
    const s = await setup();
    await s.asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "INFY", side: "buy", quantity: 50, price: 1500, date: "2026-11-23", time: "10:15" }],
    });
    const infy = (await executionsOn(s, "2026-11-23"))[0];
    const { results } = await turn(s, "Bought 100 SBIN at 812.40 at 9:40. And the INFY on Monday was 40 shares.", [
      { tool: "log_trade", input: BUY },
      { tool: "correct_execution", input: { executionId: infy.id, changes: { quantity: 40 }, reason: "trader said 40" } },
      { text: "Approve it on the card, or reply yes." },
    ]);
    expect(results[1]).toMatchObject({ status: "pending_approval", itemNumber: 2, title: "Correction" });
    expect(results[1].lines).toContain("Quantity: 50 → 40");
    expect((await executionsOn(s, "2026-11-23"))[0].quantity).toBe(50);

    // The trader deletes the INFY fill before approving.
    await s.asA.mutation(api.journal.deleteExecution, { executionId: infy.id });
    const proposalId = results[0].proposalId as Id<"proposals">;
    expect(await codeOf(s.asA.mutation(api.proposals.approve, { proposalId }))).toBe("bad_request");
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(0);
    expect((await proposal(s, proposalId))!.status).toBe("pending");
  });

  test("declining saves nothing", async () => {
    const s = await setup();
    const { results } = await turn(s, "Bought 100 SBIN at 812.40 at 9:40", [{ tool: "log_trade", input: BUY }, { text: "Approve it on the card, or reply yes." }]);
    const proposalId = results[0].proposalId as Id<"proposals">;
    await s.asA.mutation(api.proposals.decline, { proposalId });
    expect((await proposal(s, proposalId))!).toMatchObject({ status: "declined", outcome: "Nothing was saved." });
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(0);
  });

  test("another trader can't see, approve or decline the card", async () => {
    const s = await setup();
    const { results } = await turn(s, "Bought 100 SBIN at 812.40 at 9:40", [{ tool: "log_trade", input: BUY }, { text: "Approve it on the card, or reply yes." }]);
    const proposalId = results[0].proposalId as Id<"proposals">;
    const journalA = (await proposal(s, proposalId))!.journalId;
    expect(await codeOf(s.asB.mutation(api.proposals.approve, { proposalId }))).toBe("not_found");
    expect(await codeOf(s.asB.mutation(api.proposals.decline, { proposalId }))).toBe("not_found");
    expect(await codeOf(s.asB.mutation(api.proposals.approve, { journalId: journalA, proposalId }))).toBe("not_found");
    expect((await proposal(s, proposalId))!.status).toBe("pending");
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(0);
  });
});

describe("save automatically", () => {
  test("the trader's setting switches the agent to direct writes", async () => {
    const s = await setup();
    expect((await s.rawA.query(api.onboarding.get, {})).profile).toMatchObject({ saveMode: "ask" });
    await s.rawA.mutation(api.onboarding.updateProfile, { saveMode: "auto" });
    expect((await s.rawA.query(api.onboarding.get, {})).profile).toMatchObject({ saveMode: "auto" });

    const { results } = await turn(s, "Bought 100 SBIN at 812.40 at 9:40", [{ tool: "log_trade", input: BUY }, { text: "Saved." }]);
    expect(results[0]).toMatchObject({ status: "saved" });
    expect(await executionsOn(s, "2026-11-25")).toHaveLength(1);
    expect(await s.t.run(async (ctx) => ctx.db.query("proposals").collect())).toHaveLength(0);

    // Another trader's setting is their own.
    expect((await s.rawB.query(api.onboarding.get, {})).profile).toMatchObject({ saveMode: "ask" });
  });
});
