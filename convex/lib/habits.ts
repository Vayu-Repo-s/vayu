// Feature 3: the daily trade limit (3 by default; the trader picks 1–20).
//
// Counting rule "position_open_v1" (agreed with the user, 2026-11-25):
// - A trade is a fill that opens a position in an instrument: from flat, or by reversing (long 10, sell 20 →
//   short 10). Reopening after going flat counts again.
// - Other fills of the same order, adding to an open position, and reducing or closing a position don't count.
// - Positions are the FIFO ledger's (lib/pnl.ts), over the full journal history, so positions carried in from
//   before the start date are known: adding to or closing them doesn't count.
// - A stock sell with no buy on record is treated as closing earlier holdings (as in the review): it doesn't
//   count, and the day is marked "may be incomplete". F&O sells with no earlier buy open an (assumed) short and
//   count.
// - Days run on IST dates. A day with exactly `limit` trades is "stopped at the limit" only once the day is over;
//   until then it's "at the limit, in progress". One more trade settles the day as "went past the limit" at once.
// - Changing the number (decided with the user, 2026-11-26) stops the old limit and starts a new one, after the
//   trader confirms. Each tracked day keeps the limit that covered it, so past results never change.

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest, notFound } from "./auth";
import { istTimeOf, parseTradingDate, shortDate } from "./ist";
import { todayIst, type Source } from "./journal";
import { settleHabitProposal, type DecidedVia } from "./proposals";
import { addDays, daysBetween, type PeriodData } from "./review";

export const DEFAULT_TRADE_LIMIT = 3;
export const MIN_TRADE_LIMIT = 1;
export const MAX_TRADE_LIMIT = 20;

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
/** "three", "ten": how a limit reads in labels. */
export const limitWord = (n: number) => WORDS[n] ?? String(n);
export const MAX_BACKDATE_DAYS = 92;
export const MAX_FUTURE_DAYS = 30;

export const RULE_TEXT =
  "A trade is each time you open a new position in an instrument: buying (or shorting) something you don't hold, " +
  "including re-entering after you've closed it, or flipping from long to short in one order. Partial fills of one " +
  "order, adding to a position you already hold, and exits don't count. Positions you already hold on the start date " +
  "don't count when you add to or close them. Each option or futures contract is its own instrument. Days follow IST dates.";

// ---- Habit records -------------------------------------------------------------

/** The habits table also holds the trader's other rules (feature 7, lib/rules.ts); this file is the trade limit. */
export type TradeLimitHabit = Doc<"habits"> & { kind: "daily_trade_limit"; limit: number };
export const isTradeLimit = (h: Doc<"habits">): h is TradeLimitHabit => h.kind === "daily_trade_limit" && h.limit !== undefined;

/** Active rules of any kind per journal, the trade limit included (decided with the user 2026-12-01). */
export const MAX_ACTIVE_RULES = 5;

export async function activeRuleCount(ctx: QueryCtx, journalId: Id<"journals">) {
  return (
    await ctx.db
      .query("habits")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "active"))
      .take(100)
  ).length;
}

export const RULE_LIMIT_MESSAGE = `This journal already has ${MAX_ACTIVE_RULES} active rules, the most it can track. Stop one first.`;

export function habitView(h: TradeLimitHabit) {
  return {
    id: h._id,
    kind: h.kind,
    limit: h.limit,
    countingRule: h.countingRule,
    ruleText: RULE_TEXT,
    startDate: h.startDate,
    endDate: h.endDate ?? null,
    status: h.status,
    /** A proposal that will replace this active limit once confirmed. */
    replacesHabitId: h.replacesHabitId ?? null,
    proposedAt: h.proposedAt,
    activatedAt: h.activatedAt ?? null,
  };
}
export type HabitView = ReturnType<typeof habitView>;

async function withStatus(ctx: QueryCtx, journalId: Id<"journals">, status: Doc<"habits">["status"]) {
  return await ctx.db
    .query("habits")
    .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", status))
    .take(100)
    .then((rows) => rows.filter(isTradeLimit));
}

export async function activeHabit(ctx: QueryCtx, journalId: Id<"journals">) {
  return (await withStatus(ctx, journalId, "active"))[0] ?? null;
}

export async function pendingProposal(ctx: QueryCtx, journalId: Id<"journals">) {
  const all = await withStatus(ctx, journalId, "proposed");
  return all.sort((a, b) => b.proposedAt - a.proposedAt)[0] ?? null;
}

/** Every active or stopped habit that tracked any day of [from, to], latest activated first. */
export async function habitsCovering(ctx: QueryCtx, journalId: Id<"journals">, from: string, to: string) {
  const all = [...(await withStatus(ctx, journalId, "active")), ...(await withStatus(ctx, journalId, "stopped"))];
  return all
    .filter((h) => h.startDate <= to && (h.endDate === undefined || h.endDate >= from) && (h.endDate === undefined || h.endDate >= h.startDate))
    .sort((a, b) => (b.activatedAt ?? 0) - (a.activatedAt ?? 0));
}

/**
 * Step 1: record a proposal and return the rule to confirm with the trader. Nothing changes yet.
 * With a limit already active: the same number is `already_active`; a different number is a proposal that
 * replaces it on confirmation (the new limit starts today or later, so finished days keep their old result).
 */
export async function proposeTradeLimit(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  source: Source,
  args: { startDate?: string; limit?: number },
  proposalUserOrder?: number,
) {
  const limit = args.limit ?? DEFAULT_TRADE_LIMIT;
  if (!Number.isInteger(limit) || limit < MIN_TRADE_LIMIT || limit > MAX_TRADE_LIMIT)
    badRequest(`The daily limit must be a whole number from ${MIN_TRADE_LIMIT} to ${MAX_TRADE_LIMIT} trades.`);
  const today = todayIst();
  const startDate = args.startDate ? parseTradingDate(args.startDate) : today;
  if (!startDate) badRequest(`"${args.startDate}" is not a date (use YYYY-MM-DD).`);
  if (startDate > addDays(today, MAX_FUTURE_DAYS)) badRequest(`The start date can be at most ${MAX_FUTURE_DAYS} days ahead.`);

  const active = await activeHabit(ctx, journalId);
  if (active && active.limit === limit) {
    return {
      status: "already_active" as const,
      habit: habitView(active),
      replaces: null,
      message: `A ${active.limit}-trade daily limit is already being tracked since ${active.startDate}.`,
    };
  }
  if (!active && (await activeRuleCount(ctx, journalId)) >= MAX_ACTIVE_RULES) badRequest(RULE_LIMIT_MESSAGE);
  if (active && startDate < today)
    badRequest(`A new limit replaces the ${active.limit}-trade limit from today or a later date, so past days keep their result. Use today or later.`);
  if (!active && startDate < addDays(today, -MAX_BACKDATE_DAYS)) badRequest(`The start date can be at most ${MAX_BACKDATE_DAYS} days back.`);

  for (const old of await withStatus(ctx, journalId, "proposed")) {
    await ctx.db.patch("habits", old._id, { status: "cancelled" });
    await settleHabitProposal(ctx, old._id, "superseded", undefined, "Replaced by a newer proposal.");
  }
  const id = await ctx.db.insert("habits", {
    journalId,
    kind: "daily_trade_limit",
    limit,
    countingRule: "position_open_v1",
    startDate,
    status: "proposed",
    proposedAt: Date.now(),
    proposalUserOrder,
    replacesHabitId: active?._id,
    source,
  });
  return {
    status: "proposed" as const,
    habit: habitView((await ctx.db.get("habits", id)) as TradeLimitHabit),
    replaces: active ? habitView(active) : null,
    message: active
      ? `Not changed yet. Confirming stops the ${active.limit}-trade limit (its days so far keep their result) and tracks ${limit} trades a day from ${startDate}. Tell the trader this in one or two sentences (human dates, e.g. \"26 Nov\") and wait for their yes.`
      : "Not active yet. In two or three short sentences, tell the trader the limit and start date once (human date, e.g. \"23 Nov\"), the counting rule in plain words, and ask them to confirm. Activate only after they confirm.",
  };
}

/**
 * End a limit's tracking after `lastDay`. A limit that would cover no day at all (it was replaced or stopped on or
 * before its start) becomes "cancelled" with no endDate, so stored ranges are never inverted. `activatedAt` stays,
 * which tells it apart from a proposal that was never confirmed.
 */
export async function endTracking(ctx: MutationCtx, h: Doc<"habits">, lastDay: string) {
  if (lastDay < h.startDate) await ctx.db.patch("habits", h._id, { status: "cancelled", endDate: undefined });
  else await ctx.db.patch("habits", h._id, { status: "stopped", endDate: lastDay });
}

/**
 * Step 2: activate a proposal the trader confirmed. Safe to retry: an already active habit is returned as is.
 * A proposal made while another limit was active replaces it: the old one stops the day before the new one starts.
 */
export async function activateTradeLimit(ctx: MutationCtx, journalId: Id<"journals">, habitId: Id<"habits">, via: DecidedVia = "app") {
  const h = await ctx.db.get("habits", habitId);
  if (!h || h.journalId !== journalId || !isTradeLimit(h)) notFound("Habit");
  if (h.status === "active") return { status: "already_active" as const, habit: habitView(h), replaced: null };
  if (h.status !== "proposed") badRequest("That proposal is no longer open. Propose the limit again.");
  const active = await activeHabit(ctx, journalId);
  if (active && active._id !== h.replacesHabitId) return { status: "already_active" as const, habit: habitView(active), replaced: null };
  if (!active && (await activeRuleCount(ctx, journalId)) >= MAX_ACTIVE_RULES) badRequest(RULE_LIMIT_MESSAGE);
  const today = todayIst();
  // A replacement confirmed on a later day than proposed still starts no earlier than today.
  const startDate = active && h.startDate < today ? today : h.startDate;
  // The new limit owns every day from its start: the active one, and any earlier stopped one still covering
  // those days (several changes on one day), end the day before. Limits never overlap.
  if (active) await endTracking(ctx, active, addDays(startDate, -1));
  for (const old of await withStatus(ctx, journalId, "stopped")) {
    if (old._id !== h._id && (old.endDate === undefined || old.endDate >= startDate)) await endTracking(ctx, old, addDays(startDate, -1));
  }
  await ctx.db.patch("habits", h._id, { status: "active", activatedAt: Date.now(), startDate });
  await settleHabitProposal(ctx, h._id, "approved", via, `Tracking ${h.limit} trades a day from ${shortDate(startDate)}.`);
  return {
    status: "activated" as const,
    habit: habitView((await ctx.db.get("habits", h._id)) as TradeLimitHabit),
    replaced: active ? habitView((await ctx.db.get("habits", active._id)) as TradeLimitHabit) : null,
  };
}

/**
 * Cancel an open proposal without touching the active limit (e.g. the trader backs out of a change).
 * With `habitId`, only that proposal; otherwise the trader's open proposal. Safe to retry: nothing open → `no_proposal`.
 */
export async function cancelTradeLimitProposal(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  args: { habitId?: Id<"habits"> },
  via: DecidedVia = "app",
) {
  let targets: TradeLimitHabit[];
  if (args.habitId) {
    const h = await ctx.db.get("habits", args.habitId);
    if (!h || h.journalId !== journalId || !isTradeLimit(h)) notFound("Habit");
    targets = h.status === "proposed" ? [h] : [];
  } else {
    targets = await withStatus(ctx, journalId, "proposed");
  }
  for (const h of targets) {
    await ctx.db.patch("habits", h._id, { status: "cancelled" });
    await settleHabitProposal(ctx, h._id, "declined", via, "Declined. Nothing changed.");
  }
  const active = await activeHabit(ctx, journalId);
  const latest = targets.sort((a, b) => b.proposedAt - a.proposedAt)[0];
  return {
    status: latest ? ("cancelled" as const) : ("no_proposal" as const),
    habit: latest ? habitView((await ctx.db.get("habits", latest._id)) as TradeLimitHabit) : null,
    active: active ? habitView(active) : null,
  };
}

/** Stop tracking. Days up to `endDate` (default: today, IST) stay in the history. Safe to retry. */
export async function stopTradeLimit(ctx: MutationCtx, journalId: Id<"journals">, args: { endDate?: string }, via: DecidedVia = "app") {
  const active = await activeHabit(ctx, journalId);
  if (!active) {
    const proposal = await pendingProposal(ctx, journalId);
    if (proposal) {
      await ctx.db.patch("habits", proposal._id, { status: "cancelled" });
      await settleHabitProposal(ctx, proposal._id, "declined", via, "Declined. Nothing changed.");
      return { status: "proposal_cancelled" as const };
    }
    return { status: "not_tracking" as const };
  }
  const today = todayIst();
  let endDate = args.endDate ? parseTradingDate(args.endDate) : today;
  if (!endDate) badRequest(`"${args.endDate}" is not a date (use YYYY-MM-DD).`);
  if (endDate > today) endDate = today;
  // Stopped before it started: no tracked days at all (becomes "cancelled", see endTracking).
  await endTracking(ctx, active, endDate);
  return { status: "stopped" as const, habit: habitView((await ctx.db.get("habits", active._id)) as TradeLimitHabit) };
}

// ---- Counting -------------------------------------------------------------------

export type DayStatus =
  | "under_limit"
  | "at_limit_in_progress"
  | "stopped_at_limit"
  | "exceeded";

export type ExecutionRole = "opened_position" | "reversed_position" | "added_or_same_order" | "closed_or_reduced" | "closed_without_basis";

/**
 * The limit result for a period. `habits` are the habits covering it, latest activated first (habitsCovering);
 * each date is scored against the latest one that tracked it, so a day keeps the limit it had at the time.
 */
export function countDays(p: PeriodData, habits: TradeLimitHabit[], today = todayIst()) {
  const habit = habits[0];
  const last = p.toDate < today ? p.toDate : today;
  const owners = new Map<string, TradeLimitHabit>();
  for (const date of p.fromDate <= last ? daysBetween(p.fromDate, last) : []) {
    const h = habits.find((x) => x.startDate <= date && (x.endDate === undefined || x.endDate >= date));
    if (h) owners.set(date, h);
  }
  const dates = [...owners.keys()];
  const byId = new Map([...p.history, ...p.executions].map((e) => [e._id as string, e]));
  const at = (id: string) => {
    const e = byId.get(id)!;
    return [e.executedAt ?? Infinity, e._creationTime] as const;
  };
  const closing = new Set(p.matches.filter((m) => m.openExecutionId !== null).map((m) => m.closeExecutionId));
  const noBasis = new Set(p.issues.filter((i) => i.kind === "missing_cost_basis").map((i) => i.executionId));
  const truncated = p.truncated.executions || p.truncated.history.length > 0;

  const days = dates.map((date) => {
    const limit = owners.get(date)!.limit;
    const opens = p.opens
      .filter((o) => o.tradingDate === date)
      .sort((a, b) => {
        const [ta, ca] = at(a.executionId);
        const [tb, cb] = at(b.executionId);
        return ta - tb || ca - cb;
      });
    const openIds = new Map(opens.map((o) => [o.executionId, o]));
    const counted = opens.map((o, i) => {
      const e = byId.get(o.executionId)!;
      return {
        ordinal: i + 1,
        executionId: o.executionId as Id<"executions">,
        symbol: o.symbol,
        direction: o.direction,
        side: e.side,
        quantity: e.quantity,
        price: e.price,
        timeIst: e.executedAt !== undefined ? istTimeOf(e.executedAt) : null,
        reversal: o.reversal,
        assumedOpeningShort: o.assumedOpeningShort,
        /** This trade went past the limit. */
        overLimit: i + 1 > limit,
      };
    });
    const dayExecs = p.executions
      .filter((e) => e.tradingDate === date)
      .sort((a, b) => (a.executedAt ?? Infinity) - (b.executedAt ?? Infinity) || a._creationTime - b._creationTime);
    const evidence = dayExecs.map((e) => {
      const o = openIds.get(e._id);
      const role: ExecutionRole = o
        ? o.reversal
          ? "reversed_position"
          : "opened_position"
        : noBasis.has(e._id)
          ? "closed_without_basis"
          : closing.has(e._id)
            ? "closed_or_reduced"
            : "added_or_same_order";
      return {
        executionId: e._id as Id<"executions">,
        symbol: e.symbol,
        side: e.side,
        quantity: e.quantity,
        price: e.price,
        timeIst: e.executedAt !== undefined ? istTimeOf(e.executedAt) : null,
        counted: !!o,
        role,
      };
    });
    const count = counted.length;
    const inProgress = date === today;
    const status: DayStatus =
      count > limit ? "exceeded" : count === limit ? (inProgress ? "at_limit_in_progress" : "stopped_at_limit") : "under_limit";
    const incompleteReasons: string[] = [];
    const noBasisSells = evidence.filter((x) => x.role === "closed_without_basis");
    if (noBasisSells.length)
      incompleteReasons.push(
        `A sell has no earlier buy on record (${noBasisSells.map((x) => `${x.symbol} sell ${x.quantity}${x.timeIst ? ` at ${x.timeIst.slice(0, 5)}` : ""}`).join(", ")}); ` +
          "it was treated as closing earlier holdings, so it didn't count. Logging or importing that earlier buy resolves it.",
      );
    if (count >= limit && dayExecs.some((e) => e.executedAt === undefined))
      incompleteReasons.push("Some trades have no time, so their order (and which one reached the limit) is uncertain.");
    if (truncated) incompleteReasons.push("History was too long to read in full.");
    return {
      date,
      count,
      limit,
      status,
      reachedLimit: count >= limit,
      inProgress,
      executionCount: dayExecs.length,
      counted,
      evidence,
      mayBeIncomplete: incompleteReasons.length > 0,
      incompleteReasons,
    };
  });

  const stopped = days.filter((d) => d.status === "stopped_at_limit");
  const exceeded = days.filter((d) => d.status === "exceeded");
  const pending = days.filter((d) => d.status === "at_limit_in_progress");
  const reached = [...stopped, ...exceeded].sort((a, b) => (a.date < b.date ? -1 : 1));
  const x = stopped.length;
  const y = reached.length;
  const limits = [...new Set(days.map((d) => d.limit))];
  const n = limits.length <= 1 ? (limits[0] ?? habit.limit) : null;
  const one = n === null ? null : limitWord(n);
  const todayLimit = pending[0]?.limit;
  const changes = limits.length > 1 ? ` The limit changed in this period (${limitHistory(days)}).` : "";
  const label =
    dates.length === 0
      ? habit.startDate > p.toDate
        ? `Tracking starts on ${habit.startDate}.`
        : "No tracked days in this period."
      : (y === 0
          ? pending.length
            ? `No finished day reached ${n === null ? "the limit" : `${n} trade${n === 1 ? "" : "s"}`} yet; today is at ${todayLimit} (in progress).`
            : n !== null
              ? `You didn't reach ${n} trade${n === 1 ? "" : "s"} on any tracked day.`
              : "You didn't reach the limit on any tracked day."
          : (one
              ? `Stopped at ${one} on ${x} of ${y} day${y === 1 ? "" : "s"} you reached ${one}.`
              : `Stopped at the limit on ${x} of ${y} day${y === 1 ? "" : "s"} you reached it.`) +
            (pending.length ? ` Today is at ${todayLimit} and still in progress.` : "")) + changes;
  // Dashboard card wording (decided with the user 2026-11-27): the current limit is the headline, then this short
  // result (no limit numbers, no change history), then limitChangeNote.
  const shortLabel =
    dates.length === 0
      ? habit.startDate > p.toDate
        ? `Tracking starts ${shortDate(habit.startDate)}`
        : "No tracked days in this period"
      : (y === 0
          ? pending.length
            ? "Today is at the limit (in progress)"
            : "Under the limit every tracked day"
          : `Stopped at the limit on ${x} of ${y} day${y === 1 ? "" : "s"} you reached it`) +
        (y > 0 && pending.length ? "; today is at the limit (in progress)" : "");
  return {
    /** The latest habit covering the period. Each day's own limit is `days[].limit`. */
    habit: habitView(habit),
    /** Every habit that tracked a day of the period, oldest first (more than one when the limit changed). */
    habits: [...new Set(dates.map((d) => owners.get(d)!))].map(habitView),
    fromDate: p.fromDate,
    toDate: p.toDate,
    trackedFrom: dates[0] ?? null,
    trackedTo: dates.at(-1) ?? null,
    trackedDays: dates.length,
    summary: {
      /** X: finished days with exactly `limit` trades. */
      stoppedAtLimitDays: x,
      /** Y: days that reached the limit (X plus days that went past it, including today if already past). */
      reachedLimitDays: y,
      /** Today, at exactly the limit: counted once the IST day ends. */
      inProgressAtLimitDays: pending.length,
      label,
      shortLabel,
      /** "Was 3 until 26 Nov" (earlier limits in the period, short en-IN dates); null when the limit didn't change. */
      limitChangeNote: limitChangeNote(days),
      reachedDates: reached.map((d) => ({ date: d.date, count: d.count, status: d.status })),
      pendingDates: pending.map((d) => d.date),
    },
    days,
  };
}
export type HabitPeriod = ReturnType<typeof countDays>;

/** For reviews: the limit result as an observation, citing the days that reached the limit. */
export function habitObservation(hp: HabitPeriod) {
  if (hp.trackedDays === 0) return null;
  return {
    kind: "trade_limit",
    basis: "observed" as const,
    text: `Daily limit of ${hp.habits.map((h) => h.limit).join(" then ")} trades (tracked ${hp.trackedFrom} to ${hp.trackedTo}): ${hp.summary.label}`,
    refs: [...hp.summary.reachedDates.map((d) => d.date), ...hp.summary.pendingDates],
  };
}

/** "3 until 2026-11-25, then 10 from 2026-11-26" */
function limitHistory(days: { date: string; limit: number }[]) {
  const runs: { limit: number; from: string; to: string }[] = [];
  for (const d of days) {
    const r = runs.at(-1);
    if (r && r.limit === d.limit) r.to = d.date;
    else runs.push({ limit: d.limit, from: d.date, to: d.date });
  }
  return runs.map((r, i) => (i === 0 ? `${r.limit} until ${r.to}` : `then ${r.limit} from ${r.from}`)).join(", ");
}

export { shortDate };

/** "Was 3 until 20 Nov, then 5 until 26 Nov" for the limits before the latest one; null without a change. */
function limitChangeNote(days: { date: string; limit: number }[]) {
  const runs: { limit: number; to: string }[] = [];
  for (const d of days) {
    const r = runs.at(-1);
    if (r && r.limit === d.limit) r.to = d.date;
    else runs.push({ limit: d.limit, to: d.date });
  }
  if (runs.length < 2) return null;
  return "Was " + runs.slice(0, -1).map((r) => `${r.limit} until ${shortDate(r.to)}`).join(", then ");
}

/** Load the period's habit result, or null when no habit tracked any day of it. */
export async function habitForPeriod(ctx: QueryCtx, journalId: Id<"journals">, p: PeriodData, today = todayIst()) {
  const habits = await habitsCovering(ctx, journalId, p.fromDate, p.toDate);
  return habits.length ? countDays(p, habits, today) : null;
}
