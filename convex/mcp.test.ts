/// <reference types="vite/client" />
// The Vayu MCP bridge (POST /mcp/v1, convex/mcp.ts): service secret, owner checks, per-request journal
// ownership, and the dashboard view the MCP "show my saved dashboard" tool renders.
import agentTest from "@convex-dev/agent/test";
import type { LibrarySpec } from "@openuidev/lang-core";
import { OpenUIClient } from "@openuidev/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { dataTools, setDashboardsForTesting, type DashboardContext } from "./lib/dashboards";
import weeksCsv from "./fixtures/zerodha_review_weeks.csv?raw";
import spec from "./openui/dashboardSpec.json";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal, journalOf } from "../test/journalClient";

const modules = import.meta.glob("./**/*.ts");
const SECRET = "test-mcp-secret-0123456789abcdefghijklmnop";
const A = "https://clerk.test|user_a";
const B = "https://clerk.test|user_b";

/** OpenUI Cloud stand-in: frontend tokens only; anything else is recorded and 404s. */
function fakeCloud() {
  const requests: string[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    requests.push(url.pathname);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    if (url.pathname === "/v1/frontend-tokens")
      return new Response(JSON.stringify({ token: `fct_${body?.user_id}`, expires_at: 2_000_000_000 }), { status: 200 });
    return new Response(JSON.stringify({ error: { code: "not_found", message: "unexpected" } }), { status: 404 });
  };
  const client = new OpenUIClient({ apiKey: "test-key", fetch: fetchFn });
  const dashboards = client.defineDashboard<DashboardContext>({ library: spec as unknown as LibrarySpec, model: "openai/gpt-5.4", tools: dataTools });
  setDashboardsForTesting(dashboards, client);
  return { requests };
}

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: A }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: B }));
  await withAiAccess(t);
  await asA.action(api.imports.importZerodhaCsv, { csv: weeksCsv });
  const p = await asA.mutation(api.habits.proposeTradeLimit, { startDate: "2026-11-23" });
  await asA.mutation(api.habits.confirmTradeLimit, { habitId: p.habit.id });
  const call = async (body: unknown, secret: string | null = SECRET) => {
    const res = await t.fetch("/mcp/v1", {
      method: "POST",
      headers: { "content-type": "application/json", ...(secret !== null ? { authorization: `Bearer ${secret}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: res.status === 200 ? ((await res.json()) as any) : null }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { t, asA, asB, call };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wed 25 Nov 2026, 11:30 IST
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
  vi.stubEnv("MCP_SERVICE_SECRET", SECRET);
});
afterEach(() => {
  setDashboardsForTesting(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("MCP bridge: access", () => {
  test("a missing or wrong service secret is refused; an unset secret turns the bridge off", async () => {
    const { call } = await setup();
    expect((await call({ op: "listJournals", owner: A }, null)).status).toBe(401);
    expect((await call({ op: "listJournals", owner: A }, "wrong")).status).toBe(401);
    expect((await call({ op: "listJournals", owner: A }, SECRET + "x")).status).toBe(401);
    vi.stubEnv("MCP_SERVICE_SECRET", "");
    expect((await call({ op: "listJournals", owner: A })).status).toBe(503);
  });

  test("owners must be Clerk users of this issuer; dev-smoke owners only with the dev flag", async () => {
    const { call } = await setup();
    for (const owner of [null, "", "user_a", "https://evil.test|user_a", "https://clerk.test|admin", "dev-smoke|me"]) {
      expect((await call({ op: "listJournals", owner })).json.error.code).toBe("unauthenticated");
    }
    vi.stubEnv("MCP_ALLOW_DEV_OWNERS", "true");
    expect((await call({ op: "listJournals", owner: "dev-smoke|me" })).json).toEqual({ ok: true, value: [] });
  });

  test("another trader's journal is not found, for every op; unknown ops are refused", async () => {
    const { asA, call } = await setup();
    fakeCloud();
    const journalId = await journalOf(asA);
    for (const op of ["dashboardView", "dashboardSession", "dashboardQuery"]) {
      const r = await call({ op, owner: B, args: { journalId, request: { name: "get_pnl" } } });
      expect(r.json).toEqual({ ok: false, error: { code: "not_found", message: "Journal not found." } });
    }
    expect((await call({ op: "dashboardView", owner: A, args: { journalId: "nonsense" } })).json.error.code).toBe("not_found");
    expect((await call({ op: "dropTables", owner: A })).json.error.code).toBe("bad_request");
    expect((await call({ op: "dashboardQuery", owner: A, args: { request: {} } })).json.error.code).toBe("bad_request");
  });

  test("listJournals returns only the caller's journals", async () => {
    const { asA, call } = await setup();
    const a = (await call({ op: "listJournals", owner: A })).json.value;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ id: await journalOf(asA), isDefault: true });
    expect((await call({ op: "listJournals", owner: B })).json.value).toEqual([]);
  });
});

describe("MCP bridge: dashboard view", () => {
  test("this week by default: FIFO pre-charge INR P&L with partial and unknown states, matching the web data", async () => {
    const { asA, call } = await setup();
    const v = (await call({ op: "dashboardView", owner: A })).json.value;
    expect(v.journal).toMatchObject({ id: await journalOf(asA), status: "active" });
    expect(v.dashboard).toMatchObject({ status: "none", dashboardId: null });
    expect(v.pnl).toMatchObject({ fromDate: "2026-11-23", toDate: "2026-11-29", realizedRupees: 1337.5, pnlStatus: "partial", chargesIncluded: false });
    expect(v.pnl.unknownPnl.map((u: { symbol: string }) => u.symbol).sort()).toEqual(["CRUDEOIL26DECFUT", "HDFCBANK"]);
    const day = (d: string) => v.pnl.days.find((x: { date: string }) => x.date === d);
    expect(day("2026-11-23")).toMatchObject({ realizedRupees: 205, pnlStatus: "complete" });
    expect(day("2026-11-27")).toMatchObject({ realizedRupees: null, pnlStatus: "none" });
    expect(v.activity.totals.tradesOpened).toBe(7); // 2 + 3 + 2 position opens, Mon–Wed
    expect(v.tradeLimit).toMatchObject({ tracking: true });
    // Same figures as the saved layout's data tool on the web.
    fakeCloud();
    const web = (await asA.action(api.dashboards.interpret, { request: { name: "get_pnl", arguments: { period: "this_week" } } })) as Record<string, unknown>;
    expect(web).toMatchObject({ realizedRupees: v.pnl.realizedRupees, pnlStatus: v.pnl.pnlStatus, pnlLabel: v.pnl.pnlLabel });
  });

  test("switching period, and a corrected fill shows on the next refresh", async () => {
    const { asA, call } = await setup();
    const last = (await call({ op: "dashboardView", owner: A, args: { period: "last_week" } })).json.value;
    expect(last.pnl).toMatchObject({ fromDate: "2026-11-16", toDate: "2026-11-22" });
    const custom = (await call({ op: "dashboardView", owner: A, args: { fromDate: "2026-11-23", toDate: "2026-11-24" } })).json.value;
    expect(custom.pnl).toMatchObject({ fromDate: "2026-11-23", toDate: "2026-11-24" });

    const before = (await call({ op: "dashboardView", owner: A })).json.value;
    const infySell = (await asA.query(api.review.getDayReview, { date: "2026-11-24" })).executions.find((e) => e.symbol === "INFY")!;
    await asA.mutation(api.journal.correctExecution, { executionId: infySell.id, changes: { price: 1830 } });
    const after = (await call({ op: "dashboardView", owner: A })).json.value;
    expect(after.pnl.realizedRupees - before.pnl.realizedRupees).toBeCloseTo(1000, 2);
  });

  test("dashboardQuery runs the saved layout's data tools for the verified owner only", async () => {
    const { call } = await setup();
    const { requests } = fakeCloud();
    const a = (await call({ op: "dashboardQuery", owner: A, args: { request: { name: "get_pnl", arguments: { period: "this_week" } } } })).json;
    expect(a.value).toMatchObject({ realizedRupees: 1337.5, pnlStatus: "partial" });
    expect(requests).toEqual([]); // data loads never call OpenUI Cloud
    const unknown = (await call({ op: "dashboardQuery", owner: A, args: { request: { name: "not_a_tool" } } })).json;
    expect(unknown.ok).toBe(false);
  });

  test("dashboardSession mints a frontend token for the verified owner", async () => {
    const { call } = await setup();
    fakeCloud();
    const s = (await call({ op: "dashboardSession", owner: A })).json.value;
    expect(s).toMatchObject({ status: "none", dashboardId: null, token: "fct_user_a", expiresAt: 2_000_000_000 });
  });
});

// ---- Feature 2: tradebook import ------------------------------------------------

const C = "https://clerk.test|user_c";
const HEADER = weeksCsv.split("\n")[0];
const weekRows = weeksCsv.trim().split("\n").slice(1);
/** A later export: Wednesday's 5 fills again, a new WIPRO round trip (+₹100) and one broken row. */
const overlapCsv = [
  HEADER,
  ...weekRows.filter((r) => r.includes(",2026-11-25,")),
  "WIPRO,INE075A01022,2026-11-25,NSE,EQ,EQ,buy,false,10,500,9101,2000000000000001,2026-11-25T10:00:00",
  "WIPRO,INE075A01022,2026-11-25,NSE,EQ,EQ,sell,false,10,510,9102,2000000000000002,2026-11-25T11:00:00",
  "WIPRO,INE075A01022,2026-11-25,NSE,EQ,EQ,buy,false,ten,505,9103,2000000000000003,2026-11-25T11:05:00",
].join("\n");

async function importSetup() {
  const s = await setup();
  const asC = inJournal(s.t.withIdentity({ issuer: "https://clerk.test", subject: "user_c", tokenIdentifier: C }));
  /** The web journal's own figures for the week of 23 Nov, for comparison. */
  const web = async () => {
    const r = await asC.query(api.review.getWeekReview, { date: "2026-11-25" });
    return { paise: r.realized.realizedPaise, status: r.realized.status, unknownQuantity: r.realized.unknownQuantity, fills: r.executions.length };
  };
  const counts = (v: { import: { counts: Record<string, number> } }) => v.import.counts;
  return { ...s, asC, web, counts };
}

describe("MCP bridge: tradebook import", () => {
  test("first import, identical re-upload and an overlapping export; the week matches the web journal", async () => {
    const { call, asC, web, counts } = await importSetup();
    fakeCloud();

    // First import: a trader with no journal yet gets "My journal".
    const first = (await call({ op: "importFile", owner: C, args: { csv: weeksCsv, fileName: "tradebook-nov.csv" } })).json.value;
    expect(first.import).toMatchObject({ status: "completed", fileName: "tradebook-nov.csv" });
    expect(counts(first)).toMatchObject({ rows: 17, inserted: 17, unchanged: 0, updated: 0, invalidRows: 0 });
    expect(first.week.journal).toMatchObject({ id: await journalOf(asC), name: "My journal" });
    expect(first.week.pnl).toMatchObject({ fromDate: "2026-11-23", toDate: "2026-11-29", realizedRupees: 1337.5, pnlStatus: "partial" });
    expect(first.week.activity.totals.tradesOpened).toBe(7);
    const w1 = await web();
    expect(w1).toMatchObject({ paise: 133750, status: "partial", unknownQuantity: first.week.pnl.unknownQuantity, fills: 16 });
    const fills = (v: { week: { pnl: { days: { executions: number }[] } } }) => v.week.pnl.days.reduce((n, d) => n + d.executions, 0);
    expect(fills(first)).toBe(w1.fills);
    const web1 = (await asC.action(api.dashboards.interpret, { request: { name: "get_pnl", arguments: { period: "this_week" } } })) as Record<string, unknown>;
    expect(web1).toMatchObject({ realizedRupees: 1337.5, pnlStatus: "partial", pnlLabel: first.week.pnl.pnlLabel });

    // The same file again: nothing added, totals unchanged.
    const again = (await call({ op: "importFile", owner: C, args: { csv: weeksCsv } })).json.value;
    expect(counts(again)).toMatchObject({ inserted: 0, unchanged: 17 });
    expect(again.week.pnl).toMatchObject({ realizedRupees: 1337.5, pnlStatus: "partial" });
    expect(await web()).toEqual(w1);

    // An overlapping export: only the new fills land; the broken row is reported with its reason.
    const overlap = (await call({ op: "importFile", owner: C, args: { csv: overlapCsv } })).json.value;
    expect(counts(overlap)).toMatchObject({ rows: 8, inserted: 2, unchanged: 5, invalidRows: 1 });
    expect(overlap.import.rowErrors).toEqual([{ rowNumber: 9, message: 'quantity "ten" is not a positive number' }]);
    expect(overlap.week.pnl.realizedRupees).toBeCloseTo(1437.5, 2);
    expect(overlap.week.pnl.pnlStatus).toBe("partial");
    expect(overlap.week.activity.totals.tradesOpened).toBe(8);
    expect(await web()).toMatchObject({ paise: 143750, status: "partial", fills: 18 });

    // importStatus reports the latest import and its week.
    const status = (await call({ op: "importStatus", owner: C })).json.value;
    expect(status.import.id).toBe(overlap.import.id);
    expect(status.week.pnl.realizedRupees).toBeCloseTo(1437.5, 2);
  });

  test("a file that isn't a tradebook, and an oversized one, are refused with reasons", async () => {
    const { call } = await importSetup();
    fakeCloud();
    const bad = (await call({ op: "importFile", owner: C, args: { csv: "Date,Description,Amount\n2026-11-23,Funds added,10000\n" } })).json.value;
    expect(bad.import).toMatchObject({ status: "failed" });
    expect(bad.import.error).toMatch(/Missing columns: symbol/);
    const big = (await call({ op: "importFile", owner: C, args: { csv: HEADER + "\n" + "x".repeat(4_000_001) } })).json;
    expect(big.error.code).toBe("too_large");
    expect((await call({ op: "importFile", owner: C, args: {} })).json.error.code).toBe("bad_request");
  });

  test("writes to another trader's journal are refused and change nothing", async () => {
    const { call, asA } = await importSetup();
    fakeCloud();
    const journalId = await journalOf(asA);
    const before = (await asA.query(api.review.getWeekReview, { date: "2026-11-25" })).executions.length;
    for (const op of ["importFile", "uploadLinkCreate", "importStatus"]) {
      const r = (await call({ op, owner: C, args: { journalId, csv: overlapCsv } })).json;
      expect(r).toEqual({ ok: false, error: { code: "not_found", message: "Journal not found." } });
    }
    expect((await call({ op: "importFile", owner: "https://evil.test|user_a", args: { csv: overlapCsv } })).json.error.code).toBe("unauthenticated");
    expect((await asA.query(api.review.getWeekReview, { date: "2026-11-25" })).executions.length).toBe(before);
  });

  test("one-time upload link: bound to its trader and journal, single use, expires, hash-only storage", async () => {
    const { t, call, asA, web, counts } = await importSetup();
    fakeCloud();
    const link = (await call({ op: "uploadLinkCreate", owner: C })).json.value;
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link.journal.name).toBe("My journal");
    expect(Math.abs(link.expiresAt - (Date.now() + 15 * 60 * 1000))).toBeLessThan(1000);
    const rows = await t.run((ctx) => ctx.db.query("mcpUploadLinks").collect());
    expect(JSON.stringify(rows)).not.toContain(link.token);

    expect((await call({ op: "uploadLinkInfo", args: { token: link.token } })).json.value).toEqual({ status: "ready", journalName: "My journal", expiresAt: link.expiresAt });
    expect((await call({ op: "uploadLinkInfo", args: { token: "x".repeat(43) } })).json.error.code).toBe("not_found");

    // A wrong file doesn't use the link up.
    const wrong = (await call({ op: "uploadLinkImport", args: { token: link.token, csv: "a,b\n1,2\n" } })).json.value;
    expect(wrong.import.status).toBe("failed");
    // An owner sent with a link op is ignored: the import still lands in the link's own journal (C's), never A's.
    const aFills = (await asA.query(api.review.getWeekReview, { date: "2026-11-25" })).executions.length;
    const done = (await call({ op: "uploadLinkImport", owner: A, args: { token: link.token, csv: weeksCsv, fileName: "nov.csv" } })).json.value;
    expect(done.journal).toEqual({ name: "My journal" });
    expect(counts(done)).toMatchObject({ inserted: 17 });
    expect((await web()).paise).toBe(133750);
    expect((await asA.query(api.review.getWeekReview, { date: "2026-11-25" })).executions.length).toBe(aFills);

    // Used once: refused after that, and the info says so.
    expect((await call({ op: "uploadLinkImport", args: { token: link.token, csv: weeksCsv } })).json.error.code).toBe("link_used");
    expect((await call({ op: "uploadLinkInfo", args: { token: link.token } })).json.value.status).toBe("used");
    const status = (await call({ op: "importStatus", owner: C })).json.value;
    expect(status.import.fileName).toBe("nov.csv");

    // Expiry: 15 minutes.
    const late = (await call({ op: "uploadLinkCreate", owner: C })).json.value;
    vi.setSystemTime(new Date(Date.now() + 15 * 60 * 1000 + 1));
    expect((await call({ op: "uploadLinkImport", args: { token: late.token, csv: weeksCsv } })).json.error.code).toBe("link_expired");

    // A link stops working when its journal is deleted.
    const gone = (await call({ op: "uploadLinkCreate", owner: C })).json.value;
    await t.run(async (ctx) => {
      const j = (await ctx.db.query("journals").collect()).find((x) => x.ownerId === C)!;
      await ctx.db.patch("journals", j._id, { status: "deleting" });
    });
    expect((await call({ op: "uploadLinkImport", args: { token: gone.token, csv: weeksCsv } })).json.error.code).toBe("not_found");
  });
});
