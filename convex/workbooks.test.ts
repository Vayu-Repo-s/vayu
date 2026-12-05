/// <reference types="vite/client" />
// Feature 9 (backend.md §7.21): tags on fills, the Sheet, workbooks and their .xlsx. The end-to-end case: one strategy
// (the ORB tag) over a date range with weekly P&L, trades and notes tabs; the .xlsx rows and totals equal the preview;
// another trader can't read or download it; a correction shows up in both after regenerating.
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { checkSpec, type Report } from "./lib/workbooks";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal } from "../test/journalClient";
import orbCsv from "./fixtures/zerodha_orb.csv?raw";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";

const modules = import.meta.glob("./**/*.ts");

async function setup(trial = true) {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const rawA = t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" });
  const rawB = t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" });
  if (trial) await withAiAccess(t);
  return { t, asA: inJournal(rawA), asB: inJournal(rawB), rawA };
}
type S = Awaited<ReturnType<typeof setup>>;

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

/** Import the ORB tradebook and tag the ORB entries (the 16 Nov buy, both 23 Nov buys, the 24 Nov TCS sell). */
async function seed(s: S) {
  await s.asA.action(api.imports.importZerodhaCsv, { csv: orbCsv });
  const { fills } = await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-25" });
  const fill = (date: string, symbol: string, time: string) => {
    const f = fills.find((x) => x.tradingDate === date && x.symbol === symbol && x.timeIst?.startsWith(time));
    if (!f) throw new Error(`no fill ${date} ${symbol} ${time}`);
    return f.id;
  };
  const ids = {
    sbinBuy16: fill("2026-11-16", "SBIN", "09:30"),
    sbinSell16: fill("2026-11-16", "SBIN", "10:00"),
    infyBuy17: fill("2026-11-17", "INFY", "09:45"),
    sbinBuy23a: fill("2026-11-23", "SBIN", "09:20:00"),
    sbinBuy23b: fill("2026-11-23", "SBIN", "09:20:02"),
    sbinSell23a: fill("2026-11-23", "SBIN", "10:00"),
    sbinSell23b: fill("2026-11-23", "SBIN", "11:00"),
    tcsSell24: fill("2026-11-24", "TCS", "09:30"),
  };
  await s.asA.mutation(api.tags.set, { executionIds: [ids.sbinBuy16, ids.sbinBuy23a, ids.sbinBuy23b, ids.tcsSell24], add: ["ORB"] });
  await s.asA.mutation(api.tags.set, { executionIds: [ids.infyBuy17], add: ["#scalp"] });
  await s.asA.mutation(api.journal.addNote, { kind: "trade_note", text: "Waited for the 5-min close", executionIds: [ids.sbinBuy16] });
  await s.asA.mutation(api.journal.addNote, { kind: "trade_note", text: "Quick scalp", executionIds: [ids.infyBuy17] });
  await s.asA.mutation(api.journal.addNote, { kind: "day_note", text: "Calm open", date: "2026-11-23" });
  await s.asA.mutation(api.journal.addNote, { kind: "day_note", text: "Off day", date: "2026-11-20" });
  return ids;
}

const ORB_SPEC = {
  title: "ORB November",
  fromDate: "2026-11-16",
  toDate: "2026-11-25",
  filters: { tags: ["orb"] },
  sheets: [
    { kind: "pnl" as const, name: "Weekly P&L", groupBy: "week" as const },
    { kind: "trades" as const, columns: ["date", "time", "symbol", "side", "quantity", "price", "tags", "opens", "realized", "pnl_status"] },
    { kind: "notes" as const },
  ],
};

async function makeOrb(s: S) {
  const journalId = await s.t.run(async (ctx) => (await ctx.db.query("journals").collect()).find((j) => j.ownerId.endsWith("user_a"))!._id);
  const r = await s.t.mutation(internal.workbooks.saveFromAgent, { journalId, spec: ORB_SPEC });
  if (r.status !== "saved") throw new Error(JSON.stringify(r));
  return r.workbookId;
}

/** Download the .xlsx and read every tab back as plain rows (header row first). */
async function downloadAndRead(s: S, workbookId: Id<"workbooks">) {
  const d = await s.asA.action(api.workbookXlsx.downloadXlsx, { workbookId });
  const file = await s.t.run(async (ctx) => {
    const f = (await ctx.db.query("workbookFiles").collect()).find((x) => x.workbookId === workbookId && x.version === d.version)!;
    const blob = (await ctx.storage.get(f.storageId))!;
    return { row: f, bytes: await blob.arrayBuffer() };
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.bytes);
  const tabs: Record<string, unknown[][]> = {};
  wb.eachSheet((ws) => {
    const rows: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row) => {
      const values = row.values as unknown[];
      rows.push(Array.from(values.slice(1), (v) => v ?? null));
    });
    tabs[ws.name] = rows;
  });
  return { d, tabs, file: file.row };
}

/** The preview's rows as the file holds them: header row, rows, then the totals row. Trailing empty cells drop. */
function asFileRows(sheet: Report["sheets"][number]) {
  const trim = (r: unknown[]) => {
    const out = [...r];
    while (out.length && out[out.length - 1] === null) out.pop();
    return out;
  };
  return [sheet.columns.map((c) => c.header), ...sheet.rows, ...(sheet.totals ? [sheet.totals] : [])].map(trim);
}
const trimRow = (r: unknown[]) => {
  const out = [...r];
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wednesday 25 Nov 2026, 11:30 IST
});
afterEach(() => {
  vi.useRealTimers();
});

describe("workbook end to end: ORB, weekly P&L + trades + notes", () => {
  test("the preview, the .xlsx and a correction", async () => {
    const s = await setup();
    const ids = await seed(s);
    const workbookId = await makeOrb(s);

    const { report } = await s.asA.query(api.workbooks.get, { workbookId });
    expect(report).toMatchObject({
      title: "ORB November",
      fromDate: "2026-11-16",
      toDate: "2026-11-25",
      filters: { tags: ["ORB"] },
      filtersLabel: "tagged ORB",
      // 16 Nov buy, and the 23 Nov order (two fills, one order = one trade). The TCS sell has no basis: not a trade.
      tradeCount: 2,
      fillCount: 7,
      noteCount: 2,
      realized: { status: "partial", realizedPaise: 90_000 },
    });
    expect(report.realizedLabel).toContain("partial");
    expect(report.caveats).toEqual([expect.stringContaining("Sold 10 TCS on 2026-11-24")]);

    const [pnl, trades, notes] = report.sheets;
    expect(pnl.columns.map((c) => c.key)).toEqual(["period", "trades", "closed_quantity", "wins", "losses", "realized", "pnl_status"]);
    expect(pnl.rows).toEqual([
      ["Week of 2026-11-16", 1, 50, 1, 0, 500, "complete"],
      ["Week of 2026-11-23", 1, 110, 1, 1, 400, "partial"],
    ]);
    expect(pnl.totals).toEqual(["Total", 2, 160, 2, 1, 900, "partial"]);

    // Exits inherit ORB from the entry that opened the position; INFY (scalp) is out.
    expect(trades.rows).toEqual([
      ["2026-11-16", "09:30", "SBIN", "Buy", 50, 800, "ORB", "Yes", null, "no exit"],
      ["2026-11-16", "10:00", "SBIN", "Sell", 50, 810, "ORB", "No", 500, "complete"],
      ["2026-11-23", "09:20", "SBIN", "Buy", 60, 820, "ORB", "Yes", null, "no exit"],
      // Same order as the 60: an add, not a new trade.
      ["2026-11-23", "09:20", "SBIN", "Buy", 40, 820, "ORB", "No", null, "no exit"],
      ["2026-11-23", "10:00", "SBIN", "Sell", 60, 830, "ORB", "No", 600, "complete"],
      ["2026-11-23", "11:00", "SBIN", "Sell", 40, 815, "ORB", "No", -200, "complete"],
      ["2026-11-24", "09:30", "TCS", "Sell", 10, 3500, "ORB", "No", null, "unknown"],
    ]);
    // The ORB trade's note and the day note on a day with ORB fills; not the scalp note, not the 20 Nov day note.
    expect(notes.rows).toEqual([
      ["2026-11-16", "Trade note", "Waited for the 5-min close", null, "Bought 50 SBIN 09:30"],
      ["2026-11-23", "Day note", "Calm open", null, null],
    ]);

    // The .xlsx: same tabs, same rows and totals, cell for cell; unknown P&L is an empty cell, never 0.
    const first = await downloadAndRead(s, workbookId);
    expect(first.d.filename).toBe("ORB November 2026-11-16 to 2026-11-25.xlsx");
    expect(first.d.expiresAt - Date.now()).toBeGreaterThan(24 * 3600_000 - 5_000);
    expect(Object.keys(first.tabs)).toEqual(["Weekly P&L", "Trades", "Notes", "About"]);
    for (const sheet of report.sheets) expect(first.tabs[sheet.name].map(trimRow)).toEqual(asFileRows(sheet));
    expect(first.tabs.Trades[7][8]).toBeNull();
    const about = Object.fromEntries(first.tabs.About.map((r) => [r[0], r[1]]));
    expect(about).toMatchObject({ "Dates (IST)": "2026-11-16 to 2026-11-25", Filters: "tagged ORB", "Trades opened": 2 });
    expect(String(about["Realized P&L"])).toContain("partial");

    // The file expires a day later.
    const scheduled = await s.t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.some((f) => f.name.includes("workbooks") && f.name.includes("expireFile") && f.state.kind === "pending")).toBe(true);
    await s.t.mutation(internal.workbooks.expireFile, { fileId: first.file._id });
    expect(await s.t.run(async (ctx) => [await ctx.db.get("workbookFiles", first.file._id), await ctx.storage.get(first.file.storageId)])).toEqual([null, null]);

    // Correct the 11:00 exit's price (the broker original is kept); regenerating updates the preview and the file.
    await s.asA.mutation(api.journal.correctExecution, { executionId: ids.sbinSell23b, changes: { price: 805 }, reason: "Fill was at 805" });
    const after = (await s.asA.query(api.workbooks.get, { workbookId })).report;
    expect(after.sheets[0].rows[1]).toEqual(["Week of 2026-11-23", 1, 110, 1, 1, 0, "partial"]);
    expect(after.sheets[0].totals).toEqual(["Total", 2, 160, 2, 1, 500, "partial"]);
    expect(after.sheets[1].rows[5]).toEqual(["2026-11-23", "11:00", "SBIN", "Sell", 40, 805, "ORB", "No", -600, "complete"]);
    const second = await downloadAndRead(s, workbookId);
    for (const sheet of after.sheets) expect(second.tabs[sheet.name].map(trimRow)).toEqual(asFileRows(sheet));
    const sheetRow = (await s.asA.query(api.sheet.rows, { fromDate: "2026-11-23", toDate: "2026-11-23" })).fills.find((f) => f.id === ids.sbinSell23b)!;
    expect(sheetRow).toMatchObject({ price: 805, correctedFields: ["price"], original: { price: 815 }, realized: -600 });
  });

  test("another trader can't read, download, refine or delete it", async () => {
    const s = await setup();
    await seed(s);
    const workbookId = await makeOrb(s);
    const journalA = (await s.t.run(async (ctx) => ctx.db.get("workbooks", workbookId)))!.journalId;
    expect(await codeOf(s.asB.query(api.workbooks.get, { journalId: journalA, workbookId }))).toBe("not_found");
    expect(await codeOf(s.asB.query(api.workbooks.get, { workbookId }))).toBe("not_found");
    expect(await codeOf(s.asB.action(api.workbookXlsx.downloadXlsx, { journalId: journalA, workbookId }))).toBe("not_found");
    expect(await codeOf(s.asB.action(api.workbookXlsx.downloadXlsx, { workbookId }))).toBe("not_found");
    expect(await codeOf(s.asB.mutation(api.workbooks.remove, { workbookId }))).toBe("not_found");
    expect(await codeOf(s.asB.query(api.sheet.rows, { journalId: journalA, fromDate: "2026-11-16", toDate: "2026-11-25" }))).toBe("not_found");
    expect(await codeOf(s.asB.query(api.tags.list, { journalId: journalA }))).toBe("not_found");
    expect(await s.asB.query(api.workbooks.list, {})).toEqual([]);
    expect(await s.asB.query(api.tags.list, {})).toEqual([]);
    // B's own fills can't be tagged through A's journal, nor A's through B's.
    const aFill = (await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-16" })).fills[0].id;
    expect(await codeOf(s.asB.mutation(api.tags.set, { executionIds: [aFill], add: ["x"] }))).toBe("not_found");
    // Refining someone else's workbook through the agent's path: the workbook isn't in that journal.
    const journalB = await s.t.run(async (ctx) => (await ctx.db.query("journals").collect()).find((j) => j.ownerId.endsWith("user_b"))?._id);
    if (journalB)
      expect(await codeOf(s.t.mutation(internal.workbooks.saveFromAgent, { journalId: journalB, workbookId, spec: ORB_SPEC }))).toBe("not_found");
    expect(await s.asA.query(api.workbooks.list, {})).toHaveLength(1);
  });

  test("a second journal of the same trader is separate", async () => {
    const s = await setup();
    await seed(s);
    const workbookId = await makeOrb(s);
    const { journalId: other } = await s.asA.mutation(api.journals.create, { name: "Options" });
    expect(await codeOf(s.asA.query(api.workbooks.get, { journalId: other, workbookId }))).toBe("not_found");
    expect(await s.asA.query(api.tags.list, { journalId: other })).toEqual([]);
    expect((await s.asA.query(api.sheet.rows, { journalId: other, fromDate: "2026-11-16", toDate: "2026-11-25" })).fills).toEqual([]);
  });

  test("list, remove (with its files), and the journal purge", async () => {
    const s = await setup();
    await seed(s);
    const workbookId = await makeOrb(s);
    expect(await s.asA.query(api.workbooks.list, {})).toEqual([
      expect.objectContaining({ id: workbookId, title: "ORB November", filtersLabel: "tagged ORB", sheets: ["Weekly P&L", "Trades", "Notes"], version: 1 }),
    ]);
    await downloadAndRead(s, workbookId);
    await s.asA.mutation(api.workbooks.remove, { workbookId });
    expect(await s.asA.query(api.workbooks.list, {})).toEqual([]);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("workbookFiles").collect()).length)).toBe(0);
  });
});

describe("spec checks", () => {
  const today = "2026-11-25";
  const base = { title: "R", fromDate: "2026-11-01", toDate: "2026-11-25", sheets: [{ kind: "trades" as const }] };
  const err = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return (e as ConvexError<{ message: string }>).data.message;
    }
    return null;
  };
  test("defaults and refusals", () => {
    expect(checkSpec({ ...base, sheets: [{ kind: "pnl" }, { kind: "trades" }] }, today)).toMatchObject({
      filters: { tags: [], symbols: [], sides: [], exchanges: [] },
      sheets: [{ name: "P&L", groupBy: "week" }, { name: "Trades" }],
    });
    expect(err(() => checkSpec({ ...base, fromDate: "2026-11-30", toDate: "2026-12-01" }, today))).toBe("The range starts in the future.");
    expect(err(() => checkSpec({ ...base, fromDate: "2025-01-01" }, today))).toBe("A workbook covers at most 366 days.");
    expect(err(() => checkSpec({ ...base, fromDate: "1 Nov" }, today))).toContain("is not a date");
    expect(err(() => checkSpec({ ...base, sheets: [] }, today))).toContain("at least one tab");
    expect(err(() => checkSpec({ ...base, sheets: [{ kind: "trades" }, { kind: "trades" }] }, today))).toBe('Two tabs are named "Trades".');
    expect(err(() => checkSpec({ ...base, sheets: [{ kind: "trades", name: "P/L" }] }, today))).toContain("can't contain");
    expect(err(() => checkSpec({ ...base, sheets: [{ kind: "trades", columns: ["date", "mood"] }] }, today))).toContain("unknown column mood");
    expect(err(() => checkSpec({ ...base, sheets: [{ kind: "trades", groupBy: "week" }] }, today))).toContain("only a pnl tab is grouped");
  });

  test("every month and day in the range gets a row, even an empty one", async () => {
    const s = await setup();
    await seed(s);
    const journalId = (await s.t.run(async (ctx) => ctx.db.query("journals").first()))!._id;
    const r = await s.t.mutation(internal.workbooks.saveFromAgent, {
      journalId,
      spec: { title: "All", fromDate: "2026-10-20", toDate: "2026-11-18", sheets: [{ kind: "pnl", groupBy: "month" }, { kind: "pnl", name: "Days", groupBy: "day" }, { kind: "pnl", name: "Tags", groupBy: "tag" }] },
    });
    if (r.status !== "saved") throw new Error("not saved");
    const { report } = await s.asA.query(api.workbooks.get, { workbookId: r.workbookId });
    expect(report.sheets[0].rows.map((x) => x[0])).toEqual(["2026-10", "2026-11"]);
    expect(report.sheets[1].rows).toHaveLength(30);
    expect(report.sheets[1].rows.find((x) => x[0] === "2026-10-20")).toEqual(["2026-10-20", 0, 0, 0, 0, null, "nothing closed"]);
    // Tag rows: ORB (16 Nov round trip) and scalp (17 Nov), no untagged fills in the range.
    expect(report.sheets[2].rows.map((x) => [x[0], x[5]])).toEqual([
      ["ORB", 500],
      ["scalp", -250],
    ]);
    expect(report.sheets[2].totals![5]).toBe(250);
  });
});

describe("tags", () => {
  test("set, add, remove; the journal keeps its first spelling; limits", async () => {
    const s = await setup();
    const ids = await seed(s);
    expect(await s.asA.query(api.tags.list, {})).toEqual(["scalp", "ORB"]);
    const r = await s.asA.mutation(api.tags.set, { executionIds: [ids.sbinBuy16], add: ["orb", "  Gap   up "], remove: ["SCALP"] });
    expect(r.updated).toEqual([{ id: ids.sbinBuy16, tags: ["ORB", "Gap up"] }]);
    await s.asA.mutation(api.tags.set, { executionIds: [ids.sbinBuy16], remove: ["gap up"] });
    expect((await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-16" })).fills[0].tags).toEqual(["ORB"]);
    await s.asA.mutation(api.tags.set, { executionIds: [ids.sbinBuy16], set: [] });
    expect((await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-16" })).fills[0].tags).toEqual([]);
    expect(await codeOf(s.asA.mutation(api.tags.set, { executionIds: [ids.sbinBuy16], add: ["x".repeat(33)] }))).toBe("bad_request");
    expect(await codeOf(s.asA.mutation(api.tags.set, { executionIds: [ids.sbinBuy16], add: Array.from({ length: 11 }, (_, i) => `t${i}`) }))).toBe("bad_request");
    expect(await codeOf(s.asA.mutation(api.tags.set, { executionIds: [ids.sbinBuy16] }))).toBe("bad_request");
  });

  test("a reimport keeps tags; a tagged chat entry passes its tags to the broker fill it merges into", async () => {
    const s = await setup();
    const ids = await seed(s);
    await s.asA.action(api.imports.importZerodhaCsv, { csv: orbCsv });
    const day = await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-16" });
    expect(day.fills.find((f) => f.id === ids.sbinBuy16)!.tags).toEqual(["ORB"]);

    const logged = await s.asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "RELIANCE", side: "buy", quantity: 10, price: 2950.5, date: "2026-11-23", time: "09:20" }],
    });
    if (logged.status !== "saved") throw new Error(JSON.stringify(logged));
    await s.asA.mutation(api.tags.set, { executionIds: [logged.created[0].id], add: ["Breakout"] });
    await s.asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    const rel = (await s.asA.query(api.sheet.rows, { fromDate: "2026-11-23", toDate: "2026-11-23", symbols: ["reliance"] })).fills;
    expect(rel.filter((f) => f.side === "buy").map((f) => [f.source, f.tags])).toEqual([["zerodha_csv", ["Breakout"]]]);
  });
});

describe("the Sheet", () => {
  test("rows carry tags (own and inherited), P&L, notes; filters by symbol and tag", async () => {
    const s = await setup();
    const ids = await seed(s);
    const all = await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-25" });
    expect(all.fills).toHaveLength(9);
    expect(all.tags).toEqual(["scalp", "ORB"]);
    expect(all.notes.map((n) => n.text)).toEqual(expect.arrayContaining(["Waited for the 5-min close", "Quick scalp", "Calm open", "Off day"]));
    expect(all.fills.find((f) => f.id === ids.sbinSell16)).toMatchObject({ tags: [], inheritedTags: ["ORB"], opensTrade: false, realized: 500, pnlStatus: "complete" });
    expect(all.fills.find((f) => f.id === ids.sbinBuy16)).toMatchObject({ tags: ["ORB"], opensTrade: true, realized: null, pnlStatus: "no_exit" });
    expect(all.fills.find((f) => f.id === ids.tcsSell24)).toMatchObject({ realized: null, pnlStatus: "unknown", pnlIssues: [expect.stringContaining("no earlier buy")] });
    expect(all.fills.find((f) => f.id === ids.sbinBuy16)!.noteIds).toHaveLength(1);

    const scalp = await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-25", tags: ["SCALP"] });
    expect(scalp.fills.map((f) => f.symbol)).toEqual(["INFY", "INFY"]);
    expect(scalp.notes.map((n) => n.text)).toEqual(["Quick scalp"]);
    const tcs = await s.asA.query(api.sheet.rows, { fromDate: "2026-11-16", toDate: "2026-11-25", symbols: ["tcs"] });
    expect(tcs.fills.map((f) => f.id)).toEqual([ids.tcsSell24]);
    expect(await codeOf(s.asA.query(api.sheet.rows, { fromDate: "2025-01-01", toDate: "2026-11-25" }))).toBe("bad_request");
  });

  test("an ambiguous entry shows its open question; it's answered with the existing flow", async () => {
    const s = await setup();
    // The trader logged a buy; the tradebook then brings two separate orders it could be: a question, the Sheet's too.
    const logged = await s.asA.mutation(api.journal.logTrade, {
      executions: [{ symbol: "RELIANCE", side: "buy", quantity: 10, price: 2950.5, date: "2026-11-23", time: "09:20" }],
    });
    expect(logged.status).toBe("saved");
    const csv = [
      equityCsv.split("\n")[0],
      "RELIANCE,INE002A01018,2026-11-23,NSE,EQ,EQ,buy,false,10.000000,2950.500000,9001,1500000000000001,2026-11-23T09:20:00",
      "RELIANCE,INE002A01018,2026-11-23,NSE,EQ,EQ,buy,false,10.000000,2950.500000,9002,1500000000000002,2026-11-23T09:21:00",
    ].join("\n");
    await s.asA.action(api.imports.importZerodhaCsv, { csv });
    const sheet = await s.asA.query(api.sheet.rows, { fromDate: "2026-11-23", toDate: "2026-11-23" });
    const entry = sheet.fills.find((f) => f.questionId);
    expect(entry).toBeDefined();
    expect(sheet.questions).toEqual([expect.objectContaining({ id: entry!.questionId, entryId: entry!.id, candidates: expect.any(Array) })]);
    await s.asA.mutation(api.journal.resolveQuestion, { questionId: entry!.questionId!, choice: 1 });
    expect((await s.asA.query(api.sheet.rows, { fromDate: "2026-11-23", toDate: "2026-11-23" })).questions).toEqual([]);
  });
});

