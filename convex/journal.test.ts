/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import agentTest from "@convex-dev/agent/test";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";
import fnoCsv from "./fixtures/zerodha_fno.csv?raw";
import notATradebook from "./fixtures/not_a_tradebook.csv?raw";
import schema from "./schema";
import { inJournal, journalOf } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  return { t, asA, asB };
}
type Client = ReturnType<typeof setup>["asA"];

const page = { numItems: 100, cursor: null };
async function allExecutions(c: Client, from = "2026-11-01", to = "2026-11-30") {
  return (await c.query(api.journal.listExecutions, { fromDate: from, toDate: to, paginationOpts: page })).page;
}

beforeEach(() => {
  // Wednesday 25 Nov 2026, 11:30 IST
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("Zerodha CSV import", () => {
  test("first import saves each fill once and reports row problems", async () => {
    const { asA } = setup();
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv, fileName: "tradebook.csv" });
    expect(r.status).toBe("completed");
    expect(r.counts).toMatchObject({ rows: 8, inserted: 6, updated: 0, unchanged: 0, duplicateRowsInFile: 1, invalidRows: 1 });
    expect(r.rowErrors[0].rowNumber).toBe(8);
    expect(r.tradingDates).toEqual(["2026-11-23", "2026-11-24"]);
    const day = await asA.query(api.journal.getDay, { date: "2026-11-23" });
    expect(day.executions.map((e) => `${e.symbol} ${e.side} ${e.quantity} ${e.timeIst}`)).toEqual([
      "RELIANCE buy 10 09:20:13",
      "RELIANCE sell 10 10:05:00",
      "INFY buy 60 11:00:01",
      "INFY buy 40 11:00:02",
    ]);
  });

  test("import twice → correct quantity → reimport → one corrected execution", async () => {
    const { asA } = setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const second = await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(second.counts).toMatchObject({ inserted: 0, updated: 0, unchanged: 6 });
    expect(await allExecutions(asA)).toHaveLength(6);

    const reliance = (await allExecutions(asA)).find((e) => e.broker?.tradeId === "1001")!;
    await asA.mutation(api.journal.addNote, { kind: "trade_note", text: "Breakout above 2940, felt calm", executionIds: [reliance.id] });
    const corrected = await asA.mutation(api.journal.correctExecution, {
      executionId: reliance.id,
      changes: { quantity: 12 },
      reason: "Broker file showed a stale quantity",
    });
    expect(corrected).toMatchObject({ quantity: 12, correctedFields: ["quantity"], original: { quantity: 10 } });

    const third = await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(third.counts).toMatchObject({ inserted: 0, unchanged: 6 });

    const all = await allExecutions(asA);
    expect(all).toHaveLength(6);
    const matches = all.filter((e) => e.broker?.tradeId === "1001");
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ id: reliance.id, quantity: 12, price: 2950.5, correctedFields: ["quantity"] });

    const detail = await asA.query(api.journal.getExecution, { executionId: reliance.id });
    expect(detail!.notes.map((n) => n.text)).toEqual(["Breakout above 2940, felt calm"]);
    expect(detail!.corrections).toHaveLength(1);
  });

  test("changed broker data updates the original but keeps corrections; deleted stays deleted", async () => {
    const { asA } = setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const execs = await allExecutions(asA);
    const rel = execs.find((e) => e.broker?.tradeId === "1001")!;
    const tcs = execs.find((e) => e.broker?.tradeId === "3001")!;
    await asA.mutation(api.journal.correctExecution, { executionId: rel.id, changes: { quantity: 12 } });
    await asA.mutation(api.journal.deleteExecution, { executionId: tcs.id });

    const revised = equityCsv.replace(",2950.500000,1001,", ",2951.000000,1001,");
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: revised });
    expect(r.counts).toMatchObject({ inserted: 0, updated: 1, unchanged: 5 });

    const after = await allExecutions(asA);
    expect(after).toHaveLength(5);
    expect(after.find((e) => e.id === rel.id)).toMatchObject({ quantity: 12, price: 2951, original: { quantity: 10, price: 2951 } });
  });

  test("partial fills of one order stay distinct executions", async () => {
    const { asA } = setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const infy = (await allExecutions(asA)).filter((e) => e.symbol === "INFY");
    expect(infy).toHaveLength(2);
    expect(new Set(infy.map((e) => e.broker!.orderId))).toEqual(new Set(["1300000000000003"]));
    expect(infy.map((e) => e.quantity).sort()).toEqual([40, 60]);
  });

  test("F&O export and file-storage upload route", async () => {
    const { t, asA } = setup();
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob([fnoCsv], { type: "text/csv" })));
    const r = await asA.action(api.imports.importZerodhaFile, { storageId, fileName: "fno.csv" });
    expect(r.counts.inserted).toBe(1);
    const day = await asA.query(api.journal.getDay, { date: "2026-11-24" });
    expect(day.executions[0]).toMatchObject({ symbol: "NIFTY26DEC24500CE", exchange: "NFO", timeIst: "14:10:00", warnings: [] });
  });

  test("a non-tradebook file fails cleanly", async () => {
    const { asA } = setup();
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: notATradebook });
    expect(r.status).toBe("failed");
    expect(r.error).toMatch(/Missing columns/);
    expect(await allExecutions(asA)).toHaveLength(0);
    expect((await asA.query(api.imports.listImports, {}))[0].status).toBe("failed");
  });
});

describe("structured entry (form API)", () => {
  test("asks for missing facts without saving", async () => {
    const { asA } = setup();
    const r = await asA.mutation(api.journal.logTrade, { executions: [{ symbol: "SBIN", side: "buy", quantity: 100 }] });
    expect(r).toMatchObject({ status: "needs_info", problems: [{ index: 0, missing: ["price"] }] });
    expect(await allExecutions(asA)).toHaveLength(0);
  });

  test("saves a trade with note, defaults to today IST, and returns what it saved", async () => {
    const { asA } = setup();
    const r = await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "sbin", side: "buy", quantity: 100, price: 812.4, time: "10:15" }],
      note: { text: "Gap fill setup", feeling: "anxious" },
    });
    if (r.status !== "saved") throw new Error(r.status);
    expect(r.created[0]).toMatchObject({ symbol: "SBIN", tradingDate: "2026-11-25", timeIst: "10:15:00", source: "manual" });
    expect(r.note).toMatchObject({ text: "Gap fill setup", feeling: "anxious", executionIds: [r.created[0].id] });
  });

  test("records a decision to stay out", async () => {
    const { asA } = setup();
    const r = await asA.mutation(api.journal.recordStayedOut, { reason: "My setup never appeared today", date: "2026-11-24" });
    expect(r.note).toMatchObject({ kind: "stayed_out", tradingDate: "2026-11-24" });
    const day = await asA.query(api.journal.getDay, { date: "2026-11-24" });
    expect(day.stayedOut).toBe(true);
    expect(day.executions).toHaveLength(0);
  });
});

describe("reconciling entry routes", () => {
  test("a chat/form entry logged before import is merged into the broker fill; its note follows", async () => {
    const { asA } = setup();
    const entry = await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "RELIANCE", side: "buy", quantity: 10, price: 2950, date: "2026-11-23", time: "09:20" }],
      note: { text: "Took it on the opening range breakout" },
    });
    if (entry.status !== "saved") throw new Error(entry.status);
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(r.counts.mergedEntries).toBe(1);

    const day = await asA.query(api.journal.getDay, { date: "2026-11-23" });
    expect(day.executions).toHaveLength(4); // broker fills only, no duplicate
    const fill = day.executions.find((e) => e.broker?.tradeId === "1001")!;
    expect(day.notes).toEqual([expect.objectContaining({ text: "Took it on the opening range breakout", executionIds: [fill.id] })]);
  });

  test("an entry for a partially filled order links to all of its fills", async () => {
    const { asA } = setup();
    await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "INFY", side: "buy", quantity: 100, price: 1820, date: "2026-11-23" }],
      note: { text: "Averaged in" },
    });
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const day = await asA.query(api.journal.getDay, { date: "2026-11-23" });
    const fills = day.executions.filter((e) => e.symbol === "INFY").map((e) => e.id);
    expect(fills).toHaveLength(2);
    expect(new Set(day.notes[0].executionIds)).toEqual(new Set(fills));
  });

  test("ambiguous match opens a question; answering it merges", async () => {
    const { asA } = setup();
    await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "TCS", side: "buy", quantity: 5, price: 4000, date: "2026-11-24" }],
      note: { text: "Bought the dip" },
    });
    const r = await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(r.counts).toMatchObject({ mergedEntries: 0, questions: 1 });

    const [question] = await asA.query(api.journal.listOpenQuestions, {});
    expect(question.options.map((o) => o.label)).toEqual([
      expect.stringContaining("10:00 IST"),
      expect.stringContaining("10:30 IST"),
    ]);
    // Reimport doesn't duplicate the open question.
    expect((await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv })).counts.questions).toBe(0);

    await asA.mutation(api.journal.resolveQuestion, { questionId: question.id as Id<"questions">, choice: 1 });
    const day = await asA.query(api.journal.getDay, { date: "2026-11-24" });
    expect(day.executions.filter((e) => e.symbol === "TCS")).toHaveLength(2);
    expect(day.notes[0].executionIds).toEqual(question.options[1].executionIds);
    expect(await asA.query(api.journal.listOpenQuestions, {})).toEqual([]);
  });

  test("keep_separate and forceNew entries are not re-matched or re-asked on reimport", async () => {
    const { asA } = setup();
    await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "TCS", side: "buy", quantity: 5, price: 4000, date: "2026-11-24" }],
    });
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const [question] = await asA.query(api.journal.listOpenQuestions, {});
    await asA.mutation(api.journal.resolveQuestion, { questionId: question.id as Id<"questions">, choice: "keep_separate" });

    const forced = await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "RELIANCE", side: "buy", quantity: 10, price: 2950.5, date: "2026-11-23" }],
      forceNew: true,
    });
    expect(forced).toMatchObject({ status: "saved", created: [{ symbol: "RELIANCE" }] });

    const again = await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(again.counts).toMatchObject({ mergedEntries: 0, questions: 0 });
    expect(await asA.query(api.journal.listOpenQuestions, {})).toEqual([]);
    expect(await allExecutions(asA)).toHaveLength(8);
  });

  test("entry after import: unambiguous → attaches to the fill; ambiguous → asks, saves nothing", async () => {
    const { asA } = setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });

    const one = await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "reliance", side: "sell", quantity: 10, price: 2961, date: "2026-11-23" }],
      note: { text: "Took profit at the target" },
    });
    expect(one).toMatchObject({ status: "saved", created: [], matchedExisting: [{ broker: { tradeId: "1002" } }] });

    const two = await asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "TCS", side: "buy", quantity: 5, price: 4000, date: "2026-11-24" }],
      note: { text: "Dip buy" },
    });
    if (two.status !== "ambiguous") throw new Error(two.status);
    expect(two.entries[0].candidates).toHaveLength(2);
    expect((await asA.query(api.journal.getDay, { date: "2026-11-24" })).notes).toHaveLength(0);

    const linked = await asA.mutation(api.journal.logTrade, {
      executions: [],
      linkToExecutionIds: two.entries[0].candidates[0].executionIds,
      note: { text: "Dip buy" },
    });
    expect(linked).toMatchObject({ status: "saved", created: [] });
    expect(await allExecutions(asA)).toHaveLength(6);
  });
});

describe("isolation between traders", () => {
  test("one trader cannot read or change another trader's journal", async () => {
    const { t, asA, asB } = setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const aExec = (await allExecutions(asA))[0];
    const { note } = await asA.mutation(api.journal.addNote, { kind: "day_note", text: "A's private note", date: "2026-11-23" });

    expect(await allExecutions(asB)).toEqual([]);
    expect(await asB.query(api.journal.getDay, { date: "2026-11-23" })).toMatchObject({ executions: [], notes: [] });
    expect(await asB.query(api.journal.getExecution, { executionId: aExec.id })).toBeNull();
    expect(await asB.query(api.imports.listImports, {})).toEqual([]);
    expect((await asB.query(api.journal.listNotes, { fromDate: "2026-11-01", toDate: "2026-11-30", paginationOpts: page })).page).toEqual([]);

    await expect(asB.mutation(api.journal.correctExecution, { executionId: aExec.id, changes: { quantity: 1 } })).rejects.toThrow(/not found/);
    await expect(asB.mutation(api.journal.deleteExecution, { executionId: aExec.id })).rejects.toThrow(/not found/);
    await expect(asB.mutation(api.journal.updateNote, { noteId: note.id, text: "hijack" })).rejects.toThrow(/not found/);
    await expect(
      asB.mutation(api.journal.logTrade, { executions: [], linkToExecutionIds: [aExec.id], note: { text: "x" } }),
    ).rejects.toThrow(/not found/);
    await expect(asB.mutation(api.journal.addNote, { kind: "trade_note", text: "x", executionIds: [aExec.id] })).rejects.toThrow(/not found/);

    // B's identical import is B's own data, deduped separately.
    const bImport = await asB.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(bImport.counts.inserted).toBe(6);
    expect(await allExecutions(asA)).toHaveLength(6);
    expect((await asA.query(api.journal.getExecution, { executionId: aExec.id }))!.execution.quantity).toBe(aExec.quantity);

    // Unauthenticated callers get nothing.
    await expect(t.query(api.journal.getDay, { journalId: await journalOf(asA), date: "2026-11-23" })).rejects.toThrow(/Sign in/);
    await expect(t.action(api.imports.importZerodhaCsv, { journalId: await journalOf(asA), csv: equityCsv })).rejects.toThrow(/Sign in/);
  });
});
