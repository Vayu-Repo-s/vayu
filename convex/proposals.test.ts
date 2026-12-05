/// <reference types="vite/client" />
// Proposals (backend.md §7.13): the agent's trade-limit decision becomes an approval card. Approve, edit and
// approve, or decline on the card; a typed yes or the app API settles the same card; another trader can't touch it.
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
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
    .map((p) => p.output?.value ?? null);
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

const list = { paginationOpts: { numItems: 50, cursor: null }, streamArgs: { kind: "list" as const, startOrder: 0 } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wed 25 Nov, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

type Proposed = { status: string; proposalId: Id<"proposals"> | null; habit: { id: Id<"habits"> } };

/** The agent proposes a limit in a topic session; returns the card's id and the session. */
async function agentProposes(t: Awaited<ReturnType<typeof setup>>["t"], asA: Awaited<ReturnType<typeof setup>>["asA"], input: object) {
  const session = await asA.mutation(api.sessions.create, { title: "Discipline" });
  const model = script([{ tool: "set_trade_limit", input }, { text: "I've set that up. Approve it on the card, or reply yes." }]);
  await asA.mutation(api.chat.sendMessage, { prompt: "I want to cap my trades", threadId: session.threadId });
  await t.finishAllScheduledFunctions(() => {});
  const r = toolResults(model)[0] as Proposed;
  expect(r.status).toBe("proposed");
  expect(r.proposalId).not.toBeNull();
  return { proposalId: r.proposalId!, habitId: r.habit.id, threadId: session.threadId };
}

describe("proposals", () => {
  test("the agent's set_trade_limit makes a pending card in its session; approving it on the card starts the limit", async () => {
    const { t, asA } = await setup();
    const { proposalId, habitId, threadId } = await agentProposes(t, asA, { limit: 2, startDate: "2026-11-25" });

    const card = await asA.query(api.proposals.get, { proposalId });
    expect(card).toMatchObject({
      id: proposalId,
      kind: "trade_limit",
      status: "pending",
      title: "Start a daily trade limit of 2",
      details: { kind: "trade_limit", habitId, limit: 2, startDate: "2026-11-25" },
      threadId,
      actor: { type: "agent", name: "vayu-journal" },
      decidedAt: null,
      decidedVia: null,
      outcome: null,
      editedFrom: null,
    });
    expect(card.summary).toContain("Tracks 2 trades a day from 25 Nov.");
    expect((await asA.query(api.proposals.list, {})).map((p) => p.id)).toEqual([proposalId]);
    expect((await asA.query(api.proposals.list, { threadId })).map((p) => p.id)).toEqual([proposalId]);

    const r = await asA.mutation(api.proposals.approve, { proposalId });
    expect(r).toMatchObject({ status: "approved", proposal: { status: "approved", decidedVia: "card", outcome: "Tracking 2 trades a day from 25 Nov." }, habit: { limit: 2, status: "active" } });
    expect((await asA.query(api.habits.getTradeLimit, {})).active).toMatchObject({ id: habitId, limit: 2 });
    // Pending list empties; the session still shows the decided card.
    expect(await asA.query(api.proposals.list, {})).toEqual([]);
    expect((await asA.query(api.proposals.list, { threadId }))[0]).toMatchObject({ status: "approved" });

    // A double click is safe.
    expect(await asA.mutation(api.proposals.approve, { proposalId })).toMatchObject({ status: "already_decided", habit: null, proposal: { status: "approved" } });
    expect(await asA.mutation(api.proposals.decline, { proposalId })).toMatchObject({ status: "already_decided", proposal: { status: "approved" } });

    // The agent learns about the card decision through a [Card] system note in the session.
    const msgs = (await asA.query(api.chat.listMessages, { threadId, ...list })).page;
    const notes = msgs.filter((m) => m.role === "system" && (m.text ?? "").startsWith("[Card]"));
    expect(notes.map((m) => m.text)).toEqual(['[Card] The trader approved "Start a daily trade limit of 2" on the card. Tracking 2 trades a day from 25 Nov.']);

    // ...and sees it on the next turn.
    vi.setSystemTime(new Date("2026-11-25T06:10:00Z"));
    const next = script([{ text: "You're set." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "done?", threadId });
    await t.finishAllScheduledFunctions(() => {});
    expect(next.doStreamCalls[0].prompt.some((m) => m.role === "system" && textOf(m).startsWith("[Card] The trader approved"))).toBe(true);
  });

  test("a typed yes approves the same card via chat; the app API settles it via app", async () => {
    const { t, asA } = await setup();
    const { proposalId, habitId, threadId } = await agentProposes(t, asA, { limit: 3, startDate: "2026-11-25" });
    vi.setSystemTime(new Date("2026-11-25T06:05:00Z"));
    const model = script([{ tool: "confirm_trade_limit", input: { habitId } }, { text: "Tracking from today." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "yes", threadId });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toMatchObject({ status: "activated" });
    expect(await asA.query(api.proposals.get, { proposalId })).toMatchObject({ status: "approved", decidedVia: "chat" });
    // No [Card] note for a typed yes: the conversation already says it.
    const msgs = (await asA.query(api.chat.listMessages, { threadId, ...list })).page;
    expect(msgs.some((m) => (m.text ?? "").startsWith("[Card]"))).toBe(false);

    // A change proposed by the agent, then confirmed through the public habits API (e.g. a settings button).
    const change = await agentProposes(t, asA, { limit: 5, startDate: "2026-11-26" });
    expect(await asA.query(api.proposals.get, { proposalId: change.proposalId })).toMatchObject({
      title: "Change the daily trade limit to 5",
      details: { limit: 5, startDate: "2026-11-26", replacesLimit: 3 },
    });
    await asA.mutation(api.habits.confirmTradeLimit, { habitId: change.habitId });
    expect(await asA.query(api.proposals.get, { proposalId: change.proposalId })).toMatchObject({ status: "approved", decidedVia: "app" });
  });

  test("edit and approve keeps the same card with editedFrom; a bad edit is refused and the card stays pending", async () => {
    const { t, asA } = await setup();
    const { proposalId, habitId } = await agentProposes(t, asA, { limit: 3, startDate: "2026-11-25" });

    expect(await codeOf(asA.mutation(api.proposals.approve, { proposalId, edits: { limit: 25 } }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.proposals.approve, { proposalId, edits: { startDate: "2027-01-30" } }))).toBe("bad_request");
    expect(await asA.query(api.proposals.get, { proposalId })).toMatchObject({ status: "pending", details: { habitId, limit: 3 } });

    const r = await asA.mutation(api.proposals.approve, { proposalId, edits: { limit: 2, startDate: "2026-11-26" } });
    expect(r).toMatchObject({
      status: "approved",
      proposal: {
        id: proposalId,
        status: "approved",
        decidedVia: "card",
        title: "Start a daily trade limit of 2",
        details: { limit: 2, startDate: "2026-11-26" },
        editedFrom: { limit: 3, startDate: "2026-11-25" },
        outcome: "Tracking 2 trades a day from 26 Nov.",
      },
      habit: { limit: 2, startDate: "2026-11-26", status: "active" },
    });
    expect((await asA.query(api.habits.getTradeLimit, {})).active).toMatchObject({ limit: 2 });
    // Exactly one card exists: editing didn't leave a superseded twin.
    expect(await t.run(async (ctx) => (await ctx.db.query("proposals").collect()).length)).toBe(1);
    const note = await t.run(async (ctx) => ctx.db.get("proposals", proposalId));
    expect(note?.details.kind === "trade_limit" && note.details.habitId).not.toBe(habitId);
  });

  test("decline changes nothing; a newer proposal supersedes an older card", async () => {
    const { t, asA } = await setup();
    const first = await agentProposes(t, asA, { limit: 3, startDate: "2026-11-25" });
    const second = await agentProposes(t, asA, { limit: 4, startDate: "2026-11-25" });
    expect(await asA.query(api.proposals.get, { proposalId: first.proposalId })).toMatchObject({
      status: "superseded",
      decidedVia: null,
      outcome: "Replaced by a newer proposal.",
    });
    expect(await asA.mutation(api.proposals.approve, { proposalId: first.proposalId })).toMatchObject({ status: "already_decided" });
    expect((await asA.query(api.proposals.list, {})).map((p) => p.id)).toEqual([second.proposalId]);

    const r = await asA.mutation(api.proposals.decline, { proposalId: second.proposalId });
    expect(r).toMatchObject({ status: "declined", proposal: { status: "declined", decidedVia: "card", outcome: "Declined. Nothing changed." } });
    const limit = await asA.query(api.habits.getTradeLimit, {});
    expect(limit.active).toBeNull();
    expect(limit.proposal).toBeNull();
    const msgs = (await asA.query(api.chat.listMessages, { threadId: second.threadId, ...list })).page;
    expect(msgs.some((m) => m.text === '[Card] The trader declined "Start a daily trade limit of 4" on the card. Declined. Nothing changed.')).toBe(true);
  });

  test("another trader can't see or decide a card; deleting the journal removes its proposals", async () => {
    const { t, asA, asB } = await setup();
    await journalOf(asA);
    const { proposalId, threadId } = await agentProposes(t, asA, { limit: 3, startDate: "2026-11-25" });

    expect(await codeOf(asB.query(api.proposals.get, { proposalId }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.proposals.approve, { proposalId }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.proposals.decline, { proposalId }))).toBe("not_found");
    expect(await asB.query(api.proposals.list, {})).toEqual([]);
    expect(await codeOf(asB.query(api.proposals.list, { threadId }))).toBe("not_found");
    // A's journal id is refused for B.
    const aJournal = await journalOf(asA);
    expect(await codeOf(asB.query(api.proposals.get, { journalId: aJournal, proposalId }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.proposals.approve, { journalId: aJournal, proposalId }))).toBe("not_found");
    expect(await asA.query(api.proposals.get, { proposalId })).toMatchObject({ status: "pending" });

    // Proposals go with their journal.
    const { journalId } = await asA.mutation(api.journals.create, { name: "Scratch" });
    const session = await asA.mutation(api.sessions.create, { journalId, title: "Limits" });
    script([{ tool: "set_trade_limit", input: { limit: 2, startDate: "2026-11-25" } }, { text: "Approve it on the card, or reply yes." }]);
    await asA.mutation(api.chat.sendMessage, { journalId, prompt: "cap me at two", threadId: session.threadId });
    await t.finishAllScheduledFunctions(() => {});
    expect(await t.run(async (ctx) => (await ctx.db.query("proposals").collect()).length)).toBe(2);
    await asA.mutation(api.journals.remove, { journalId, confirmName: "Scratch" });
    await t.finishAllScheduledFunctions(() => {});
    const left = await t.run(async (ctx) => ctx.db.query("proposals").collect());
    expect(left.map((p) => p._id)).toEqual([proposalId]);
  });
});
