/// <reference types="vite/client" />
import { mockModel } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import type { LibrarySpec } from "@openuidev/lang-core";
import { OpenUIClient } from "@openuidev/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { setLanguageModelForTesting } from "./journalAgent";
import { applyPins, ChartShapeError, parsePinnedScript, pinKeyFor, pinKeysIn, pinnedStatements, renameRefs, statements, subtitleWithoutPeriod, unwrap } from "./lib/charts";
import { dataTools, isDataTool, setDashboardsForTesting, type DashboardContext } from "./lib/dashboards";
import { toolRow } from "./lib/toolRows";
import mainLayout from "./fixtures/openui/layouts/09-default-with-recent-trades.openui?raw";
import spec from "./openui/dashboardSpec.json";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal, journalOf } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");

/** A chart in the fixed layout CHART_PROMPT asks for (as OpenUI Cloud stores it, in its envelope). */
const chartSource = (title: string, id = "chart") => `]]>openui:content?artifact_id=${id}&type=dashboard
root = Dashboard([chartSection])
$period = "this_month"
pnl = Query("get_pnl", {period: $period}, {days: [], pnlLabel: "Loading…", realizedRupees: null})
chart = Bars(pnl.days.date, [Series("Realized P&L", pnl.days.realizedRupees)], {type: "currency", currency: "INR", decimals: 2}, "vertical")
chartCard = Card(${JSON.stringify(title)}, [chart], "full", pnl.realizedRupees != null ? "Daily, before charges" : pnl.pnlLabel)
chartRow = Row([chartCard], 400)
chartSection = Section("", [chartRow])
]]>openui:end`;

/** A chart whose Query calls a script OpenUI Cloud generated for it, with the period in its subtitle (QA 2026-12-01). */
const scriptChartSource = (title: string, id = "chart") => `]]>openui:content?artifact_id=${id}&type=dashboard
root = Dashboard([chartSection])
$period = "2026-11"
weeklyWinRate = Query("weekly_win_rate_last_month", {period: $period}, {labels: [], values: [], note: ""})
chart = TimeSeries(weeklyWinRate.labels, [Series("Win rate", weeklyWinRate.values)], "line", "percent")
chartCard = Card(${JSON.stringify(title)}, [chart], "full", "Before charges · 2026-11")
chartRow = Row([chartCard], 400)
chartSection = Section("", [chartRow])
]]>openui:end`;

describe("pinning, as text (lib/charts)", () => {
  test("statements: one per line, multi-line expressions, envelope skipped", () => {
    const list = statements(`]]>openui:content?artifact_id=x\nroot = Dashboard([a])\na = Section("x\\"y = z", [\n  b,\n  c\n])\n// note\n]]>openui:end`);
    expect(list.map((s) => s.name)).toEqual(["root", "a"]);
    expect(list[1].expr).toContain("c\n])");
  });

  test("renameRefs renames references only: not strings, properties or object keys; ternary branches are renamed", () => {
    const names = new Map([["pnl", "k_pnl"], ["period", "k_period"], ["a", "k_a"], ["b", "k_b"], ["$x", "$k_x"]]);
    expect(renameRefs(`Query("get_pnl", {period: $period}, {pnl: "pnl", days: []})`, names)).toBe(`Query("get_pnl", {period: $period}, {pnl: "pnl", days: []})`);
    expect(renameRefs(`Bars(pnl.days.date, [Series("pnl", pnl.period)])`, names)).toBe(`Bars(k_pnl.days.date, [Series("pnl", k_pnl.period)])`);
    expect(renameRefs(`flag ? a : b`, names)).toBe(`flag ? k_a : k_b`);
    expect(renameRefs(`{x: flag ? a : b, y: $x}`, names)).toBe(`{x: flag ? k_a : k_b, y: $k_x}`);
  });

  test("a chart's statements are prefixed, its root and $period dropped, its rows returned", () => {
    const { statements: s, rows } = pinnedStatements(chartSource("Daily P&L"), "pabc", isDataTool);
    expect(rows).toEqual(["pabc_chartRow"]);
    expect(s.map((x) => x.name)).toEqual(["pabc_pnl", "pabc_chart", "pabc_chartCard", "pabc_chartRow"]);
    expect(s[0].expr).toContain("{period: $period}"); // the dashboard's own $period: follows its picker
    expect(s[1].expr).toContain("Bars(pabc_pnl.days.date");
    expect(s[2].expr).toContain('"Daily P&L", [pabc_chart]');
    expect(() => pinnedStatements(`root = Dashboard([x])`, "k", isDataTool)).toThrow(ChartShapeError);
    expect(() => pinnedStatements(`chart = Bars([], [])`, "k", isDataTool)).toThrow(ChartShapeError);
  });

  test("applyPins adds a Pinned section last and keeps everything else; no pins removes it", () => {
    const pinned = applyPins(mainLayout, [
      { key: "p1", source: chartSource("Daily P&L") },
      { key: "p2", source: chartSource("Month P&L") },
    ], isDataTool);
    const { program } = unwrap(pinned);
    const list = statements(program);
    const byName = new Map(list.map((s) => [s.name, s.expr]));
    expect(byName.get("root")).toBe("Dashboard([filters, lead, home, vayuPinned])");
    expect(byName.get("vayuPinned")).toBe('Section("Pinned", [p1_chartRow, p2_chartRow])');
    expect(byName.get("$period")).toBe('"this_week"'); // the dashboard's picker value, not the chart's
    expect(byName.get("home")).toBe("Section(\"\", [row1, row2, row3])");
    expect(pinned.startsWith("]]>openui:content?artifact_id=art_nzUddg4X0_I6WrGhTWW3P")).toBe(true); // same envelope
    expect(pinned.endsWith("]]>openui:end")).toBe(true);
    expect(pinKeysIn(pinned, ["p1", "p2", "p3"])).toEqual(new Set(["p1", "p2"]));

    // Unpin p1: its statements go (unreachable); again with none, the section goes too.
    const one = applyPins(pinned, [{ key: "p2", source: chartSource("Month P&L") }], isDataTool);
    expect(pinKeysIn(one, ["p1", "p2"])).toEqual(new Set(["p2"]));
    const none = applyPins(one, [], isDataTool);
    expect(statements(unwrap(none).program).find((s) => s.name === "root")!.expr).toBe("Dashboard([filters, lead, home])");
    expect(none).not.toContain("vayuPinned");
    expect(unwrap(none).program.split("\n").length).toBe(unwrap(mainLayout).program.split("\n").length);
  });

  test("a chart's own script is renamed for the pin; data tools aren't; the subtitle loses its period", () => {
    const { statements: s } = pinnedStatements(scriptChartSource("Weekly win rate"), "pabc", isDataTool);
    const byName = new Map(s.map((x) => [x.name, x.expr]));
    expect(byName.get("pabc_weeklyWinRate")).toContain('Query("pabc__weekly_win_rate_last_month", {period: $period}');
    expect(byName.get("pabc_chartCard")).toBe('Card("Weekly win rate", [pabc_chart], "full", "Before charges")');
    expect(parsePinnedScript("pabc__weekly_win_rate_last_month")).toEqual({ key: "pabc", script: "weekly_win_rate_last_month" });
    expect(parsePinnedScript("get_pnl")).toBeNull();
    // A data tool keeps its name; a subtitle without a period, or a computed one, is left alone.
    const plain = pinnedStatements(chartSource("Daily P&L"), "pabc", isDataTool).statements;
    expect(plain[0].expr).toContain('Query("get_pnl"');
    expect(plain[2].expr).toContain('"Daily, before charges" : pabc_pnl.pnlLabel');

    for (const [input, out] of [
      ["Before charges · 2026-11", "Before charges"],
      ["Daily, before charges", "Daily, before charges"],
      ["Weekly · last month", "Weekly"],
      ["Before charges, Nov 2026", "Before charges"],
      ["Market hours · this week", "Market hours"],
      ["2026-11-01 to 2026-11-30", ""],
      ["Before charges (last 30 days)", "Before charges (last 30 days)"],
    ] as const)
      expect(subtitleWithoutPeriod(input)).toBe(out);
    // Only a period in the subtitle: the subtitle goes.
    const only = pinnedStatements(scriptChartSource("x").replace("Before charges · 2026-11", "November 2026"), "k", isDataTool).statements;
    expect(only.find((x) => x.name === "k_chartCard")!.expr).toBe('Card("x", [k_chart], "full")');
  });

  test("a dashboard without $period gets one; pin keys are unique", () => {
    const out = applyPins("root = Dashboard([s])\ns = Section(\"\", [])", [{ key: "p1", source: chartSource("x") }], isDataTool);
    expect(out).toContain('$period = "this_week"');
    expect(pinKeyFor("jd7abc123", [])).toBe("pabc123");
    expect(pinKeyFor("jd7abc123", ["pabc123", "pabc1232"])).toBe("pabc1233");
  });
});

// ---- With Convex ------------------------------------------------------------------------------------------------

/** A stand-in for OpenUI Cloud that keeps each artifact's owner and content; artifacts.update replaces content. */
function fakeCloud() {
  const artifacts = new Map<string, { owner: string; name: string; content: string }>();
  // `unsavedReads`: a new artifact's first N reads have no content yet (OpenUI Cloud saves it after create answers).
  const state = { next: 1, failNext: false, unsavedReads: 0 };
  const unsaved = new Map<string, number>();
  const updates: string[] = [];
  const executed: { artifactId: string; name: string; user: string }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const notFound = () => json(404, { error: { code: "not_found", message: "Artifact not found" } });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    if (url.pathname === "/v1/dashboard/chat/completions") {
      if (state.failNext) {
        state.failNext = false;
        return json(500, { error: { code: "internal", message: "boom" } });
      }
      const user = String(body?.user_id);
      const system = String((body?.messages as { content: string }[])[0].content);
      const editId = /"id":"(art_[A-Za-z0-9_]+)"/.exec(system)?.[1];
      if (editId) {
        if (artifacts.get(editId)?.owner !== user) return notFound();
        return json(200, { artifact_id: editId, choices: [{ finish_reason: "stop", message: { role: "assistant", content: `]]>openui:content?artifact_id=${editId}&type=dashboard\n` } }] });
      }
      const title = [...system.matchAll(/"title":"([^"]*)"/g)].at(-1)?.[1] ?? "Dashboard";
      const id = `art_${state.next++}`;
      const content =
        title === "My trading" ? mainLayout.replace("art_nzUddg4X0_I6WrGhTWW3P", id) : title.startsWith("Win rate") ? scriptChartSource(title, id) : chartSource(title, id);
      artifacts.set(id, { owner: user, name: title, content });
      if (state.unsavedReads > 0) unsaved.set(id, state.unsavedReads);
      return json(200, { artifact_id: id, choices: [{ finish_reason: "stop", message: { role: "assistant", content: `]]>openui:content?artifact_id=${id}&type=dashboard\n` } }] });
    }
    if (url.pathname === "/v1/app/execute") {
      // Only the artifact a script was saved with runs it, for its owner (like OpenUI Cloud's SCRIPT_NOT_FOUND).
      const a = artifacts.get(String(body?.artifact_id));
      const name = String(body?.name);
      if (!a || a.owner !== body?.user_id || !a.content.includes(`Query("${name}"`))
        return json(200, { status: "error", error: { code: "SCRIPT_NOT_FOUND", message: `No script named '${name}' in this artifact` } });
      executed.push({ artifactId: String(body?.artifact_id), name, user: String(body?.user_id) });
      return json(200, { status: "done", result: { labels: ["W1"], values: [60], note: "" } });
    }
    const m = /^\/v1\/artifacts\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const a = artifacts.get(m[1]);
      if (!a || a.owner !== url.searchParams.get("user_id")) return notFound();
      if (method === "DELETE") {
        artifacts.delete(m[1]);
        return json(200, { deleted: true });
      }
      if (method === "POST") {
        a.content = String(body?.content ?? a.content);
        updates.push(m[1]);
      }
      const left = unsaved.get(m[1]) ?? 0;
      if (method === "GET" && left > 0) {
        unsaved.set(m[1], left - 1);
        return json(200, { id: m[1], kind: "dashboard", name: a.name, content: "", is_owner: true, is_editable: true, created_at: 1 });
      }
      return json(200, { id: m[1], kind: "dashboard", name: a.name, content: a.content, is_owner: true, is_editable: true, created_at: 1 });
    }
    return json(404, { error: { code: "not_found", message: "unexpected" } });
  };
  const client = new OpenUIClient({ apiKey: "test-key", fetch: fetchFn });
  setDashboardsForTesting(client.defineDashboard<DashboardContext>({ library: spec as unknown as LibrarySpec, model: "openai/gpt-5.4", tools: dataTools }), client);
  return { artifacts, state, updates, executed };
}

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  const cloud = fakeCloud();
  return { t, asA, asB, cloud };
}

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
function toolResults(model: ReturnType<typeof script>): any[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const prompt = model.doStreamCalls.at(-1)!.prompt;
  const lastUser = prompt.map((m) => m.role).lastIndexOf("user");
  return prompt
    .slice(lastUser + 1)
    .filter((m) => m.role === "tool")
    .flatMap((m) => (typeof m.content === "string" ? [] : m.content))
    .map((p) => p.output?.value ?? null);
}

/** Make a chart through the dev helper (no chat), and let its build finish. */
async function makeChart(s: Awaited<ReturnType<typeof setup>>, title: string) {
  const journalId = await journalOf(s.asA);
  const { chartId } = await s.t.mutation(internal.charts.start, { journalId, title, prompt: `${title}, as bars`, period: "this_month" });
  await s.t.finishAllScheduledFunctions(() => {});
  return chartId;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z"));
});
afterEach(() => {
  setDashboardsForTesting(null);
  setLanguageModelForTesting(null);
  vi.useRealTimers();
});

describe("show_chart in chat", () => {
  test("returns at once with a chartId; the chart builds behind and only its journal can read it", async () => {
    const s = await setup();
    const { t, asA, asB, cloud } = s;
    const model = script([{ tool: "show_chart", input: { title: "Daily P&L", prompt: "Daily realized P&L as bars", period: "this_month" } }, { text: "Here's your P&L by day." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "chart my P&L this month" });
    await t.finishAllScheduledFunctions(() => {});

    const out = toolResults(model)[0];
    expect(out).toMatchObject({ title: "Daily P&L", status: "building" });
    const view = await asA.query(api.charts.get, { chartId: out.chartId });
    expect(view).toMatchObject({ title: "Daily P&L", status: "ready", artifactId: "art_1", period: "this_month", pinned: false, lastError: null });
    expect(cloud.artifacts.get("art_1")).toMatchObject({ owner: "user_a" });

    // The build prompt carries the fixed layout, the period and the request.
    const row = await t.run(async (ctx) => ctx.db.get("charts", out.chartId));
    expect(row).toMatchObject({ prompt: "Daily realized P&L as bars", threadId: expect.any(String) });
    expect(row!.source).toContain("chartSection");

    // The tool row is hidden (the chart card shows it) and names the chart.
    const r = toolRow({ type: "tool-show_chart", state: "output-available", input: {}, output: out });
    expect(r).toMatchObject({ hidden: true, status: "done", evidence: { chartId: out.chartId } });
    expect(toolRow({ type: "tool-show_chart", state: "input-available", input: {} }).label).toBe("Making a chart…");

    // Another trader: their own journal doesn't have it; A's journal is refused.
    expect(await asB.query(api.charts.get, { chartId: out.chartId })).toBeNull();
    await expect(asB.query(api.charts.get, { journalId: await journalOf(asA), chartId: out.chartId })).rejects.toThrow();
    expect(await asA.query(api.charts.get, { chartId: "not-an-id" })).toBeNull();
  });

  test("a failed build is recorded; a stuck one reads as failed; at most 3 build at once", async () => {
    const s = await setup();
    s.cloud.state.failNext = true;
    const chartId = await makeChart(s, "Daily P&L");
    expect(await s.asA.query(api.charts.get, { chartId })).toMatchObject({ status: "failed", artifactId: null, lastError: expect.stringMatching(/couldn't be made/) });

    const journalId = await journalOf(s.asA);
    for (let i = 0; i < 3; i++) await s.t.mutation(internal.charts.start, { journalId, title: `c${i}`, prompt: "x", period: "7d" });
    await expect(s.t.mutation(internal.charts.start, { journalId, title: "c4", prompt: "x", period: "7d" })).rejects.toThrow(/still being made/);
    vi.setSystemTime(new Date("2026-11-25T06:06:00Z"));
    const stuck = await s.t.mutation(internal.charts.start, { journalId, title: "c5", prompt: "x", period: "7d" }); // the old ones are stale
    const [old] = await s.t.run(async (ctx) => ctx.db.query("charts").withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "building")).take(1));
    expect(await s.asA.query(api.charts.get, { chartId: old._id })).toMatchObject({ status: "failed", lastError: expect.stringMatching(/too long/) });
    expect(stuck.chartId).toBeTruthy();
  });
});

describe("pinning to the main dashboard", () => {
  test("pin adds the chart to the dashboard's Pinned section; unpin takes it off; listPinned follows", async () => {
    const s = await setup();
    const { asA, cloud } = s;
    const chartId = await makeChart(s, "Daily P&L");

    await expect(asA.action(api.charts.pin, { chartId })).rejects.toThrow(/no dashboard/);
    const main = await asA.action(api.dashboards.ensureMain, {});
    expect(main).toMatchObject({ status: "ready" });
    const mainId = (main as { dashboardId: string }).dashboardId;

    const r = await asA.action(api.charts.pin, { chartId });
    expect(r).toMatchObject({ chartId, pinned: true, pinnedCount: 1, dashboardId: mainId });
    const content = cloud.artifacts.get(mainId)!.content;
    expect(content).toContain("root = Dashboard([filters, lead, home, vayuPinned])");
    expect(content).toMatch(/vayuPinned = Section\("Pinned", \[p\w+_chartRow\]\)/);
    expect(content).toContain('"Daily P&L"');
    expect(await asA.query(api.charts.listPinned, {})).toMatchObject([{ chartId, title: "Daily P&L", pinned: true }]);
    expect(await asA.query(api.charts.get, { chartId })).toMatchObject({ pinned: true });

    // Pinning again changes nothing.
    const writes = cloud.updates.length;
    await asA.action(api.charts.pin, { chartId });
    expect(cloud.updates.length).toBe(writes);

    await asA.action(api.charts.unpin, { chartId });
    expect(cloud.artifacts.get(mainId)!.content).not.toContain("vayuPinned");
    expect(cloud.artifacts.get(mainId)!.content).not.toContain("Daily P&L\"");
    expect(await asA.query(api.charts.listPinned, {})).toEqual([]);
  });

  test("at most 4: a 5th pin is refused with the pinned list", async () => {
    const s = await setup();
    await s.asA.action(api.dashboards.ensureMain, {});
    const ids = [];
    for (const title of ["A", "B", "C", "D", "E"]) ids.push(await makeChart(s, title));
    for (const id of ids.slice(0, 4)) await s.asA.action(api.charts.pin, { chartId: id });
    // Returned, not thrown, so the browser doesn't log it as a server error.
    expect(await s.asA.action(api.charts.pin, { chartId: ids[4] })).toEqual({
      status: "pin_limit",
      chartId: ids[4],
      message: expect.stringMatching(/Unpin one first/),
      pinned: ids.slice(0, 4).map((chartId, i) => ({ chartId, title: "ABCD"[i] })),
      pinnedCount: 4,
    });
    expect((await s.asA.query(api.charts.listPinned, {})).map((c) => c.title)).toEqual(["A", "B", "C", "D"]);
    await s.asA.action(api.charts.unpin, { chartId: ids[1] });
    await s.asA.action(api.charts.pin, { chartId: ids[4] });
    expect((await s.asA.query(api.charts.listPinned, {})).map((c) => c.title)).toEqual(["A", "C", "D", "E"]);
  });

  test("a pinned chart's own script runs from the chart's artifact; another trader can't run it", async () => {
    const s = await setup();
    const { asA, asB, cloud } = s;
    const main = await asA.action(api.dashboards.ensureMain, {});
    const chartId = await makeChart(s, "Win rate by week");
    const chart = (await asA.query(api.charts.get, { chartId }))!;
    expect(await asA.action(api.charts.pin, { chartId })).toMatchObject({ status: "ok", pinned: true });

    const content = cloud.artifacts.get(main.dashboardId!)!.content;
    const name = /Query\("(p[a-z0-9]+__weekly_win_rate_last_month)"/.exec(content)?.[1];
    expect(name).toBeTruthy();
    expect(content).toContain('"Before charges")'); // the subtitle no longer says 2026-11

    // The renderer sends the main dashboard's id and version; the script runs on the chart's artifact.
    const out = await asA.action(api.dashboards.interpret, { request: { id: main.dashboardId!, version: "v9", name: name!, arguments: { period: "this_week" } } });
    expect(out).toEqual({ labels: ["W1"], values: [60], note: "" });
    expect(cloud.executed).toEqual([{ artifactId: chart.artifactId, name: "weekly_win_rate_last_month", user: expect.stringContaining("user_a") }]);

    // Another trader: their journal has no such pin; A's journal is refused.
    await expect(asB.action(api.dashboards.interpret, { request: { name: name! } })).rejects.toThrow(/no longer available/);
    await expect(asB.action(api.dashboards.interpret, { journalId: await journalOf(asA), request: { name: name! } })).rejects.toThrow();
    expect(cloud.executed.length).toBe(1);
  });

  test("a chart still building can't be pinned; another trader can't pin it", async () => {
    const s = await setup();
    await s.asA.action(api.dashboards.ensureMain, {});
    const journalId = await journalOf(s.asA);
    const { chartId } = await s.t.mutation(internal.charts.start, { journalId, title: "x", prompt: "x", period: "7d" });
    await expect(s.asA.action(api.charts.pin, { chartId })).rejects.toThrow(/isn't ready/);
    await s.t.finishAllScheduledFunctions(() => {});
    await expect(s.asB.action(api.charts.pin, { chartId })).rejects.toThrow(/isn't in this journal/);
    await expect(s.asB.action(api.charts.pin, { journalId, chartId })).rejects.toThrow();
    expect(await s.asA.query(api.charts.listPinned, {})).toEqual([]);
  });

  test("a chat edit that removes a pinned chart unpins it; a rebuild and a reset keep pins", async () => {
    const s = await setup();
    const { t, asA, cloud } = s;
    const main = (await asA.action(api.dashboards.ensureMain, {})) as { dashboardId: string };
    const a = await makeChart(s, "Kept");
    const b = await makeChart(s, "Removed");
    await asA.action(api.charts.pin, { chartId: a });
    await asA.action(api.charts.pin, { chartId: b });

    // The edit (at OpenUI Cloud) drops b's statements.
    const keyB = (await t.run(async (ctx) => ctx.db.get("charts", b)))!.pinKey!;
    const art = cloud.artifacts.get(main.dashboardId)!;
    art.content = art.content
      .split("\n")
      .filter((l) => !l.startsWith(`${keyB}_`))
      .join("\n");
    script([{ tool: "edit_dashboard", input: { prompt: "Remove the Removed chart" } }, { text: "Done." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "remove the second pinned chart" });
    await t.finishAllScheduledFunctions(() => {});
    expect((await asA.query(api.charts.listPinned, {})).map((c) => c.title)).toEqual(["Kept"]);

    // The dashboard is lost at OpenUI Cloud: the rebuild puts "Kept" back.
    cloud.artifacts.delete(main.dashboardId);
    const rebuilt = (await asA.action(api.dashboards.ensureMain, { forceRebuild: true })) as { dashboardId: string };
    expect(rebuilt.dashboardId).not.toBe(main.dashboardId);
    expect(cloud.artifacts.get(rebuilt.dashboardId)!.content).toContain('"Kept"');
    expect((await asA.query(api.charts.listPinned, {})).map((c) => c.title)).toEqual(["Kept"]);

    // Reset: the default layout again, with the pins kept (decided with the user 2026-12-01), even when
    // OpenUI Cloud saves the new layout a moment after create answers (QA 2026-12-01).
    s.cloud.state.unsavedReads = 2;
    const reset = (await asA.action(api.dashboards.resetMain, {})) as { dashboardId: string };
    expect(reset.dashboardId).not.toBe(rebuilt.dashboardId);
    expect(cloud.artifacts.get(reset.dashboardId)!.content).toContain("vayuPinned");
    expect(cloud.artifacts.get(reset.dashboardId)!.content).toContain('"Kept"');
    expect((await asA.query(api.charts.listPinned, {})).map((c) => c.title)).toEqual(["Kept"]);
  });

  test("clearPinned takes every chart off (button and chat); another trader can't clear them", async () => {
    const s = await setup();
    const { t, asA, asB, cloud } = s;
    const main = (await asA.action(api.dashboards.ensureMain, {})) as { dashboardId: string };
    for (const title of ["A", "B", "C"]) await asA.action(api.charts.pin, { chartId: await makeChart(s, title) });

    // B: their own journal has none; A's journal is refused.
    expect(await asB.action(api.charts.clearPinned, {})).toEqual({ unpinned: 0, dashboardId: null });
    await expect(asB.action(api.charts.clearPinned, { journalId: await journalOf(asA) })).rejects.toThrow();
    expect((await asA.query(api.charts.listPinned, {})).length).toBe(3);

    // A write that fails at OpenUI Cloud leaves the pins as they were.
    const art = cloud.artifacts.get(main.dashboardId)!;
    cloud.artifacts.delete(main.dashboardId);
    await expect(asA.action(api.charts.clearPinned, {})).rejects.toThrow();
    expect((await asA.query(api.charts.listPinned, {})).length).toBe(3);
    cloud.artifacts.set(main.dashboardId, art);

    expect(await asA.action(api.charts.clearPinned, {})).toEqual({ unpinned: 3, dashboardId: main.dashboardId });
    expect(cloud.artifacts.get(main.dashboardId)!.content).not.toContain("vayuPinned");
    expect(await asA.query(api.charts.listPinned, {})).toEqual([]);
    expect(await asA.action(api.charts.clearPinned, {})).toEqual({ unpinned: 0, dashboardId: main.dashboardId });

    // In chat.
    await asA.action(api.charts.pin, { chartId: await makeChart(s, "D") });
    const model = script([{ tool: "clear_pinned_charts", input: {} }, { text: "Cleared." }]);
    await asA.mutation(api.chat.sendMessage, { prompt: "take all the charts off my dashboard" });
    await t.finishAllScheduledFunctions(() => {});
    const out = toolResults(model)[0];
    expect(out).toEqual({ unpinned: 1, dashboardId: main.dashboardId });
    expect(toolRow({ type: "tool-clear_pinned_charts", state: "output-available", input: {}, output: out }).label).toBe("Took 1 chart off your dashboard");
    expect(await asA.query(api.charts.listPinned, {})).toEqual([]);
  });

  test("pin_chart and unpin_chart in chat; the 5th asks which to unpin", async () => {
    const s = await setup();
    await s.asA.action(api.dashboards.ensureMain, {});
    const ids = [];
    for (const title of ["A", "B", "C", "D", "E"]) ids.push(await makeChart(s, title));
    for (const id of ids.slice(0, 4)) await s.asA.action(api.charts.pin, { chartId: id });

    let model = script([{ tool: "pin_chart", input: { chartId: ids[4] } }, { text: "Which one should I take off?" }]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "pin it" });
    await s.t.finishAllScheduledFunctions(() => {});
    const out = toolResults(model)[0];
    expect(out).toMatchObject({ status: "pin_limit", pinned: expect.arrayContaining([{ chartId: ids[0], title: "A" }]) });
    expect(toolRow({ type: "tool-pin_chart", state: "output-available", input: { chartId: ids[4] }, output: out })).toMatchObject({
      status: "done",
      label: "Dashboard already has 4 pinned charts",
      evidence: { chartId: ids[4] },
    });

    model = script([{ tool: "unpin_chart", input: { chartId: ids[0] } }, { tool: "pin_chart", input: { chartId: ids[4] } }, { tool: "list_pinned_charts", input: {} }, { text: "Done." }]);
    await s.asA.mutation(api.chat.sendMessage, { prompt: "take A off and pin it" });
    await s.t.finishAllScheduledFunctions(() => {});
    const [unpinned, pinned, list] = toolResults(model);
    expect(unpinned).toMatchObject({ chartId: ids[0], pinned: false });
    expect(pinned).toMatchObject({ chartId: ids[4], pinned: true, pinnedCount: 4 });
    expect(list.pinned.map((p: { title: string }) => p.title)).toEqual(["B", "C", "D", "E"]);
    expect(toolRow({ type: "tool-pin_chart", state: "output-available", input: {}, output: pinned }).label).toBe("Pinned the chart to your dashboard");

    // Another trader's chat can't pin A's chart.
    model = script([{ tool: "pin_chart", input: { chartId: ids[0] } }, { text: "I can't." }]);
    await s.asB.mutation(api.chat.sendMessage, { prompt: "pin that chart" });
    await s.t.finishAllScheduledFunctions(() => {});
    expect(toolResults(model)[0]).toMatchObject({ error: expect.stringMatching(/isn't in this journal/) });
  });
});
