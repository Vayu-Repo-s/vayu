// Memory (feature 6, backend.md §7.17): what the agent keeps about the trader between sessions.
//
// - Rules: the journal's daily trade limit and the rules the trader wrote (§7.19; the habits table stays the source
//   of truth), each with its weekly record.
// - Patterns: things the agent noticed and the trader confirmed on an approval card (or with a typed yes), in
//   the trader's words, citing the trades. Shared across the trader's journals (decided with the user
//   2026-12-01). A pattern made from a weekly-review pattern key also gets a live count that grows as new
//   matching trades arrive.
//
// The agent never saves a pattern alone: it proposes one (a "pattern" proposal) and the trader approves it.
// Each session gets a "[Memory]" system message at its start and again whenever memory changes, appended
// before the trader's next message, so the prompt only grows and prompt caching keeps working.

import { saveMessage } from "@convex-dev/agent";
import { trackProposalDecision } from "./telemetry";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest, notFound } from "./auth";
import { countDays, isTradeLimit, type HabitPeriod } from "./habits";
import { istTimeOf, istWeekday, shortDate } from "./ist";
import { todayIst } from "./journal";
import { journalsOf } from "./journals";
import { profileOf, reflectionPrompt, type Focus, type Instrument, type TradingStyle } from "./profiles";
import { AGENT_ACTOR, type DecidedVia } from "./proposals";
import { evaluateRule, ruleSentence, ruleTitle } from "./rules";
import { addDays, loadPeriod, observations, weekOf, type PeriodData } from "./review";
import { TIME_BUCKETS, tradesOf } from "./weekReview";

/** Confirmed patterns a trader can keep. */
export const MAX_PATTERNS = 20;
export const MAX_PATTERN_TEXT = 200;
/** Trades cited as a pattern's evidence. */
export const MAX_EVIDENCE = 20;
/** Weeks in the live count and a rule's record: this week and the 4 before it. */
export const MEMORY_WEEKS = 5;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ---- Validation ----------------------------------------------------------------

export function cleanPatternText(raw: string) {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) badRequest("Write the pattern in a few words.");
  if (text.length > MAX_PATTERN_TEXT) badRequest(`Keep the pattern under ${MAX_PATTERN_TEXT} characters.`);
  return text;
}

const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A weekly-review pattern key (backend.md §7.16), or a bad_request. */
export function checkPatternKey(key: string) {
  const [kind, rest] = [key.slice(0, key.indexOf(":") + 1 || key.length), key.slice(key.indexOf(":") + 1)];
  const ok =
    key === "reentry_after_loss" ||
    key === "over_trade_limit" ||
    (kind === "time:" && TIME_BUCKETS.some((b) => b.key === rest)) ||
    (kind === "weekday:" && /^[0-6]$/.test(rest)) ||
    (kind === "instrument:" && rest.length > 0 && rest.length <= 80);
  if (!ok) badRequest(`Unknown pattern key "${key}". Use a key from week_review's patterns, or leave it out.`);
  return key;
}

/** What a key tracks, in words ("trades opened after 14:00"). Instruments use the symbol when known. */
export function keyLabel(key: string, symbol?: string) {
  if (key === "reentry_after_loss") return "re-entries in the same instrument the same day after a losing exit";
  if (key === "over_trade_limit") return "days over the daily trade limit";
  const rest = key.slice(key.indexOf(":") + 1);
  if (key.startsWith("time:")) return `trades opened ${TIME_BUCKETS.find((b) => b.key === rest)?.label ?? rest}`;
  if (key.startsWith("weekday:")) return `trades opened on a ${WEEKDAYS[Number(rest)]}`;
  return `${symbol ?? rest} trades`;
}

/** The cited trades: active executions in this journal, 1 to 20 of them. */
export async function checkEvidence(ctx: QueryCtx, journalId: Id<"journals">, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) badRequest("Cite at least one trade behind the pattern.");
  if (unique.length > MAX_EVIDENCE) badRequest(`Cite at most ${MAX_EVIDENCE} trades.`);
  const out: Id<"executions">[] = [];
  for (const raw of unique) {
    const id = ctx.db.normalizeId("executions", raw);
    const e = id ? await ctx.db.get("executions", id) : null;
    if (!e || e.journalId !== journalId || e.status !== "active") badRequest(`Trade ${raw} isn't in this journal. Cite execution ids from a tool result.`);
    out.push(e._id);
  }
  return out;
}

// ---- Reads ----------------------------------------------------------------------

export async function ownerPatterns(ctx: QueryCtx, ownerId: string) {
  const rows = await ctx.db
    .query("patterns")
    .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
    .take(MAX_PATTERNS + 5);
  return rows.sort((a, b) => a.confirmedAt - b.confirmedAt);
}

export async function requirePattern(ctx: QueryCtx, ownerId: string, patternId: Id<"patterns">) {
  const p = await ctx.db.get("patterns", patternId);
  if (!p || p.ownerId !== ownerId) notFound("Pattern");
  return p;
}

type Week = { fromDate: string; toDate: string };

/** This week and the 4 before it, oldest first. */
export function memoryWeeks(today: string): Week[] {
  const current = weekOf(today);
  return Array.from({ length: MEMORY_WEEKS }, (_, i) => {
    const fromDate = addDays(current.fromDate, -7 * (MEMORY_WEEKS - 1 - i));
    return { fromDate, toDate: addDays(fromDate, 6) };
  });
}

async function trackedHabits(ctx: QueryCtx, journalId: Id<"journals">) {
  const of = (status: "active" | "stopped") =>
    ctx.db
      .query("habits")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", status))
      .take(100);
  return [...(await of("active")), ...(await of("stopped"))].sort((a, b) => (b.activatedAt ?? 0) - (a.activatedAt ?? 0));
}

type Window = { period: PeriodData; habit: HabitPeriod | null; habits: Doc<"habits">[] };

/** One journal's last 5 weeks, loaded once for every pattern's live count and the rule's record. */
async function loadWindow(ctx: QueryCtx, journalId: Id<"journals">, weeks: Week[], today: string): Promise<Window> {
  const period = await loadPeriod(ctx, journalId, weeks[0].fromDate, weeks.at(-1)!.toDate);
  const habits = (await trackedHabits(ctx, journalId)).filter(isTradeLimit).filter(
    (h) => h.startDate <= period.toDate && (h.endDate === undefined || (h.endDate >= period.fromDate && h.endDate >= h.startDate)),
  );
  return { period, habits, habit: habits.length ? countDays(period, habits, today) : null };
}

type WeekCount = { fromDate: string; toDate: string; count: number; of: number | null; inProgress: boolean };

/** A key's count per week in one journal's window. Split keys: losses of trades with a known result. */
function countsIn(w: Window, key: string, weeks: Week[], today: string): WeekCount[] {
  const weekIndex = (date: string | null) => (date === null ? -1 : weeks.findIndex((x) => date >= x.fromDate && date <= x.toDate));
  const counts = weeks.map((x) => ({ ...x, count: 0, of: null as number | null, inProgress: today >= x.fromDate && today <= x.toDate }));
  const bump = (i: number, count: number, of: number | null) => {
    if (i < 0) return;
    counts[i].count += count;
    if (of !== null) counts[i].of = (counts[i].of ?? 0) + of;
  };
  if (key === "reentry_after_loss") {
    const dateOf = new Map(w.period.executions.map((e) => [e._id as string, e.tradingDate]));
    for (const o of observations(w.period).observations.filter((o) => o.kind === "reentry_after_loss")) bump(weekIndex(dateOf.get(o.refs[1]) ?? null), 1, null);
    return counts;
  }
  if (key === "over_trade_limit") {
    for (const d of w.habit?.days ?? []) bump(weekIndex(d.date), d.status === "exceeded" ? 1 : 0, 1);
    return counts;
  }
  const rest = key.slice(key.indexOf(":") + 1);
  for (const t of tradesOf(w.period)) {
    const matches =
      key.startsWith("time:")
        ? t.openTime !== null && TIME_BUCKETS.find((b) => t.openTime! >= b.from && t.openTime! < b.to)?.key === rest
        : key.startsWith("weekday:")
          ? t.openDate !== null && String(istWeekday(t.openDate)) === rest
          : t.instrumentKey === rest;
    if (!matches) continue;
    // A position counts in the week it was closed (P&L follows the closing fill), like the weekly review.
    const closed = t.matches.map((m) => m.closeDate).sort().at(-1) ?? null;
    if (t.outcome === "unknown") continue;
    bump(weekIndex(closed), t.outcome === "loss" ? 1 : 0, 1);
  }
  return counts;
}

/** A rule's weekly record: held (no day over), broken, in progress (this week, none over yet) or not tracked. */
function ruleWeeks(w: Window, habit: Doc<"habits">, weeks: Week[], today: string) {
  return weeks.map((x) => {
    const days = (w.habit?.days ?? []).filter((d) => d.date >= x.fromDate && d.date <= x.toDate && d.date >= habit.startDate);
    const over = days.filter((d) => d.status === "exceeded").map((d) => d.date);
    const inProgress = today >= x.fromDate && today <= x.toDate;
    const result = days.length === 0 ? "not_tracked" : over.length ? "broken" : inProgress ? "in_progress" : "held";
    return { fromDate: x.fromDate, toDate: x.toDate, result: result as "held" | "broken" | "in_progress" | "not_tracked", trackedDays: days.length, daysOver: over };
  });
}

/** The same weekly record for a rule the trader wrote (§7.19): broken when any day was broken. daysOver = broken days. */
function customRuleWeeks(w: Window, habit: Doc<"habits">, weeks: Week[], today: string) {
  const r = evaluateRule(w.period, habit, today);
  return weeks.map((x) => {
    const days = r.days.filter((d) => d.date >= x.fromDate && d.date <= x.toDate);
    const over = days.filter((d) => d.status === "broken").map((d) => d.date);
    const inProgress = today >= x.fromDate && today <= x.toDate;
    const result = days.length === 0 ? "not_tracked" : over.length ? "broken" : inProgress ? "in_progress" : "held";
    return { fromDate: x.fromDate, toDate: x.toDate, result: result as "held" | "broken" | "in_progress" | "not_tracked", trackedDays: days.length, daysOver: over };
  });
}

function ruleText(h: Doc<"habits">) {
  return `At most ${h.limit} trade${h.limit === 1 ? "" : "s"} a day`;
}

/**
 * Everything in memory as the app (and read_memory) shows it, for one journal: its rules, and the trader's
 * patterns from every journal, with evidence and live counts.
 */
export async function memoryFor(ctx: QueryCtx, journal: Doc<"journals">, today = todayIst()) {
  const weeks = memoryWeeks(today);
  const patterns = await ownerPatterns(ctx, journal.ownerId);
  const journals = await journalsOf(ctx, journal.ownerId, "active");
  const live = new Set(journals.map((j) => j._id as string));
  const names = new Map(journals.map((j) => [j._id as string, j.name]));
  if (!live.has(journal._id)) {
    live.add(journal._id);
    names.set(journal._id, journal.name);
  }

  // Load each journal's window once, and only when something needs it.
  const windows = new Map<string, Window>();
  const windowOf = async (id: Id<"journals">) => {
    if (!windows.has(id)) windows.set(id, await loadWindow(ctx, id, weeks, today));
    return windows.get(id)!;
  };

  const habits = await trackedHabits(ctx, journal._id);
  const rules = [];
  for (const h of habits.slice(0, 10)) {
    const tradeLimit = isTradeLimit(h);
    rules.push({
      id: h._id,
      kind: h.kind,
      /** The rule as it's checked (the trade limit: "At most N trades a day"). */
      text: tradeLimit ? ruleText(h) : ruleSentence(h),
      title: ruleTitle(h),
      limit: h.limit ?? null,
      startDate: h.startDate,
      endDate: h.endDate ?? null,
      status: h.status as "active" | "stopped",
      weeks:
        h.status !== "active"
          ? []
          : tradeLimit
            ? ruleWeeks(await windowOf(journal._id), h, weeks, today)
            : customRuleWeeks(await windowOf(journal._id), h, weeks, today),
    });
  }

  const views = [];
  for (const p of patterns) {
    const evidence = [];
    for (const ref of p.evidence) {
      if (!live.has(ref.journalId)) continue;
      const e = await ctx.db.get("executions", ref.executionId);
      if (!e || e.status !== "active") continue;
      evidence.push({
        journalId: ref.journalId,
        journalName: names.get(ref.journalId)!,
        executionId: e._id,
        symbol: e.symbol,
        side: e.side,
        quantity: e.quantity,
        price: e.price,
        tradingDate: e.tradingDate,
        timeIst: e.executedAt !== undefined ? istTimeOf(e.executedAt).slice(0, 5) : null,
      });
    }
    let liveCount = null;
    if (p.key) {
      const total = weeks.map((x) => ({ ...x, count: 0, of: null as number | null, inProgress: today >= x.fromDate && today <= x.toDate }));
      for (const id of live) {
        const counts = countsIn(await windowOf(id as Id<"journals">), p.key, weeks, today);
        counts.forEach((c, i) => {
          total[i].count += c.count;
          if (c.of !== null) total[i].of = (total[i].of ?? 0) + c.of;
        });
      }
      const of = total.some((x) => x.of !== null) ? total.reduce((s, x) => s + (x.of ?? 0), 0) : null;
      liveCount = {
        label: keyLabel(p.key, evidence[0]?.symbol),
        /** Split keys: losses of trades with a known result; reentry: re-entries; over_trade_limit: days over of days tracked. */
        unit: p.key === "reentry_after_loss" ? ("reentries" as const) : p.key === "over_trade_limit" ? ("days" as const) : ("losing_trades" as const),
        count: total.reduce((s, x) => s + x.count, 0),
        of,
        weeks: total,
      };
    }
    views.push({
      id: p._id,
      text: p.text,
      key: p.key ?? null,
      evidence,
      /** Cited trades that were since deleted, or are in a journal being deleted. */
      evidenceRemoved: p.evidence.length - evidence.length,
      live: liveCount,
      journalId: p.journalId,
      confirmedAt: p.confirmedAt,
      updatedAt: p.updatedAt,
    });
  }
  return { rules, patterns: views, limits: { maxPatterns: MAX_PATTERNS, maxPatternText: MAX_PATTERN_TEXT } };
}
export type MemoryView = Awaited<ReturnType<typeof memoryFor>>;

// ---- Writes ---------------------------------------------------------------------

/** Make the pattern proposal the agent's card shows. Nothing is saved in memory yet. */
export async function proposePattern(
  ctx: MutationCtx,
  journal: Doc<"journals">,
  args: { text: string; executionIds: string[]; key?: string; threadId?: string; proposalUserOrder?: number },
) {
  const text = cleanPatternText(args.text);
  const key = args.key ? checkPatternKey(args.key) : undefined;
  const executionIds = await checkEvidence(ctx, journal._id, args.executionIds);
  const saved = await ownerPatterns(ctx, journal.ownerId);
  const same = saved.find((p) => sameText(p.text, text) || (key !== undefined && p.key === key));
  if (same) return { status: "already_saved" as const, pattern: { id: same._id, text: same.text, key: same.key ?? null }, proposalId: null };
  if (saved.length >= MAX_PATTERNS)
    return { status: "memory_full" as const, message: `Memory holds ${MAX_PATTERNS} patterns. The trader can delete one first.`, proposalId: null };
  const id = await ctx.db.insert("proposals", {
    journalId: journal._id,
    threadId: args.threadId,
    kind: "pattern",
    status: "pending",
    title: "Remember this pattern",
    summary: text,
    details: { kind: "pattern", text, key, executionIds, proposalUserOrder: args.proposalUserOrder },
    actor: AGENT_ACTOR,
    createdAt: Date.now(),
  });
  return { status: "proposed" as const, proposalId: id, text, key: key ?? null, trades: executionIds.length };
}

/**
 * Approve a pattern proposal (card or typed yes): save the pattern, in the edited words if given. Returns
 * already_decided for a card that's no longer pending.
 */
export async function approvePattern(
  ctx: MutationCtx,
  journal: Doc<"journals">,
  proposal: Doc<"proposals">,
  editedText: string | undefined,
  via: DecidedVia,
) {
  const d = proposal.details;
  if (d.kind !== "pattern") badRequest("Not a pattern proposal.");
  if (proposal.status !== "pending") return { status: "already_decided" as const, patternId: d.patternId ?? null };
  const text = editedText === undefined ? d.text : cleanPatternText(editedText);
  const saved = await ownerPatterns(ctx, journal.ownerId);
  const same = saved.find((p) => sameText(p.text, text) || (d.key !== undefined && p.key === d.key));
  const full = !same && saved.length >= MAX_PATTERNS;
  if (same || full) {
    await ctx.db.patch("proposals", proposal._id, {
      status: "superseded",
      decidedAt: Date.now(),
      outcome: same ? "Already in memory." : `Memory is full (${MAX_PATTERNS} patterns). Delete one first.`,
    });
    return { status: same ? ("already_saved" as const) : ("memory_full" as const), patternId: same?._id ?? null };
  }
  // Evidence still in the journal (a cited trade may have been deleted since).
  const evidence = [];
  for (const id of d.executionIds) {
    const e = await ctx.db.get("executions", id);
    if (e && e.journalId === journal._id && e.status === "active") evidence.push({ journalId: journal._id, executionId: id });
  }
  const now = Date.now();
  const patternId = await ctx.db.insert("patterns", {
    ownerId: journal.ownerId,
    text,
    key: d.key,
    evidence,
    confirmedAt: now,
    updatedAt: now,
    journalId: journal._id,
    proposalId: proposal._id,
  });
  const edited = text !== d.text;
  await ctx.db.patch("proposals", proposal._id, {
    status: "approved",
    decidedAt: now,
    decidedVia: via,
    outcome: "Saved to memory.",
    summary: text,
    details: { ...d, text, patternId },
    ...(edited ? { editedFrom: { text: d.text } } : {}),
  });
  await trackProposalDecision(ctx, proposal._id);
  return { status: "saved" as const, patternId, text };
}

export async function declinePattern(ctx: MutationCtx, proposal: Doc<"proposals">, via: DecidedVia) {
  if (proposal.status !== "pending") return { status: "already_decided" as const };
  await ctx.db.patch("proposals", proposal._id, { status: "declined", decidedAt: Date.now(), decidedVia: via, outcome: "Not saved." });
  await trackProposalDecision(ctx, proposal._id);
  return { status: "declined" as const };
}

export async function updatePattern(ctx: MutationCtx, ownerId: string, patternId: Id<"patterns">, rawText: string) {
  const p = await requirePattern(ctx, ownerId, patternId);
  const text = cleanPatternText(rawText);
  const clash = (await ownerPatterns(ctx, ownerId)).find((x) => x._id !== p._id && sameText(x.text, text));
  if (clash) badRequest("Another saved pattern already says that.");
  await ctx.db.patch("patterns", p._id, { text, updatedAt: Date.now() });
  return { status: "updated" as const, patternId: p._id, text };
}

export async function deletePattern(ctx: MutationCtx, ownerId: string, patternId: Id<"patterns">) {
  const p = await requirePattern(ctx, ownerId, patternId);
  await ctx.db.delete("patterns", p._id);
  return { status: "deleted" as const, text: p.text };
}

// ---- The "[Memory]" note ----------------------------------------------------------

/**
 * The memory text the agent is given: this journal's active rule and every confirmed pattern. Only what the
 * trader set or confirmed (no live counts, no ids), so it changes only when memory does.
 */
export async function memoryNoteText(ctx: QueryCtx, journal: Doc<"journals">) {
  const tracked = await trackedHabits(ctx, journal._id);
  const active = tracked.filter(isTradeLimit).find((h) => h.status === "active");
  const others = tracked.filter((h) => !isTradeLimit(h) && h.status === "active").reverse();
  const patterns = await ownerPatterns(ctx, journal.ownerId);
  const about = profileLine(await profileOf(ctx, journal.ownerId));
  if (!about && !active && others.length === 0 && patterns.length === 0) return "";
  const lines = ["[Memory] What the trader has set or confirmed. Use it; don't recite it unless it's relevant or they ask."];
  if (about) lines.push(about);
  lines.push(
    active
      ? `Rule in this journal: daily trade limit, at most ${active.limit} a day, tracked since ${shortDate(active.startDate)}.`
      : others.length
        ? "Daily trade limit in this journal: none."
        : "Rule in this journal: none.",
  );
  if (others.length) {
    lines.push("The trader's own rules in this journal (title: how it's checked):");
    for (const h of others) lines.push(`- ${ruleTitle(h)}: ${ruleSentence(h)}, since ${shortDate(h.startDate)}.`);
  }
  if (patterns.length) {
    lines.push("Patterns the trader confirmed (shared across their journals; their words):");
    for (const p of patterns) lines.push(`- "${p.text}"${p.key ? ` (tracks ${keyLabel(p.key)})` : ""}`);
  }
  lines.push("For evidence or how often a pattern happened lately, call read_memory.");
  return lines.join("\n");
}

const STYLE_LABEL: Record<TradingStyle, string> = {
  day_trading: "day trading",
  scalping: "scalping",
  swing_trading: "swing trading",
  position_trading: "position trading",
  mixed: "a mix of styles",
};
const INSTRUMENT_LABEL: Record<Instrument, string> = { stocks: "stocks", options: "options", futures: "futures", exploring: "still exploring" };

/**
 * What the trader said about themselves in onboarding (user-wide profile), as one line, or "" when nothing was
 * answered. Only the answers, so the note changes only when the trader edits their preferences.
 */
export function profileLine(p: { tradingStyle?: TradingStyle; instruments?: Instrument[]; focus?: Focus } | null) {
  if (!p) return "";
  const parts: string[] = [];
  if (p.tradingStyle) parts.push(`style: ${STYLE_LABEL[p.tradingStyle]}`);
  if (p.instruments?.length) parts.push(`trades: ${p.instruments.map((i) => INSTRUMENT_LABEL[i]).join(", ")}`);
  if (p.focus) parts.push(`working on: "${reflectionPrompt(p.focus).question}"`);
  return parts.length ? `About the trader (their onboarding answers, shared across their journals): ${parts.join("; ")}.` : "";
}

const EMPTY_NOTE = "[Memory] Nothing is saved in memory now: no rule in this journal and no confirmed patterns.";

/**
 * Before the trader's message in a session: if memory differs from what this session was last told, append a
 * "[Memory]" system message. Nothing happens when memory is empty and the session was never told anything.
 */
export async function noteMemory(ctx: MutationCtx, journal: Doc<"journals">, thread: Doc<"chatThreads">) {
  const text = await memoryNoteText(ctx, journal);
  const told = thread.memoryNote ?? "";
  if (text === told) return false;
  await saveMessage(ctx, components.agent, {
    threadId: thread.threadId,
    userId: journal._id,
    message: { role: "system", content: text || EMPTY_NOTE },
  });
  await ctx.db.patch("chatThreads", thread._id, { memoryNote: text });
  return true;
}
