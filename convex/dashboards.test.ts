/// <reference types="vite/client" />
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import type { LibrarySpec } from "@openuidev/lang-core";
import { OpenUIClient } from "@openuidev/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { setLanguageModelForTesting } from "./journalAgent";
import { dataTools, setDashboardsForTesting, type DashboardContext } from "./lib/dashboards";
import weeksCsv from "./fixtures/zerodha_review_weeks.csv?raw";
import spec from "./openui/dashboardSpec.json";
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
type Client = Awaited<ReturnType<typeof setup>>["asA"];

/**
 * A stand-in for OpenUI Cloud: records requests and keeps artifacts per owner. dash_1 belongs to user_a.
 * `gate` holds builds until released; `failNext` makes the next build fail with that HTTP status.
 */
function fakeCloud() {
  const requests: { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null }[] = [];
  const artifacts = new Map<string, { owner: string; name: string }>([["dash_1", { owner: "user_a", name: "This week" }]]);
  const state: { next: number; gate: Promise<void> | null; failNext: number | null } = { next: 2, gate: null, failNext: null };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const notFound = () => json(404, { error: { code: "not_found", message: "Artifact not found" } });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    requests.push({ method, path: url.pathname, query: url.searchParams, body });
    if (url.pathname === "/v1/dashboard/chat/completions") {
      if (state.gate) await state.gate;
      if (state.failNext) {
        const status = state.failNext;
        state.failNext = null;
        return json(status, { error: { code: "insufficient_balance", message: "Insufficient balance" } });
      }
      const user = String(body?.user_id);
      const system = String((body?.messages as { content: string }[])[0].content);
      const editId = /"id":"(dash_[A-Za-z0-9_]+)"/.exec(system)?.[1];
      if (editId) {
        if (artifacts.get(editId)?.owner !== user) return notFound();
        return json(200, { artifact_id: editId, choices: [{ finish_reason: "stop", message: { role: "assistant", content: `Updating the dashboard.\n]]>openui:content?artifact_id=${editId}&type=dashboard&version=2\n` } }] });
      }
      const id = `dash_${state.next++}`;
      artifacts.set(id, { owner: user, name: [...system.matchAll(/"title":"([^"]*)"/g)].at(-1)?.[1] ?? "Dashboard" });
      return json(200, { artifact_id: id, choices: [{ finish_reason: "stop", message: { role: "assistant", content: `Started the dashboard.\n]]>openui:content?artifact_id=${id}&type=dashboard&version=1\n` } }] });
    }
    const m = /^\/v1\/artifacts\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const a = artifacts.get(m[1]);
      if (!a || a.owner !== url.searchParams.get("user_id")) return notFound();
      if (method === "DELETE") {
        artifacts.delete(m[1]);
        return json(200, { deleted: true });
      }
      return json(200, { id: m[1], kind: "dashboard", name: a.name, content: "root = Dashboard([])", is_owner: true, is_editable: true, created_at: 1 });
    }
    if (url.pathname === "/v1/frontend-tokens") return json(200, { token: `fct_${body?.user_id}`, expires_at: 2_000_000_000 });
    return json(404, { error: { code: "not_found", message: "unexpected" } });
  };
  const client = new OpenUIClient({ apiKey: "test-key", fetch: fetchFn });
  const dashboards = client.defineDashboard<DashboardContext>({
    library: spec as unknown as LibrarySpec,
    model: "openai/gpt-5.4",
    tools: dataTools,
  });
  setDashboardsForTesting(dashboards, client);
  const builds = () => requests.filter((r) => r.path === "/v1/dashboard/chat/completions");
  return { requests, artifacts, state, builds };
}

async function seeded() {
  const s = await setup();
  await s.asA.action(api.imports.importZerodhaCsv, { csv: weeksCsv });
  const p = await s.asA.mutation(api.habits.proposeTradeLimit, { startDate: "2026-11-23" });
  await s.asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
  return s;
}
const run = (c: Client, name: string, args: Record<string, unknown> = {}, id?: string) =>
  c.action(api.dashboards.interpret, { request: { name, arguments: args, ...(id ? { id } : {}) } }) as Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wed 25 Nov 2026, 11:30 IST
});
afterEach(() => {
  setDashboardsForTesting(null);
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("dashboard data (interpreter)", () => {
  test("weekly trade limit and weekly P&L, with existing semantics", async () => {
    const { asA } = await seeded();
    fakeCloud();
    const limit = await run(asA, "get_trade_limit_week", { date: "2026-11-24" });
    expect(limit).toMatchObject({
      tracking: true,
      weekStart: "2026-11-23",
      currentLimit: 3,
      shortResult: "Stopped at the limit on 1 of 1 day you reached it",
      limitChangeNote: null,
      resultLabel: "Stopped at three on 1 of 1 day you reached three.",
    });
    expect(limit.days.map((d: { date: string; trades: number; status: string }) => [d.date, d.trades, d.status])).toEqual([
      ["2026-11-23", 2, "under_limit"],
      ["2026-11-24", 3, "stopped_at_limit"],
      ["2026-11-25", 2, "under_limit"],
    ]);
    expect(limit.days[1]).toMatchObject({ mayBeIncomplete: true, incompleteReason: expect.stringContaining("HDFCBANK sell 15") });

    const pnl = await run(asA, "get_weekly_pnl", { date: "" }); // unset filter = current week
    expect(pnl).toMatchObject({ weekStart: "2026-11-23", realizedRupees: 1337.5, pnlStatus: "partial", chargesIncluded: false });
    const day = (d: string) => pnl.days.find((x: { date: string }) => x.date === d);
    expect(day("2026-11-23")).toMatchObject({ realizedRupees: 205, pnlStatus: "complete" });
    expect(day("2026-11-27")).toMatchObject({ realizedRupees: null, pnlStatus: "none", pnlLabel: "No realized P&L (no positions closed)" });
    expect(pnl.unknownPnl.map((u: { symbol: string }) => u.symbol).sort()).toEqual(["CRUDEOIL26DECFUT", "HDFCBANK"]);

    const cal = await run(asA, "get_pnl_calendar", { month: null });
    expect(cal).toMatchObject({ month: "2026-11", realizedRupees: 1337.5 });
    expect(cal.days).toHaveLength(30);
  });

  test("a correction changes the figures on the next load, with no dashboard call", async () => {
    const { asA } = await seeded();
    const { requests } = fakeCloud();
    const before = await run(asA, "get_weekly_pnl", { date: "2026-11-24" });
    const infySell = (await asA.query(api.review.getDayReview, { date: "2026-11-24" })).executions.find((e) => e.symbol === "INFY")!;
    await asA.mutation(api.journal.correctExecution, { executionId: infySell.id, changes: { price: 1830 } });
    const after = await run(asA, "get_weekly_pnl", { date: "2026-11-24" });
    expect(after.realizedRupees - before.realizedRupees).toBeCloseTo(1000, 2);
    expect(requests).toEqual([]); // data loads never call OpenUI Cloud: the layout isn't regenerated
  });

  test("each trader gets only their own data; signed-out calls are refused", async () => {
    const { t, asA, asB } = await seeded();
    fakeCloud();
    expect(await run(asB, "get_trade_limit_week", { date: "2026-11-24" })).toMatchObject({ tracking: false, days: [], countedTrades: [] });
    expect(await run(asB, "get_weekly_pnl", { date: "2026-11-24" })).toMatchObject({ realizedRupees: null, pnlStatus: "none", byInstrument: [] });
    await expect(t.action(api.dashboards.interpret, { journalId: await journalOf(asA), request: { name: "get_weekly_pnl" } })).rejects.toThrow(/sign/i);
    await expect(run(asB, "not_a_tool")).rejects.toThrow(/Unknown tool/);
  });

  test("frontend token is minted for the signed-in trader's own id", async () => {
    const { asA, asB } = await setup();
    fakeCloud();
    expect(await asA.action(api.dashboards.frontendToken, {})).toEqual({ token: "fct_user_a", expires_at: 2_000_000_000 });
    expect((await asB.action(api.dashboards.frontendToken, {})).token).toBe("fct_user_b");
  });
});

// ---- Chat tools --------------------------------------------------------------------

type PromptMessage = { role: string; content: { type: string; output?: { value: unknown } }[] | string };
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
function toolResults(model: ReturnType<typeof script>) {
  const prompt = model.doStreamCalls.at(-1)!.prompt;
  const lastUser = prompt.map((m) => m.role).lastIndexOf("user");
  return prompt
    .slice(lastUser + 1)
    .filter((m) => m.role === "tool")
    .flatMap((m) => (typeof m.content === "string" ? [] : m.content))
    .map((p) => p.output?.value ?? null);
}

describe("dashboard tools in chat", () => {
  test("edit_dashboard with no id edits the main dashboard; the first edit builds it", async () => {
    const { t, asA, asB } = await seeded();
    const { builds, requests } = fakeCloud();

    // No main dashboard yet: chatting from the Review page builds it with the request folded in.
    let model = script([{ tool: "edit_dashboard", input: { prompt: "Show trades opened per day as a line chart" } }, { text: "Done." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "show my trades as a line graph" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toContain("artifact_id=dash_2"); // OpenUI Cloud's response, unchanged
    const create = builds()[0];
    expect(create.body).toMatchObject({ model: "openai/gpt-5.4", user_id: "user_a" }); // Clerk user id, not the token identifier
    expect(JSON.stringify(create.body)).toContain("The trader also asked for: Show trades opened per day as a line chart");
    expect(JSON.stringify(create.body)).toContain("get_activity");
    expect(JSON.stringify(create.body)).not.toContain("clerk.test");
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_2" });

    // Next change, still no id and no dashboard open: edits dash_2 in place.
    vi.setSystemTime(new Date("2026-11-25T06:05:00Z"));
    model = script([{ tool: "edit_dashboard", input: { prompt: "Remove P&L; show only trades opened" } }, { text: "Done." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "remove P&L and just show how many trades I took" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toContain("Updating the dashboard");
    expect(builds()).toHaveLength(2);
    expect(String((builds()[1].body!.messages as { content: string }[])[0].content)).toContain('"id":"dash_2"');
    expect((await asA.query(api.dashboards.getMain, {})).lastEditedAt).toBeGreaterThanOrEqual(new Date("2026-11-25T06:05:00Z").getTime());

    // get_dashboard defaults to the main one; another trader can't read it.
    model = script([{ tool: "get_dashboard", input: {} }, { text: "ok" }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "what's on it?" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toMatchObject({ id: "dash_2", isEditable: true });

    model = script([{ tool: "get_dashboard", input: { id: "dash_2" } }, { text: "I can't open that dashboard." }]);
    await asB.mutation(api.chat.sendMessage, { prompt: "show me dashboard dash_2" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toMatchObject({ error: expect.stringMatching(/not found/i) });
    expect(requests.filter((r) => r.path === "/v1/artifacts/dash_2").map((r) => r.query.get("user_id"))).toEqual(["user_a", "user_b"]);
    expect(await asB.query(api.dashboards.getMain, {})).toMatchObject({ status: "none", dashboardId: null });

    // A malformed dashboard id in context is refused.
    await expect(asA.mutation(api.chat.sendMessage, { prompt: "x", context: { dashboardId: "../etc" } })).rejects.toThrow(/not a dashboard id/);
  });

  test("an edit whose main dashboard was deleted at OpenUI Cloud rebuilds it", async () => {
    const { t, asA } = await seeded();
    const { artifacts, builds } = fakeCloud();
    await asA.action(api.dashboards.ensureMain, {});
    artifacts.delete("dash_2");
    const model = script([{ tool: "edit_dashboard", input: { prompt: "Make the P&L a line chart" } }, { text: "Done." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "make the P&L a line chart" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toContain("artifact_id=dash_3");
    expect(builds()).toHaveLength(3); // create, failed edit, rebuild
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_3" });
  });

  test("reset_dashboard and an explicit open id", async () => {
    const { t, asA } = await seeded();
    const { artifacts } = fakeCloud();
    await asA.action(api.dashboards.ensureMain, {});
    let model = script([{ tool: "reset_dashboard", input: {} }, { text: "Back to the default." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "start over with the default dashboard" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toContain("artifact_id=dash_3");
    expect(artifacts.has("dash_2")).toBe(false);

    // The trader has an older dashboard open: the agent passes its id, and the main one is untouched.
    model = script([{ tool: "edit_dashboard", input: { id: "dash_1", prompt: "Add a month view" } }, { text: "Done." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "add a month view to it", context: { dashboardId: "dash_1" } });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toContain("artifact_id=dash_1");
    expect((await asA.query(api.dashboards.getMain, {})).dashboardId).toBe("dash_3");
  });

  test("without a key the tool reports it isn't configured, and getMain records it", async () => {
    const { t, asA } = await setup();
    const model = script([{ tool: "edit_dashboard", input: { prompt: "y" } }, { text: "Couldn't." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "dashboard please" });
    await t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toMatchObject({ error: expect.stringContaining("THESYS_API_KEY") });
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "failed", lastError: expect.stringContaining("THESYS_API_KEY") });
  });
});

describe("main dashboard", () => {
  test("ensureMain builds once, then returns the same one; each trader has their own", async () => {
    const { asA, asB } = await setup();
    const { builds } = fakeCloud();
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "none", dashboardId: null });
    const first = await asA.action(api.dashboards.ensureMain, {});
    expect(first).toMatchObject({ status: "ready", dashboardId: "dash_2", created: true, response: expect.stringContaining("artifact_id=dash_2") });
    expect(await asA.action(api.dashboards.ensureMain, {})).toEqual({ status: "ready", dashboardId: "dash_2", created: false, response: null });
    expect(builds()).toHaveLength(1);
    expect(JSON.stringify(builds()[0].body)).toContain("PeriodPicker");

    expect(await asB.action(api.dashboards.ensureMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_3" });
    expect(builds()[1].body).toMatchObject({ user_id: "user_b" });
    expect((await asA.query(api.dashboards.getMain, {})).dashboardId).toBe("dash_2");
  });

  test("two tabs at once: one builds, the other is told it's provisioning", async () => {
    const { asA } = await setup();
    const { state, builds } = fakeCloud();
    let release!: () => void;
    state.gate = new Promise((r) => (release = r));
    const tab1 = asA.action(api.dashboards.ensureMain, {});
    const tab2 = asA.action(api.dashboards.ensureMain, {});
    const firstBack = await Promise.race([tab1, tab2]);
    expect(firstBack).toEqual({ status: "provisioning", dashboardId: null });
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "provisioning", building: "create" });
    release();
    const results = await Promise.all([tab1, tab2]);
    expect(results.filter((r) => r.status === "ready")).toHaveLength(1);
    expect(builds()).toHaveLength(1);
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_2" });
  });

  test("a failed build is recorded and released; a stale lock is taken over", async () => {
    const { t, asA } = await setup();
    const { state } = fakeCloud();
    state.failNext = 402;
    await expect(asA.action(api.dashboards.ensureMain, {})).rejects.toThrow(/Insufficient balance/);
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "failed", dashboardId: null, lastError: "Insufficient balance" });
    expect(await asA.action(api.dashboards.ensureMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_2" }); // retry works

    // A build that crashed 6 minutes ago still holds the lock.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("dashboards").first())!;
      await ctx.db.patch(row._id, { status: "provisioning", lockId: "dead", lockedAt: Date.now() - 6 * 60_000, lockKind: "reset" });
    });
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_2", building: null });
    expect(await asA.action(api.dashboards.resetMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_3", created: true });
  });

  test("forceRebuild replaces a dashboard that's gone, and keeps one that isn't", async () => {
    const { asA } = await setup();
    const { artifacts, builds } = fakeCloud();
    await asA.action(api.dashboards.ensureMain, {});
    expect(await asA.action(api.dashboards.ensureMain, { forceRebuild: true })).toMatchObject({ status: "ready", dashboardId: "dash_2", created: false });
    artifacts.delete("dash_2");
    expect(await asA.action(api.dashboards.ensureMain, { forceRebuild: true })).toMatchObject({ status: "ready", dashboardId: "dash_3", created: true });
    expect(builds()).toHaveLength(2);
  });

  test("resetMain keeps the old one on screen until the new one is saved, then deletes it", async () => {
    const { asA } = await setup();
    const { artifacts, state } = fakeCloud();
    await asA.action(api.dashboards.ensureMain, {});
    let release!: () => void;
    state.gate = new Promise((r) => (release = r));
    const reset = asA.action(api.dashboards.resetMain, {});
    await new Promise((r) => setTimeout(r, 20));
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "provisioning", building: "reset", dashboardId: "dash_2" });
    expect(await asA.action(api.dashboards.resetMain, {})).toEqual({ status: "provisioning", dashboardId: "dash_2" });
    release();
    expect(await reset).toMatchObject({ status: "ready", dashboardId: "dash_3" });
    expect(artifacts.has("dash_2")).toBe(false);
    expect(await asA.query(api.dashboards.getMain, {})).toMatchObject({ status: "ready", dashboardId: "dash_3", lastError: null });
  });

  test("signed out is refused", async () => {
    const { t, asA } = await setup();
    fakeCloud();
    await expect(t.query(api.dashboards.getMain, { journalId: await journalOf(asA) })).rejects.toThrow(/sign/i);
    await expect(t.action(api.dashboards.ensureMain, { journalId: await journalOf(asA) })).rejects.toThrow(/sign/i);
    await expect(t.action(api.dashboards.resetMain, { journalId: await journalOf(asA) })).rejects.toThrow(/sign/i);
  });
});

describe("activity and any-period data", () => {
  test("get_activity counts trades opened without a trade limit", async () => {
    const { asA, asB } = await setup();
    await asA.action(api.imports.importZerodhaCsv, { csv: weeksCsv });
    fakeCloud();
    const a = await run(asA, "get_activity", { period: "" });
    expect(a).toMatchObject({ fromDate: "2026-11-23", toDate: "2026-11-29", period: "this_week", countingRule: "position_open_v1" });
    const day = (d: string) => a.days.find((x: { date: string }) => x.date === d);
    // Same counts as the three-trade limit (habits test: Mon 2, Tue 3, Wed 2), with no habit set up.
    expect([day("2026-11-23").tradesOpened, day("2026-11-24").tradesOpened, day("2026-11-25").tradesOpened]).toEqual([2, 3, 2]);
    expect(day("2026-11-24")).toMatchObject({ mayBeIncomplete: true, incompleteReason: expect.stringContaining("HDFCBANK sell 15") });
    expect(day("2026-11-27")).toMatchObject({ tradesOpened: 0, fills: 0, realizedRupees: null, pnlStatus: "none" });
    expect(a.totals).toMatchObject({ tradesOpened: 7, realizedRupees: 1337.5, pnlStatus: "partial" });
    expect(a.totals.fills).toBe(a.days.reduce((s: number, d: { fills: number }) => s + d.fills, 0));
    expect(a.bySymbol.reduce((s: number, x: { tradesOpened: number }) => s + x.tradesOpened, 0)).toBe(7);
    expect(a.days.every((d: { limit: number | null }) => d.limit === null)).toBe(true);

    const limit = await run(asA, "get_trade_limit", { period: "this_week" });
    expect(limit).toMatchObject({ tracking: false, days: [], currentLimit: null, shortResult: "No trade limit tracked for this period", limitChangeNote: null });

    expect((await run(asB, "get_activity", {})).totals).toMatchObject({ tradesOpened: 0, fills: 0, realizedRupees: null });
  });

  test("get_activity days carry each day's limit, aligned by date with every day of the period", async () => {
    const { asA, asB } = await seeded();
    fakeCloud();
    const a = await run(asA, "get_activity", { period: "this_month" });
    const limit = await run(asA, "get_trade_limit", { period: "this_month" });
    expect(a.days).toHaveLength(30);
    expect(limit.tracking).toBe(true);
    expect(limit.days.length).toBeGreaterThan(0);
    expect(limit.days.length).toBeLessThan(30);
    const tracked = new Map(limit.days.map((d: { date: string; limit: number }) => [d.date, d.limit]));
    for (const d of a.days as { date: string; limit: number | null }[]) expect(d.limit).toBe(tracked.get(d.date) ?? null);
    // Another trader never sees this trader's limit.
    expect((await run(asB, "get_activity", { period: "this_month" })).days.every((d: { limit: number | null }) => d.limit === null)).toBe(true);
  });

  test("get_recent_trades: one row per position opened, newest first, with open, partial, unknown and reversal", async () => {
    const { asA, asB } = await setup();
    const row = (sym: string, date: string, ex: string, seg: string, side: string, qty: number, price: number, n: number, time: string) =>
      `${sym},,${date},${ex},${seg},${seg},${side},false,${qty},${price},${9000 + n},${1900000000000000 + n},${date}T${time}`;
    const csv = [
      "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time",
      row("AAA", "2026-11-18", "NSE", "EQ", "buy", 10, 100, 1, "10:00:00"), // entered last week, closed this week
      row("AAA", "2026-11-24", "NSE", "EQ", "sell", 10, 110, 2, "10:00:00"),
      row("BBB", "2026-11-23", "NSE", "EQ", "buy", 10, 200, 3, "09:30:00"), // partly closed
      row("BBB", "2026-11-23", "NSE", "EQ", "sell", 4, 210, 4, "10:00:00"),
      row("CCC", "2026-11-23", "NSE", "EQ", "buy", 5, 50, 5, "11:00:00"), // still open
      row("NIFTY26DECFUT", "2026-11-24", "NFO", "FO", "buy", 10, 100, 6, "09:30:00"), // long, then reversed to short
      row("NIFTY26DECFUT", "2026-11-24", "NFO", "FO", "sell", 20, 90, 7, "10:30:00"),
      row("CRUDEOIL26DECFUT", "2026-11-24", "MCX", "COM", "buy", 1, 6000, 8, "12:00:00"), // lots: P&L unknown
      row("CRUDEOIL26DECFUT", "2026-11-24", "MCX", "COM", "sell", 1, 6100, 9, "13:00:00"),
    ].join("\n");
    await asA.action(api.imports.importZerodhaCsv, { csv });
    fakeCloud();

    const r = await run(asA, "get_recent_trades", { period: "this_week" });
    expect(r).toMatchObject({ fromDate: "2026-11-23", toDate: "2026-11-29", totalTrades: 5, truncated: false, chargesIncluded: false });
    type Row = { symbol: string; side: string; status: string; resultLabel: string; realizedRupees: number | null; [k: string]: unknown };
    const rows = r.trades as Row[];
    expect(rows.map((t) => [t.symbol, t.side, t.status, t.realizedRupees])).toEqual([
      ["CRUDEOIL26DECFUT", "long", "unknown", null],
      ["NIFTY26DECFUT", "short", "open", null],
      ["NIFTY26DECFUT", "long", "closed", -100],
      ["CCC", "long", "open", null],
      ["BBB", "long", "partial", 40],
    ]);
    // Same count as get_activity's trades opened.
    expect((await run(asA, "get_activity", { period: "this_week" })).totals.tradesOpened).toBe(5);
    expect(rows[0]).toMatchObject({ exchange: "MCX", resultLabel: "Unknown P&L", pnlLabel: expect.stringContaining("unknown"), exitDate: null });
    expect(rows[1]).toMatchObject({ reversal: true, quantity: 10, openQuantity: 10, resultLabel: "Open", entryDate: "2026-11-24", entryTime: "10:30" });
    expect(rows[2]).toMatchObject({ reversal: false, resultLabel: "Loss", pnlLabel: "−₹100.00 before charges", exitDate: "2026-11-24" });
    expect(rows[3]).toMatchObject({ resultLabel: "Open", pnlLabel: "Open · no P&L yet", openQuantity: 5 });
    expect(rows[4]).toMatchObject({ statusLabel: "Partly closed", quantity: 10, openQuantity: 6, pnlLabel: "₹40.00 before charges (partly closed)", hasNote: false });
    expect(rows.every((t) => t.realizedRupees !== 0)).toBe(true);

    // Entry date decides the period; the P&L includes exits after it.
    const last = await run(asA, "get_recent_trades", { period: "last_week" });
    expect(last.trades).toEqual([expect.objectContaining({ symbol: "AAA", entryDate: "2026-11-18", status: "closed", realizedRupees: 100, resultLabel: "Win", exitDate: "2026-11-24" })]);
    expect(await run(asA, "get_pnl", { period: "last_week" })).toMatchObject({ realizedRupees: null, pnlStatus: "none" }); // get_pnl counts by exit date

    // limit: default 10, clamped to 1–50.
    const two = await run(asA, "get_recent_trades", { period: "this_week", limit: 2 });
    expect(two).toMatchObject({ totalTrades: 5, truncated: true });
    expect(two.trades.map((t: Row) => t.symbol)).toEqual(["CRUDEOIL26DECFUT", "NIFTY26DECFUT"]);
    expect((await run(asA, "get_recent_trades", { period: "this_week", limit: 0 })).trades).toHaveLength(1);
    expect((await run(asA, "get_recent_trades", { period: "2026-10" })).trades).toEqual([]);
    expect((await run(asA, "get_recent_trades", { period: "this_week", limit: 500 })).trades).toHaveLength(5);

    // Another trader sees none of them.
    expect(await run(asB, "get_recent_trades", { period: "this_week" })).toMatchObject({ totalTrades: 0, trades: [], truncated: false });
  });

  test("get_recent_trades marks a trade with a note on any of its fills", async () => {
    const { asA } = await seeded();
    fakeCloud();
    const before = await run(asA, "get_recent_trades", { period: "this_week", limit: 50 });
    expect(before.totalTrades).toBe((await run(asA, "get_activity", { period: "this_week" })).totals.tradesOpened);
    const target = before.trades[before.trades.length - 1];
    expect(target.hasNote).toBe(false);
    await asA.mutation(api.journal.addNote, { kind: "trade_note", date: target.entryDate, text: "Followed my plan", executionIds: [target.executionId] });
    const after = await run(asA, "get_recent_trades", { period: "this_week", limit: 50 });
    expect(after.trades.find((t: { executionId: string }) => t.executionId === target.executionId).hasNote).toBe(true);
  });

  test("get_pnl takes presets, months and custom ranges, capped at 92 days", async () => {
    const { asA } = await seeded();
    fakeCloud();
    const week = await run(asA, "get_pnl", { period: "this_week" });
    expect(week).toMatchObject({ fromDate: "2026-11-23", toDate: "2026-11-29", realizedRupees: 1337.5, pnlStatus: "partial", chargesIncluded: false });
    const month = await run(asA, "get_pnl", { period: "this_month" });
    expect(month).toMatchObject({ fromDate: "2026-11-01", toDate: "2026-11-30", realizedRupees: 1337.5 });
    expect(month.days).toHaveLength(30);
    expect(await run(asA, "get_pnl", { period: "2026-10" })).toMatchObject({ fromDate: "2026-10-01", toDate: "2026-10-31", realizedRupees: null, pnlStatus: "none" });
    expect(await run(asA, "get_pnl", { period: "2026-11-24..2026-11-24" })).toMatchObject({ fromDate: "2026-11-24", toDate: "2026-11-24", realizedRupees: -605 });
    expect(await run(asA, "get_pnl", { period: "7d" })).toMatchObject({ fromDate: "2026-11-19", toDate: "2026-11-25" });
    expect(await run(asA, "get_pnl", { period: "last_week" })).toMatchObject({ fromDate: "2026-11-16", toDate: "2026-11-22" });
    const long = await run(asA, "get_pnl", { period: "12m" });
    expect(long).toMatchObject({ toDate: "2026-11-25", clamped: true, rangeNote: expect.stringContaining("92 days") });
    expect(long.days).toHaveLength(92);
    expect(await run(asA, "get_trade_limit", { period: "this_week" })).toMatchObject({ tracking: true, resultLabel: "Stopped at three on 1 of 1 day you reached three." });
  });
});
