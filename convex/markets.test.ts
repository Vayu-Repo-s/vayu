/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { istToEpoch, parseTimeOfDay } from "./lib/ist";
import { CALENDAR_2026 } from "./lib/marketCalendar2026";
import { marketStatus, parseFxSeries, usDst, type CalendarEntry } from "./lib/markets";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const ist = (date: string, time: string) => istToEpoch(date, parseTimeOfDay(time)!);
const cal = CALENDAR_2026.entries;
const seg = (now: number, id: string, entries: CalendarEntry[] = cal) => marketStatus(now, entries).segments.find((s) => s.id === id)!;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("market status (pure)", () => {
  test("a normal Friday: before open, pre-open, open, after hours", () => {
    const d = "2026-11-27";
    expect(seg(ist(d, "08:30"), "equity")).toMatchObject({
      state: "closed",
      reason: "before_open",
      preOpenAt: ist(d, "09:00"),
      opensAt: ist(d, "09:15"),
      closesAt: null,
      sessionLabel: "Pre-open",
    });
    expect(seg(ist(d, "08:30"), "fno")).toMatchObject({ state: "closed", opensAt: ist(d, "09:15"), preOpenAt: null });
    expect(marketStatus(ist(d, "08:30"), cal).nextChangeAt).toBe(ist(d, "09:00"));

    expect(seg(ist(d, "09:05"), "equity")).toMatchObject({ state: "preopen", opensAt: ist(d, "09:15"), closesAt: ist(d, "15:30") });
    expect(seg(ist(d, "09:05"), "fno").state).toBe("closed");
    expect(seg(ist(d, "09:05"), "commodity")).toMatchObject({ state: "open", sessionLabel: "Morning session", closesAt: ist(d, "23:30") });

    expect(seg(ist(d, "12:00"), "equity")).toMatchObject({ state: "open", reason: null, opensAt: null, closesAt: ist(d, "15:30") });
    expect(seg(ist(d, "15:30"), "equity")).toMatchObject({
      state: "closed",
      reason: "after_hours",
      preOpenAt: ist("2026-11-30", "09:00"),
      opensAt: ist("2026-11-30", "09:15"),
    });
    expect(seg(ist(d, "18:00"), "commodity")).toMatchObject({ state: "open", sessionLabel: "Evening session", closesAt: ist(d, "23:30") });
    expect(seg(ist(d, "23:40"), "commodity")).toMatchObject({ state: "closed", reason: "after_hours", opensAt: ist("2026-11-30", "09:00") });
  });

  test("weekend", () => {
    expect(seg(ist("2026-11-28", "10:00"), "fno")).toMatchObject({ state: "closed", reason: "weekend", opensAt: ist("2026-11-30", "09:15") });
  });

  test("Christmas: both exchanges closed, next open skips the holiday and the weekend", () => {
    expect(seg(ist("2026-12-24", "16:00"), "equity").opensAt).toBe(ist("2026-12-28", "09:15"));
    expect(seg(ist("2026-12-25", "10:00"), "equity")).toMatchObject({ state: "closed", reason: "holiday", holidayName: "Christmas" });
    expect(seg(ist("2026-12-25", "18:00"), "commodity")).toMatchObject({ state: "closed", reason: "holiday", opensAt: ist("2026-12-28", "09:00") });
  });

  test("MCX morning-only holiday opens at 17:00", () => {
    const d = "2026-11-24";
    expect(seg(ist(d, "10:00"), "commodity")).toMatchObject({
      state: "closed",
      reason: "holiday",
      holidayName: "Guru Nanak Jayanti",
      opensAt: ist(d, "17:00"),
      sessionLabel: "Evening session",
    });
    expect(seg(ist(d, "17:30"), "commodity")).toMatchObject({ state: "open", holidayName: "Guru Nanak Jayanti", closesAt: ist(d, "23:30") });
    expect(seg(ist(d, "10:00"), "equity")).toMatchObject({ reason: "holiday", opensAt: ist("2026-11-25", "09:15") });
  });

  test("MCX closes at 23:55 during US daylight saving", () => {
    expect(seg(ist("2026-07-15", "12:00"), "commodity").closesAt).toBe(ist("2026-07-15", "23:55"));
    expect([usDst("2026-03-07"), usDst("2026-03-08"), usDst("2026-10-31"), usDst("2026-11-01")]).toEqual([false, true, true, false]);
  });

  test("special sessions (Muhurat) open on a Sunday", () => {
    const entries: CalendarEntry[] = [{ date: "2026-11-08", segment: "equity", kind: "special_session", name: "Muhurat trading", start: "18:00", end: "19:00" }];
    expect(seg(ist("2026-11-08", "17:00"), "equity", entries)).toMatchObject({ state: "closed", opensAt: ist("2026-11-08", "18:00"), sessionLabel: "Muhurat trading" });
    expect(seg(ist("2026-11-08", "18:30"), "equity", entries)).toMatchObject({ state: "open", closesAt: ist("2026-11-08", "19:00") });
    expect(seg(ist("2026-11-08", "18:30"), "fno", entries)).toMatchObject({ state: "closed", reason: "weekend" });
  });
});

describe("markets API", () => {
  const setup = () => {
    const t = convexTest(schema, modules);
    const asA = t.withIdentity({ issuer: "https://clerk.test", subject: "user_a", tokenIdentifier: "https://clerk.test|user_a" });
    return { t, asA };
  };
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e instanceof ConvexError ? (e.data as { code: string }).code : String(e);
    }
  };

  test("status is materialized, needs sign-in, and schedules exactly one recompute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(ist("2026-11-27", "08:30"));
    const { t, asA } = setup();
    expect(await asA.query(api.markets.status, {})).toBeNull();
    await t.mutation(internal.markets.seedCalendar2026, {});
    await t.mutation(internal.markets.seedCalendar2026, {}); // idempotent
    await t.mutation(internal.markets.refreshStatus, {});
    const s = await asA.query(api.markets.status, {});
    expect(s).toMatchObject({ tradingDate: "2026-11-27", holidaysThrough: "2026-12-31" });
    expect(s!.segments.map((x) => [x.id, x.state])).toEqual([
      ["equity", "closed"],
      ["fno", "closed"],
      ["commodity", "closed"],
    ]);
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const pending = scheduled.filter((f) => f.state.kind === "pending");
    expect(pending.map((f) => f.scheduledTime)).toEqual([ist("2026-11-27", "09:00") + 1000]);
    expect(await t.run(async (ctx) => (await ctx.db.query("marketCalendar").collect()).length)).toBe(48);

    vi.setSystemTime(ist("2026-11-27", "09:05"));
    await t.mutation(internal.markets.refreshStatus, {});
    const later = await asA.query(api.markets.status, {});
    expect(later!.segments.find((x) => x.id === "equity")!.state).toBe("preopen");
    expect(await code(t.query(api.markets.status, {}))).toBe("unauthenticated");
  });

  test("fx: stores the latest two ECB days as rupees per unit; a failed refresh keeps the rates", async () => {
    const { t, asA } = setup();
    expect(await asA.query(api.markets.fxRates, {})).toBeNull();
    const day = (inr: number) => ({ INR: inr, USD: 1.1, GBP: 0.85, CAD: 1.5, AUD: 1.6 });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ base: "EUR", rates: { "2026-11-26": day(101), "2026-11-25": day(100) } })));
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.markets.refreshFx, {});
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(/^https:\/\/api\.frankfurter\.dev\/v1\/.+\.\.\?base=EUR&symbols=INR,USD,GBP,CAD,AUD$/);
    const fx = await asA.query(api.markets.fxRates, {});
    expect(fx).toMatchObject({ base: "INR", rateDate: "2026-11-26", previousRateDate: "2026-11-25", asOf: Date.UTC(2026, 10, 26, 15), lastError: null });
    expect(fx!.rates.find((r) => r.code === "USD")).toEqual({ code: "USD", inrPerUnit: 91.8182, change: 0.9091, changePct: 1 });
    expect(fx!.rates.find((r) => r.code === "EUR")).toEqual({ code: "EUR", inrPerUnit: 101, change: 1, changePct: 1 });
    expect(fx!.rates.map((r) => r.code)).toEqual(["USD", "EUR", "GBP", "CAD", "AUD"]);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("oops", { status: 503 })));
    await t.action(internal.markets.refreshFx, {});
    const after = await asA.query(api.markets.fxRates, {});
    expect(after).toMatchObject({ rateDate: "2026-11-26", lastError: "Frankfurter returned 503" });
    expect(await code(t.query(api.markets.fxRates, {}))).toBe("unauthenticated");
  });

  test("parseFxSeries rejects malformed responses", () => {
    expect(() => parseFxSeries({ message: "not found" })).toThrow();
    expect(() => parseFxSeries({ rates: { "2026-11-26": { INR: 100 } } })).toThrow(/USD/);
    expect(parseFxSeries({ rates: { "2026-11-26": { INR: 100, USD: 1, GBP: 1, CAD: 1, AUD: 1 } } }).previousRateDate).toBeNull();
  });
});
