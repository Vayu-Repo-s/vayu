/// <reference types="vite/client" />
// Automations (feature 8, backend.md §7.20): schedules, runs that open a session and send web push, pause = skipped,
// push subscriptions, onboarding seed, purge, and another trader refused.
import agentTest from "@convex-dev/agent/test";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { nextRunAt } from "./lib/automations";
import { istToEpoch } from "./lib/ist";
import schema from "./schema";
import { withAiAccess } from "../test/access";
import { inJournal, journalOf } from "../test/journalClient";

const push = vi.hoisted(() => ({ calls: [] as { endpoint: string; body: string }[], fail: new Map<string, number>() }));
vi.mock("web-push", () => ({
  sendNotification: async (sub: { endpoint: string }, body: string) => {
    const code = push.fail.get(sub.endpoint);
    if (code) throw Object.assign(new Error(`push ${code}`), { statusCode: code });
    push.calls.push({ endpoint: sub.endpoint, body });
    return { statusCode: 201 };
  },
}));

const modules = import.meta.glob("./**/*.ts");
const ist = (date: string, hhmm: string) => istToEpoch(date, Number(hhmm.slice(0, 2)) * 3600 + Number(hhmm.slice(3)) * 60);
const SUB = { endpoint: "https://push.example.com/a1", p256dh: "BPkey", auth: "authkey" };

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ConvexError) return (e.data as { code: string }).code;
    throw e;
  }
  return undefined;
}

async function setup() {
  const t = convexTest(schema, modules);
  agentTest.register(t);
  const asA = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" }));
  const asB = inJournal(t.withIdentity({ issuer: "https://clerk.test", subject: "user_b", tokenIdentifier: "https://clerk.test|user_b" }));
  await withAiAccess(t);
  return { t, asA, asB };
}

/** Move the clock to `ms` and let every function that came due run (including the push action it schedules). */
async function runUntil(t: ReturnType<typeof convexTest>, ms: number) {
  vi.advanceTimersByTime(ms - Date.now());
  await t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(ist("2026-11-30", "14:30")); // Monday
  vi.stubEnv("VAPID_PUBLIC_KEY", "BPublicKeyForTests");
  vi.stubEnv("VAPID_PRIVATE_KEY", "privateKeyForTests");
  push.calls = [];
  push.fail.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("schedule", () => {
  test("nextRunAt: the first matching weekday and IST time strictly after now", () => {
    const mon1430 = ist("2026-11-30", "14:30");
    expect(nextRunAt([1, 2, 3, 4, 5], "15:45", mon1430)).toBe(ist("2026-11-30", "15:45"));
    expect(nextRunAt([1, 2, 3, 4, 5], "09:00", mon1430)).toBe(ist("2026-12-01", "09:00"));
    expect(nextRunAt([1, 2, 3, 4, 5], "15:45", ist("2026-11-30", "15:45"))).toBe(ist("2026-12-01", "15:45")); // strictly after
    expect(nextRunAt([0], "10:00", mon1430)).toBe(ist("2026-12-06", "10:00"));
    expect(nextRunAt([1], "14:00", mon1430)).toBe(ist("2026-12-07", "14:00")); // a week on
    expect(nextRunAt([2], "00:30", mon1430)).toBe(ist("2026-12-01", "00:30")); // early IST = previous UTC day
  });

  test("save validates, lists with defaults, keeps paused on edit", async () => {
    const { asA } = await setup();
    const empty = await asA.query(api.automations.list, {});
    expect(empty).toMatchObject({ dailyLog: null, weekReview: null, devices: 0, pushPublicKey: "BPublicKeyForTests" });
    expect(empty.defaults.daily_log).toEqual({ weekdays: [1, 2, 3, 4, 5], time: "15:45" });

    expect(await codeOf(asA.mutation(api.automations.save, { kind: "week_review", weekdays: [0, 6], time: "10:00" }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [], time: "10:00" }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1], time: "25:00" }))).toBe("bad_request");
    expect(await codeOf(asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [7], time: "10:00" }))).toBe("bad_request");

    const a = await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [5, 1, 1], time: "15:45" });
    expect(a).toMatchObject({ kind: "daily_log", weekdays: [1, 5], time: "15:45", status: "active", nextRunAt: ist("2026-11-30", "15:45"), nextRunDate: "2026-11-30" });
    await asA.mutation(api.automations.setPaused, { kind: "daily_log", paused: true });
    const edited = await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [2], time: "16:00" });
    expect(edited).toMatchObject({ status: "paused", nextRunAt: ist("2026-12-01", "16:00") });
    expect(await codeOf(asA.mutation(api.automations.setPaused, { kind: "week_review", paused: true }))).toBe("not_found");
  });
});

describe("runs", () => {
  test("a run opens today's session unread and pushes a reminder that opens it; pause skips the next one", async () => {
    const { t, asA } = await setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.push.subscribe, SUB);
    await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1, 2, 3, 4, 5], time: "15:45" });

    await runUntil(t, ist("2026-11-30", "15:45"));
    const [run] = await asA.query(api.automations.runs, { kind: "daily_log" });
    expect(run).toMatchObject({ status: "sent", date: "2026-11-30", sessionCreated: true, devices: 1, delivered: 1, error: null });
    const session = await asA.query(api.sessions.get, { threadId: run.threadId! });
    expect(session).toMatchObject({ kind: "today", date: "2026-11-30", createdBy: "automation", unread: true });
    expect(push.calls).toHaveLength(1);
    const payload = JSON.parse(push.calls[0].body);
    expect(payload).toMatchObject({ kind: "daily_log", journalId, threadId: run.threadId, title: "Log today in Vayu" });
    expect(payload.url).toBe(`/harness?journal=${journalId}&session=${encodeURIComponent(run.threadId!)}`);
    expect((await asA.query(api.automations.list, {})).dailyLog!.nextRunAt).toBe(ist("2026-12-01", "15:45"));

    // Paused: the next run comes due, is recorded as skipped, and sends nothing or opens no session.
    await asA.mutation(api.automations.setPaused, { kind: "daily_log", paused: true });
    await runUntil(t, ist("2026-12-01", "15:45"));
    const runs = await asA.query(api.automations.runs, { kind: "daily_log" });
    expect(runs[0]).toMatchObject({ status: "skipped_paused", date: "2026-12-01", threadId: null });
    expect(push.calls).toHaveLength(1);
    expect((await asA.query(api.sessions.list, {})).some((s) => s.date === "2026-12-01")).toBe(false);

    // Resumed: the one after sends again.
    await asA.mutation(api.automations.setPaused, { kind: "daily_log", paused: false });
    await runUntil(t, ist("2026-12-02", "15:45"));
    expect((await asA.query(api.automations.runs, { kind: "daily_log" }))[0]).toMatchObject({ status: "sent", date: "2026-12-02" });
    expect(push.calls).toHaveLength(2);
  });

  test("a session the trader already opened is reused and marked waiting again", async () => {
    const { t, asA } = await setup();
    await asA.mutation(api.push.subscribe, SUB);
    const { session } = await asA.mutation(api.sessions.openDay, {});
    await asA.mutation(api.sessions.markRead, { threadId: session.threadId });
    await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1], time: "15:45" });
    await runUntil(t, ist("2026-11-30", "15:45"));
    const [run] = await asA.query(api.automations.runs, {});
    expect(run).toMatchObject({ threadId: session.threadId, sessionCreated: false, status: "sent" });
    expect((await asA.query(api.sessions.get, { threadId: session.threadId })).unread).toBe(true);
  });

  test("the weekly review run opens the week ending that Sunday", async () => {
    const { t, asA } = await setup();
    await asA.mutation(api.push.subscribe, SUB);
    await asA.mutation(api.automations.save, { kind: "week_review", weekdays: [0], time: "10:00" });
    await runUntil(t, ist("2026-12-06", "10:00"));
    const [run] = await asA.query(api.automations.runs, { kind: "week_review" });
    expect(run).toMatchObject({ status: "sent", date: "2026-12-06" });
    expect(await asA.query(api.sessions.get, { threadId: run.threadId! })).toMatchObject({ kind: "week_review", date: "2026-11-30", title: "Week of 30 Nov" });
    expect(JSON.parse(push.calls[0].body)).toMatchObject({ kind: "week_review", title: "Your weekly review is ready" });
  });

  test("no devices, an expired subscription, push not configured, and a push service error are recorded", async () => {
    const { t, asA } = await setup();
    await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1, 2, 3], time: "15:45" });
    await runUntil(t, ist("2026-11-30", "15:45"));
    expect((await asA.query(api.automations.runs, {}))[0]).toMatchObject({ status: "no_devices", devices: 0 });

    await asA.mutation(api.push.subscribe, SUB);
    push.fail.set(SUB.endpoint, 410);
    await runUntil(t, ist("2026-12-01", "15:45"));
    expect((await asA.query(api.automations.runs, {}))[0]).toMatchObject({ status: "failed", devices: 1, delivered: 0, error: "subscription_expired" });
    expect((await asA.query(api.push.status, { endpoint: SUB.endpoint })).devices).toBe(0); // dropped

    push.fail.clear();
    await asA.mutation(api.push.subscribe, SUB);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    await runUntil(t, ist("2026-12-02", "15:45"));
    expect((await asA.query(api.automations.runs, {}))[0]).toMatchObject({ status: "failed", error: "push_not_configured" });
    vi.stubEnv("VAPID_PRIVATE_KEY", "privateKeyForTests");

    // A push service error other than 404/410 keeps the subscription and fails the run with the error text…
    push.fail.set(SUB.endpoint, 503);
    await runUntil(t, ist("2026-12-07", "15:45"));
    expect((await asA.query(api.automations.runs, {}))[0]).toMatchObject({ status: "failed", devices: 1, delivered: 0, error: "503 push 503" });
    expect((await asA.query(api.push.status, { endpoint: SUB.endpoint })).devices).toBe(1);
    // …and one working device of two makes the run sent.
    const B = { ...SUB, endpoint: "https://push.example.com/b2" };
    await asA.mutation(api.push.subscribe, B);
    await runUntil(t, ist("2026-12-08", "15:45"));
    expect((await asA.query(api.automations.runs, {}))[0]).toMatchObject({ status: "sent", devices: 2, delivered: 1 });
  });

  test("changing the schedule drops the old run time; an archived journal's runs are skipped", async () => {
    const { t, asA } = await setup();
    await asA.mutation(api.push.subscribe, SUB);
    await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1], time: "15:45" });
    await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1], time: "16:15" });
    await runUntil(t, ist("2026-11-30", "15:50"));
    expect(await asA.query(api.automations.runs, {})).toHaveLength(0);
    await runUntil(t, ist("2026-11-30", "16:15"));
    expect(await asA.query(api.automations.runs, {})).toHaveLength(1);

    const other = (await asA.mutation(api.journals.create, { name: "Old" })).journalId;
    await asA.mutation(api.automations.save, { journalId: other, kind: "daily_log", weekdays: [2], time: "09:00" });
    await asA.mutation(api.journals.archive, { journalId: other });
    await runUntil(t, ist("2026-12-01", "09:00"));
    expect((await asA.query(api.automations.runs, { journalId: other }))[0]).toMatchObject({ status: "skipped_archived" });
  });

  test("remove cancels it; deleting the journal purges automations and runs", async () => {
    const { t, asA } = await setup();
    await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1], time: "15:45" });
    await asA.mutation(api.automations.remove, { kind: "daily_log" });
    await asA.mutation(api.automations.remove, { kind: "daily_log" }); // idempotent
    await runUntil(t, ist("2026-11-30", "15:45"));
    expect(await asA.query(api.automations.runs, {})).toHaveLength(0);

    const other = (await asA.mutation(api.journals.create, { name: "Gone" })).journalId;
    await asA.mutation(api.automations.save, { journalId: other, kind: "week_review", weekdays: [0], time: "10:00" });
    await asA.mutation(api.journals.remove, { journalId: other, confirmName: "Gone" });
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
    const left = await t.run(async (ctx) => (await ctx.db.query("automations").collect()).length);
    expect(left).toBe(0);
  });

  test("onboarding's reminder becomes the journal's daily log automation", async () => {
    const { asA } = await setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.onboarding.complete, { journalId, answers: { reminder: { enabled: true, weekdays: [1, 3], time: "16:30" } } });
    expect((await asA.query(api.automations.list, {})).dailyLog).toMatchObject({ weekdays: [1, 3], time: "16:30", status: "active" });
  });

  test("dev helpers: devSave and devFireNow for dev-smoke owners", async () => {
    const { t } = await setup();
    await t.mutation(internal.journals.devEnsureDefault, { owner: "auto8" });
    await t.mutation(internal.automations.devSave, { owner: "auto8", kind: "daily_log", weekdays: [1], time: "15:45" });
    const run = await t.mutation(internal.automations.devFireNow, { owner: "auto8", kind: "daily_log" });
    expect(run).toMatchObject({ status: "sending", date: "2026-11-30", sessionCreated: true });
  });
});

describe("push subscriptions and isolation", () => {
  test("subscribe is idempotent, validated, and moves to whoever subscribed last; sendTest", async () => {
    const { t, asA, asB } = await setup();
    expect(await codeOf(asA.mutation(api.push.subscribe, { ...SUB, endpoint: "http://insecure.example.com/x" }))).toBe("bad_request");
    expect(await asA.mutation(api.push.subscribe, SUB)).toEqual({ devices: 1 });
    expect(await asA.mutation(api.push.subscribe, SUB)).toEqual({ devices: 1 });
    expect(await asA.query(api.push.status, { endpoint: SUB.endpoint })).toMatchObject({ devices: 1, thisDevice: true, publicKey: "BPublicKeyForTests" });

    expect(await asA.mutation(api.push.sendTest, {})).toEqual({ devices: 1 });
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(JSON.parse(push.calls[0].body)).toMatchObject({ kind: "test", url: "/harness" });

    await asB.mutation(api.push.unsubscribe, { endpoint: SUB.endpoint }); // not B's: nothing happens
    expect((await asA.query(api.push.status, {})).devices).toBe(1);
    await asB.mutation(api.push.subscribe, SUB); // same browser, B signed in now
    expect((await asA.query(api.push.status, {})).devices).toBe(0);
    expect((await asB.query(api.push.status, {})).devices).toBe(1);
    await asB.mutation(api.push.unsubscribe, { endpoint: SUB.endpoint });
    expect((await asB.query(api.push.status, {})).devices).toBe(0);
  });

  test("another trader's journal is not_found everywhere", async () => {
    const { asA, asB } = await setup();
    const journalId = await journalOf(asA);
    await asA.mutation(api.automations.save, { kind: "daily_log", weekdays: [1], time: "15:45" });
    for (const p of [
      asB.query(api.automations.list, { journalId }),
      asB.query(api.automations.runs, { journalId }),
      asB.mutation(api.automations.save, { journalId, kind: "daily_log", weekdays: [2], time: "10:00" }),
      asB.mutation(api.automations.setPaused, { journalId, kind: "daily_log", paused: true }),
      asB.mutation(api.automations.remove, { journalId, kind: "daily_log" }),
    ])
      expect(await codeOf(p)).toBe("not_found");
    expect((await asA.query(api.automations.list, {})).dailyLog).toMatchObject({ status: "active", weekdays: [1] });
  });
});
