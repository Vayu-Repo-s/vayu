/// <reference types="vite/client" />
// The telemetry seam (lib/telemetry.ts, backend.md §8), tested against a fake sink: events only after a write
// commits, never with journal content, for the right person; handled errors reported by code; nothing at all
// without a sink.
import { createThread } from "@convex-dev/agent";
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import equityCsv from "./fixtures/zerodha_equity.csv?raw";
import { errorCode, isExpected, telemetryUserId, type ErrorContext } from "./lib/telemetry";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal, journalOf } from "../test/journalClient";

const fake = vi.hoisted(() => ({
  on: true,
  events: [] as { name: string; userId: string; properties: Record<string, unknown> }[],
  exceptions: [] as { err: unknown; context: ErrorContext }[],
  failNext: false,
}));
vi.mock("./telemetry/sink", () => ({
  sink: {
    enabled: () => fake.on,
    event: async (name: string, userId: string, properties: Record<string, unknown>) => {
      if (fake.failNext) {
        fake.failNext = false;
        return false;
      }
      fake.events.push({ name, userId, properties });
      return true;
    },
    exception: async (err: unknown, context: ErrorContext) => {
      fake.exceptions.push({ err, context });
    },
    flushAi: async () => {},
  },
}));

const push = vi.hoisted(() => ({ fail: 0 }));
vi.mock("web-push", () => ({
  sendNotification: async () => {
    if (push.fail) throw Object.assign(new Error(`Received unexpected response code ${push.fail} for SECRET-ENDPOINT`), { statusCode: push.fail });
    return { statusCode: 201 };
  },
}));

const modules = import.meta.glob("./**/*.ts");
const SUB = { endpoint: "https://push.example.com/a1", p256dh: "BPkey", auth: "authkey" };

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  const journalId = await journalOf(asA);
  return { t, asA, asB, journalId };
}
type S = Awaited<ReturnType<typeof setup>>;

type Captured = { event: string; userId: string; properties: Record<string, unknown> };
async function captured(s: S): Promise<Captured[]> {
  const jobs = await s.t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs.filter((j) => j.name.includes("telemetry/capture")).map((j) => j.args[0] as Captured);
}
const events = async (s: S) => (await captured(s)).map((c) => c.event);

const trade = { symbol: "SBIN", side: "buy" as const, quantity: 100, price: 812.4, time: "10:15" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T06:00:00Z")); // Wed 25 Nov 2026, 11:30 IST
  vi.stubEnv("VAPID_PUBLIC_KEY", "BPublicKeyForTests");
  vi.stubEnv("VAPID_PRIVATE_KEY", "privateKeyForTests");
  fake.on = true;
  fake.events = [];
  fake.exceptions = [];
  fake.failNext = false;
  push.fail = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("product events", () => {
  test("the person is the Clerk user id; dev smoke owners keep theirs", () => {
    expect(telemetryUserId("https://clerk.test|user_a")).toBe("user_a");
    expect(telemetryUserId("dev-smoke|ph10")).toBe("dev-smoke|ph10");
  });

  test("a trade logged on the form records counts only, for its owner", async () => {
    const s = await setup();
    await s.asA.mutation(api.journal.logTrade, { executions: [trade], note: { text: "ORB long, felt rushed" } });
    const all = await captured(s);
    expect(all.find((c) => c.event === "trade_logged")).toMatchObject({
      userId: "user_a",
      properties: { source: "manual", fills: 1, matched_existing: 0, with_note: true, journal_id: s.journalId },
    });
    // Nothing from the journal itself leaves Convex.
    const text = JSON.stringify(all);
    for (const content of ["ORB", "rushed", "SBIN", "812.4"]) expect(text).not.toContain(content);
  });

  test("a refused write records nothing; another trader can't decide someone else's card", async () => {
    const s = await setup();
    await expect(s.asA.mutation(api.journal.logTrade, { executions: [{ ...trade, quantity: -1 }] })).resolves.toMatchObject({ status: "needs_info" });
    expect(await events(s)).toEqual([]);

    const threadId = await s.t.run(async (ctx) => createThread(ctx, components.agent, { userId: "https://clerk.test|user_a" }));
    const staged = (await s.t.mutation(internal.journalTools.logTrade, { journalId: s.journalId, threadId, executions: [trade] })) as {
      status: string;
      proposalId: Id<"proposals">;
    };
    expect(staged.status).toBe("pending_approval");
    // The save card's dry run rolled back, and so did its event.
    expect(await events(s)).toEqual([]);

    await expect(s.asB.mutation(api.proposals.decline, { proposalId: staged.proposalId })).rejects.toThrow();
    expect(await events(s)).toEqual([]);
  });

  test("approving a save card records the decision and the trade it saved", async () => {
    const s = await setup();
    const threadId = await s.t.run(async (ctx) => createThread(ctx, components.agent, { userId: "https://clerk.test|user_a" }));
    const staged = (await s.t.mutation(internal.journalTools.logTrade, { journalId: s.journalId, threadId, executions: [trade] })) as {
      proposalId: Id<"proposals">;
    };
    await s.asA.mutation(api.proposals.approve, { proposalId: staged.proposalId });
    const all = await captured(s);
    expect(all.find((c) => c.event === "proposal_decided")?.properties).toMatchObject({
      kind: "save",
      decision: "approved",
      via: "card",
      edited: false,
      items: 1,
      skipped: 0,
    });
    expect(all.find((c) => c.event === "trade_logged")?.properties).toMatchObject({ source: "chat", fills: 1 });
  });

  test("declining a trade limit card records the decision", async () => {
    const s = await setup();
    const threadId = await s.t.run(async (ctx) => createThread(ctx, components.agent, { userId: "https://clerk.test|user_a" }));
    const r = (await s.t.mutation(internal.journalTools.proposeTradeLimit, { journalId: s.journalId, threadId, limit: 3 })) as {
      proposalId: Id<"proposals">;
    };
    await s.asA.mutation(api.proposals.decline, { proposalId: r.proposalId });
    const decided = (await captured(s)).filter((c) => c.event === "proposal_decided");
    expect(decided).toHaveLength(1);
    expect(decided[0].properties).toMatchObject({ kind: "trade_limit", decision: "declined", via: "card" });
  });

  test("an import and a weekly review session record their events", async () => {
    const s = await setup();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    await s.asA.mutation(api.sessions.openWeekReview, { date: "2026-11-23" });
    await s.asA.mutation(api.sessions.openWeekReview, { date: "2026-11-23" });
    const all = await captured(s);
    const imp = all.find((c) => c.event === "tradebook_imported")!;
    expect(imp.properties).toMatchObject({ broker: "zerodha", invalid_rows: 1 });
    expect(imp.properties.inserted).toBeGreaterThan(0);
    expect(all.filter((c) => c.event === "week_review_opened").map((c) => c.properties.created)).toEqual([true, false]);
  });

  test("nothing is scheduled when the sink is off", async () => {
    fake.on = false;
    const s = await setup();
    await s.asA.mutation(api.journal.logTrade, { executions: [trade] });
    expect(await events(s)).toEqual([]);
  });

  test("capture hands one event to the sink and swallows a failed delivery", async () => {
    const s = await setup();
    const args = { event: "trade_logged", userId: "user_a", properties: { fills: 1 }, timestamp: Date.now() };
    await s.t.action(internal.telemetry.capture.capture, args);
    expect(fake.events).toEqual([{ name: "trade_logged", userId: "user_a", properties: { fills: 1 } }]);
    fake.failNext = true;
    await expect(s.t.action(internal.telemetry.capture.capture, args)).resolves.toBeNull();
  });
});

describe("error reports", () => {
  test("a ConvexError reports its own code; the trader's own mistakes are expected", () => {
    const e = new ConvexError({ code: "upstream_error", message: "OpenAI said: note text here" });
    expect(errorCode(e, "fallback")).toBe("upstream_error");
    expect(errorCode(Object.assign(new Error("x"), { statusCode: 403 }))).toBe("status_403");
    expect(errorCode(new Error("x"), "reply_failed")).toBe("reply_failed");
    expect(isExpected(new ConvexError({ code: "bad_request", message: "x" }))).toBe(true);
    expect(isExpected(e)).toBe(false);
    expect(isExpected(new Error("boom"))).toBe(false);
  });

  test("a refused reminder push is reported for its owner; an expired subscription isn't; no sink, no report", async () => {
    const s = await setup();
    await s.asA.mutation(api.push.subscribe, SUB);
    const payload = { title: "t", body: "b", url: "/", tag: "test", journalId: null, threadId: null, kind: "test" as const };

    push.fail = 403;
    await s.t.action(internal.pushSend.send, { ownerId: "https://clerk.test|user_a", payload });
    expect(fake.exceptions).toHaveLength(1);
    expect(fake.exceptions[0].context).toMatchObject({ flow: "reminder", userId: "user_a" });
    expect(errorCode(fake.exceptions[0].err, fake.exceptions[0].context.code)).toBe("push_status_403");

    fake.exceptions = [];
    push.fail = 410;
    await s.t.action(internal.pushSend.send, { ownerId: "https://clerk.test|user_a", payload });
    expect(fake.exceptions).toHaveLength(0);

    fake.on = false;
    push.fail = 403;
    await s.t.action(internal.pushSend.send, { ownerId: "https://clerk.test|user_a", payload });
    expect(fake.exceptions).toHaveLength(0);
  });

  test("another trader's import is refused and nothing is reported; a good import reports nothing", async () => {
    const s = await setup();
    await expect(s.asB.action(api.imports.importZerodhaCsv, { journalId: s.journalId, csv: equityCsv })).rejects.toThrow();
    await s.asA.action(api.imports.importZerodhaCsv, { csv: equityCsv });
    expect(fake.exceptions).toHaveLength(0);
  });
});
