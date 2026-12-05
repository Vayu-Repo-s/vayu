/// <reference types="vite/client" />
// Feature 9 (backend.md §7.21) through the agent: create_workbook (asking when a strategy is ambiguous, refining in
// chat), list_tags and tag_trades on the save card. Kept apart from workbooks.test.ts: ExcelJS loaded in the same
// test file breaks convex-test's timers for agent turns (production renders in a Node action, workbookXlsx.ts).
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setLanguageModelForTesting } from "./journalAgent";
import { toolRow } from "./lib/toolRows";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal } from "../test/journalClient";
import { withAutoSave } from "../test/saves";
import orbCsv from "./fixtures/zerodha_orb.csv?raw";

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

type Step = { tool: string; input: unknown } | { text: string };
type PromptMessage = { role: string; content: { type: string; output?: { value: unknown } }[] | string };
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
async function turn(s: S, prompt: string, steps: Step[]) {
  const model = script(steps);
  await s.asA.mutation(api.chat.sendMessage, { prompt });
  await s.t.finishAllScheduledFunctions(() => {});
  const p = model.doStreamCalls.at(-1)!.prompt;
  const lastUser = p.map((m) => m.role).lastIndexOf("user");
  return p
    .slice(lastUser + 1)
    .filter((m) => m.role === "tool")
    .flatMap((m) => (typeof m.content === "string" ? [] : m.content))
    .map((x) => x.output?.value ?? null) as Record<string, unknown>[];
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


beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wednesday 25 Nov 2026, 11:30 IST
});
afterEach(() => {
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("the agent", () => {
  test("asks when a strategy is ambiguous, then makes and refines the workbook", async () => {
    const s = await setup();
    await seed(s);
    const spec = { ...ORB_SPEC, filters: { tags: ["orb setup"] } };
    const asked = await turn(s, "Make me an ORB sheet for this month", [{ tool: "create_workbook", input: spec }, { text: "Which tag?" }]);
    expect(asked[0]).toMatchObject({ status: "needs_choice", unclear: [{ asked: "orb setup", candidates: ["ORB"] }], knownTags: ["scalp", "ORB"] });
    expect(await s.asA.query(api.workbooks.list, {})).toEqual([]);
    expect(toolRow({ type: "tool-create_workbook", state: "output-available", input: spec, output: asked[0] })).toMatchObject({
      label: "Need to know which strategy you mean",
      hidden: false,
    });

    const made = await turn(s, "The ORB tag", [{ tool: "create_workbook", input: ORB_SPEC }, { text: "Done." }]);
    expect(made[0]).toMatchObject({ status: "saved", version: 1, tradeCount: 2, fillCount: 7, title: "ORB November", sheets: [{ name: "Weekly P&L", rows: 2 }, { name: "Trades", rows: 7 }, { name: "Notes", rows: 2 }] });
    const row = toolRow({ type: "tool-create_workbook", state: "output-available", input: ORB_SPEC, output: made[0] });
    expect(row).toMatchObject({ hidden: true, kind: "read", evidence: { workbookId: made[0].workbookId } });
    const wb = (await s.asA.query(api.workbooks.list, {}))[0];
    expect(wb.threadId).toEqual(expect.any(String));

    const refined = await turn(s, "Group it by day instead", [
      { tool: "create_workbook", input: { ...ORB_SPEC, workbookId: made[0].workbookId, sheets: [{ kind: "pnl", name: "Daily P&L", groupBy: "day" }] } },
      { text: "Updated." },
    ]);
    expect(refined[0]).toMatchObject({ status: "saved", version: 2, workbookId: made[0].workbookId, sheets: [{ name: "Daily P&L", rows: 10 }] });
    expect(await s.asA.query(api.workbooks.list, {})).toHaveLength(1);
  });

  test("tag_trades waits on the save card; approving writes the tags", async () => {
    const s = await setup();
    const ids = await seed(s);
    const r = await turn(s, "Tag the 17th INFY buy as ORB too", [{ tool: "tag_trades", input: { executionIds: [ids.infyBuy17], add: ["ORB"] } }, { text: "Approve it on the card." }]);
    expect(r[0]).toMatchObject({ status: "pending_approval", title: "Tag trade" });
    expect((r[0].lines as string[]).join("\n")).toContain("ORB");
    expect((await s.asA.query(api.sheet.rows, { fromDate: "2026-11-17", toDate: "2026-11-17" })).fills[0].tags).toEqual(["scalp"]);
    await s.asA.mutation(api.proposals.approve, { proposalId: r[0].proposalId as Id<"proposals"> });
    expect((await s.asA.query(api.sheet.rows, { fromDate: "2026-11-17", toDate: "2026-11-17" })).fills[0].tags).toEqual(["scalp", "ORB"]);

    await withAutoSave(s.t);
    const list = await turn(s, "What tags do I have?", [{ tool: "list_tags", input: {} }, { text: "ORB and scalp." }]);
    expect((list[0].tags as string[]).sort()).toEqual(["ORB", "scalp"]);
  });

});
