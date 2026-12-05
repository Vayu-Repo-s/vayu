/// <reference types="vite/client" />
// Sessions (backend.md §7.12): several agent threads per journal, the search_past_sessions tool, the legacy
// general thread, and isolation between traders and journals.
import { createThread, mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "./_generated/api";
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

describe("sessions", () => {
  test("today and week sessions are one per date / week; topics are free", async () => {
    const { asA } = await setup();
    const day = await asA.mutation(api.sessions.openDay, {});
    expect(day).toMatchObject({ created: true, session: { kind: "today", title: "Wed 25 Nov", date: "2026-11-25", unread: false } });
    const again = await asA.mutation(api.sessions.openDay, { date: "2026-11-25" });
    expect(again).toMatchObject({ created: false, session: { threadId: day.session.threadId } });
    const other = await asA.mutation(api.sessions.openDay, { date: "2026-11-24" });
    expect(other.session).toMatchObject({ title: "Tue 24 Nov", date: "2026-11-24" });
    expect(other.session.threadId).not.toBe(day.session.threadId);

    // Any date in the week opens the same review (Monday to Sunday).
    const week = await asA.mutation(api.sessions.openWeekReview, { date: "2026-11-24" });
    expect(week.session).toMatchObject({ kind: "week_review", title: "Week of 23 Nov", date: "2026-11-23" });
    expect((await asA.mutation(api.sessions.openWeekReview, { date: "2026-11-23" })).session.threadId).toBe(week.session.threadId);

    const t1 = await asA.mutation(api.sessions.create, { title: "  NIFTY   expiry " });
    const t2 = await asA.mutation(api.sessions.create, {});
    expect([t1.title, t2.title]).toEqual(["NIFTY expiry", "New session"]);
    expect(t1.kind).toBe("topic");

    const general = await asA.mutation(api.sessions.openGeneral, {});
    expect(general).toMatchObject({ kind: "general", title: "Journal" });
    expect((await asA.mutation(api.sessions.openGeneral, {})).threadId).toBe(general.threadId);

    const sessions = await asA.query(api.sessions.list, {});
    expect(sessions).toHaveLength(6);
    expect(new Set(sessions.map((s) => s.threadId)).size).toBe(6);
  });

  test("bad input: future dates, empty or long titles, archiving the general session", async () => {
    const { asA } = await setup();
    expect(await codeOf(asA.mutation(api.sessions.openDay, { date: "2026-11-26" }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.sessions.openDay, { date: "nonsense" }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.sessions.openWeekReview, { date: "2026-12-01" }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.sessions.create, { title: "   " }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.sessions.create, { title: "x".repeat(81) }))).toBe("bad_request");
    const general = await asA.mutation(api.sessions.openGeneral, {});
    expect(await codeOf(asA.mutation(api.sessions.setArchived, { threadId: general.threadId, archived: true }))).toBe("bad_request");
    expect(await codeOf(asA.query(api.sessions.get, { threadId: "not-a-thread" }))).toBe("not_found");
  });

  test("rename, archive and restore; list sorts by latest activity", async () => {
    const { t, asA } = await setup();
    const a = await asA.mutation(api.sessions.create, { title: "A" });
    vi.setSystemTime(new Date("2026-11-25T06:01:00Z"));
    const b = await asA.mutation(api.sessions.create, { title: "B" });
    expect((await asA.query(api.sessions.list, {})).map((s) => s.title)).toEqual(["B", "A"]);

    // A message moves a session to the top.
    script([{ text: "Noted." }]);
    vi.setSystemTime(new Date("2026-11-25T06:02:00Z"));
    await asA.mutation(api.chat.sendMessage, { prompt: "hello", threadId: a.threadId });
    await t.finishAllScheduledFunctions(() => {});
    expect((await asA.query(api.sessions.list, {})).map((s) => s.title)).toEqual(["A", "B"]);

    expect(await asA.mutation(api.sessions.rename, { threadId: b.threadId, title: "Bank Nifty" })).toMatchObject({ title: "Bank Nifty" });
    await asA.mutation(api.sessions.setArchived, { threadId: b.threadId, archived: true });
    expect((await asA.query(api.sessions.list, {})).map((s) => s.title)).toEqual(["A"]);
    expect((await asA.query(api.sessions.list, { archived: true })).map((s) => s.title)).toEqual(["Bank Nifty"]);
    // An archived session still opens and reads.
    expect(await asA.query(api.sessions.get, { threadId: b.threadId })).toMatchObject({ archived: true });
    expect((await asA.query(api.chat.listMessages, { threadId: b.threadId, ...list })).page).toEqual([]);

    // Sending in an archived session restores it.
    script([{ text: "Back." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "again", threadId: b.threadId });
    await t.finishAllScheduledFunctions(() => {});
    expect(await asA.query(api.sessions.get, { threadId: b.threadId })).toMatchObject({ archived: false });
  });

  test("messages go to the named session (default: general); unread until marked read", async () => {
    const { t, asA } = await setup();
    const day = (await asA.mutation(api.sessions.openDay, {})).session;
    const model = script([{ text: "Logged for today." }]);
    const sent = await asA.mutation(api.chat.sendMessage, { prompt: "bought 10 INFY at 1500", threadId: day.threadId });
    expect(sent.threadId).toBe(day.threadId);
    // The trader's own message doesn't make it unread; the reply does.
    expect(await asA.query(api.sessions.get, { threadId: day.threadId })).toMatchObject({ unread: false, replyRunning: true });
    vi.setSystemTime(new Date("2026-11-25T06:00:05Z")); // the reply lands later than the send
    await t.finishAllScheduledFunctions(() => {});
    expect(await asA.query(api.sessions.get, { threadId: day.threadId })).toMatchObject({ unread: true, replyRunning: false });
    await asA.mutation(api.sessions.markRead, { threadId: day.threadId });
    expect(await asA.query(api.sessions.get, { threadId: day.threadId })).toMatchObject({ unread: false });

    // The session intro reaches the model as a system message after the fixed system prompt (prompt caching:
    // instructions stay first and identical in every session).
    const prompt = model.doStreamCalls[0].prompt;
    const intro = prompt.findIndex((m) => m.role === "system" && textOf(m).startsWith("[Session]"));
    expect(intro).toBeGreaterThan(0);
    expect(textOf(prompt[intro])).toContain("Wed 25 Nov (2026-11-25, IST)");
    expect(prompt[0].role).toBe("system");
    expect(textOf(prompt[0])).not.toContain("Wed 25 Nov (2026-11-25, IST)");

    // The intro is a system message, so it's in the history but UIs hide it; the day session holds only its messages.
    const msgs = (await asA.query(api.chat.listMessages, { threadId: day.threadId, ...list })).page;
    expect(msgs.filter((m) => m.role !== "system").map((m) => m.text)).toEqual(["bought 10 INFY at 1500", "Logged for today."]);

    // Without threadId: the general session, which getThread still returns (old UI, MCP).
    script([{ text: "Hi." }]);
    const general = await asA.mutation(api.chat.sendMessage, { prompt: "hello" });
    await t.finishAllScheduledFunctions(() => {});
    expect(general.threadId).not.toBe(day.threadId);
    expect(await asA.query(api.chat.getThread, {})).toBe(general.threadId);
    expect(await asA.query(api.sessions.get, { threadId: general.threadId })).toMatchObject({ kind: "general" });

    // requestReview posts into the given session.
    const week = (await asA.mutation(api.sessions.openWeekReview, {})).session;
    script([{ text: "Here's your week." }]);
    expect((await asA.mutation(api.chat.requestReview, { kind: "week", date: "2026-11-25", threadId: week.threadId })).threadId).toBe(
      week.threadId,
    );
    await t.finishAllScheduledFunctions(() => {});
  });

  test("another trader, or another journal, can't see or use a session", async () => {
    const { t, asA, asB } = await setup();
    const day = (await asA.mutation(api.sessions.openDay, {})).session;
    const threadId = day.threadId;

    expect(await codeOf(asB.query(api.sessions.get, { threadId }))).toBe("not_found");
    expect(await asB.query(api.sessions.list, {})).toEqual([]);
    expect(await codeOf(asB.query(api.chat.listMessages, { threadId, ...list }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.chat.sendMessage, { prompt: "hi", threadId }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.sessions.rename, { threadId, title: "mine" }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.sessions.setArchived, { threadId, archived: true }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.sessions.markRead, { threadId }))).toBe("not_found");
    // B can't name A's journal either.
    const aJournal = await journalOf(asA);
    expect(await codeOf(asB.query(api.sessions.list, { journalId: aJournal }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.sessions.openDay, { journalId: aJournal }))).toBe("not_found");

    // A's second journal has its own sessions; a session from the first one is not_found there.
    const { journalId: second } = await asA.mutation(api.journals.create, { name: "Options" });
    expect(await codeOf(asA.query(api.sessions.get, { journalId: second, threadId }))).toBe("not_found");
    expect(await codeOf(asA.mutation(api.chat.sendMessage, { journalId: second, prompt: "hi", threadId }))).toBe("not_found");
    const secondDay = await asA.mutation(api.sessions.openDay, { journalId: second });
    expect(secondDay.created).toBe(true);
    expect(secondDay.session.threadId).not.toBe(threadId);
    expect((await asA.query(api.sessions.list, { journalId: second })).map((s) => s.threadId)).toEqual([secondDay.session.threadId]);

    // Nothing was written by the refused calls.
    const msgs = await t.run(async (ctx) => ctx.db.query("chatThreads").collect());
    expect(msgs).toHaveLength(2);
  });

  test("search_past_sessions finds other sessions' words, labelled, and never another journal's", async () => {
    const { t, asA, asB } = await setup();
    const day = (await asA.mutation(api.sessions.openDay, { date: "2026-11-24" })).session;
    script([{ text: "Noted the BANKNIFTY loss." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "took a revenge trade on BANKNIFTY after the stop hit", threadId: day.threadId });
    await t.finishAllScheduledFunctions(() => {});
    // B's journal says the same words; they must never show up for A.
    script([{ text: "ok" }]);
    await asB.mutation(api.chat.sendMessage, { prompt: "BANKNIFTY revenge trade again" });
    await t.finishAllScheduledFunctions(() => {});

    const topic = await asA.mutation(api.sessions.create, { title: "Patterns" });
    const model = script([{ tool: "search_past_sessions", input: { text: "BANKNIFTY" } }, { text: "Yes, on 24 Nov." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "Did I trade BANKNIFTY badly before?", threadId: topic.threadId });
    await t.finishAllScheduledFunctions(() => {});
    const [result] = toolResults(model) as [{ results: { session: string; sessionKind: string; from: string; text: string; date: string }[] }];
    expect(result.results.length).toBeGreaterThan(0);
    for (const r of result.results) {
      expect(r).toMatchObject({ session: "Tue 24 Nov", sessionKind: "today", date: "2026-11-25" });
      expect(r.text).not.toMatch(/^\[Session\]/);
      expect(r.text).not.toContain("again"); // B's message
    }
    expect(result.results.map((r) => r.from).sort()).toEqual(["trader", "vayu"]);
    // The current session's own question isn't a hit.
    expect(result.results.some((r) => r.text.includes("badly before"))).toBe(false);

    // Nothing matches → an empty list with a note.
    const none = script([{ tool: "search_past_sessions", input: { text: "CRUDEOIL" } }, { text: "No." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "and crude?", threadId: topic.threadId });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(none)[0]).toMatchObject({ results: [], note: "Nothing in other sessions matches." });
  });

  test("a thread from before sessions is the general session; backfillSessions fills it in once", async () => {
    const { t, asA } = await setup();
    const journalId = await journalOf(asA);
    const legacyThread = await t.run(async (ctx) => {
      const threadId = await createThread(ctx, components.agent, { userId: journalId, title: "Journal" });
      await ctx.db.insert("chatThreads", { journalId, threadId });
      return threadId;
    });
    // Read before migrating: listed as the general session.
    const listed = await asA.query(api.sessions.list, {});
    expect(listed).toMatchObject([{ threadId: legacyThread, kind: "general", title: "Journal", archived: false }]);
    expect(await asA.query(api.chat.getThread, {})).toBe(legacyThread);
    // A topic sorts with it by activity.
    vi.setSystemTime(new Date("2026-11-25T07:00:00Z"));
    await asA.mutation(api.sessions.create, { title: "Later" });
    expect((await asA.query(api.sessions.list, {})).map((s) => s.title)).toEqual(["Later", "Journal"]);

    // Sending without threadId uses the old thread, not a new one.
    script([{ text: "Hi." }]);
    expect((await asA.mutation(api.chat.sendMessage, { prompt: "hello" })).threadId).toBe(legacyThread);
    await t.finishAllScheduledFunctions(() => {});

    // The send upgraded that row; the migration patches any others and is safe to rerun.
    const other = await t.run(async (ctx) => {
      const j2 = await ctx.db.insert("journals", { ownerId: "x|y", name: "Old", nameKey: "old", status: "active", createdAt: 1 });
      const threadId = await createThread(ctx, components.agent, { userId: j2, title: "Journal" });
      return await ctx.db.insert("chatThreads", { journalId: j2 as Id<"journals">, threadId });
    });
    expect(await t.mutation(internal.migrations.backfillSessions, {})).toEqual({ patched: 1 });
    expect(await t.mutation(internal.migrations.backfillSessions, {})).toEqual({ patched: 0 });
    expect(await t.run(async (ctx) => ctx.db.get("chatThreads", other))).toMatchObject({ kind: "general", key: "general", archived: false });
  });

  test("deleting a journal removes all of its sessions", async () => {
    const { t, asA } = await setup();
    await journalOf(asA); // the default journal, so Scratch isn't the only open one
    const { journalId } = await asA.mutation(api.journals.create, { name: "Scratch" });
    await asA.mutation(api.sessions.openGeneral, { journalId });
    for (let i = 0; i < 12; i++) await asA.mutation(api.sessions.create, { journalId, title: `S${i}` });
    const keep = await asA.mutation(api.sessions.openDay, {});
    await asA.mutation(api.journals.remove, { journalId, confirmName: "Scratch" });
    await t.finishAllScheduledFunctions(() => {});
    const rows = await t.run(async (ctx) => ctx.db.query("chatThreads").collect());
    expect(rows.map((r) => r.threadId)).toEqual([keep.session.threadId]);
  });
});
