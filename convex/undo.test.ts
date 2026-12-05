/// <reference types="vite/client" />
// Undo for direct writes (backend.md §7.22): an auto-mode agent write can be undone for 10 minutes, exactly the rows
// it created, all or nothing, and not once anything since depends on or changed them.
import { createThread } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";
import { toolRow } from "./lib/toolRows";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal, journalOf } from "../test/journalClient";
import { withAutoSave } from "../test/saves";

const modules = import.meta.glob("./**/*.ts");
const THREAD = "thread-1";

async function setup({ auto = true } = {}) {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  if (auto) await withAutoSave(t);
  const journalId = await journalOf(asA);
  return { t, asA, asB, journalId };
}
type S = Awaited<ReturnType<typeof setup>>;

type Undo = { undoId: string; expiresAt: number; summary: string };
async function logTrade(s: S, extra: Record<string, unknown> = {}) {
  const r = (await s.t.mutation(internal.journalTools.logTrade, {
    journalId: s.journalId,
    threadId: THREAD,
    executions: [{ symbol: "SBIN", side: "buy", quantity: 100, price: 812.4, time: "10:15" }],
    note: { text: "ORB long" },
    ...extra,
  })) as { status: string; created: { id: Id<"executions"> }[]; note: { id: Id<"notes"> } | null; undo?: Undo };
  return r;
}
async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ConvexError) return (e.data as { code?: string }).code;
    return `non-convex: ${String(e)}`;
  }
  return undefined;
}
/** The test clock is frozen; real writes land on later milliseconds. */
const tick = () => vi.setSystemTime(new Date(Date.now() + 1000));
const status = async (s: S, undoId: string) => (await s.asA.query(api.undo.status, { undoIds: [undoId] }))[0];

beforeEach(() => {
  // Wednesday 25 Nov 2026, 11:30 IST
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("undo for direct writes", () => {
  test("a logged trade with a note returns an undo id; undo removes exactly those rows, once", async () => {
    const s = await setup();
    const r = await logTrade(s);
    expect(r.undo?.summary).toBe("a trade and a note");
    expect(Math.abs(r.undo!.expiresAt - (Date.now() + 10 * 60 * 1000))).toBeLessThan(1000);
    const undoId = r.undo!.undoId;

    // The tool row carries it as evidence.
    const row = toolRow({ type: "tool-log_trade", toolName: "log_trade", state: "output-available", input: {}, output: r });
    expect(row.evidence.undoId).toBe(undoId);

    expect(await status(s, undoId)).toMatchObject({ state: "available", reason: null, undoneAt: null });
    const done = await s.asA.mutation(api.undo.undo, { undoId });
    expect(done).toMatchObject({ state: "undone", alreadyUndone: false, executionIds: [r.created[0].id], noteIds: [r.note!.id], tradingDates: ["2026-11-25"] });

    const day = await s.asA.query(api.journal.getDay, { date: "2026-11-25" });
    expect(day.executions).toHaveLength(0);
    expect(day.notes).toHaveLength(0);
    expect(await status(s, undoId)).toMatchObject({ state: "undone", reason: "Undone." });

    // Idempotent.
    const again = await s.asA.mutation(api.undo.undo, { undoId });
    expect(again).toMatchObject({ alreadyUndone: true, undoneAt: done.undoneAt, tradingDates: ["2026-11-25"] });
  });

  test("notes and stay-outs get one; ask mode and form/public writes don't", async () => {
    const s = await setup();
    const note = (await s.t.mutation(internal.journalTools.addNote, { journalId: s.journalId, threadId: THREAD, kind: "day_note", text: "Choppy open" })) as {
      undo?: Undo;
    };
    expect(note.undo?.summary).toBe("a note");
    const out = (await s.t.mutation(internal.journalTools.recordStayedOut, { journalId: s.journalId, threadId: THREAD, reason: "No setup" })) as {
      undo?: Undo;
    };
    expect(out.undo?.summary).toBe("the stay-out you recorded");
    await s.asA.mutation(api.undo.undo, { undoId: out.undo!.undoId });
    expect((await s.asA.query(api.journal.getDay, { date: "2026-11-25" })).notes.map((n) => n.text)).toEqual(["Choppy open"]);

    // The trader's own form write: no undo.
    const form = await s.asA.mutation(api.journal.logTrade, { executions: [{ symbol: "TCS", side: "buy", quantity: 1, price: 4000, time: "10:00" }] });
    expect("undo" in form).toBe(false);

    // Ask mode stages on the card instead.
    const ask = await setup({ auto: false });
    const threadId = await ask.t.run(async (ctx) => createThread(ctx, components.agent, { userId: "https://clerk.test|user_a" }));
    const staged = (await ask.t.mutation(internal.journalTools.logTrade, {
      journalId: ask.journalId,
      threadId,
      executions: [{ symbol: "SBIN", side: "buy", quantity: 100, price: 812.4, time: "10:15" }],
    })) as Record<string, unknown>;
    expect(staged).toMatchObject({ status: "pending_approval" });
    expect("undo" in staged).toBe(false);
  });

  test("a link-only log_trade undoes just its note; matched broker fills stay", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const day = await s.asA.query(api.journal.getDay, { date: "2026-11-23" });
    const fill = day.executions[0];
    const r = await logTrade(s, { executions: [], linkToExecutionIds: [fill.id], note: { text: "Chased it" } });
    expect(r.undo?.summary).toBe("a note");
    await s.asA.mutation(api.undo.undo, { undoId: r.undo!.undoId });
    const after = await s.asA.query(api.journal.getDay, { date: "2026-11-23" });
    expect(after.executions).toHaveLength(day.executions.length);
    expect(after.notes).toHaveLength(0);
  });

  test("expires after 10 minutes", async () => {
    const s = await setup();
    const { undo } = await logTrade(s);
    vi.setSystemTime(new Date(Date.now() + 10 * 60 * 1000 + 1000));
    expect(await status(s, undo!.undoId)).toMatchObject({ state: "expired", reason: "Undo is only available for 10 minutes after saving." });
    expect(await codeOf(s.asA.mutation(api.undo.undo, { undoId: undo!.undoId }))).toBe("undo_expired");
    expect(await s.asA.query(api.journal.getDay, { date: "2026-11-25" })).toMatchObject({ executions: [expect.anything()] });
  });

  test("a later correction, tag or note edit makes it a conflict; nothing is removed", async () => {
    const s = await setup();
    const a = await logTrade(s);
    tick();
    await s.asA.mutation(api.journal.correctExecution, { executionId: a.created[0].id, changes: { price: 813 } });
    expect(await status(s, a.undo!.undoId)).toMatchObject({ state: "conflict", reason: "Can't undo: This trade was changed after it was saved." });
    expect(await codeOf(s.asA.mutation(api.undo.undo, { undoId: a.undo!.undoId }))).toBe("undo_conflict");
    const day = await s.asA.query(api.journal.getDay, { date: "2026-11-25" });
    expect(day.executions).toHaveLength(1);
    expect(day.notes).toHaveLength(1);

    const b = await logTrade(s, { executions: [{ symbol: "INFY", side: "buy", quantity: 10, price: 1800, time: "10:20" }] });
    await s.asA.mutation(api.tags.set, { executionIds: [b.created[0].id], add: ["orb"] });
    expect((await status(s, b.undo!.undoId)).state).toBe("conflict");

    const c = await logTrade(s, { executions: [{ symbol: "TCS", side: "buy", quantity: 1, price: 4000, time: "10:25" }] });
    tick();
    await s.asA.mutation(api.journal.updateNote, { noteId: c.note!.id, text: "Edited" });
    expect(await status(s, c.undo!.undoId)).toMatchObject({ state: "conflict", reason: "Can't undo: This note was edited after it was saved." });
  });

  test("a later note linked to the trade, or a confirmed pattern citing it, blocks undo", async () => {
    const s = await setup();
    const a = await logTrade(s);
    await s.asA.mutation(api.journal.addNote, { kind: "trade_note", text: "Exited early", executionIds: [a.created[0].id] });
    expect(await status(s, a.undo!.undoId)).toMatchObject({ reason: "Can't undo: A later note is linked to this trade." });

    const b = await logTrade(s, { executions: [{ symbol: "INFY", side: "buy", quantity: 10, price: 1800, time: "10:20" }] });
    await s.t.run(async (ctx) => {
      await ctx.db.insert("patterns", {
        ownerId: "https://clerk.test|user_a",
        text: "Chases breakouts",
        evidence: [{ journalId: s.journalId, executionId: b.created[0].id }],
        confirmedAt: Date.now(),
        updatedAt: Date.now(),
        journalId: s.journalId,
      });
    });
    expect(await status(s, b.undo!.undoId)).toMatchObject({ reason: "Can't undo: A pattern you confirmed cites this trade." });
  });

  test("an import that matches the chat trade to a broker fill blocks undo; broker fills are untouched", async () => {
    const s = await setup();
    const r = await logTrade(s, { executions: [{ symbol: "RELIANCE", side: "buy", quantity: 10, price: 2950, date: "2026-11-23", time: "09:20" }] });
    await s.asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(await status(s, r.undo!.undoId)).toMatchObject({
      state: "conflict",
      reason: "Can't undo: This trade has since been matched to a broker fill from an import.",
    });
    expect(await codeOf(s.asA.mutation(api.undo.undo, { undoId: r.undo!.undoId }))).toBe("undo_conflict");
  });

  test("an open matching question about the trade blocks undo", async () => {
    const s = await setup();
    const r = await logTrade(s, { executions: [{ symbol: "TCS", side: "buy", quantity: 5, price: 4000, date: "2026-11-24" }] });
    await s.asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(await status(s, r.undo!.undoId)).toMatchObject({
      reason: "Can't undo: An open question about matching this trade to a broker fill depends on it.",
    });
  });

  test("another trader or journal can't see or use it; bad ids are not_found", async () => {
    const s = await setup();
    const { undo } = await logTrade(s);
    expect(await s.asB.query(api.undo.status, { undoIds: [undo!.undoId] })).toEqual([]);
    expect(await codeOf(s.asB.mutation(api.undo.undo, { undoId: undo!.undoId }))).toBe("not_found");
    expect(await codeOf(s.asB.query(api.undo.status, { journalId: s.journalId, undoIds: [undo!.undoId] }))).toBe("not_found");
    expect(await codeOf(s.asA.mutation(api.undo.undo, { undoId: "nonsense" }))).toBe("not_found");
    const other = await s.asA.mutation(api.journals.create, { name: "Swing" });
    expect(await s.asA.query(api.undo.status, { journalId: other.journalId, undoIds: [undo!.undoId] })).toEqual([]);
    expect(await codeOf(s.asA.mutation(api.undo.undo, { journalId: other.journalId, undoId: undo!.undoId }))).toBe("not_found");
    expect(await codeOf(s.t.query(api.undo.status, { journalId: s.journalId, undoIds: [] }))).toBe("unauthenticated");
    expect((await status(s, undo!.undoId)).state).toBe("available");
  });
});
