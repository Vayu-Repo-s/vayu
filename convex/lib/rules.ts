// Feature 7 (backend.md §7.19): rules the trader writes themselves. There's no rule menu: the agent turns the
// trader's words into a rule built from a few checkable parts, proposes it on an approval card, and it starts only
// once the trader approves (card or typed yes). Each rule is then checked per IST day from the fills: kept, broken,
// or can't be checked (never shown as kept), plus the weekly "kept on X of Y days it applied".
//
// Rules live in the habits table, beside the daily trade limit (decided with the user 2026-12-01: extend habits in
// place). The trade limit keeps its own code (lib/habits.ts) and counting; this file adds the other kinds and reads
// every kind for the rules API:
// - instrument_trade_limit: at most N trades a day in one instrument or underlying (a trade = position_open_v1).
// - max_size: the largest open position in an instrument, in units, at most N (optionally only on the contract's
//   expiry day). Sizes stated in lots are stored in units with the lot size the trader confirmed.
// - time_cutoff: no new trades after and/or before an IST time.
// - loss_cooldown: no new trade within N minutes after a losing exit (a closing fill with a loss before charges).
// At most 5 active rules per journal, the trade limit included.

import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { vRuleCard, vRuleInstrument, vRuleTime } from "../schema";
import { badRequest, notFound } from "./auth";
import { symbolKey } from "./executions";
import {
  activeRuleCount,
  countDays,
  endTracking,
  habitsCovering,
  isTradeLimit,
  MAX_ACTIVE_RULES,
  MAX_BACKDATE_DAYS,
  MAX_FUTURE_DAYS,
  RULE_LIMIT_MESSAGE,
  stopTradeLimit,
  cancelTradeLimitProposal,
  type TradeLimitHabit,
} from "./habits";
import { IST_OFFSET_MS, istTimeOf, parseTimeOfDay, parseTradingDate, shortDate } from "./ist";
import { todayIst, type Source } from "./journal";
import { compareFills, isDerivative } from "./pnl";
import { AGENT_ACTOR, settleHabitProposal, type DecidedVia } from "./proposals";
import { addDays, daysBetween, toFill, type PeriodData } from "./review";

export { MAX_ACTIVE_RULES };
export type RuleKind = Doc<"habits">["kind"];
export type CustomKind = Exclude<RuleKind, "daily_trade_limit">;
export type RuleInstrument = Infer<typeof vRuleInstrument>;
export type RuleTime = Infer<typeof vRuleTime>;
export type RuleCard = Infer<typeof vRuleCard>;

export const CUSTOM_KINDS = ["instrument_trade_limit", "max_size", "time_cutoff", "loss_cooldown"] as const;
export const MAX_RULE_TITLE = 80;
export const MAX_RULE_WORDS = 300;
export const MAX_SIZE_UNITS = 10_000_000;
export const MAX_LOT_SIZE = 100_000;
export const MAX_COOLDOWN_MINUTES = 240;
const MAX_TRADES = 20;

// ---- Parts and validation --------------------------------------------------------

/** What the agent (or a card edit) gives for a rule. */
export type RuleInput = {
  kind: CustomKind;
  title?: string;
  words?: string;
  instrument?: RuleInstrument | null;
  /** Trades a day, units, or minutes, by kind. */
  limit?: number;
  /** max_size stated in lots: lots × lotSize units. */
  lots?: number;
  lotSize?: number;
  expiryDayOnly?: boolean;
  after?: string;
  before?: string;
};

/** A checked rule, as stored. */
export type RuleParts = {
  kind: CustomKind;
  title: string;
  words?: string;
  instrument?: RuleInstrument;
  limit?: number;
  lotSize?: number;
  expiryDayOnly?: boolean;
  time?: RuleTime;
};

export type NeedsInfo = { status: "needs_info"; missing: string[]; message: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);

/** Letters and digits only, upper case: how instruments are compared (M&M → MM, like symbolKey). */
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * The underlying of a symbol: the letters before a derivative's expiry (NIFTY26DEC24500CE → NIFTY,
 * BANKNIFTY2612324500PE → BANKNIFTY, NIFTYNXT5026DECFUT → NIFTYNXT50), or the stock itself.
 */
export function underlyingOf(symbol: string, exchange?: string, segment?: string) {
  const key = symbolKey(symbol);
  if (!isDerivative({ symbol, exchange, segment })) return key;
  const m = /^(.+?)\d{2}(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|[1-9OND]\d{2})/.exec(key);
  return m ? m[1] : (/^[A-Z]+/.exec(key)?.[0] ?? key);
}

export function matchesInstrument(inst: RuleInstrument | undefined, e: Pick<Doc<"executions">, "symbol" | "symbolKey" | "exchange" | "broker">) {
  if (!inst) return true;
  if (inst.match === "symbol") return e.symbolKey === inst.value;
  return underlyingOf(e.symbol, e.exchange, e.broker?.segment) === inst.value;
}

/**
 * A contract's expiry date: the imported expiry_date, else read from a weekly symbol (YYMDD, e.g.
 * NIFTY2612324500PE → 2026-01-23). A monthly symbol (NIFTY26DEC…) only names the month, so it's null (unknown).
 */
export function expiryOf(e: Pick<Doc<"executions">, "symbol" | "broker">): string | null {
  if (e.broker?.expiryDate) return e.broker.expiryDate;
  // Weekly options only (monthly contracts and futures name the month, not the day): underlying, YY, M, DD, strike.
  const m = /^[A-Z0-9]*?[A-Z](\d{2})([1-9OND])(\d{2})\d+(?:CE|PE)$/.exec(symbolKey(e.symbol));
  if (!m) return null;
  const month = { O: 10, N: 11, D: 12 }[m[2]] ?? Number(m[2]);
  return parseTradingDate(`20${m[1]}-${String(month).padStart(2, "0")}-${m[3]}`);
}

function hhmm(raw: string, what: string) {
  const secs = parseTimeOfDay(raw);
  if (secs === null) badRequest(`${what} "${raw}" isn't a time (use HH:MM, IST).`);
  return `${String(Math.floor(secs / 3600)).padStart(2, "0")}:${String(Math.floor((secs % 3600) / 60)).padStart(2, "0")}`;
}

function cleanInstrument(raw: RuleInstrument | null | undefined): RuleInstrument | undefined {
  if (!raw) return undefined;
  const value = raw.match === "symbol" ? symbolKey(raw.value) : norm(raw.value);
  if (!value || value.length > 40) badRequest(`"${raw.value}" isn't an instrument name.`);
  return { match: raw.match, value };
}

/**
 * Check a rule's parts. Missing parts the trader has to give come back as needs_info (the agent asks one short
 * question); values that can't be right are a bad_request.
 */
export function checkRule(input: RuleInput): { status: "ok"; parts: RuleParts } | NeedsInfo {
  const instrument = cleanInstrument(input.instrument);
  const missing: string[] = [];
  const ask: string[] = [];
  let limit: number | undefined;
  let lotSize: number | undefined;
  let time: RuleTime | undefined;

  switch (input.kind) {
    case "instrument_trade_limit":
      if (!instrument) badRequest("A trade limit for all instruments is the daily trade limit: use set_trade_limit.");
      if (input.limit === undefined) {
        missing.push("limit");
        ask.push("how many trades a day");
      } else if (!isInt(input.limit) || input.limit < 1 || input.limit > MAX_TRADES) badRequest(`Trades a day must be a whole number from 1 to ${MAX_TRADES}.`);
      limit = input.limit;
      break;
    case "max_size": {
      if (input.lotSize !== undefined && (!isInt(input.lotSize) || input.lotSize < 1 || input.lotSize > MAX_LOT_SIZE))
        badRequest(`The lot size must be a whole number of units from 1 to ${MAX_LOT_SIZE}.`);
      if (input.lots !== undefined) {
        if (!isInt(input.lots) || input.lots < 1) badRequest("Lots must be a whole number, 1 or more.");
        if (!instrument) {
          missing.push("instrument");
          ask.push("which instrument the lot size is for (lot sizes differ)");
        }
        if (input.lotSize === undefined) {
          missing.push("lotSize");
          ask.push(`the lot size in units (ask or confirm it, e.g. "Is 1 ${instrument?.value ?? "NIFTY"} lot 75?")`);
        } else {
          lotSize = input.lotSize;
          const units = input.lots * input.lotSize;
          if (input.limit !== undefined && input.limit !== units) badRequest(`${plural(input.lots, "lot")} of ${input.lotSize} is ${units} units, not ${input.limit}.`);
          limit = units;
        }
      } else if (input.limit === undefined) {
        missing.push("limit");
        ask.push("the largest position size (units, or lots with the lot size)");
      } else {
        limit = input.limit;
        lotSize = input.lotSize;
      }
      if (limit !== undefined && (!isInt(limit) || limit < 1 || limit > MAX_SIZE_UNITS)) badRequest(`The size must be a whole number of units from 1 to ${MAX_SIZE_UNITS}.`);
      break;
    }
    case "time_cutoff": {
      const after = input.after ? hhmm(input.after, "After") : undefined;
      const before = input.before ? hhmm(input.before, "Before") : undefined;
      if (!after && !before) {
        missing.push("time");
        ask.push("the cut-off time (IST)");
      }
      if (after && before && after <= before)
        badRequest("With both times, \"after\" must be later than \"before\" (e.g. no trades before 09:30 or after 15:00).");
      time = after || before ? { after, before } : undefined;
      break;
    }
    case "loss_cooldown":
      if (input.limit === undefined) {
        missing.push("minutes");
        ask.push("how many minutes to wait after a loss");
      } else if (!isInt(input.limit) || input.limit < 1 || input.limit > MAX_COOLDOWN_MINUTES)
        badRequest(`The wait must be a whole number of minutes from 1 to ${MAX_COOLDOWN_MINUTES}.`);
      limit = input.limit;
      break;
  }
  if (missing.length)
    return {
      status: "needs_info",
      missing,
      message: `Not proposed yet. Ask the trader one short question for ${ask.join(" and ")}. Never guess it.`,
    };

  const words = input.words?.replace(/\s+/g, " ").trim() || undefined;
  if (words && words.length > MAX_RULE_WORDS) badRequest(`Keep the trader's words under ${MAX_RULE_WORDS} characters.`);
  const base = { kind: input.kind, instrument, limit, lotSize, expiryDayOnly: input.kind === "max_size" && input.expiryDayOnly ? true : undefined, time };
  const title = (input.title?.replace(/\s+/g, " ").trim() || ruleSentence(base)).slice(0, 200);
  if (title.length > MAX_RULE_TITLE) badRequest(`Keep the title under ${MAX_RULE_TITLE} characters.`);
  return { status: "ok", parts: { ...base, title, words } };
}

// ---- Wording ---------------------------------------------------------------------

type Describable = { kind: RuleKind; instrument?: RuleInstrument; limit?: number; lotSize?: number; expiryDayOnly?: boolean; time?: RuleTime };

const instLabel = (i: RuleInstrument | undefined) => (i ? i.value : null);

/** The rule in one plain sentence, as it's checked. */
export function ruleSentence(r: Describable) {
  const inst = instLabel(r.instrument);
  switch (r.kind) {
    case "daily_trade_limit":
      return `At most ${plural(r.limit!, "trade")} a day`;
    case "instrument_trade_limit":
      return `At most ${plural(r.limit!, `${inst} trade`)} a day`;
    case "max_size": {
      const lots = r.lotSize && r.limit! % r.lotSize === 0 ? ` (${plural(r.limit! / r.lotSize, "lot")} of ${r.lotSize})` : "";
      return `Position size at most ${plural(r.limit!, "unit")}${lots} in ${inst ? `any ${inst} instrument` : "any instrument"}${r.expiryDayOnly ? " on its expiry day" : ""}`;
    }
    case "time_cutoff": {
      const t = [r.time?.before ? `before ${r.time.before}` : null, r.time?.after ? `after ${r.time.after}` : null].filter(Boolean).join(" or ");
      return `No new ${inst ? `${inst} ` : ""}trades ${t} (IST)`;
    }
    case "loss_cooldown":
      return `No new ${inst ? `${inst} ` : ""}trade within ${plural(r.limit!, "minute")} after a losing exit`;
  }
}

/** How the rule is checked, in plain words, for the card. */
export function checkNote(r: Describable) {
  const trade = "A trade is each new position you open; adds, exits and partial fills of one order don't count.";
  switch (r.kind) {
    case "daily_trade_limit":
    case "instrument_trade_limit":
      return trade;
    case "max_size":
      return (
        "Checked against the largest open position in each instrument during the day, from your fills." +
        (r.expiryDayOnly ? " A contract's expiry day comes from the imported expiry date or a weekly symbol; days where it isn't known can't be checked." : "")
      );
    case "time_cutoff":
      return `${trade} Checked from the time of the fill that opened it; trades with no time can't be checked.`;
    case "loss_cooldown":
      return `${trade} A loss is a closing fill with a loss before charges. Days with trades that have no time or an unknown P&L can't be checked.`;
  }
}

export function ruleTitle(h: Doc<"habits">) {
  return h.title ?? (isTradeLimit(h) ? `Max ${plural(h.limit, "trade")} a day` : ruleSentence(h));
}

/** Any rule, the trade limit included, as the app and agent see it. */
export function ruleView(h: Doc<"habits">) {
  return {
    id: h._id,
    kind: h.kind,
    title: ruleTitle(h),
    sentence: ruleSentence(h),
    /** The trader's own words it was made from (absent for the trade limit). */
    words: h.words ?? null,
    checkNote: checkNote(h),
    instrument: h.instrument ?? null,
    limit: h.limit ?? null,
    lotSize: h.lotSize ?? null,
    lots: h.lotSize && h.limit !== undefined && h.limit % h.lotSize === 0 ? h.limit / h.lotSize : null,
    expiryDayOnly: h.expiryDayOnly ?? false,
    time: h.time ?? null,
    startDate: h.startDate,
    endDate: h.endDate ?? null,
    status: h.status,
    replacesRuleId: h.replacesHabitId ?? null,
    proposedAt: h.proposedAt,
    activatedAt: h.activatedAt ?? null,
  };
}
export type RuleView = ReturnType<typeof ruleView>;

export function ruleCard(h: Doc<"habits">): RuleCard {
  return {
    ruleKind: h.kind,
    title: ruleTitle(h),
    sentence: ruleSentence(h),
    words: h.words,
    instrument: h.instrument,
    limit: h.limit,
    lotSize: h.lotSize,
    expiryDayOnly: h.expiryDayOnly,
    time: h.time,
  };
}

// ---- Reads -----------------------------------------------------------------------

async function withStatus(ctx: QueryCtx, journalId: Id<"journals">, status: Doc<"habits">["status"]) {
  return await ctx.db
    .query("habits")
    .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", status))
    .take(100);
}

/** Every rule of a status (any kind), oldest first. */
export async function rulesWithStatus(ctx: QueryCtx, journalId: Id<"journals">, status: Doc<"habits">["status"]) {
  return (await withStatus(ctx, journalId, status)).sort((a, b) => (a.activatedAt ?? a.proposedAt) - (b.activatedAt ?? b.proposedAt));
}

export async function requireRule(ctx: QueryCtx, journalId: Id<"journals">, ruleId: Id<"habits">) {
  const h = await ctx.db.get("habits", ruleId);
  if (!h || h.journalId !== journalId) notFound("Rule");
  return h;
}

const sameRule = (a: Doc<"habits">, p: RuleParts) => a.kind === p.kind && ruleSentence(a) === ruleSentence(p);

// ---- Lifecycle ---------------------------------------------------------------------

function checkStart(raw: string | undefined, replacing: boolean, today: string) {
  const startDate = raw ? parseTradingDate(raw) : today;
  if (!startDate) badRequest(`"${raw}" is not a date (use YYYY-MM-DD).`);
  if (startDate > addDays(today, MAX_FUTURE_DAYS)) badRequest(`The start date can be at most ${MAX_FUTURE_DAYS} days ahead.`);
  if (replacing && startDate < today) badRequest("A changed rule starts today or later, so past days keep their result.");
  if (!replacing && startDate < addDays(today, -MAX_BACKDATE_DAYS)) badRequest(`The start date can be at most ${MAX_BACKDATE_DAYS} days back.`);
  return startDate;
}

/**
 * Step 1: record a proposed rule. Nothing is tracked until the trader approves it (activateRule). With
 * `replacesRuleId` it's an edit of an active rule: approving stops that one the day before this one starts.
 */
export async function proposeRule(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  source: Source,
  input: RuleInput,
  opts: { startDate?: string; replacesRuleId?: Id<"habits"> },
  proposalUserOrder?: number,
) {
  const checked = checkRule(input);
  if (checked.status === "needs_info") return checked;
  const parts = checked.parts;
  const today = todayIst();
  let replaces: Doc<"habits"> | null = null;
  if (opts.replacesRuleId) {
    replaces = await requireRule(ctx, journalId, opts.replacesRuleId);
    if (replaces.status !== "active") badRequest("Only an active rule can be changed. Propose a new rule instead.");
    if (isTradeLimit(replaces)) badRequest("Change the daily trade limit with set_trade_limit.");
  }
  const startDate = checkStart(opts.startDate, !!replaces, today);
  const active = await withStatus(ctx, journalId, "active");
  const same = active.find((a) => a._id !== replaces?._id && sameRule(a, parts));
  if (same) return { status: "already_active" as const, rule: ruleView(same), message: `"${ruleTitle(same)}" is already being tracked.` };
  if (!replaces && active.length >= MAX_ACTIVE_RULES)
    return {
      status: "rule_limit" as const,
      message: `${RULE_LIMIT_MESSAGE} Tell the trader, name their active rules, and ask which one to stop (stop_rule) before proposing this one.`,
      active: active.map((a) => ({ id: a._id, title: ruleTitle(a) })),
    };
  const id = await ctx.db.insert("habits", {
    journalId,
    kind: parts.kind,
    limit: parts.limit,
    title: parts.title,
    words: parts.words,
    instrument: parts.instrument,
    lotSize: parts.lotSize,
    expiryDayOnly: parts.expiryDayOnly,
    time: parts.time,
    countingRule: "position_open_v1",
    startDate,
    status: "proposed",
    proposedAt: Date.now(),
    proposalUserOrder,
    replacesHabitId: replaces?._id,
    source,
  });
  const h = (await ctx.db.get("habits", id))!;
  return { status: "proposed" as const, rule: ruleView(h), habit: h, replaces: replaces ? ruleView(replaces) : null };
}

function cardText(h: Doc<"habits">, replaces: Doc<"habits"> | null) {
  const from = shortDate(h.startDate);
  return replaces
    ? {
        title: `Change the rule "${ruleTitle(replaces)}"`,
        summary: `${ruleSentence(h)}, from ${from}. The old rule stops the day before; its days so far keep their result.`,
      }
    : { title: `New rule: ${ruleTitle(h)}`, summary: `${ruleSentence(h)}, tracked from ${from}.` };
}

/** The approval card for a proposed rule. */
export async function createRuleProposal(ctx: MutationCtx, journalId: Id<"journals">, h: Doc<"habits">, threadId?: string) {
  const replaces = h.replacesHabitId ? await ctx.db.get("habits", h.replacesHabitId) : null;
  const id = await ctx.db.insert("proposals", {
    journalId,
    threadId,
    kind: "rule",
    status: "pending",
    ...cardText(h, replaces),
    details: {
      kind: "rule",
      habitId: h._id,
      rule: ruleCard(h),
      startDate: h.startDate,
      replaces: replaces ? { habitId: replaces._id, title: ruleTitle(replaces) } : undefined,
    },
    actor: AGENT_ACTOR,
    createdAt: Date.now(),
  });
  return (await ctx.db.get("proposals", id))!;
}

/** Card edits before approving: the title, the number (trades, units or minutes), lots, the time(s), the start date. */
export type RuleEdits = { title?: string; limit?: number; lots?: number; after?: string; before?: string; startDate?: string };

/** Apply card edits to a proposed rule (same checks as proposing it). Returns the updated rule and its proposal fields. */
export async function editProposedRule(ctx: MutationCtx, h: Doc<"habits">, edits: RuleEdits) {
  if (h.status !== "proposed" || isTradeLimit(h)) badRequest("Only a proposed rule can be edited.");
  const timeEdited = edits.after !== undefined || edits.before !== undefined;
  const checked = checkRule({
    kind: h.kind as CustomKind,
    title: edits.title ?? h.title,
    words: h.words,
    instrument: h.instrument,
    limit: edits.lots !== undefined ? undefined : (edits.limit ?? h.limit),
    lots: edits.lots,
    lotSize: h.lotSize,
    expiryDayOnly: h.expiryDayOnly,
    after: timeEdited ? edits.after || undefined : h.time?.after,
    before: timeEdited ? edits.before || undefined : h.time?.before,
  });
  if (checked.status === "needs_info") badRequest(`The rule needs ${checked.missing.join(" and ")}.`);
  const p = checked.parts;
  // An edited number with no explicit title: the generated title follows the new number.
  const title = edits.title === undefined && h.title === ruleSentence(h) ? ruleSentence(p) : p.title;
  const startDate = edits.startDate !== undefined ? checkStart(edits.startDate, !!h.replacesHabitId, todayIst()) : h.startDate;
  await ctx.db.patch("habits", h._id, { title, limit: p.limit, lotSize: p.lotSize, time: p.time, startDate });
  const after = (await ctx.db.get("habits", h._id))!;
  const replaces = after.replacesHabitId ? await ctx.db.get("habits", after.replacesHabitId) : null;
  return { habit: after, ...cardText(after, replaces), rule: ruleCard(after) };
}

/**
 * Step 2: start a proposed rule the trader approved. Safe to retry. An edit of an active rule stops that one the
 * day before this one starts; a new rule needs a free slot (at most 5 active).
 */
export async function activateRule(ctx: MutationCtx, journalId: Id<"journals">, ruleId: Id<"habits">, via: DecidedVia) {
  const h = await requireRule(ctx, journalId, ruleId);
  if (isTradeLimit(h)) badRequest("Confirm the daily trade limit with confirm_trade_limit.");
  if (h.status === "active") return { status: "already_active" as const, rule: ruleView(h), replaced: null };
  if (h.status !== "proposed") badRequest("That proposal is no longer open. Propose the rule again.");
  const today = todayIst();
  const old = h.replacesHabitId ? await ctx.db.get("habits", h.replacesHabitId) : null;
  const replacing = old?.status === "active" ? old : null;
  if (!replacing && (await activeRuleCount(ctx, journalId)) >= MAX_ACTIVE_RULES) badRequest(RULE_LIMIT_MESSAGE);
  const startDate = replacing && h.startDate < today ? today : h.startDate;
  if (replacing) await endTracking(ctx, replacing, addDays(startDate, -1));
  await ctx.db.patch("habits", h._id, { status: "active", activatedAt: Date.now(), startDate });
  const after = (await ctx.db.get("habits", h._id))!;
  await settleHabitProposal(ctx, h._id, "approved", via, `Tracking "${ruleTitle(after)}" from ${shortDate(startDate)}.`);
  return {
    status: "activated" as const,
    rule: ruleView(after),
    replaced: replacing ? ruleView((await ctx.db.get("habits", replacing._id))!) : null,
  };
}

/** Decline a proposed rule: nothing is tracked. Safe to retry. */
export async function cancelRuleProposal(ctx: MutationCtx, journalId: Id<"journals">, ruleId: Id<"habits">, via: DecidedVia) {
  const h = await requireRule(ctx, journalId, ruleId);
  if (isTradeLimit(h)) return await cancelTradeLimitProposal(ctx, journalId, { habitId: h._id }, via).then((r) => ({ status: r.status }));
  if (h.status !== "proposed") return { status: "no_proposal" as const };
  await ctx.db.patch("habits", h._id, { status: "cancelled" });
  await settleHabitProposal(ctx, h._id, "declined", via, "Declined. Nothing changed.");
  return { status: "cancelled" as const };
}

/**
 * Stop a rule (any kind). Days up to `endDate` (default today, never later) keep their result. A proposed rule is
 * declined instead. Safe to retry.
 */
export async function stopRule(ctx: MutationCtx, journalId: Id<"journals">, ruleId: Id<"habits">, args: { endDate?: string }, via: DecidedVia) {
  const h = await requireRule(ctx, journalId, ruleId);
  if (h.status === "proposed") {
    await cancelRuleProposal(ctx, journalId, h._id, via);
    return { status: "proposal_cancelled" as const, rule: ruleView((await ctx.db.get("habits", h._id))!) };
  }
  if (h.status !== "active") return { status: "not_tracking" as const, rule: ruleView(h) };
  if (isTradeLimit(h)) {
    await stopTradeLimit(ctx, journalId, args, via);
    return { status: "stopped" as const, rule: ruleView((await ctx.db.get("habits", h._id))!) };
  }
  const today = todayIst();
  let endDate = args.endDate ? parseTradingDate(args.endDate) : today;
  if (!endDate) badRequest(`"${args.endDate}" is not a date (use YYYY-MM-DD).`);
  if (endDate > today) endDate = today;
  await endTracking(ctx, h, endDate);
  return { status: "stopped" as const, rule: ruleView((await ctx.db.get("habits", h._id))!) };
}

// ---- Checking ----------------------------------------------------------------------

export type RuleDayStatus = "kept" | "broken" | "in_progress" | "unknown" | "no_trades";

type Exec = Doc<"executions">;
type Evidence = {
  executionId: Id<"executions">;
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  timeIst: string | null;
  why: string;
};

const secsOf = (e: Exec) => (e.executedAt === undefined ? null : Math.floor(((e.executedAt + IST_OFFSET_MS) % 86_400_000) / 1000));
const clock = (e: Exec) => (e.executedAt === undefined ? null : istTimeOf(e.executedAt).slice(0, 5));
const fillLine = (e: Exec) => `${e.symbol} ${e.side} ${e.quantity}${clock(e) ? ` at ${clock(e)}` : ""}`;
const evidence = (e: Exec, why: string): Evidence => ({
  executionId: e._id,
  symbol: e.symbol,
  side: e.side,
  quantity: e.quantity,
  price: e.price,
  timeIst: clock(e),
  why,
});
const byTime = (a: Exec, b: Exec) => compareFills(toFill(a), toFill(b));

/** What every rule's check needs from a period, built once. */
function prepare(p: PeriodData) {
  const byId = new Map([...p.history, ...p.executions].map((e) => [e._id as string, e]));
  return {
    byId,
    noBasis: new Set(p.issues.filter((i) => i.kind === "missing_cost_basis").map((i) => i.executionId)),
    truncatedKeys: new Set(p.truncated.history),
    truncated: p.truncated.executions,
  };
}
type Prepared = ReturnType<typeof prepare>;

type DayCheck = { broken: Evidence[]; unknownReasons: string[]; applies: boolean };

function checkDay(p: PeriodData, prep: Prepared, h: Doc<"habits">, date: string): DayCheck {
  const inScope = (e: Exec) => matchesInstrument(h.instrument, e);
  const fills = p.executions.filter((e) => e.tradingDate === date && inScope(e)).sort(byTime);
  const opens = p.opens
    .filter((o) => o.tradingDate === date)
    .map((o) => ({ o, e: prep.byId.get(o.executionId)! }))
    .filter((x) => x.e && inScope(x.e))
    .sort((a, b) => byTime(a.e, b.e));
  const broken: Evidence[] = [];
  const unknownReasons: string[] = [];
  if (prep.truncated) unknownReasons.push("The period had too many fills to read in full.");
  const noBasisSells = fills.filter((e) => prep.noBasis.has(e._id));

  switch (h.kind) {
    case "daily_trade_limit":
    case "instrument_trade_limit": {
      if (!fills.length) return { broken, unknownReasons: [], applies: false };
      opens.slice(h.limit!).forEach((x, i) => broken.push(evidence(x.e, `Trade ${h.limit! + i + 1} of the day; the limit is ${h.limit}.`)));
      if (noBasisSells.length)
        unknownReasons.push(
          `A sell has no earlier buy on record (${noBasisSells.map(fillLine).join(", ")}); it may have opened a short. Logging or importing the earlier buy resolves it.`,
        );
      return { broken, unknownReasons, applies: true };
    }

    case "time_cutoff": {
      if (!fills.length) return { broken, unknownReasons: [], applies: false };
      const after = h.time?.after ? parseTimeOfDay(h.time.after)! + 59 : null; // later than HH:MM (any second of that minute is still on time)
      const before = h.time?.before ? parseTimeOfDay(h.time.before)! : null;
      const outside = (t: number) => (after !== null && t > after) || (before !== null && t < before);
      const untimed: Exec[] = [];
      for (const { e } of opens) {
        const t = secsOf(e);
        if (t === null) untimed.push(e);
        else if (outside(t)) broken.push(evidence(e, `Opened at ${clock(e)}, ${after !== null && t > after ? `after ${h.time!.after}` : `before ${h.time!.before}`}.`));
      }
      if (untimed.length) unknownReasons.push(`${untimed.map(fillLine).join(", ")} ${untimed.length === 1 ? "has" : "have"} no time, so the cut-off can't be checked. Adding the time resolves it.`);
      const lateNoBasis = noBasisSells.filter((e) => secsOf(e) === null || outside(secsOf(e)!));
      if (lateNoBasis.length)
        unknownReasons.push(`A sell outside the allowed time has no earlier buy on record (${lateNoBasis.map(fillLine).join(", ")}); if it opened a short, the rule was broken. Logging the earlier buy resolves it.`);
      return { broken, unknownReasons, applies: true };
    }

    case "max_size": {
      // Instruments traded that day (in scope); on expiry-day rules, only contracts expiring that day.
      const keys = new Map<string, Exec>();
      for (const e of fills) if (!keys.has(e.symbolKey)) keys.set(e.symbolKey, e);
      const checked: string[] = [];
      for (const [key, e] of keys) {
        if (h.expiryDayOnly) {
          if (!isDerivative(toFill(e))) continue;
          const expiry = expiryOf(e);
          if (expiry === null) {
            unknownReasons.push(`The expiry date of ${e.symbol} isn't known (no expiry in the import, and the symbol names only the month), so it can't be checked. Importing the tradebook with its expiry date resolves it.`);
            continue;
          }
          if (expiry !== date) continue;
        }
        checked.push(key);
        const all = [...p.history, ...p.executions].filter((x) => x.symbolKey === key).sort(byTime);
        const stock = !isDerivative(toFill(e));
        let net = 0;
        let over: Exec | null = null;
        let peak = 0;
        for (const x of all) {
          if (x.tradingDate > date) break;
          net += x.side === "buy" ? x.quantity : -x.quantity;
          if (stock && net < 0) net = 0; // a stock sell with no holdings closes earlier holdings (as in the ledger)
          if (x.tradingDate === date) {
            peak = Math.max(peak, Math.abs(net));
            if (!over && Math.abs(net) > h.limit!) over = x;
          }
        }
        const day = fills.filter((x) => x.symbolKey === key);
        const sides = new Set(day.map((x) => x.side));
        if (day.some((x) => x.executedAt === undefined) && sides.size > 1) {
          unknownReasons.push(`Some ${e.symbol} fills that day have no time, so the order of buys and sells (and the largest position) is uncertain. Adding the times resolves it.`);
          continue;
        }
        if (prep.truncatedKeys.has(key)) {
          unknownReasons.push(`${e.symbol} has too much history to read in full, so the position size is uncertain.`);
          continue;
        }
        const lots = h.lotSize ? ` (${+(peak / h.lotSize).toFixed(2)} lot${peak === h.lotSize ? "" : "s"})` : "";
        if (over) broken.push(evidence(over, `Position reached ${plural(peak, "unit")}${lots}; the most allowed is ${h.limit}.`));
      }
      return { broken, unknownReasons, applies: checked.length > 0 || unknownReasons.length > (prep.truncated ? 1 : 0) };
    }

    case "loss_cooldown": {
      if (!fills.length) return { broken, unknownReasons: [], applies: false };
      const windowSecs = h.limit! * 60;
      // Closing fills that day (in scope), each with its P&L before charges (null: unknown).
      const closes = new Map<string, { e: Exec; pnl: number | null }>();
      for (const m of p.matches) {
        if (m.closeDate !== date) continue;
        const e = prep.byId.get(m.closeExecutionId);
        if (!e || !inScope(e)) continue;
        const c = closes.get(m.closeExecutionId) ?? { e, pnl: 0 };
        c.pnl = c.pnl === null || m.pnlPaise === null ? null : c.pnl + m.pnlPaise;
        closes.set(m.closeExecutionId, c);
      }
      const risky = [...closes.values()].filter((c) => c.pnl === null || c.pnl < 0);
      const flagged = new Set<string>();
      const uncertain: string[] = [];
      for (const { o, e } of opens) {
        const t = secsOf(e);
        for (const c of risky) {
          const tc = secsOf(c.e);
          if (o.executionId === c.e._id && !o.reversal) continue;
          if (t === null || tc === null) {
            uncertain.push(`${fillLine(e)} and the ${c.pnl === null ? "exit with unknown P&L" : "losing exit"} ${fillLine(c.e)}`);
            continue;
          }
          if (t < tc || t > tc + windowSecs) continue;
          if (c.pnl === null) {
            uncertain.push(`${fillLine(e)} came ${Math.round((t - tc) / 60)} min after ${fillLine(c.e)}, whose P&L is unknown`);
            continue;
          }
          if (!flagged.has(e._id)) {
            flagged.add(e._id);
            const mins = Math.round((t - tc) / 60);
            broken.push(evidence(e, `Opened ${mins === 0 ? "right" : `${mins} min`} after a losing exit (${fillLine(c.e)}); the wait is ${h.limit} min.`));
          }
        }
      }
      if (uncertain.length) unknownReasons.push(`Can't tell whether these broke the rule: ${[...new Set(uncertain)].join("; ")}. Adding the missing time or earlier buy resolves it.`);
      return { broken, unknownReasons, applies: true };
    }
  }
}

/** One rule's days and summary for a period. `days` covers the rule's tracked days in the period up to today. */
export function evaluateRule(p: PeriodData, h: Doc<"habits">, today = todayIst(), prep = prepare(p)) {
  const last = [p.toDate, today, h.endDate ?? p.toDate].sort()[0];
  const first = p.fromDate > h.startDate ? p.fromDate : h.startDate;
  const dates = first <= last ? daysBetween(first, last) : [];
  const days = dates.map((date) => {
    const c = checkDay(p, prep, h, date);
    const status: RuleDayStatus = !c.applies
      ? "no_trades"
      : c.broken.length
        ? "broken"
        : date === today
          ? "in_progress"
          : c.unknownReasons.length
            ? "unknown"
            : "kept";
    return { date, status, broken: c.broken, unknownReasons: c.applies ? c.unknownReasons : [] };
  });
  return { rule: ruleView(h), ...summarize(p, h, days) };
}

const STATUS_LABEL: Record<RuleDayStatus, string> = {
  kept: "Kept",
  broken: "Broken",
  in_progress: "In progress",
  unknown: "Can't check",
  no_trades: "No trades it applies to",
};

type RuleDay = { date: string; status: RuleDayStatus; broken: Evidence[]; unknownReasons: string[] };

function summarize(p: PeriodData, h: Doc<"habits">, days: RuleDay[]) {
  const n = (s: RuleDayStatus) => days.filter((d) => d.status === s).length;
  const [kept, broken, unknown, inProgress] = [n("kept"), n("broken"), n("unknown"), n("in_progress")];
  const applied = kept + broken;
  const bits: string[] = [];
  if (applied) bits.push(broken === 0 ? `Kept on all ${plural(applied, "day")} it applied` : `Kept on ${kept} of ${plural(applied, "day")} it applied`);
  if (unknown) bits.push(`${plural(unknown, "day")} can't be checked`);
  if (inProgress) bits.push("today is in progress");
  const label =
    days.length === 0
      ? h.startDate > p.toDate
        ? `Tracking starts ${shortDate(h.startDate)}.`
        : "Not tracked in this period."
      : bits.length
        ? bits.join("; ").replace(/^./, (c) => c.toUpperCase()) + "."
        : "No trades it applies to in this period.";
  return {
    trackedFrom: days[0]?.date ?? null,
    trackedTo: days.at(-1)?.date ?? null,
    trackedDays: days.length,
    summary: {
      /** X: finished days it applied to and was kept. */
      keptDays: kept,
      /** Y: finished days it applied to, kept or broken (today counts once broken). */
      appliedDays: applied,
      brokenDays: broken,
      /** Days it applied to that can't be checked from the record (never counted as kept). */
      unknownDays: unknown,
      inProgressDays: inProgress,
      label,
      brokenDates: days.filter((d) => d.status === "broken").map((d) => d.date),
      unknownDates: days.filter((d) => d.status === "unknown").map((d) => d.date),
    },
    days: days.map((d) => ({ ...d, statusLabel: STATUS_LABEL[d.status] })),
  };
}
export type RuleResult = ReturnType<typeof evaluateRule> & { tradeLimitLabel?: string };

/** The trade limit's result in the rules' shape: its own counting (lib/habits.ts), each day under its own limit. */
function tradeLimitResult(p: PeriodData, habits: TradeLimitHabit[], today: string): RuleResult {
  const hp = countDays(p, habits, today);
  const days: RuleDay[] = hp.days.map((d) => {
    const noBasis = d.evidence.filter((x) => x.role === "closed_without_basis");
    const status: RuleDayStatus =
      d.status === "exceeded"
        ? "broken"
        : d.executionCount === 0
          ? "no_trades"
          : d.inProgress
            ? "in_progress"
            : noBasis.length
              ? "unknown"
              : "kept";
    return {
      date: d.date,
      status,
      broken: d.counted
        .filter((c) => c.overLimit)
        .map((c) => ({
          executionId: c.executionId,
          symbol: c.symbol,
          side: c.side,
          quantity: c.quantity,
          price: c.price,
          timeIst: c.timeIst?.slice(0, 5) ?? null,
          why: `Trade ${c.ordinal} of the day; the limit was ${d.limit}.`,
        })),
      unknownReasons: status === "unknown" ? d.incompleteReasons : [],
    };
  });
  return { rule: ruleView(habits[0]), ...summarize(p, habits[0], days), tradeLimitLabel: hp.summary.label };
}

/**
 * Every rule that tracked a day of the period: the trade limit first (one entry across its changes), then the
 * other rules, each on its own (an edited rule is a new rule, so past days keep their result).
 */
export async function rulesForPeriod(ctx: QueryCtx, journalId: Id<"journals">, p: PeriodData, today = todayIst()): Promise<RuleResult[]> {
  const out: RuleResult[] = [];
  const limits = await habitsCovering(ctx, journalId, p.fromDate, p.toDate);
  if (limits.length) out.push(tradeLimitResult(p, limits, today));
  const custom = [...(await withStatus(ctx, journalId, "active")), ...(await withStatus(ctx, journalId, "stopped"))]
    .filter((h) => !isTradeLimit(h) && h.startDate <= p.toDate && (h.endDate === undefined || h.endDate >= p.fromDate))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.activatedAt ?? 0) - (b.activatedAt ?? 0) || a._creationTime - b._creationTime);
  const prep = prepare(p);
  for (const h of custom) out.push(evaluateRule(p, h, today, prep));
  return out;
}

/** Compact, for the model and the weekly review. */
export function compactRule(r: RuleResult) {
  return {
    ruleId: r.rule.id,
    title: r.rule.title,
    rule: r.rule.sentence,
    status: r.rule.status,
    result: r.tradeLimitLabel ?? r.summary.label,
    keptDays: r.summary.keptDays,
    appliedDays: r.summary.appliedDays,
    broken: r.days
      .filter((d) => d.status === "broken")
      .map((d) => ({ date: d.date, trades: d.broken.map((b) => ({ executionId: b.executionId, why: b.why })) })),
    cantCheck: r.days.filter((d) => d.status === "unknown").map((d) => ({ date: d.date, reasons: d.unknownReasons })),
  };
}
