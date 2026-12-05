// Sidebar market widgets: INR exchange rates and Indian market status. Not journal data: the same for every
// signed-in trader, so these take no journalId (but still need a Clerk session).

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, query, type MutationCtx } from "./_generated/server";
import { requireOwner } from "./lib/auth";
import { istDateOf } from "./lib/ist";
import { CALENDAR_2026 } from "./lib/marketCalendar2026";
import { ecbPublishedAt, FX_SOURCE, FX_URL, fxView, marketStatus, parseFxSeries, type CalendarEntry } from "./lib/markets";
import { addDays } from "./lib/review";

// ---------- Exchange rates ----------

/** Latest ECB reference rates in rupees per unit (EUR, USD, GBP, CAD, AUD), or null before the first fetch. */
export const fxRates = query({
  args: {},
  handler: async (ctx) => {
    await requireOwner(ctx);
    const row = await ctx.db.query("fxRates").withIndex("by_base", (q) => q.eq("base", "INR")).unique();
    if (!row) return null;
    return {
      base: "INR" as const,
      rates: fxView(row.rates),
      rateDate: row.rateDate,
      previousRateDate: row.previousRateDate,
      asOf: ecbPublishedAt(row.rateDate),
      fetchedAt: row.fetchedAt,
      lastError: row.lastError ?? null,
      source: FX_SOURCE,
    };
  },
});

/** Fetch the last ~10 days of ECB rates (keyless, no signup) and store the latest two days. Runs hourly. */
export const refreshFx = internalAction({
  args: {},
  handler: async (ctx): Promise<null> => {
    const from = addDays(new Date().toISOString().slice(0, 10), -10);
    try {
      const res = await fetch(FX_URL(from), { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`Frankfurter returned ${res.status}`);
      const snapshot = parseFxSeries(await res.json());
      await ctx.runMutation(internal.markets.saveFx, { ...snapshot, at: Date.now() });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.warn(JSON.stringify({ event: "fx_refresh_failed", error }));
      await ctx.runMutation(internal.markets.recordFxError, { error: error.slice(0, 300), at: Date.now() });
    }
    return null;
  },
});

const vRate = v.object({ code: v.string(), inrPerUnit: v.number(), previousInrPerUnit: v.union(v.number(), v.null()) });

export const saveFx = internalMutation({
  args: { rateDate: v.string(), previousRateDate: v.union(v.string(), v.null()), rates: v.array(vRate), at: v.number() },
  handler: async (ctx, { at, ...snapshot }) => {
    const row = await ctx.db.query("fxRates").withIndex("by_base", (q) => q.eq("base", "INR")).unique();
    const doc = { base: "INR" as const, ...snapshot, fetchedAt: at, lastAttemptAt: at, lastError: undefined };
    if (row) await ctx.db.replace("fxRates", row._id, doc);
    else await ctx.db.insert("fxRates", doc);
    return null;
  },
});

export const recordFxError = internalMutation({
  args: { error: v.string(), at: v.number() },
  handler: async (ctx, { error, at }) => {
    const row = await ctx.db.query("fxRates").withIndex("by_base", (q) => q.eq("base", "INR")).unique();
    // Before any successful fetch there's nothing to show; fxRates stays null.
    if (row) await ctx.db.patch("fxRates", row._id, { lastAttemptAt: at, lastError: error });
    return null;
  },
});

// ---------- Market status ----------

/** Open/closed state of equity, F&O and MCX in IST, or null until first computed. */
export const status = query({
  args: {},
  handler: async (ctx) => {
    await requireOwner(ctx);
    const row = await ctx.db.query("marketStatus").withIndex("by_key", (q) => q.eq("key", "current")).unique();
    if (!row) return null;
    return { segments: row.segments, tradingDate: row.tradingDate, holidaysThrough: row.holidaysThrough, computedAt: row.computedAt };
  },
});

async function recomputeStatus(ctx: MutationCtx) {
  const now = Date.now();
  const today = istDateOf(now);
  const entries: CalendarEntry[] = (
    await ctx.db
      .query("marketCalendar")
      .withIndex("by_date", (q) => q.gte("date", addDays(today, -1)).lte("date", addDays(today, 21)))
      .take(500)
  ).map(({ date, segment, kind, name, closed, start, end }) => ({ date, segment, kind, name, closed, start, end }));
  const years = await ctx.db.query("marketCalendarYears").withIndex("by_year").order("desc").take(1);
  const holidaysThrough = years[0]?.through ?? null;
  const computed = marketStatus(now, entries);
  const row = await ctx.db.query("marketStatus").withIndex("by_key", (q) => q.eq("key", "current")).unique();
  const same =
    row &&
    row.tradingDate === computed.tradingDate &&
    row.holidaysThrough === holidaysThrough &&
    JSON.stringify(row.segments) === JSON.stringify(computed.segments);
  // Schedule one recompute just after the next boundary. Every run computes the same target, so a run only
  // schedules when the stored target differs; duplicate or stale runs then do nothing extra.
  const target = computed.nextChangeAt === null ? null : computed.nextChangeAt + 1_000;
  const schedule = target !== null && (row?.nextRefreshAt ?? null) !== target;
  if (schedule) await ctx.scheduler.runAt(target, internal.markets.refreshStatus, {});
  const nextRefreshAt = schedule ? target : (row?.nextRefreshAt ?? null);
  const doc = {
    key: "current" as const,
    tradingDate: computed.tradingDate,
    holidaysThrough,
    segments: computed.segments,
    computedAt: now,
    nextRefreshAt,
  };
  if (!row) await ctx.db.insert("marketStatus", doc);
  // Only write when something changed, so subscribers aren't woken by the safety-net cron.
  else if (!same || schedule) await ctx.db.replace("marketStatus", row._id, same ? { ...doc, computedAt: row.computedAt } : doc);
  return null;
}

/** Recompute the stored status. Runs at each session boundary (self-scheduled) and every 15 min (cron). */
export const refreshStatus = internalMutation({ args: {}, handler: recomputeStatus });

const vEntry = v.object({
  date: v.string(),
  segment: v.union(v.literal("equity"), v.literal("fno"), v.literal("commodity")),
  kind: v.union(v.literal("holiday"), v.literal("special_session")),
  name: v.string(),
  closed: v.optional(v.union(v.literal("full"), v.literal("morning"), v.literal("evening"))),
  start: v.optional(v.string()),
  end: v.optional(v.string()),
});

async function replaceYear(ctx: MutationCtx, year: number, through: string, source: string, entries: CalendarEntry[]) {
  const [from, to] = [`${year}-01-01`, `${year}-12-31`];
  if (entries.some((e) => e.date < from || e.date > to)) throw new Error(`Every entry must be in ${year}.`);
  const old = await ctx.db.query("marketCalendar").withIndex("by_date", (q) => q.gte("date", from).lte("date", to)).take(1000);
  for (const r of old) await ctx.db.delete("marketCalendar", r._id);
  for (const e of entries) await ctx.db.insert("marketCalendar", e);
  const y = await ctx.db.query("marketCalendarYears").withIndex("by_year", (q) => q.eq("year", year)).unique();
  if (y) await ctx.db.patch("marketCalendarYears", y._id, { through, source, updatedAt: Date.now() });
  else await ctx.db.insert("marketCalendarYears", { year, through, source, updatedAt: Date.now() });
  await recomputeStatus(ctx);
  return { year, entries: entries.length, replaced: old.length };
}

/** Admin: replace one year's holidays/special sessions (e.g. 2027 once the circulars are out; Muhurat times). */
export const setCalendar = internalMutation({
  args: { year: v.number(), through: v.string(), source: v.string(), entries: v.array(vEntry) },
  handler: (ctx, a) => replaceYear(ctx, a.year, a.through, a.source, a.entries),
});

/** Admin: load the built-in 2026 calendar (convex/lib/marketCalendar2026.ts). Idempotent. */
export const seedCalendar2026 = internalMutation({
  args: {},
  handler: (ctx) => replaceYear(ctx, 2026, CALENDAR_2026.through, CALENDAR_2026.source, CALENDAR_2026.entries),
});
