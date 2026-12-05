// Internal entry points used by the chat agent's tools. The owner comes from
// the agent thread's userId (set server-side in chat.ts), never from the model.

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { executionView, noteView, symbolKey } from "./lib/executions";
import { istDateOf, parseTradingDate, weekdayName } from "./lib/ist";
import * as J from "./lib/journal";
import { formatRupees } from "./lib/pnl";
import {
  activateTradeLimit,
  activeHabit,
  habitForPeriod,
  pendingProposal,
  proposeTradeLimit as proposeTradeLimit_,
  stopTradeLimit as stopTradeLimit_,
  cancelTradeLimitProposal as cancelTradeLimitProposal_,
  type HabitPeriod,
} from "./lib/habits";
import { components } from "./_generated/api";
import { periodFor, saveReflection as saveReflectionFor, setWeekFocus as setWeekFocus_ } from "./lib/reflections";
import { loadWeekReview } from "./lib/weekReview";
import { approveSave, declineSave as declineSave_, saveOrStage } from "./lib/saves";
import { buildReview, loadPeriod, weekOf } from "./lib/review";
import { profileOf, reflectionPrompt } from "./lib/profiles";
import { createTradeLimitProposal, latestUserOrder } from "./lib/proposals";
import {
  activateRule,
  cancelRuleProposal,
  compactRule,
  createRuleProposal,
  MAX_ACTIVE_RULES,
  proposeRule as proposeRule_,
  rulesForPeriod,
  rulesWithStatus,
  ruleView,
  stopRule as stopRule_,
} from "./lib/rules";
import {
  approvePattern,
  declinePattern,
  deletePattern as deletePattern_,
  memoryFor,
  proposePattern as proposePattern_,
  updatePattern as updatePattern_,
} from "./lib/memory";
import { vReflectionBasis } from "./schema";
import {
  addNoteArgs,
  correctExecutionArgs,
  logTradeArgs,
  recordStayedOutArgs,
  resolveQuestionArgs,
  saveWhyAnswerArgs,
  tagTradesArgs,
  updateNoteArgs,
} from "./validators";

const owner = { journalId: v.id("journals") };

// Journal writes (backend.md §7.18): saved directly in "auto" mode, or staged on the reply's save card in "ask" mode
// (the default). threadId is the agent's session; without one (no chat) the write is direct.
const session = { threadId: v.optional(v.string()) };

export const logTrade = internalMutation({
  args: { ...owner, ...session, ...logTradeArgs },
  handler: async (ctx, { journalId, threadId, ...args }) => saveOrStage(ctx, journalId, threadId, { kind: "log_trade", args }),
});

export const recordStayedOut = internalMutation({
  args: { ...owner, ...session, ...recordStayedOutArgs },
  handler: async (ctx, { journalId, threadId, ...args }) => saveOrStage(ctx, journalId, threadId, { kind: "record_stayed_out", args }),
});

export const addNote = internalMutation({
  args: { ...owner, ...session, ...addNoteArgs },
  handler: async (ctx, { journalId, threadId, ...args }) => saveOrStage(ctx, journalId, threadId, { kind: "add_note", args }),
});

/** Tags on fills (feature 9): staged on the save card like every agent write. */
export const tagTrades = internalMutation({
  args: { ...owner, ...session, ...tagTradesArgs },
  handler: async (ctx, { journalId, threadId, ...args }) => saveOrStage(ctx, journalId, threadId, { kind: "tag_trades", args }),
});

export const updateNote = internalMutation({
  args: { ...owner, ...session, ...updateNoteArgs },
  handler: async (ctx, { journalId, threadId, ...args }) => saveOrStage(ctx, journalId, threadId, { kind: "update_note", args }),
});

export const correctExecution = internalMutation({
  args: { ...owner, ...session, ...correctExecutionArgs },
  handler: async (ctx, { journalId, threadId, ...args }) => saveOrStage(ctx, journalId, threadId, { kind: "correct_execution", args }),
});

export const deleteExecution = internalMutation({
  args: { ...owner, ...session, executionId: v.id("executions") },
  handler: async (ctx, { journalId, threadId, executionId }) =>
    saveOrStage(ctx, journalId, threadId, { kind: "delete_execution", args: { executionId } }),
});

async function saveProposal(ctx: QueryCtx, journalId: Id<"journals">, raw: string) {
  const id = ctx.db.normalizeId("proposals", raw);
  const p = id ? await ctx.db.get("proposals", id) : null;
  if (!p || p.journalId !== journalId || p.details.kind !== "save") throw new Error("No such save card. Use the proposalId a write tool returned.");
  return p;
}

/** A typed yes for a save card: write its items, only after the trader replied to it. `skip`: 1-based item numbers to leave out. */
export const confirmSave = internalMutation({
  args: { ...owner, threadId: v.string(), proposalId: v.string(), skip: v.optional(v.array(v.number())) },
  handler: async (ctx, { journalId, threadId, proposalId, skip }) => {
    const p = await saveProposal(ctx, journalId, proposalId);
    if (p.status !== "pending") return { status: "already_decided" as const, outcome: p.outcome ?? null };
    if (p.details.kind === "save" && (await latestUserOrder(ctx, threadId)) <= p.details.proposalUserOrder) {
      return {
        status: "needs_confirmation" as const,
        message: "Not saved: the trader hasn't replied since the card appeared. Wait for them to approve it on the card or say yes.",
      };
    }
    const r = await approveSave(ctx, p, (skip ?? []).map((n) => ({ index: n - 1, skip: true })), "chat");
    return { status: "saved" as const, ...r };
  },
});

export const declineSave = internalMutation({
  args: { ...owner, proposalId: v.string() },
  handler: async (ctx, { journalId, proposalId }) => {
    const p = await saveProposal(ctx, journalId, proposalId);
    if (p.status !== "pending") return { status: "already_decided" as const, outcome: p.outcome ?? null };
    await declineSave_(ctx, p, "chat");
    return { status: "declined" as const, outcome: "Nothing was saved." };
  },
});

export const resolveQuestion = internalMutation({
  args: { ...owner, ...resolveQuestionArgs },
  handler: async (ctx, { journalId, ...args }) => J.resolveQuestion(ctx, journalId, args),
});

/** What the agent looks at to resolve "that trade" / "yesterday". */
export const findDay = internalQuery({
  args: { ...owner, date: v.string(), symbol: v.optional(v.string()) },
  handler: async (ctx, { journalId, date, symbol }) => {
    const d = parseTradingDate(date);
    if (!d) return { error: `"${date}" is not a date (use YYYY-MM-DD).` };
    let executions = await J.activeExecutionsOn(ctx, journalId, d);
    if (symbol) executions = executions.filter((e) => e.symbolKey === symbolKey(symbol));
    const notes = await J.notesOn(ctx, journalId, d);
    const open = await ctx.db
      .query("questions")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "open"))
      .take(50);
    return {
      date: d,
      weekday: weekdayName(d),
      executions: executions.slice(0, 100).map(executionView),
      notes: notes.slice(0, 50).map(noteView),
      openQuestions: open
        .filter((q) => q.tradingDate === d)
        .map((q) => ({ id: q._id, prompt: q.prompt, options: q.candidates.map((c, i) => ({ choice: i, label: c.label })) })),
    };
  },
});

export const listOpenQuestions = internalQuery({
  args: owner,
  handler: async (ctx, { journalId }) => {
    const open = await ctx.db
      .query("questions")
      .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "open"))
      .take(20);
    return open.map((q) => ({
      id: q._id,
      tradingDate: q.tradingDate,
      prompt: q.prompt,
      options: q.candidates.map((c, i) => ({ choice: i, label: c.label })),
    }));
  },
});

// ---- Reviews -------------------------------------------------------------------

const vKind = v.union(v.literal("day"), v.literal("week"));

/** A compact review for the model: amounts as rupee strings, every entry with its id for citing. */
export const reviewPeriod = internalQuery({
  args: { ...owner, kind: vKind, date: v.string() },
  handler: async (ctx, { journalId, kind, date }) => {
    const d = parseTradingDate(date);
    if (!d) return { error: `"${date}" is not a date (use YYYY-MM-DD).` };
    const { fromDate, toDate } = periodFor(kind, d);
    const period = await loadPeriod(ctx, journalId, fromDate, toDate);
    const r = buildReview(period, kind);
    const hp = await habitForPeriod(ctx, journalId, period);
    const journal = await ctx.db.get("journals", journalId);
    const focus = journal ? (await profileOf(ctx, journal.ownerId))?.focus : undefined;
    const rupees = (p: number | null) => (p === null ? "unknown" : formatRupees(p));
    return {
      kind,
      fromDate,
      toDate,
      fromWeekday: weekdayName(fromDate),
      reflectionFocus: reflectionPrompt(focus),
      pnlLabel: r.pnlLabel,
      realized: r.realizedLabel,
      realizedStatus: r.realized.status,
      days: r.days
        .filter((x) => x.hasActivity || x.realized.status !== "none")
        .map((x) => ({ date: x.date, weekday: weekdayName(x.date), executions: x.executionCount, realized: x.realizedLabel, stayedOut: x.stayedOut })),
      byInstrument: r.byInstrument.map((i) => ({ symbol: i.symbol, realized: i.realizedLabel })),
      executions: r.executions.slice(0, 80).map((e) => ({
        id: e.id,
        date: e.tradingDate,
        time: e.timeIst,
        symbol: e.symbol,
        side: e.side,
        quantity: e.quantity,
        price: e.price,
        corrected: e.correctedFields.length ? e.correctedFields : undefined,
      })),
      closedLots: r.matches.slice(0, 60).map((m) => ({
        symbol: m.symbol,
        direction: m.direction,
        quantity: m.quantity,
        openExecutionId: m.openExecutionId,
        openPrice: m.openPrice,
        openDate: m.openDate,
        closeExecutionId: m.closeExecutionId,
        closePrice: m.closePrice,
        closeDate: m.closeDate,
        pnl: rupees(m.pnlPaise),
        unknownReason: m.unknownReason,
        assumedOpeningShort: m.assumedOpeningShort,
        openedBeforePeriod: m.openedBeforePeriod || undefined,
      })),
      openPositions: r.openPositions.map((o) => ({ symbol: o.symbol, direction: o.direction, quantity: o.quantity, avgPrice: o.avgPrice })),
      notes: r.notes.slice(0, 40).map((n) => ({ id: n.id, date: n.tradingDate, kind: n.kind, text: n.text, feeling: n.feeling, executionIds: n.executionIds })),
      observations: r.observations,
      reasonUnclear: r.questions,
      missingData: r.issues.map((i) => ({ executionId: i.executionId, message: i.message, missingHistory: i.missingHistory })),
      assumptions: r.assumptions.map((a) => ({ executionId: a.executionId, message: a.message })),
      tradeLimit: hp ? compactHabit(hp) : null,
      /** The trader's other rules (§7.19), each with kept / broken / can't-check days. */
      rules: (await rulesForPeriod(ctx, journalId, period)).filter((x) => x.rule.kind !== "daily_trade_limit").map(compactRule),
    };
  },
});

export const saveReflection = internalMutation({
  args: {
    ...owner,
    kind: vKind,
    date: v.string(),
    summary: v.string(),
    points: v.array(v.object({ text: v.string(), basis: vReflectionBasis, refs: v.array(v.string()) })),
    questions: v.optional(v.array(v.object({ text: v.string(), refs: v.array(v.string()) }))),
  },
  handler: async (ctx, { journalId, ...args }) => saveReflectionFor(ctx, journalId, "chat", args),
});

// ---- Weekly review session (feature 5) ------------------------------------------------

/** The weekly review's data (lib/weekReview.ts); bad input comes back as { error } for the model. */
export const weekReview = internalQuery({
  args: { ...owner, date: v.optional(v.string()) },
  handler: async (ctx, { journalId, date }) => loadWeekReview(ctx, journalId, date),
});

export const saveWhyAnswer = internalMutation({
  args: { ...owner, threadId: v.string(), ...saveWhyAnswerArgs },
  handler: async (ctx, { journalId, threadId, ...args }) => saveOrStage(ctx, journalId, threadId, { kind: "save_why_answer", args }),
});

export const setWeekFocus = internalMutation({
  args: { ...owner, date: v.string(), text: v.string() },
  handler: async (ctx, { journalId, date, text }) => setWeekFocus_(ctx, journalId, date, text),
});

// ---- Daily trade limit (Feature 3) ---------------------------------------------------

export const proposeTradeLimit = internalMutation({
  args: { ...owner, startDate: v.optional(v.string()), limit: v.optional(v.number()), threadId: v.string() },
  handler: async (ctx, { journalId, threadId, ...args }) => {
    const r = await proposeTradeLimit_(ctx, journalId, "chat", args, await latestUserOrder(ctx, threadId));
    // The agent decided this, so the trader sees an approval card (backend.md §7.13); a typed yes works too.
    const proposal =
      r.status === "proposed"
        ? await createTradeLimitProposal(ctx, journalId, {
            habitId: r.habit.id,
            limit: r.habit.limit,
            startDate: r.habit.startDate,
            replacesLimit: r.replaces?.limit,
            threadId,
          })
        : null;
    return {
      ...r,
      proposalId: proposal?._id ?? null,
      habit: { id: r.habit.id, limit: r.habit.limit, startDate: r.habit.startDate, status: r.habit.status, rule: r.habit.ruleText },
      replaces: r.replaces ? { id: r.replaces.id, limit: r.replaces.limit, startDate: r.replaces.startDate } : null,
    };
  },
});

/**
 * Activate a proposal from chat. The trader must have sent a message after the proposal was made (their
 * confirmation), so the model can't activate in the same turn it proposed.
 */
export const confirmTradeLimit = internalMutation({
  args: { ...owner, habitId: v.id("habits"), threadId: v.string() },
  handler: async (ctx, { journalId, habitId, threadId }) => {
    const h = await ctx.db.get("habits", habitId);
    if (h && h.journalId === journalId && h.status === "proposed" && h.proposalUserOrder !== undefined) {
      if ((await latestUserOrder(ctx, threadId)) <= h.proposalUserOrder) {
        return {
          status: "needs_confirmation" as const,
          message: "Not activated: the trader hasn't replied since the proposal. Ask them to confirm the limit and start date (said once, as a human date) and wait for their yes.",
        };
      }
    }
    return await activateTradeLimit(ctx, journalId, habitId, "chat");
  },
});

export const cancelTradeLimitProposal = internalMutation({
  args: owner,
  handler: async (ctx, { journalId }) => {
    const r = await cancelTradeLimitProposal_(ctx, journalId, {}, "chat");
    return {
      status: r.status,
      cancelled: r.habit ? { limit: r.habit.limit, startDate: r.habit.startDate } : null,
      active: r.active ? { limit: r.active.limit, startDate: r.active.startDate } : null,
    };
  },
});

export const stopTradeLimit = internalMutation({
  args: { ...owner, endDate: v.optional(v.string()) },
  handler: async (ctx, { journalId, ...args }) => stopTradeLimit_(ctx, journalId, args, "chat"),
});

/** Today's count and the week's "stopped at the limit" result, compact for the model. */
export const tradeLimitStatus = internalQuery({
  args: { ...owner, date: v.optional(v.string()) },
  handler: async (ctx, { journalId, date }) => {
    const d = date ? parseTradingDate(date) : J.todayIst();
    if (!d) return { error: `"${date}" is not a date (use YYYY-MM-DD).` };
    const active = await activeHabit(ctx, journalId);
    const proposal = await pendingProposal(ctx, journalId);
    const { fromDate, toDate } = weekOf(d);
    const hp = await habitForPeriod(ctx, journalId, await loadPeriod(ctx, journalId, fromDate, toDate));
    return {
      active: active ? { id: active._id, limit: active.limit, startDate: active.startDate } : null,
      proposal: proposal ? { id: proposal._id, limit: proposal.limit, startDate: proposal.startDate, replacesActive: !!proposal.replacesHabitId } : null,
      week: hp ? compactHabit(hp) : null,
    };
  },
});

function compactHabit(hp: HabitPeriod) {
  return {
    trackedFrom: hp.trackedFrom,
    trackedTo: hp.trackedTo,
    result: hp.summary.label,
    stoppedAtLimitDays: hp.summary.stoppedAtLimitDays,
    reachedLimitDays: hp.summary.reachedLimitDays,
    days: hp.days
      .filter((x) => x.executionCount > 0)
      .map((x) => ({
        date: x.date,
        trades: x.count,
        status: x.status,
        counted: x.counted.map((c) => `${c.ordinal}. ${c.side} ${c.quantity} ${c.symbol}${c.timeIst ? ` at ${c.timeIst.slice(0, 5)}` : ""}${c.reversal ? " (reversal)" : ""} [${c.executionId}]`),
        mayBeIncomplete: x.mayBeIncomplete || undefined,
        incompleteReasons: x.incompleteReasons.length ? x.incompleteReasons : undefined,
        notCounted: x.evidence
          .filter((e) => !e.counted)
          .map((e) => `${e.side} ${e.quantity} ${e.symbol}${e.timeIst ? ` at ${e.timeIst.slice(0, 5)}` : ""}: ${e.role}`),
      })),
  };
}

const SEARCH_LIMIT = 8;
const SEARCH_SCAN = 40;
const SNIPPET_CHARS = 400;

/**
 * search_past_sessions (backend.md §7.12): the trader's and Vayu's words in this journal's other sessions that
 * match `text` (full-text, by relevance). A tool rather than automatic cross-thread search, so nothing that
 * changes per request lands before the history (prompt caching). The current session, system messages
 * ("[App context]", "[Session]") and tool calls are left out; each hit names its session and IST date.
 */
export const searchPastSessions = internalQuery({
  args: { ...owner, threadId: v.string(), text: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { journalId, threadId, text, limit }) => {
    const query = text.trim().slice(0, 200);
    if (!query) return { error: "Say what to search for." };
    const max = Math.min(Math.max(Math.floor(limit ?? SEARCH_LIMIT), 1), 20);
    const found = await ctx.runQuery(components.agent.messages.textSearch, {
      searchAllMessagesForUserId: journalId,
      text: query,
      limit: SEARCH_SCAN,
    });
    const sessions = new Map<string, { title: string; kind: string } | null>();
    const results = [];
    for (const m of found) {
      if (results.length >= max) break;
      if (m.threadId === threadId || m.tool) continue;
      const role = m.message?.role;
      if (role !== "user" && role !== "assistant") continue;
      const words = (m.text ?? "").trim();
      if (!words || words.startsWith("[App context]") || words.startsWith("[Session]")) continue;
      if (!sessions.has(m.threadId)) {
        const row = await ctx.db
          .query("chatThreads")
          .withIndex("by_threadId", (q) => q.eq("threadId", m.threadId))
          .unique();
        sessions.set(m.threadId, row && row.journalId === journalId ? { title: row.title ?? "Journal", kind: row.kind ?? "general" } : null);
      }
      const session = sessions.get(m.threadId);
      if (!session) continue;
      results.push({
        session: session.title,
        sessionKind: session.kind,
        date: istDateOf(m._creationTime),
        from: role === "user" ? "trader" : "vayu",
        text: words.length > SNIPPET_CHARS ? `${words.slice(0, SNIPPET_CHARS)}…` : words,
      });
    }
    return { query, results, note: results.length ? undefined : "Nothing in other sessions matches." };
  },
});

// ---- Memory (feature 6, backend.md §7.17) ---------------------------------------------

async function journalDoc(ctx: QueryCtx, journalId: Id<"journals">) {
  const j = await ctx.db.get("journals", journalId);
  if (!j || j.status === "deleting") throw new Error("Journal not found.");
  return j;
}

/** Memory for the model: rules, patterns with short evidence lines and the live count. */
export const readMemory = internalQuery({
  args: owner,
  handler: async (ctx, { journalId }) => {
    const m = await memoryFor(ctx, await journalDoc(ctx, journalId));
    return {
      rules: m.rules.map((r) => ({ text: r.text, status: r.status, startDate: r.startDate, endDate: r.endDate, weeks: r.weeks })),
      patterns: m.patterns.map((p) => ({
        patternId: p.id,
        text: p.text,
        key: p.key,
        evidence: p.evidence.map(
          (e) =>
            `${e.side === "buy" ? "Bought" : "Sold"} ${e.quantity} ${e.symbol} @ ₹${e.price} on ${e.tradingDate} (${weekdayName(e.tradingDate)})` +
            (e.timeIst ? ` at ${e.timeIst}` : "") +
            (e.journalId !== journalId ? ` [journal "${e.journalName}"]` : "") +
            ` (execution ${e.executionId})`,
        ),
        live: p.live,
      })),
      maxPatterns: m.limits.maxPatterns,
    };
  },
});

export const proposePattern = internalMutation({
  args: { ...owner, threadId: v.string(), text: v.string(), executionIds: v.array(v.string()), key: v.optional(v.string()) },
  handler: async (ctx, { journalId, threadId, ...args }) =>
    proposePattern_(ctx, await journalDoc(ctx, journalId), { ...args, threadId, proposalUserOrder: await latestUserOrder(ctx, threadId) }),
});

async function patternProposal(ctx: QueryCtx, journalId: Id<"journals">, raw: string) {
  const id = ctx.db.normalizeId("proposals", raw);
  const p = id ? await ctx.db.get("proposals", id) : null;
  if (!p || p.journalId !== journalId || p.details.kind !== "pattern") throw new Error("No such pattern proposal. Use the proposalId from propose_pattern.");
  return p;
}

/** A typed yes: save the proposed pattern, only after the trader replied to the proposal. */
export const confirmPattern = internalMutation({
  args: { ...owner, threadId: v.string(), proposalId: v.string(), text: v.optional(v.string()) },
  handler: async (ctx, { journalId, threadId, proposalId, text }) => {
    const p = await patternProposal(ctx, journalId, proposalId);
    const order = p.details.kind === "pattern" ? p.details.proposalUserOrder : undefined;
    if (p.status === "pending" && order !== undefined && (await latestUserOrder(ctx, threadId)) <= order) {
      return {
        status: "needs_confirmation" as const,
        message: "Not saved: the trader hasn't replied since the proposal. Wait for them to approve it on the card or say yes.",
      };
    }
    return await approvePattern(ctx, await journalDoc(ctx, journalId), p, text, "chat");
  },
});

export const declinePatternProposal = internalMutation({
  args: { ...owner, proposalId: v.string() },
  handler: async (ctx, { journalId, proposalId }) => declinePattern(ctx, await patternProposal(ctx, journalId, proposalId), "chat"),
});

export const updatePattern = internalMutation({
  args: { ...owner, patternId: v.string(), text: v.string() },
  handler: async (ctx, { journalId, patternId, text }) => {
    const j = await journalDoc(ctx, journalId);
    const id = ctx.db.normalizeId("patterns", patternId);
    if (!id) throw new Error("No such pattern. Use a patternId from read_memory.");
    return await updatePattern_(ctx, j.ownerId, id, text);
  },
});

export const deletePattern = internalMutation({
  args: { ...owner, patternId: v.string() },
  handler: async (ctx, { journalId, patternId }) => {
    const j = await journalDoc(ctx, journalId);
    const id = ctx.db.normalizeId("patterns", patternId);
    if (!id) throw new Error("No such pattern. Use a patternId from read_memory.");
    return await deletePattern_(ctx, j.ownerId, id);
  },
});

// ---- Rules the trader writes (Feature 7, backend.md §7.19) ------------------------------

const vRuleKindArg = v.union(v.literal("instrument_trade_limit"), v.literal("max_size"), v.literal("time_cutoff"), v.literal("loss_cooldown"));

/** Propose a rule: needs_info (ask one question), already_active, rule_limit, or proposed with an approval card. */
export const proposeRule = internalMutation({
  args: {
    ...owner,
    threadId: v.string(),
    kind: vRuleKindArg,
    title: v.optional(v.string()),
    words: v.optional(v.string()),
    instrument: v.optional(v.object({ match: v.union(v.literal("symbol"), v.literal("underlying")), value: v.string() })),
    limit: v.optional(v.number()),
    lots: v.optional(v.number()),
    lotSize: v.optional(v.number()),
    expiryDayOnly: v.optional(v.boolean()),
    after: v.optional(v.string()),
    before: v.optional(v.string()),
    startDate: v.optional(v.string()),
    replacesRuleId: v.optional(v.string()),
  },
  handler: async (ctx, { journalId, threadId, startDate, replacesRuleId, ...input }) => {
    const replaces = replacesRuleId ? ctx.db.normalizeId("habits", replacesRuleId) : undefined;
    if (replacesRuleId && !replaces) return { error: "No such rule. Use a ruleId from rules_status." };
    const r = await proposeRule_(ctx, journalId, "chat", input, { startDate, replacesRuleId: replaces ?? undefined }, await latestUserOrder(ctx, threadId));
    if (r.status !== "proposed") return r;
    // The agent decided this, so the trader sees an approval card (§7.13); a typed yes works too.
    const card = await createRuleProposal(ctx, journalId, r.habit, threadId);
    return { status: r.status, proposalId: card._id, rule: r.rule, replaces: r.replaces };
  },
});

/** Start a proposed rule from chat: only after the trader replied (their yes) since it was proposed. */
export const confirmRule = internalMutation({
  args: { ...owner, ruleId: v.string(), threadId: v.string() },
  handler: async (ctx, { journalId, ruleId, threadId }) => {
    const id = ctx.db.normalizeId("habits", ruleId);
    if (!id) return { error: "No such rule. Use the ruleId from propose_rule." };
    const h = await ctx.db.get("habits", id);
    if (h && h.journalId === journalId && h.status === "proposed" && h.proposalUserOrder !== undefined) {
      if ((await latestUserOrder(ctx, threadId)) <= h.proposalUserOrder)
        return {
          status: "needs_confirmation" as const,
          message: "Not started: the trader hasn't replied since the proposal. Wait for their approval on the card or a yes.",
        };
    }
    return await activateRule(ctx, journalId, id, "chat");
  },
});

export const declineRule = internalMutation({
  args: { ...owner, ruleId: v.string() },
  handler: async (ctx, { journalId, ruleId }) => {
    const id = ctx.db.normalizeId("habits", ruleId);
    if (!id) return { error: "No such rule. Use the ruleId from propose_rule." };
    return await cancelRuleProposal(ctx, journalId, id, "chat");
  },
});

export const stopRule = internalMutation({
  args: { ...owner, ruleId: v.string(), endDate: v.optional(v.string()) },
  handler: async (ctx, { journalId, ruleId, endDate }) => {
    const id = ctx.db.normalizeId("habits", ruleId);
    if (!id) return { error: "No such rule. Use a ruleId from rules_status." };
    const r = await stopRule_(ctx, journalId, id, { endDate }, "chat");
    return { status: r.status, rule: { id: r.rule.id, title: r.rule.title, endDate: r.rule.endDate } };
  },
});

/** Every active and proposed rule (the trade limit included), and the week containing `date`, compact. */
export const rulesStatus = internalQuery({
  args: { ...owner, date: v.optional(v.string()) },
  handler: async (ctx, { journalId, date }) => {
    const d = date ? parseTradingDate(date) : J.todayIst();
    if (!d) return { error: `"${date}" is not a date (use YYYY-MM-DD).` };
    const active = await rulesWithStatus(ctx, journalId, "active");
    const proposed = await rulesWithStatus(ctx, journalId, "proposed");
    const { fromDate, toDate } = weekOf(d);
    const week = await rulesForPeriod(ctx, journalId, await loadPeriod(ctx, journalId, fromDate, toDate));
    const brief = (h: (typeof active)[number]) => {
      const r = ruleView(h);
      return { ruleId: r.id, title: r.title, rule: r.sentence, startDate: r.startDate, replacesRuleId: r.replacesRuleId };
    };
    return {
      maxActive: MAX_ACTIVE_RULES,
      active: active.map(brief),
      proposed: proposed.map(brief),
      week: { fromDate, toDate, rules: week.map(compactRule) },
    };
  },
});
