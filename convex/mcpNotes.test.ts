/// <reference types="vite/client" />
// Vayu MCP feature 3 (convex/mcpNotes.ts): one-line trade and day notes over the bridge. Trades resolve in IST,
// unclear ones write nothing, the trader's words are kept, retries don't duplicate, corrections, retrieval in a
// "fresh chat", and isolation between journals and traders.
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import thursdayCsv from "./fixtures/zerodha_notes_thursday.csv?raw";
import { matchesSymbol, resolveDay } from "./mcpNotes";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal, journalOf } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");
const SECRET = "test-mcp-secret-0123456789abcdefghijklmnop";
const A = "https://clerk.test|user_a";
const B = "https://clerk.test|user_b";

// The trader says "On Thursday's second NIFTY trade, I entered before my setup formed": the model sends day, symbol, number and these words.
const WORDS = "I entered before my setup formed";
const STAYED_OUT = "My setup never appeared today, so I stayed out";

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: A }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: B }));
  await withAiAccess(t);
  await asA.action(api.imports.importZerodhaCsv, { csv: thursdayCsv });
  const call = async (op: string, args: Record<string, unknown> = {}, owner: string = A) => {
    const res = await t.fetch("/mcp/v1", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ op, owner, args }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const ok = async (op: string, args: Record<string, unknown> = {}, owner: string = A) => {
    const r = await call(op, args, owner);
    expect(r.error).toBeUndefined();
    return r.value;
  };
  const notesOf = async (client = asA, journalId?: string) =>
    (await client.query(api.journal.listNotes, {
      ...(journalId ? { journalId: journalId as never } : {}),
      fromDate: "2026-11-01",
      toDate: "2026-11-27",
      paginationOpts: { numItems: 100, cursor: null },
    })).page;
  return { t, asA, asB, call, ok, notesOf };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-27T06:00:00Z")); // Fri 27 Nov 2026, 11:30 IST
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
  vi.stubEnv("MCP_SERVICE_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("days and symbols", () => {
  test("weekdays are the most recent one in IST, today included; the future is refused", () => {
    const fri = "2026-11-27";
    expect(resolveDay("Thursday", fri)).toBe("2026-11-26");
    expect(resolveDay("Thursday's", fri)).toBe("2026-11-26");
    expect(resolveDay("last thu", fri)).toBe("2026-11-26");
    expect(resolveDay("Friday", fri)).toBe("2026-11-27");
    expect(resolveDay("saturday", fri)).toBe("2026-11-21");
    expect(resolveDay("today", fri)).toBe(fri);
    expect(resolveDay("yesterday", fri)).toBe("2026-11-26");
    expect(resolveDay("2026-11-02", fri)).toBe("2026-11-02");
    expect(() => resolveDay("2026-11-28", fri)).toThrow(/future/);
    expect(() => resolveDay("someday", fri)).toThrow();
  });

  test("NIFTY matches NIFTY contracts only", () => {
    for (const s of ["NIFTY", "NIFTY26DEC24500CE", "NIFTY26DECFUT"]) expect(matchesSymbol(s, "nifty")).toBe(true);
    for (const s of ["BANKNIFTY26DEC52000CE", "NIFTYBEES", "FINNIFTY26DECFUT"]) expect(matchesSymbol(s, "NIFTY")).toBe(false);
    expect(matchesSymbol("BANKNIFTY26DEC52000CE", "BANKNIFTY")).toBe(true);
  });
});

describe("saving notes", () => {
  test("Thursday's second NIFTY trade resolves to the 11:00 PE entry and keeps the trader's words", async () => {
    const { ok, notesOf, asA } = await setup();
    const r = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 2, text: WORDS });
    expect(r.status).toBe("saved");
    expect(r.date).toBe("2026-11-26");
    expect(r.trade).toMatchObject({ symbol: "NIFTY26DEC24600PE", side: "long", entryTime: "11:00", number: 3, numberInSymbol: 2 });
    expect(r.note).toMatchObject({ kind: "trade", text: WORDS, source: "chat", executionIds: [r.trade.executionId] });

    // The same note the web journal reads: on the trade's day, linked to its entry fill.
    const day = await asA.query(api.journal.getDay, { date: "2026-11-26" });
    const entry = day.executions.find((e) => e.id === r.trade.executionId)!;
    expect(entry.symbol).toBe("NIFTY26DEC24600PE");
    expect(day.notes).toEqual([expect.objectContaining({ kind: "trade_note", text: WORDS, executionIds: [entry.id] })]);
    expect(await notesOf()).toHaveLength(1);

    // -1 is the last NIFTY trade (the 14:00 future); no number with one BANKNIFTY trade is that trade.
    expect((await ok("noteSave", { kind: "trade", day: "2026-11-26", symbol: "NIFTY", tradeNumber: -1, text: "Held overnight" })).trade.symbol).toBe("NIFTY26DECFUT");
    expect((await ok("noteSave", { kind: "trade", day: "thu", symbol: "BANKNIFTY", text: "Chased it" })).trade.symbol).toBe("BANKNIFTY26DEC52000CE");
  });

  test("the trader's words are stored as given, only trimmed", async () => {
    const { ok } = await setup();
    const text = "  entered b4 setup… FOMO!! 😬  ";
    const r = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "RELIANCE", text });
    expect(r.note.text).toBe("entered b4 setup… FOMO!! 😬");
  });

  test("a stayed-out day note saves on a day with no trades, with no warning", async () => {
    const { ok, asA } = await setup();
    const r = await ok("noteSave", { kind: "stayed_out", text: STAYED_OUT });
    expect(r).toMatchObject({ status: "saved", date: "2026-11-27", tradesThatDay: 0, warnings: [], trade: null });
    expect(r.note).toMatchObject({ kind: "stayed_out", text: STAYED_OUT, executionIds: [] });
    const day = await asA.query(api.journal.getDay, { date: "2026-11-27" });
    expect(day.executions).toEqual([]);
    expect(day.stayedOut).toBe(true);
    // A plain day note works on any past day too.
    expect((await ok("noteSave", { kind: "day", day: "2026-11-02", text: "Holiday prep" })).date).toBe("2026-11-02");
  });

  test("stayed out on a day that has trades saves but warns", async () => {
    const { ok } = await setup();
    const r = await ok("noteSave", { kind: "stayed_out", day: "Thursday", text: "Stayed out after lunch" });
    expect(r.status).toBe("saved");
    expect(r.warnings).toEqual(["trades_logged_that_day"]);
  });

  test("an unclear trade writes nothing and lists the candidates; picking one by executionId saves", async () => {
    const { ok, notesOf } = await setup();
    const several = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", text: WORDS });
    expect(several.status).toBe("needs_choice");
    expect(several.candidates.map((c: { symbol: string }) => c.symbol)).toEqual(["NIFTY26DEC24500CE", "NIFTY26DEC24600PE", "NIFTY26DECFUT"]);
    const fourth = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 4, text: WORDS });
    expect(fourth.status).toBe("needs_choice");
    expect(fourth.reason).toMatch(/only 3/);
    const none = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "SBIN", text: WORDS });
    expect(none.status).toBe("needs_choice");
    expect(none.candidates).toHaveLength(5);
    const noTrades = await ok("noteSave", { kind: "trade", day: "Wednesday", symbol: "NIFTY", text: WORDS });
    expect(noTrades).toMatchObject({ status: "needs_choice", candidates: [] });
    expect(await notesOf()).toEqual([]);

    const picked = await ok("noteSave", { kind: "trade", executionId: several.candidates[1].executionId, text: WORDS });
    expect(picked.status).toBe("saved");
    expect(picked.trade.symbol).toBe("NIFTY26DEC24600PE");
    expect(await notesOf()).toHaveLength(1);
  });

  test("an executionId that isn't a trade entry is refused", async () => {
    const { call, asA } = await setup();
    const day = await asA.query(api.journal.getDay, { date: "2026-11-26" });
    const exit = day.executions.find((e) => e.broker?.tradeId === "8002")!;
    expect((await call("noteSave", { kind: "trade", executionId: exit.id, text: WORDS })).error.code).toBe("bad_request");
    expect((await call("noteSave", { kind: "trade", executionId: "nonsense", text: WORDS })).error.code).toBe("not_found");
  });

  test("bad input is refused before anything is written", async () => {
    const { call, notesOf } = await setup();
    expect((await call("noteSave", { kind: "trade", day: "Thursday", symbol: "RELIANCE", text: "  " })).error.code).toBe("bad_request");
    expect((await call("noteSave", { kind: "day", text: "x".repeat(1001) })).error.code).toBe("bad_request");
    expect((await call("noteSave", { kind: "mood", text: "hi" })).error.code).toBe("bad_request");
    expect((await call("noteSave", { kind: "day", day: "2026-12-01", text: "hi" })).error.code).toBe("bad_request");
    expect((await call("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 0, text: "hi" })).error.code).toBe("bad_request");
    expect(await notesOf()).toEqual([]);
  });

  test("a retried save returns the note already saved, never a copy", async () => {
    const { ok, notesOf } = await setup();
    const args = { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 2, text: WORDS };
    const first = await ok("noteSave", args);
    const again = await ok("noteSave", { ...args, text: `  ${WORDS.replace(" ", "  ")} ` });
    expect(again.status).toBe("already_saved");
    expect(again.note.id).toBe(first.note.id);
    const stay1 = await ok("noteSave", { kind: "stayed_out", text: STAYED_OUT });
    const stay2 = await ok("noteSave", { kind: "stayed_out", day: "today", text: STAYED_OUT });
    expect(stay2).toMatchObject({ status: "already_saved", note: { id: stay1.note.id } });
    expect(await notesOf()).toHaveLength(2);
    // Different words, or another trade, are new notes.
    expect((await ok("noteSave", { ...args, text: "Also sized too big" })).status).toBe("saved");
    expect((await ok("noteSave", { ...args, tradeNumber: 1 })).status).toBe("saved");
    expect(await notesOf()).toHaveLength(4);
  });
});

describe("correcting and reading notes", () => {
  test("a correction replaces the words or moves the note, and says what it was", async () => {
    const { ok, notesOf } = await setup();
    const saved = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 2, text: WORDS });
    const fixed = await ok("noteCorrect", { noteId: saved.note.id, text: "I entered before my setup fully formed" });
    expect(fixed).toMatchObject({ status: "corrected", previous: { text: WORDS }, note: { id: saved.note.id, text: "I entered before my setup fully formed" } });

    // "Actually it was the first NIFTY trade": an unclear move changes nothing, a clear one relinks.
    const unclear = await ok("noteCorrect", { noteId: saved.note.id, symbol: "NIFTY" });
    expect(unclear.status).toBe("needs_choice");
    const moved = await ok("noteCorrect", { noteId: saved.note.id, symbol: "NIFTY", tradeNumber: 1 });
    expect(moved.trade).toMatchObject({ symbol: "NIFTY26DEC24500CE", entryTime: "09:20" });
    expect(moved.note.executionIds).toEqual([moved.trade.executionId]);
    const notes = await notesOf();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ text: "I entered before my setup fully formed", executionIds: [moved.trade.executionId] });

    // A day note moves by day, and can't be linked to a trade.
    const dayNote = await ok("noteSave", { kind: "stayed_out", text: STAYED_OUT });
    expect((await ok("noteCorrect", { noteId: dayNote.note.id, day: "2026-11-25" })).note.tradingDate).toBe("2026-11-25");
  });

  test("corrections need something to change and a real note", async () => {
    const { ok, call } = await setup();
    const saved = await ok("noteSave", { kind: "day", text: "Calm day" });
    expect((await call("noteCorrect", { noteId: saved.note.id })).error.code).toBe("bad_request");
    expect((await call("noteCorrect", { noteId: saved.note.id, symbol: "NIFTY", tradeNumber: 1 })).error.code).toBe("bad_request");
    expect((await call("noteCorrect", { noteId: "nonsense", text: "x" })).error.code).toBe("not_found");
    expect((await call("noteCorrect", { text: "x" })).error.code).toBe("bad_request");
  });

  test("a fresh chat reads notes with the trade or day they're on", async () => {
    const { ok } = await setup();
    await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 2, text: WORDS });
    await ok("noteSave", { kind: "stayed_out", text: STAYED_OUT });

    const week = await ok("notesGet", {});
    expect(week).toMatchObject({ fromDate: "2026-11-21", toDate: "2026-11-27" });
    expect(week.days.map((d: { date: string }) => d.date)).toEqual(["2026-11-27", "2026-11-26"]);
    expect(week.days[0]).toMatchObject({ tradesThatDay: 0, dayNotes: [{ kind: "stayed_out", text: STAYED_OUT }], tradeNotes: [] });
    expect(week.days[1].tradeNotes).toEqual([
      expect.objectContaining({ note: expect.objectContaining({ text: WORDS }), trade: expect.objectContaining({ symbol: "NIFTY26DEC24600PE", entryTime: "11:00", pnlLabel: expect.any(String) }) }),
    ]);

    const thu = await ok("notesGet", { day: "Thursday", symbol: "NIFTY" });
    expect(thu.days).toHaveLength(1);
    expect(thu.days[0].tradeNotes[0].trade.numberInSymbol).toBe(2);
    expect((await ok("notesGet", { day: "Thursday", symbol: "RELIANCE" })).days).toEqual([]);

    const { call } = await setup();
    expect((await call("notesGet", { fromDate: "2026-09-01", toDate: "2026-11-27" })).error.code).toBe("bad_request");
  });
});

describe("isolation", () => {
  test("another trader can't save to, correct or read a trader's notes", async () => {
    const { ok, call, asA, notesOf } = await setup();
    const journalA = await journalOf(asA);
    const saved = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 2, text: WORDS });

    expect((await call("noteSave", { journalId: journalA, kind: "day", text: "mine now" }, B)).error.code).toBe("not_found");
    expect((await call("noteSave", { kind: "trade", executionId: saved.trade.executionId, text: "mine now" }, B)).error.code).toBe("not_found");
    expect((await call("noteCorrect", { noteId: saved.note.id, text: "changed" }, B)).error.code).toBe("not_found");
    expect((await call("notesGet", { journalId: journalA }, B)).error.code).toBe("not_found");
    expect((await ok("notesGet", {}, B)).days).toEqual([]);
    for (const owner of ["https://evil.test|user_a", "user_a", "dev-smoke|me"])
      expect((await call("notesGet", {}, owner)).error.code).toBe("unauthenticated");
    expect(await notesOf()).toEqual([expect.objectContaining({ text: WORDS })]);
  });

  test("each journal resolves its own trades and keeps its own notes", async () => {
    const { ok, call, asA, notesOf } = await setup();
    const { journalId: second } = await asA.mutation(api.journals.create, { name: "Swing" });
    const thursdaySwing = thursdayCsv
      .split("\n")
      .filter((l, i) => i === 0 || l.includes("RELIANCE"))
      .join("\n");
    await asA.action(api.imports.importZerodhaCsv, { journalId: second, csv: thursdaySwing });

    // In "Swing" there's no NIFTY trade on Thursday, so nothing is written there.
    expect((await ok("noteSave", { journalId: second, kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 2, text: WORDS })).status).toBe("needs_choice");
    const swing = await ok("noteSave", { journalId: second, kind: "trade", day: "Thursday", symbol: "RELIANCE", text: "Swing entry" });
    const main = await ok("noteSave", { kind: "trade", day: "Thursday", symbol: "NIFTY", tradeNumber: 2, text: WORDS });
    expect(swing.journal.id).toBe(second);
    expect(swing.trade.executionId).not.toBe(main.trade.executionId);

    // A fill from one journal can't be used in the other, nor a note corrected across journals.
    expect((await call("noteSave", { journalId: second, kind: "trade", executionId: main.trade.executionId, text: WORDS })).error.code).toBe("not_found");
    expect((await call("noteCorrect", { journalId: second, noteId: main.note.id, text: "x" })).error.code).toBe("not_found");
    expect((await ok("notesGet", { journalId: second })).days[0].tradeNotes.map((n: { note: { text: string } }) => n.note.text)).toEqual(["Swing entry"]);
    expect((await notesOf()).map((n) => n.text)).toEqual([WORDS]);
    expect((await notesOf(asA, second)).map((n) => n.text)).toEqual(["Swing entry"]);
  });
});
