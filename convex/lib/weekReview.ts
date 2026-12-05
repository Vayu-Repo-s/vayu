// Weekly review session (feature 5): what the review is built on, computed from the fills so every claim
// points to trades. A "trade" here is a position: the fill that opened it plus the exits that closed it in
// the week (P&L is attributed to the closing fill's date, as everywhere). Splits: time of day (from the
// opening fill), weekday (opening fill) and instrument. Patterns are fixed and deterministic; one that also
// showed in earlier weeks is a repeat (decided with the user 2026-12-01: computed from fills, 4 weeks back).

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest } from "./auth";
import { habitForPeriod, type HabitPeriod } from "./habits";
import { compactRule, rulesForPeriod } from "./rules";
import { istTimeOf, istWeekday, parseTradingDate, weekdayName } from "./ist";
import { addNote, todayIst } from "./journal";
import { describePnl, formatRupees, summarize, type Match } from "./pnl";
import { latestReflection, periodFor } from "./reflections";
import { addDays, loadPeriod, observations, weekOf, withTruncation, type PeriodData } from "./review";

/** Earlier weeks compared with the reviewed one. */
export const WEEKS_BACK = 4;
/** A split is a losing pattern with at least this many trades of known result… */
export const PATTERN_MIN_TRADES = 3;
/** …at least this share of them losses, and a net loss. */
export const PATTERN_LOSS_SHARE = 0.6;
const MAX_REFS = 40;

export const TIME_BUCKETS = [
  { key: "before_10", label: "before 10:00", from: "00:00", to: "10:00" },
  { key: "10_to_12", label: "10:00 to 12:00", from: "10:00", to: "12:00" },
  { key: "12_to_14", label: "12:00 to 14:00", from: "12:00", to: "14:00" },
  { key: "after_14", label: "after 14:00", from: "14:00", to: "24:00" },
] as const;

/** Today's default week to review: the week just ending on Saturday and Sunday, otherwise last week. */
export function defaultReviewDate(today: string) {
  const wd = istWeekday(today);
  return wd === 0 || wd === 6 ? today : addDays(today, -7);
}

type Outcome = "win" | "loss" | "flat" | "unknown";
export type WeekTrade = {
  /** The opening fill, or (no cost basis on record) the first closing fill. */
  id: string;
  symbol: string;
  instrumentKey: string;
  openExecutionId: string | null;
  openDate: string | null;
  openTime: string | null;
  closeExecutionIds: string[];
  matches: Match[];
  outcome: Outcome;
};

/** Closed positions in the period, one per opening fill. */
export function tradesOf(p: PeriodData): WeekTrade[] {
  const byId = new Map([...p.history, ...p.executions].map((e) => [e._id as string, e]));
  const groups = new Map<string, Match[]>();
  for (const m of p.matches) {
    const key = m.positionId ?? m.openExecutionId ?? `close:${m.closeExecutionId}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.values()].map((ms) => {
    const first = ms[0];
    const openId = first.positionId ?? first.openExecutionId;
    const open: Doc<"executions"> | undefined = openId ? byId.get(openId) : undefined;
    const s = summarize(ms);
    const outcome: Outcome =
      s.unknownQuantity > 0 ? "unknown" : (s.realizedPaise ?? 0) > 0 ? "win" : (s.realizedPaise ?? 0) < 0 ? "loss" : "flat";
    return {
      id: openId ?? first.closeExecutionId,
      symbol: first.symbol,
      instrumentKey: first.instrumentKey,
      openExecutionId: openId,
      openDate: open?.tradingDate ?? first.openDate,
      openTime: open?.executedAt !== undefined ? istTimeOf(open.executedAt).slice(0, 5) : null,
      closeExecutionIds: [...new Set(ms.map((m) => m.closeExecutionId))],
      matches: ms,
      outcome,
    };
  });
}

export type Split = {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  flat: number;
  unknown: number;
  realized: string;
  /** Known part of the realized P&L in paise (null when none of it is known). */
  realizedPaise: number | null;
  /** Opening fills (or closing fills without a basis) of the trades in it. */
  executionIds: string[];
};

function split(key: string, label: string, trades: WeekTrade[], truncated: boolean): Split {
  const count = (o: Outcome) => trades.filter((t) => t.outcome === o).length;
  const sum = summarize(trades.flatMap((t) => t.matches));
  return {
    key,
    label,
    trades: trades.length,
    wins: count("win"),
    losses: count("loss"),
    flat: count("flat"),
    unknown: count("unknown"),
    realized: describePnl(withTruncation(sum, truncated)),
    realizedPaise: sum.realizedPaise,
    executionIds: trades.slice(0, MAX_REFS).flatMap((t) => [t.id, ...t.closeExecutionIds]).slice(0, MAX_REFS),
  };
}

function groupBy(trades: WeekTrade[], keyOf: (t: WeekTrade) => string | null) {
  const out = new Map<string, WeekTrade[]>();
  for (const t of trades) {
    const k = keyOf(t);
    if (k !== null) out.set(k, [...(out.get(k) ?? []), t]);
  }
  return out;
}

const timeBucket = (t: WeekTrade) => (t.openTime === null ? null : TIME_BUCKETS.find((b) => t.openTime! >= b.from && t.openTime! < b.to)!.key);
const weekdayOf = (t: WeekTrade) => (t.openDate === null ? null : String(istWeekday(t.openDate)));

export function splitsOf(p: PeriodData) {
  const trades = tradesOf(p);
  const truncated = p.truncated.executions || p.truncated.history.length > 0;
  const time = groupBy(trades, timeBucket);
  const days = groupBy(trades, weekdayOf);
  const inst = groupBy(trades, (t) => t.instrumentKey);
  return {
    trades,
    byTimeOfDay: TIME_BUCKETS.filter((b) => time.has(b.key)).map((b) => split(`time:${b.key}`, `trades opened ${b.label}`, time.get(b.key)!, truncated)),
    byWeekday: [...days.entries()]
      .sort((a, b) => ((Number(a[0]) + 6) % 7) - ((Number(b[0]) + 6) % 7))
      .map(([wd, ts]) => split(`weekday:${wd}`, `trades opened on a ${weekdayName(ts[0].openDate!)}`, ts, truncated)),
    byInstrument: [...inst.entries()].map(([k, ts]) => split(`instrument:${k}`, `${ts.at(-1)!.symbol} trades`, ts, truncated)),
  };
}

export type Pattern = { key: string; kind: "losing_split" | "reentry_after_loss" | "over_trade_limit"; label: string; count: number; of: number | null; realized: string | null; refs: string[] };

/** The fixed patterns found in one week. */
export function patternsOf(p: PeriodData, tradeLimit: HabitPeriod | null): Pattern[] {
  const s = splitsOf(p);
  const out: Pattern[] = [];
  for (const sp of [...s.byTimeOfDay, ...s.byWeekday, ...s.byInstrument]) {
    const known = sp.wins + sp.losses + sp.flat;
    // Losses are counted out of trades with a known result; the known part of the P&L must be a net loss.
    const net = sp.realizedPaise;
    if (known >= PATTERN_MIN_TRADES && sp.losses / known >= PATTERN_LOSS_SHARE && net !== null && net < 0) {
      out.push({ key: sp.key, kind: "losing_split", label: `${sp.label} lost`, count: sp.losses, of: known, realized: sp.realized, refs: sp.executionIds });
    }
  }
  const reentries = observations(p).observations.filter((o) => o.kind === "reentry_after_loss");
  if (reentries.length) {
    out.push({
      key: "reentry_after_loss",
      kind: "reentry_after_loss",
      label: "re-entered the same instrument the same day after a losing exit",
      count: reentries.length,
      of: null,
      realized: null,
      refs: reentries.flatMap((o) => o.refs).slice(0, MAX_REFS),
    });
  }
  const over = (tradeLimit?.days ?? []).filter((d) => d.status === "exceeded");
  if (over.length) {
    out.push({
      key: "over_trade_limit",
      kind: "over_trade_limit",
      label: "went over the daily trade limit",
      count: over.length,
      of: tradeLimit!.trackedDays,
      realized: null,
      refs: [...over.map((d) => d.date), ...over.flatMap((d) => d.counted.filter((c) => c.overLimit).map((c) => c.executionId as string))].slice(0, MAX_REFS),
    });
  }
  return out;
}

export type WeekPatterns = { fromDate: string; patterns: Pattern[] };

/**
 * Compares the reviewed week's patterns with the earlier weeks (most recent first). A repeat showed in at least
 * one earlier week; `streak` counts consecutive weeks up to the reviewed one. `stopped` lists last week's patterns
 * that didn't show this week (something that worked).
 */
export function compareWeeks(current: WeekPatterns, earlier: WeekPatterns[]) {
  const has = (w: WeekPatterns, key: string) => w.patterns.find((p) => p.key === key);
  const repeats = current.patterns
    .map((p) => {
      const seen = earlier.map((w) => ({ fromDate: w.fromDate, pattern: has(w, p.key) }));
      let streak = 1;
      for (const s of seen) {
        if (!s.pattern) break;
        streak++;
      }
      const hits = seen.filter((s) => s.pattern);
      const all = [p, ...hits.map((h) => h.pattern!)];
      return {
        key: p.key,
        kind: p.kind,
        label: p.label,
        streak,
        weeksWithIt: hits.length + 1,
        weeksCompared: earlier.length + 1,
        total: { count: all.reduce((n, x) => n + x.count, 0), of: p.of === null ? null : all.reduce((n, x) => n + (x.of ?? 0), 0) },
        thisWeek: { count: p.count, of: p.of, realized: p.realized, refs: p.refs },
        earlierWeeks: hits.map((h) => ({ weekOf: h.fromDate, count: h.pattern!.count, of: h.pattern!.of, realized: h.pattern!.realized })),
      };
    })
    .filter((r) => r.weeksWithIt > 1);
  const repeatKeys = new Set(repeats.map((r) => r.key));
  const last = earlier[0];
  return {
    repeats,
    newThisWeek: current.patterns.filter((p) => !repeatKeys.has(p.key)),
    stopped: last ? last.patterns.filter((p) => !has(current, p.key)).map((p) => ({ key: p.key, label: p.label, lastWeek: { count: p.count, of: p.of, realized: p.realized } })) : [],
  };
}

// ---- Loading ---------------------------------------------------------------------------------------

const MAX_ASK_ABOUT = 5;

/**
 * Everything the weekly review session needs, in its order: (1) the rule result (the daily trade limit and the
 * focus agreed in last week's review), (2) what worked and what didn't (splits), (3) repeats against the 4
 * earlier weeks, (4) trades to ask "why" about and answers already saved, (5) the focus already agreed this week.
 * `date` is any day of the week; omitted, the default review week (defaultReviewDate).
 */
export async function loadWeekReview(ctx: QueryCtx, journalId: Id<"journals">, date?: string) {
  const today = todayIst();
  const d = date === undefined ? defaultReviewDate(today) : parseTradingDate(date);
  if (!d) badRequest(`"${date}" is not a date (use YYYY-MM-DD).`);
  const { fromDate, toDate } = weekOf(d);
  if (fromDate > today) badRequest("That week hasn't started yet.");

  const p = await loadPeriod(ctx, journalId, fromDate, toDate);
  const tradeLimit = await habitForPeriod(ctx, journalId, p, today);
  const rules = (await rulesForPeriod(ctx, journalId, p, today)).filter((r) => r.rule.kind !== "daily_trade_limit" && r.trackedDays > 0);
  const s = splitsOf(p);
  const current: WeekPatterns = { fromDate, patterns: patternsOf(p, tradeLimit) };
  const earlier: WeekPatterns[] = [];
  for (let i = 1; i <= WEEKS_BACK; i++) {
    const w = weekOf(addDays(fromDate, -7 * i));
    const wp = await loadPeriod(ctx, journalId, w.fromDate, w.toDate);
    earlier.push({ fromDate: w.fromDate, patterns: patternsOf(wp, await habitForPeriod(ctx, journalId, wp, today)) });
  }
  const lastReview = await latestReflection(ctx, journalId, "week", addDays(fromDate, -7));
  const thisReview = await latestReflection(ctx, journalId, "week", fromDate);
  const truncated = p.truncated.executions || p.truncated.history.length > 0;
  const total = withTruncation(summarize(p.matches), truncated);

  // Trades to ask "why" about: losing ones without a note first (biggest loss first), then others without a note.
  const noted = new Set(p.notes.flatMap((n) => n.executionIds as string[]));
  const pnlOf = (t: WeekTrade) => summarize(t.matches).realizedPaise ?? 0;
  const unnoted = s.trades.filter((t) => ![t.id, ...t.closeExecutionIds].some((id) => noted.has(id)));
  const askAbout = [...unnoted.filter((t) => t.outcome === "loss").sort((a, b) => pnlOf(a) - pnlOf(b)), ...unnoted.filter((t) => t.outcome !== "loss")]
    .slice(0, MAX_ASK_ABOUT)
    .map((t) => ({
      executionIds: [t.id, ...t.closeExecutionIds],
      symbol: t.symbol,
      opened: t.openDate ? `${t.openDate}${t.openTime ? ` ${t.openTime}` : ""}` : null,
      openedWeekday: t.openDate ? weekdayName(t.openDate) : null,
      outcome: t.outcome,
      realized: t.outcome === "unknown" ? "unknown" : `${formatRupees(pnlOf(t))} before charges`,
    }));

  return {
    fromDate,
    toDate,
    fromWeekday: weekdayName(fromDate),
    realized: describePnl(total),
    realizedStatus: total.status,
    trades: s.trades.length,
    ruleResult: {
      tradeLimit: tradeLimit && tradeLimit.trackedDays > 0
        ? {
            limits: [...new Set(tradeLimit.habits.map((h) => h.limit))],
            trackedDays: tradeLimit.trackedDays,
            result: tradeLimit.summary.label,
            limitChange: tradeLimit.summary.limitChangeNote,
            reachedDates: tradeLimit.summary.reachedDates,
            overLimitDates: tradeLimit.days.filter((x) => x.status === "exceeded").map((x) => ({ date: x.date, weekday: weekdayName(x.date), count: x.count, limit: x.limit })),
            mayBeIncomplete: tradeLimit.days.filter((x) => x.mayBeIncomplete).map((x) => x.date),
          }
        : null,
      /** The trader's other rules (§7.19): each result as given, broken days with the trades, days that can't be checked. */
      rules: rules.map(compactRule),
      lastWeekFocus: lastReview?.nextWeekFocus ? { text: lastReview.nextWeekFocus.text, agreedInReviewOf: lastReview.fromDate } : null,
    },
    whatWorked: { byTimeOfDay: s.byTimeOfDay, byWeekday: s.byWeekday, byInstrument: s.byInstrument },
    comparedWithEarlierWeeks: { weeks: earlier.map((w) => w.fromDate), ...compareWeeks(current, earlier) },
    askAbout,
    whyAnswers: p.notes
      .filter((n) => n.reviewQuestion?.weekOf === fromDate)
      .map((n) => ({ noteId: n._id, question: n.reviewQuestion!.question, answer: n.text, executionIds: n.executionIds, date: n.tradingDate })),
    nextWeekFocus: thisReview?.nextWeekFocus?.text ?? null,
    reviewSaved: thisReview !== null,
  };
}
export type WeekReviewData = Awaited<ReturnType<typeof loadWeekReview>>;

/** Words compared ignoring case, spacing, quotes and end punctuation. */
export function normalizeWords(text: string) {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d"'`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?,;:]+$/, "");
}

/**
 * Saves the trader's answer to a review "why" question as a note in the reviewed week: a trade note on the trades
 * it's about, or a day note. `traderWords` are the trader's recent messages; the answer must be their own words
 * (an excerpt is fine), never the agent's paraphrase.
 */
export async function saveWhyAnswer(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  args: { weekDate: string; question: string; answer: string; executionIds?: Id<"executions">[]; date?: string },
  traderWords: string[],
) {
  const { fromDate, toDate } = periodFor("week", args.weekDate);
  const question = args.question.replace(/\s+/g, " ").trim();
  const answer = args.answer.trim();
  if (!question) badRequest("The question is empty.");
  if (!answer) badRequest("The answer is empty.");
  if (question.length > 300) badRequest("Keep the question under 300 characters.");
  const wanted = normalizeWords(answer);
  if (!traderWords.some((w) => normalizeWords(w).includes(wanted)))
    badRequest("Save the trader's own words: the answer must be text from one of their recent messages, not a summary.");

  const p = await loadPeriod(ctx, journalId, fromDate, toDate);
  const inWeek = new Map<string, string>(p.executions.map((e) => [e._id as string, e.tradingDate]));
  // Opening fills from an earlier week belong to a trade closed in this one: date the note by its close.
  for (const m of p.matches) if (m.positionId && !inWeek.has(m.positionId)) inWeek.set(m.positionId, m.closeDate);
  const ids = [...new Set(args.executionIds ?? [])];
  for (const id of ids) if (!inWeek.has(id)) badRequest("Link only trades from the reviewed week (from week_review).");

  let tradingDate: string;
  if (ids.length) tradingDate = ids.map((id) => inWeek.get(id)!).sort().at(-1)!;
  else {
    const d = args.date === undefined ? null : parseTradingDate(args.date);
    if (!d || d < fromDate || d > toDate) badRequest("Give the trades the answer is about, or a date in the reviewed week.");
    tradingDate = d;
  }
  const r = await addNote(ctx, journalId, "chat", {
    kind: ids.length ? "trade_note" : "day_note",
    text: answer,
    date: tradingDate,
    executionIds: ids,
    reviewQuestion: { weekOf: fromDate, question },
  });
  return { note: r.note, weekOf: fromDate };
}
