/// <reference types="vite/client" />
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";
import { setLanguageModelForTesting } from "./journalAgent";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { withAutoSave } from "../test/saves";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" });
  const asB = t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" });
  await withAiAccess(t);
  await withAutoSave(t);
  return { t, asA, asB };
}

/** The ConvexError code a call fails with. */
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

const page = { numItems: 100, cursor: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("journals", () => {
  test("ensureDefault creates 'My journal' once; list marks it default", async () => {
    const { asA } = await setup();
    expect(await asA.query(api.journals.list, {})).toEqual([]);
    const first = await asA.mutation(api.journals.ensureDefault, {});
    expect(first.created).toBe(true);
    expect(await asA.mutation(api.journals.ensureDefault, {})).toEqual({ journalId: first.journalId, created: false });
    const list = await asA.query(api.journals.list, {});
    expect(list).toEqual([
      { id: first.journalId, name: "My journal", status: "active", createdAt: expect.any(Number), archivedAt: null, isDefault: true },
    ]);
  });

  test("create validates names: trimmed, 1–40 characters, unique per trader ignoring case", async () => {
    const { asA, asB } = await setup();
    const { journalId } = await asA.mutation(api.journals.create, { name: "  Swing   trades " });
    expect((await asA.query(api.journals.get, { journalId })).name).toBe("Swing trades");
    expect(await codeOf(asA.mutation(api.journals.create, { name: "   " }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.journals.create, { name: "x".repeat(41) }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.journals.create, { name: "x".repeat(40) }))).toBeUndefined();
    expect(await codeOf(asA.mutation(api.journals.create, { name: "SWING TRADES" }))).toBe("conflict");
    // Another trader can use the same name.
    expect(await codeOf(asB.mutation(api.journals.create, { name: "Swing trades" }))).toBeUndefined();
  });

  test("up to 3 journals, archived ones included", async () => {
    const { asA } = await setup();
    const ids: Id<"journals">[] = [];
    for (let i = 1; i <= 3; i++) ids.push((await asA.mutation(api.journals.create, { name: `J${i}` })).journalId);
    expect(await codeOf(asA.mutation(api.journals.create, { name: "J4" }))).toBe("limit_reached");
    await asA.mutation(api.journals.archive, { journalId: ids[2] });
    expect(await codeOf(asA.mutation(api.journals.create, { name: "J4" }))).toBe("limit_reached");
    await asA.mutation(api.journals.remove, { journalId: ids[2], confirmName: "J3" });
    expect(await codeOf(asA.mutation(api.journals.create, { name: "J4" }))).toBeUndefined();
  });

  test("rename: conflict, no-op on the same name, other trader's journal is not_found", async () => {
    const { asA, asB } = await setup();
    const a1 = (await asA.mutation(api.journals.create, { name: "Intraday" })).journalId;
    await asA.mutation(api.journals.create, { name: "Options" });
    expect(await codeOf(asA.mutation(api.journals.rename, { journalId: a1, name: "options" }))).toBe("conflict");
    await asA.mutation(api.journals.rename, { journalId: a1, name: "Intraday" });
    await asA.mutation(api.journals.rename, { journalId: a1, name: "intraday" }); // case change of its own name is fine
    expect((await asA.query(api.journals.get, { journalId: a1 })).name).toBe("intraday");
    expect(await codeOf(asB.mutation(api.journals.rename, { journalId: a1, name: "Mine now" }))).toBe("not_found");
    expect(await codeOf(asB.query(api.journals.get, { journalId: a1 }))).toBe("not_found");
  });

  test("archive hides a journal but keeps it usable; the only active journal can't be archived", async () => {
    const { asA } = await setup();
    const a1 = (await asA.mutation(api.journals.ensureDefault, {})).journalId;
    expect(await codeOf(asA.mutation(api.journals.archive, { journalId: a1 }))).toBe("last_journal");
    const a2 = (await asA.mutation(api.journals.create, { name: "Old account" })).journalId;
    await asA.action(api.imports.importZerodhaCsv, { journalId: a2, csv: equityCsv });
    await asA.mutation(api.journals.archive, { journalId: a2 });
    expect((await asA.query(api.journals.list, {})).map((j) => j.name)).toEqual(["My journal"]);
    const all = await asA.query(api.journals.list, { includeArchived: true });
    expect(all.map((j) => [j.name, j.status, j.archivedAt !== null])).toEqual([
      ["My journal", "active", false],
      ["Old account", "archived", true],
    ]);
    expect((await asA.query(api.journal.getDay, { journalId: a2, date: "2026-11-23" })).executions).toHaveLength(4);
    // Now a1 is the only active one.
    expect(await codeOf(asA.mutation(api.journals.archive, { journalId: a1 }))).toBe("last_journal");
    await asA.mutation(api.journals.unarchive, { journalId: a2 });
    expect((await asA.query(api.journals.list, {})).map((j) => j.name)).toEqual(["My journal", "Old account"]);
  });

  test("journals are fully separate: executions, imports, trade limit, chat thread, dashboard", async () => {
    const { t, asA } = await setup();
    const a1 = (await asA.mutation(api.journals.ensureDefault, {})).journalId;
    const a2 = (await asA.mutation(api.journals.create, { name: "Second" })).journalId;
    await asA.action(api.imports.importZerodhaCsv, { journalId: a1, csv: equityCsv });
    const day = (journalId: Id<"journals">) => asA.query(api.journal.getDay, { journalId, date: "2026-11-23" });
    expect((await day(a1)).executions).toHaveLength(4);
    expect((await day(a2)).executions).toHaveLength(0);
    expect(await asA.query(api.imports.listImports, { journalId: a2 })).toEqual([]);
    const range = { fromDate: "2026-11-01", toDate: "2026-11-30", paginationOpts: page };
    expect((await asA.query(api.journal.listExecutions, { journalId: a2, ...range })).page).toEqual([]);
    expect((await asA.query(api.review.getCalendar, { journalId: a2, fromDate: "2026-11-01", toDate: "2026-11-30" })).days.some((d) => d.hasActivity)).toBe(false);

    const p = await asA.mutation(api.habits.proposeTradeLimit, { journalId: a2, limit: 5 });
    await asA.mutation(api.habits.confirmTradeLimit, { journalId: a2, habitId: p.habit.id });
    expect((await asA.query(api.habits.getTradeLimit, { journalId: a2 })).active?.limit).toBe(5);
    expect((await asA.query(api.habits.getTradeLimit, { journalId: a1 })).active).toBeNull();
    // A habit id from another journal is refused.
    expect(await codeOf(asA.mutation(api.habits.confirmTradeLimit, { journalId: a1, habitId: p.habit.id }))).toBe("not_found");

    expect(await asA.query(api.dashboards.getMain, { journalId: a1 })).toMatchObject({ status: "none" });

    setLanguageModelForTesting(mockModel({ contentSteps: [[{ type: "text", text: "Noted." }]] }));
    const s1 = await asA.mutation(api.chat.sendMessage, { journalId: a1, prompt: "hi" });
    await t.finishAllScheduledFunctions(() => {});
    setLanguageModelForTesting(mockModel({ contentSteps: [[{ type: "text", text: "Noted." }]] }));
    const s2 = await asA.mutation(api.chat.sendMessage, { journalId: a2, prompt: "hi" });
    await t.finishAllScheduledFunctions(() => {});
    expect(s1.threadId).not.toBe(s2.threadId);
    expect(await asA.query(api.chat.getThread, { journalId: a2 })).toBe(s2.threadId);
    // A thread is only listed through its own journal.
    const list = { threadId: s1.threadId, paginationOpts: page, streamArgs: { kind: "list" as const, startOrder: 0 } };
    expect(await codeOf(asA.query(api.chat.listMessages, { journalId: a2, ...list }))).toBe("not_found");
  });

  test("the agent's tools write only into the journal of the thread", async () => {
    const { t, asA } = await setup();
    const a1 = (await asA.mutation(api.journals.ensureDefault, {})).journalId;
    const a2 = (await asA.mutation(api.journals.create, { name: "Options" })).journalId;
    setLanguageModelForTesting(
      mockModel({
        contentSteps: [
          [{ type: "tool-call", toolCallId: "c1", toolName: "log_trade", input: JSON.stringify({ executions: [{ symbol: "SBIN", side: "buy", quantity: 100, price: 812.4, time: "09:40" }] }) }],
          [{ type: "text", text: "Saved." }],
        ],
      }),
    );
    await asA.mutation(api.chat.sendMessage, { journalId: a2, prompt: "Bought 100 SBIN at 812.40 at 9:40" });
    await t.finishAllScheduledFunctions(() => {});
    const on = (journalId: Id<"journals">) => asA.query(api.journal.getDay, { journalId, date: "2026-11-25" });
    expect((await on(a2)).executions.map((e) => e.symbol)).toEqual(["SBIN"]);
    expect((await on(a1)).executions).toEqual([]);
  });

  test("another trader's journal id is not_found everywhere", async () => {
    const { t, asA, asB } = await setup();
    const a1 = (await asA.mutation(api.journals.ensureDefault, {})).journalId;
    await asB.mutation(api.journals.ensureDefault, {});
    const journalId = a1;
    expect(await codeOf(asB.query(api.journal.getDay, { journalId, date: "2026-11-23" }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.journal.addNote, { journalId, kind: "day_note", text: "x" }))).toBe("not_found");
    expect(await codeOf(asB.action(api.imports.importZerodhaCsv, { journalId, csv: equityCsv }))).toBe("not_found");
    expect(await codeOf(asB.query(api.review.getWeekReview, { journalId, date: "2026-11-23" }))).toBe("not_found");
    expect(await codeOf(asB.query(api.habits.getTradeLimit, { journalId }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.chat.sendMessage, { journalId, prompt: "hi" }))).toBe("not_found");
    expect(await codeOf(asB.query(api.chat.getThread, { journalId }))).toBe("not_found");
    expect(await codeOf(asB.query(api.dashboards.getMain, { journalId }))).toBe("not_found");
    expect(await codeOf(asB.action(api.dashboards.ensureMain, { journalId }))).toBe("not_found");
    expect(await codeOf(asB.action(api.dashboards.interpret, { journalId, request: { name: "get_weekly_pnl" } }))).toBe("not_found");
    expect(await codeOf(asB.action(api.dashboards.frontendToken, { journalId }))).toBe("not_found");
    expect(await codeOf(asB.mutation(api.journals.remove, { journalId, confirmName: "My journal" }))).toBe("not_found");
    // Signed out.
    expect(await codeOf(t.query(api.journals.list, {}))).toBe("unauthenticated");
    expect(await codeOf(t.query(api.journal.getDay, { journalId, date: "2026-11-23" }))).toBe("unauthenticated");
  });

  test("permanent delete needs the exact name, hides the journal at once, then purges its data", async () => {
    const { t, asA } = await setup();
    const keep = (await asA.mutation(api.journals.ensureDefault, {})).journalId;
    expect(await codeOf(asA.mutation(api.journals.remove, { journalId: keep, confirmName: "My journal" }))).toBe("last_journal");
    const gone = (await asA.mutation(api.journals.create, { name: "Scratch" })).journalId;
    for (const journalId of [keep, gone]) await asA.action(api.imports.importZerodhaCsv, { journalId, csv: equityCsv });
    const e = (await asA.query(api.journal.getDay, { journalId: gone, date: "2026-11-23" })).executions[0];
    await asA.mutation(api.journal.correctExecution, { journalId: gone, executionId: e.id, changes: { quantity: 11 } });
    await asA.mutation(api.journal.addNote, { journalId: gone, kind: "day_note", text: "scratch day", date: "2026-11-23" });
    const p = await asA.mutation(api.habits.proposeTradeLimit, { journalId: gone });
    await asA.mutation(api.habits.confirmTradeLimit, { journalId: gone, habitId: p.habit.id });
    setLanguageModelForTesting(mockModel({ contentSteps: [[{ type: "text", text: "Noted." }]] }));
    await asA.mutation(api.chat.sendMessage, { journalId: gone, prompt: "hi" });
    await t.finishAllScheduledFunctions(() => {});

    expect(await codeOf(asA.mutation(api.journals.remove, { journalId: gone, confirmName: "scratch" }))).toBe("bad_request");
    await asA.mutation(api.journals.remove, { journalId: gone, confirmName: "Scratch" });
    expect((await asA.query(api.journals.list, { includeArchived: true })).map((j) => j.name)).toEqual(["My journal"]);
    expect(await codeOf(asA.query(api.journal.getDay, { journalId: gone, date: "2026-11-23" }))).toBe("not_found");
    expect(await codeOf(asA.mutation(api.journals.rename, { journalId: gone, name: "Back" }))).toBe("not_found");
    // The name is free again right away.
    expect(await codeOf(asA.mutation(api.journals.create, { name: "Scratch" }))).toBeUndefined();

    await t.finishAllScheduledFunctions(() => {});
    const left = await t.run(async (ctx) => {
      const count = async (table: "executions" | "executionCorrections" | "notes" | "imports" | "habits" | "chatThreads") =>
        (await ctx.db.query(table).collect()).filter((r) => r.journalId === gone).length;
      return {
        journal: await ctx.db.get("journals", gone),
        executions: await count("executions"),
        corrections: await count("executionCorrections"),
        notes: await count("notes"),
        imports: await count("imports"),
        habits: await count("habits"),
        threads: await count("chatThreads"),
      };
    });
    expect(left).toEqual({ journal: null, executions: 0, corrections: 0, notes: 0, imports: 0, habits: 0, threads: 0 });
    // The other journal is untouched.
    expect((await asA.query(api.journal.getDay, { journalId: keep, date: "2026-11-23" })).executions).toHaveLength(4);
  });

  test("migration helper clears the legacy ownerId", async () => {
    const { t, asA } = await setup();
    const journalId = (await asA.mutation(api.journals.ensureDefault, {})).journalId;
    await t.run(async (ctx) => {
      await ctx.db.insert("notes", {
        journalId,
        ownerId: "https://clerk.test|user_a",
        kind: "day_note",
        tradingDate: "2026-11-23",
        text: "old",
        executionIds: [],
        source: "manual",
        updatedAt: 0,
        deleted: false,
      });
    });
    expect(await t.mutation(internal.migrations.clearLegacyOwners, {})).toMatchObject({ notes: 1 });
    expect((await t.run(async (ctx) => ctx.db.query("notes").first()))!.ownerId).toBeUndefined();
    expect(await t.mutation(internal.migrations.assignDefaultJournals, {})).toMatchObject({ journals: 0 });
  });
});
