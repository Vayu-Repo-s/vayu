// Vayu MCP feature 3: one-line trade and day notes from chat (bridge ops noteSave, noteCorrect, notesGet; see
// convex/mcp.ts and backend.md §7.11). Notes go in the journal's existing `notes` table through lib/journal.ts, so the
// web journal, reviews and the dashboard's hasNote see them at once.
//
// - A trade is a position opened (position_open_v1, the rule behind every trade count): "Thursday's second NIFTY
//   trade" is the 2nd position opened that IST day in an instrument whose symbol is NIFTY or NIFTY<digits…>.
//   It's resolved on the server, in IST; when more than one trade could fit, or their order isn't known, nothing is
//   written and the candidates come back (needs_choice) for the trader to pick by executionId.
// - The trader's words are stored as given (trimmed only).
// - A retried save (same journal, kind, day, trade and words) returns the note already saved instead of a copy.

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { shortDate } from "./lib/habits";
import { addNote, getOwnedExecution, getOwnedNote, notesOn, todayIst } from "./lib/journal";
import { noteView, type NoteView } from "./lib/executions";
import { istTimeOf, istWeekday, parseTradingDate } from "./lib/ist";
import { addDays, daysBetween } from "./lib/review";

/** A note is a line or two: longer text is refused with a reason. */
export const MAX_NOTE_CHARS = 1000;
/** Most days notesGet reads at once. */
export const MAX_NOTE_RANGE_DAYS = 31;
const MAX_NOTES = 300;

type Journal = { journalId: Id<"journals">; name: string; status: "active" | "archived" };
type Kind = "trade" | "day" | "stayed_out";
const KIND_TO_DB = { trade: "trade_note", day: "day_note", stayed_out: "stayed_out" } as const;
const KIND_FROM_DB = { trade_note: "trade", day_note: "day", stayed_out: "stayed_out" } as const;

const bad = (message: string): never => {
  throw new ConvexError({ code: "bad_request", message });
};

// ---- Days and symbols ------------------------------------------------------------------

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};

/**
 * An IST trading date from what the trader said: YYYY-MM-DD (or DD-MM-YYYY), "today", "yesterday", or a weekday
 * ("Thursday", "last thu", "Thursday's"): the most recent one, today included. Future dates are refused.
 */
export function resolveDay(input: string, today: string): string {
  const s = input.trim().toLowerCase().replace(/[’']s$/, "").replace(/^(on|last|this|past)\s+/, "").trim();
  if (s === "today") return today;
  if (s === "yesterday") return addDays(today, -1);
  if (s in WEEKDAYS) return addDays(today, -((istWeekday(today) - WEEKDAYS[s] + 7) % 7));
  const date = parseTradingDate(s);
  if (!date) return bad(`"${input}" isn't a day I can read. Use a date (YYYY-MM-DD), today, yesterday or a weekday.`);
  if (date > today) return bad(`${shortDate(date)} is in the future.`);
  return date;
}

/** "NIFTY" matches NIFTY and its contracts (NIFTY26DEC24500CE, NIFTY26DECFUT), not BANKNIFTY or NIFTYBEES. */
export function matchesSymbol(symbol: string, query: string) {
  const s = symbol.toUpperCase();
  const q = query.toUpperCase().replace(/\s+/g, "");
  return s === q || (s.startsWith(q) && /^\d/.test(s.slice(q.length)));
}

const dayLabel = (date: string) => `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][istWeekday(date)]} ${shortDate(date)}`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

// ---- The day's trades ------------------------------------------------------------------

export type DayTrade = {
  executionId: Id<"executions">;
  /** 1-based position in the day, by entry time (IST). */
  number: number;
  symbol: string;
  side: "long" | "short";
  entryTime: string | null;
  quantity: number;
  status: string;
  pnlLabel: string;
  hasNote: boolean;
  label: string;
};

/** Positions opened on one IST day, oldest first, numbered. `truncated` when the day had over 50. */
async function tradesOn(ctx: ActionCtx, journalId: Id<"journals">, date: string): Promise<{ trades: DayTrade[]; truncated: boolean }> {
  const r = await ctx.runQuery(internal.dashboardData.recentTrades, { journalId, fromDate: date, toDate: date, limit: 50 });
  const trades = [...r.trades].reverse().map((t, i) => ({
    executionId: t.executionId,
    number: i + 1,
    symbol: t.symbol,
    side: t.side,
    entryTime: t.entryTime,
    quantity: t.quantity,
    status: t.status,
    pnlLabel: t.pnlLabel,
    hasNote: t.hasNote,
    label: `${t.symbol} ${t.side}, ${t.quantity} entered ${t.entryTime ? `at ${t.entryTime} IST` : "(time not on record)"}: ${t.pnlLabel}`,
  }));
  return { trades, truncated: r.truncated };
}

type Target =
  | { ok: true; trade: DayTrade; numberInSymbol: number | null }
  | { ok: false; reason: string; candidates: DayTrade[] };

/** Which trade the trader meant. Never guesses: anything short of one clear trade is a choice to put to them. */
function pickTrade(date: string, trades: DayTrade[], truncated: boolean, q: { symbol: string | null; tradeNumber: number | null }): Target {
  const day = dayLabel(date);
  if (!trades.length) return { ok: false, reason: `There are no trades in this journal on ${day}. Save it as a day note instead?`, candidates: [] };
  const matching = q.symbol ? trades.filter((t) => matchesSymbol(t.symbol, q.symbol!)) : trades;
  const what = q.symbol ? `${q.symbol.toUpperCase()} trade` : "trade";
  if (!matching.length) return { ok: false, reason: `No ${what} on ${day}. These are that day's trades:`, candidates: trades };
  if (q.tradeNumber === null) {
    if (matching.length === 1 && !truncated) return { ok: true, trade: matching[0], numberInSymbol: q.symbol ? 1 : null };
    return { ok: false, reason: `There ${matching.length === 1 ? "is" : "are"} ${matching.length} ${what}s on ${day}${truncated ? " (and more not listed)" : ""}. Which one?`, candidates: matching };
  }
  if (truncated) return { ok: false, reason: `${day} has more than 50 trades, so I can't count to the ${ordinal(q.tradeNumber)} one. Which trade?`, candidates: matching };
  if (matching.length > 1 && matching.some((t) => t.entryTime === null))
    return { ok: false, reason: `Some ${what}s on ${day} have no time on record, so their order isn't certain. Which one?`, candidates: matching };
  const n = q.tradeNumber > 0 ? q.tradeNumber : matching.length + 1 + q.tradeNumber;
  const pick = matching[n - 1];
  if (!pick)
    return { ok: false, reason: `There ${matching.length === 1 ? "is only 1" : `are only ${matching.length}`} ${what}${matching.length === 1 ? "" : "s"} on ${day}. Which one?`, candidates: matching };
  return { ok: true, trade: pick, numberInSymbol: q.symbol ? n : null };
}

type Choice = { status: "needs_choice"; date: string; dayLabel: string; reason: string; candidates: DayTrade[] };
const choice = (date: string, t: Extract<Target, { ok: false }>): Choice => ({
  status: "needs_choice",
  date,
  dayLabel: dayLabel(date),
  reason: t.reason,
  candidates: t.candidates,
});

/** The trade named by executionId (one of the day's trades: candidates come from there), else by day/symbol/number. */
async function resolveTrade(
  ctx: ActionCtx,
  j: Journal,
  args: { date: string; executionId: string | null; symbol: string | null; tradeNumber: number | null },
): Promise<Target> {
  if (args.executionId) {
    const date = await ctx.runQuery(internal.mcpNotes.executionDate, { journalId: j.journalId, executionId: args.executionId });
    const { trades } = await tradesOn(ctx, j.journalId, date);
    const trade = trades.find((t) => t.executionId === args.executionId);
    if (!trade) return bad("That isn't the entry of a trade. Pick one of the trades I listed.");
    return { ok: true, trade, numberInSymbol: null };
  }
  const { trades, truncated } = await tradesOn(ctx, j.journalId, args.date);
  return pickTrade(args.date, trades, truncated, args);
}

// ---- Args ------------------------------------------------------------------------------

const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);

function textArg(x: unknown): string {
  if (typeof x !== "string" || !x.trim()) return bad("The note is empty. Send the trader's words.");
  if (x.trim().length > MAX_NOTE_CHARS) return bad(`Keep a note to a line or two (under ${MAX_NOTE_CHARS.toLocaleString("en-IN")} characters).`);
  return x;
}

function tradeNumberArg(x: unknown): number | null {
  if (x === undefined || x === null) return null;
  if (typeof x !== "number" || !Number.isInteger(x) || x === 0 || Math.abs(x) > 50)
    return bad("tradeNumber is the trade's place in the day: 1 for the first, 2 for the second, -1 for the last.");
  return x;
}

function kindArg(x: unknown): Kind {
  if (x === "trade" || x === "day" || x === "stayed_out") return x;
  return bad('kind must be "trade", "day" or "stayed_out".');
}

// ---- Ops -------------------------------------------------------------------------------

type Saved = {
  status: "saved" | "already_saved";
  journal: { id: Id<"journals">; name: string };
  date: string;
  dayLabel: string;
  note: NoteOut;
  trade: (DayTrade & { numberInSymbol: number | null }) | null;
  /** Trades the journal has on that day (a stayed-out note with trades gets a warning). */
  tradesThatDay: number;
  warnings: string[];
};

export type NoteOut = Omit<NoteView, "kind"> & { kind: Kind };
const out = (n: NoteView): NoteOut => ({ ...n, kind: KIND_FROM_DB[n.kind] });
const journalOut = (j: Journal) => ({ id: j.journalId, name: j.name });

/** Save a note in the trader's words. Trade notes resolve the trade first and write nothing until it's clear. */
export async function noteSave(ctx: ActionCtx, j: Journal, args: Record<string, unknown>): Promise<Saved | Choice> {
  const kind = kindArg(args.kind);
  const text = textArg(args.text);
  const today = todayIst();
  const executionId = kind === "trade" ? str(args.executionId) : null;
  const date = executionId ? today : resolveDay(str(args.day) ?? "today", today);
  let trade: Saved["trade"] = null;
  if (kind === "trade") {
    const t = await resolveTrade(ctx, j, { date, executionId, symbol: str(args.symbol), tradeNumber: tradeNumberArg(args.tradeNumber) });
    if (!t.ok) return choice(date, t);
    trade = { ...t.trade, numberInSymbol: t.numberInSymbol };
  }
  const r = await ctx.runMutation(internal.mcpNotes.saveNote, {
    journalId: j.journalId,
    kind: KIND_TO_DB[kind],
    date: trade ? undefined : date,
    text,
    executionIds: trade ? [trade.executionId] : [],
  });
  console.log(JSON.stringify({ event: "mcp_note_saved", kind, duplicate: r.duplicate }));
  return {
    status: r.duplicate ? "already_saved" : "saved",
    journal: journalOut(j),
    date: r.note.tradingDate,
    dayLabel: dayLabel(r.note.tradingDate),
    note: out(r.note),
    trade,
    tradesThatDay: r.tradesThatDay,
    warnings: r.warnings,
  };
}

/** Correct a note the trader asks to change: new words, and/or a different trade (trade notes) or day (day notes). */
export async function noteCorrect(ctx: ActionCtx, j: Journal, args: Record<string, unknown>) {
  const noteId = str(args.noteId) ?? bad("noteId is required (from vayu_save_note or vayu_get_notes).");
  const before = await ctx.runQuery(internal.mcpNotes.noteFor, { journalId: j.journalId, noteId });
  const text = args.text === undefined || args.text === null ? null : textArg(args.text);
  const retarget = str(args.executionId) || str(args.day) || str(args.symbol) || args.tradeNumber != null;
  let executionIds: Id<"executions">[] | undefined;
  let tradingDate: string | undefined;
  let trade: (DayTrade & { numberInSymbol: number | null }) | null = null;
  if (retarget && before.kind === "trade") {
    const today = todayIst();
    const executionId = str(args.executionId);
    const date = executionId ? today : resolveDay(str(args.day) ?? before.tradingDate, today);
    const t = await resolveTrade(ctx, j, { date, executionId, symbol: str(args.symbol), tradeNumber: tradeNumberArg(args.tradeNumber) });
    if (!t.ok) return choice(date, t);
    trade = { ...t.trade, numberInSymbol: t.numberInSymbol };
    executionIds = [trade.executionId];
  } else if (retarget) {
    if (str(args.executionId) || str(args.symbol) || args.tradeNumber != null) bad("A day note isn't linked to a trade. Save a trade note instead.");
    tradingDate = resolveDay(str(args.day)!, todayIst());
  }
  if (text === null && !executionIds && !tradingDate) bad("Nothing to change: send the corrected words, or the trade or day it belongs to.");
  const note = await ctx.runMutation(internal.mcpNotes.correctNote, {
    journalId: j.journalId,
    noteId: before.id,
    ...(text !== null ? { text } : {}),
    ...(executionIds ? { executionIds } : {}),
    ...(tradingDate ? { tradingDate } : {}),
  });
  console.log(JSON.stringify({ event: "mcp_note_corrected", text: text !== null, moved: !!(executionIds || tradingDate) }));
  return {
    status: "corrected" as const,
    journal: journalOut(j),
    date: note.tradingDate,
    dayLabel: dayLabel(note.tradingDate),
    note: out(note),
    previous: { text: before.text, date: before.tradingDate },
    trade,
  };
}

/** Notes for a day or range (default the last 7 days), each trade note with the trade it's on. */
export async function notesGet(ctx: ActionCtx, j: Journal, args: Record<string, unknown>) {
  const today = todayIst();
  let fromDate: string, toDate: string;
  const day = str(args.day);
  if (day) fromDate = toDate = resolveDay(day, today);
  else {
    toDate = str(args.toDate) ? resolveDay(str(args.toDate)!, today) : today;
    fromDate = str(args.fromDate) ? resolveDay(str(args.fromDate)!, today) : addDays(toDate, -6);
  }
  if (fromDate > toDate) bad("fromDate is after toDate.");
  if (daysBetween(fromDate, toDate).length > MAX_NOTE_RANGE_DAYS) bad(`Ask for at most ${MAX_NOTE_RANGE_DAYS} days of notes at a time.`);
  const symbol = str(args.symbol);

  const r = await ctx.runQuery(internal.mcpNotes.notesIn, { journalId: j.journalId, fromDate, toDate });
  const days: {
    date: string;
    dayLabel: string;
    tradesThatDay: number;
    dayNotes: NoteOut[];
    tradeNotes: { note: NoteOut; trade: (DayTrade & { numberInSymbol: number | null }) | null; fills: FillOut[] }[];
  }[] = [];
  for (const date of [...new Set(r.notes.map((n) => n.tradingDate))].sort().reverse()) {
    const notes = r.notes.filter((n) => n.tradingDate === date);
    const { trades } = await tradesOn(ctx, j.journalId, date);
    const bySymbol = (t: DayTrade) => (symbol ? trades.filter((x) => matchesSymbol(x.symbol, symbol)).indexOf(t) + 1 || null : null);
    const tradeNotes = notes
      .filter((n) => n.kind === "trade_note")
      .map((n) => {
        const t = trades.find((x) => n.executionIds.includes(x.executionId)) ?? null;
        return { note: out(n), trade: t && { ...t, numberInSymbol: bySymbol(t) }, fills: t ? [] : r.fills.filter((f) => n.executionIds.includes(f.executionId)) };
      })
      .filter((x) => !symbol || (x.trade ? matchesSymbol(x.trade.symbol, symbol) : x.fills.some((f) => matchesSymbol(f.symbol, symbol))));
    const dayNotes = symbol ? [] : notes.filter((n) => n.kind !== "trade_note").map(out);
    if (tradeNotes.length || dayNotes.length) days.push({ date, dayLabel: dayLabel(date), tradesThatDay: trades.length, dayNotes, tradeNotes });
  }
  return { journal: journalOut(j), fromDate, toDate, symbol, today, days, truncated: r.truncated };
}

// ---- Internal functions ----------------------------------------------------------------

type FillOut = { executionId: Id<"executions">; symbol: string; side: "buy" | "sell"; quantity: number; time: string | null };

/** A trade note on this day and trade, or a day note on this day, with exactly these words already saved. */
function sameNote(n: Doc<"notes">, kind: Doc<"notes">["kind"], text: string, executionIds: string[]) {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ");
  return (
    n.kind === kind &&
    norm(n.text) === norm(text) &&
    n.executionIds.length === executionIds.length &&
    n.executionIds.every((id) => executionIds.includes(id))
  );
}

export const saveNote = internalMutation({
  args: {
    journalId: v.id("journals"),
    kind: v.union(v.literal("trade_note"), v.literal("day_note"), v.literal("stayed_out")),
    date: v.optional(v.string()),
    text: v.string(),
    executionIds: v.array(v.id("executions")),
  },
  handler: async (ctx, args): Promise<{ note: NoteView; duplicate: boolean; warnings: string[]; tradesThatDay: number }> => {
    const linked = [];
    for (const id of args.executionIds) linked.push(await getOwnedExecution(ctx, args.journalId, id));
    const date = linked[0]?.tradingDate ?? args.date ?? todayIst();
    const existing = (await notesOn(ctx, args.journalId, date)).find((n) => sameNote(n, args.kind, args.text, args.executionIds));
    const tradesThatDay = (
      await ctx.db
        .query("executions")
        .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", args.journalId).eq("status", "active").eq("tradingDate", date))
        .take(1000)
    ).length;
    const warn = args.kind === "stayed_out" && tradesThatDay > 0 ? ["trades_logged_that_day"] : [];
    if (existing) return { note: noteView(existing), duplicate: true, warnings: warn, tradesThatDay };
    const r = await addNote(ctx, args.journalId, "chat", {
      kind: args.kind,
      text: args.text,
      date: linked.length ? undefined : date,
      executionIds: args.executionIds,
    });
    return { note: r.note, duplicate: false, warnings: r.warnings, tradesThatDay };
  },
});

export const correctNote = internalMutation({
  args: {
    journalId: v.id("journals"),
    noteId: v.id("notes"),
    text: v.optional(v.string()),
    executionIds: v.optional(v.array(v.id("executions"))),
    tradingDate: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<NoteView> => {
    const note = await getOwnedNote(ctx, args.journalId, args.noteId);
    const patch: Partial<Doc<"notes">> = { updatedAt: Date.now() };
    if (args.text !== undefined) {
      if (!args.text.trim()) bad("The note is empty.");
      patch.text = args.text.trim();
    }
    if (args.executionIds) {
      const linked = [];
      for (const id of args.executionIds) linked.push(await getOwnedExecution(ctx, args.journalId, id));
      patch.executionIds = args.executionIds;
      patch.tradingDate = linked[0]?.tradingDate ?? note.tradingDate;
    }
    if (args.tradingDate) patch.tradingDate = args.tradingDate;
    await ctx.db.patch("notes", note._id, patch);
    return noteView((await ctx.db.get("notes", note._id))!);
  },
});

/** The journal's note (not_found for another journal's, a deleted one, or a malformed id). */
export const noteFor = internalQuery({
  args: { journalId: v.id("journals"), noteId: v.string() },
  handler: async (ctx, args): Promise<NoteOut> => {
    const id = ctx.db.normalizeId("notes", args.noteId);
    if (!id) throw new ConvexError({ code: "not_found", message: "Note not found." });
    return out(noteView(await getOwnedNote(ctx, args.journalId, id)));
  },
});

/** The trading date of one of the journal's active fills (not_found otherwise). */
export const executionDate = internalQuery({
  args: { journalId: v.id("journals"), executionId: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const id = ctx.db.normalizeId("executions", args.executionId);
    const e = id ? await ctx.db.get("executions", id) : null;
    if (!e || e.journalId !== args.journalId || e.status !== "active") throw new ConvexError({ code: "not_found", message: "Trade not found." });
    return e.tradingDate;
  },
});

/** Notes in a range, plus the fills that trade notes point to (for notes not on a position's entry). */
export const notesIn = internalQuery({
  args: { journalId: v.id("journals"), fromDate: v.string(), toDate: v.string() },
  handler: async (ctx, args): Promise<{ notes: NoteView[]; fills: FillOut[]; truncated: boolean }> => {
    const rows = await ctx.db
      .query("notes")
      .withIndex("by_journalId_and_deleted_and_tradingDate", (q) =>
        q.eq("journalId", args.journalId).eq("deleted", false).gte("tradingDate", args.fromDate).lte("tradingDate", args.toDate),
      )
      .order("desc")
      .take(MAX_NOTES + 1);
    const truncated = rows.length > MAX_NOTES;
    if (truncated) rows.pop();
    const fills: FillOut[] = [];
    for (const id of new Set(rows.flatMap((n) => n.executionIds))) {
      const e = await ctx.db.get("executions", id);
      if (e && e.journalId === args.journalId)
        fills.push({ executionId: e._id, symbol: e.symbol, side: e.side, quantity: e.quantity, time: e.executedAt !== undefined ? istTimeOf(e.executedAt).slice(0, 5) : null });
    }
    return { notes: rows.map(noteView), fills, truncated };
  },
});
