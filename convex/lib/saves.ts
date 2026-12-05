// Ask before saving (backend.md §7.18): the chat permission mode. In "ask" mode (the default) every journal write
// the agent makes (trades, notes, stayed-out days, corrections, deletes, weekly-review answers) is checked by a dry
// run and staged on one "save" approval card per reply; nothing is written until the trader approves the card or
// says yes. In "auto" mode the agent saves directly, as before. Rules and memory always ask (their own cards).
//
// The dry run is the real write inside a nested mutation that always throws, so its writes roll back and the card
// shows exactly what approving will do (including needs_info / ambiguous answers, which go back to the model
// without staging anything). Approving runs every item again for real in one transaction: if any item fails, none
// is saved and the card stays pending.

import { listMessages } from "@convex-dev/agent";
import { trackProposalDecision } from "./telemetry";
import { ConvexError, type Infer } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { vSaveAction, vSaveItem } from "../schema";
import { badRequest, notFound } from "./auth";
import { istTimeOf, shortDate } from "./ist";
import * as J from "./journal";
import { profileOf } from "./profiles";
import { AGENT_ACTOR, latestUserOrder, type DecidedVia } from "./proposals";
import { setTags } from "./tags";
import { recordUndo } from "./undo";
import { saveWhyAnswer } from "./weekReview";

export type SaveAction = Infer<typeof vSaveAction>;
export type SaveItem = Infer<typeof vSaveItem>;
export type SaveMode = "ask" | "auto";

export const MAX_SAVE_ITEMS = 20;
export const MAX_SAVE_TEXT = 2000;
const SAVE_TITLE = "Save to your journal";

// ---- Mode ----

export async function saveModeOf(ctx: QueryCtx, journalId: Id<"journals">): Promise<SaveMode> {
  const j = await ctx.db.get("journals", journalId);
  if (!j || j.status === "deleting") notFound("Journal");
  return (await profileOf(ctx, j.ownerId))?.saveMode ?? "ask";
}

// ---- Running a write ----

const TRADER_WORDS_SCAN = 10;

/** The trader's last few messages in the session, to check a saved answer is in their own words. */
export async function recentTraderWords(ctx: QueryCtx, threadId: string) {
  const recent = await listMessages(ctx, components.agent, {
    threadId,
    paginationOpts: { numItems: 40, cursor: null },
    excludeToolMessages: true,
  });
  return recent.page
    .filter((m) => m.message?.role === "user" && m.text)
    .sort((a, b) => b.order - a.order || b.stepOrder - a.stepOrder)
    .slice(0, TRADER_WORDS_SCAN)
    .map((m) => m.text!);
}

/** The write itself, through the same journal operations as every other route. */
export async function performSave(ctx: MutationCtx, journalId: Id<"journals">, action: SaveAction, traderWords: string[]) {
  switch (action.kind) {
    case "log_trade":
      return await J.logTrade(ctx, journalId, "chat", action.args);
    case "record_stayed_out": {
      const a = action.args;
      return await J.addNote(ctx, journalId, "chat", { kind: "stayed_out", text: a.reason, date: a.date, feeling: a.feeling });
    }
    case "add_note":
      return await J.addNote(ctx, journalId, "chat", action.args);
    case "update_note":
      return await J.updateNote(ctx, journalId, action.args);
    case "correct_execution":
      return await J.correctExecution(ctx, journalId, "chat", action.args);
    case "delete_execution":
      return await J.deleteExecution(ctx, journalId, action.args.executionId);
    case "save_why_answer":
      return await saveWhyAnswer(ctx, journalId, action.args, traderWords);
    case "tag_trades":
      return await setTags(ctx, journalId, action.args);
  }
}
export type SaveResult = Awaited<ReturnType<typeof performSave>>;

/** needs_info / ambiguous: the model has to ask the trader something first; nothing to stage or save. */
function notReady(result: SaveResult): result is Extract<J.LogTradeResult, { status: "needs_info" | "ambiguous" }> {
  return "status" in result && (result.status === "needs_info" || result.status === "ambiguous");
}

/** The agent's tool call: save now ("auto") or stage on the reply's save card ("ask"). */
export async function saveOrStage(ctx: MutationCtx, journalId: Id<"journals">, threadId: string | undefined, action: SaveAction) {
  const words = action.kind === "save_why_answer" && threadId ? await recentTraderWords(ctx, threadId) : [];
  if (!threadId) return await performSave(ctx, journalId, action, words);
  if ((await saveModeOf(ctx, journalId)) === "auto")
    // Saved straight away: trades, notes, stay-outs and why answers can be undone for 10 minutes (§7.22).
    return await recordUndo(ctx, journalId, threadId, action.kind, await performSave(ctx, journalId, action, words));

  const preview = await dryRun(ctx, journalId, threadId, action);
  if (notReady(preview.result)) return preview.result;
  return await stage(ctx, journalId, threadId, preview.item);
}

/** Before-state an item's description needs (the note being changed, the trade being corrected or deleted). */
async function loadBefore(ctx: QueryCtx, journalId: Id<"journals">, action: SaveAction) {
  if (action.kind === "update_note") return { note: await J.getOwnedNote(ctx, journalId, action.args.noteId) };
  if (action.kind === "correct_execution" || action.kind === "delete_execution")
    return { execution: await J.getOwnedExecution(ctx, journalId, action.args.executionId) };
  return {};
}
type Before = Awaited<ReturnType<typeof loadBefore>>;

/** Body of the internal saves.dryRun mutation: write, describe, then throw so the writes roll back. */
export async function dryRunBody(ctx: MutationCtx, journalId: Id<"journals">, threadId: string, action: SaveAction): Promise<never> {
  const words = action.kind === "save_why_answer" ? await recentTraderWords(ctx, threadId) : [];
  const before = await loadBefore(ctx, journalId, action);
  const result = await performSave(ctx, journalId, action, words);
  const item = notReady(result) ? null : await describe(ctx, journalId, action, before, result, { staged: true });
  throw new ConvexError({ code: "dry_run", preview: JSON.stringify({ result, item }) });
}

async function dryRun(ctx: MutationCtx, journalId: Id<"journals">, threadId: string, action: SaveAction) {
  try {
    await ctx.runMutation(internal.saves.dryRun, { journalId, threadId, action });
  } catch (e) {
    const data = e instanceof ConvexError ? (e.data as { code?: string; preview?: string }) : null;
    if (data?.code === "dry_run" && typeof data.preview === "string")
      return JSON.parse(data.preview) as { result: SaveResult; item: SaveItem };
    throw e;
  }
  throw new Error("Dry run didn't roll back.");
}

// ---- The card ----

const NOUNS: Record<SaveAction["kind"], [string, string]> = {
  log_trade: ["trade entry", "trade entries"],
  record_stayed_out: ["stayed-out day", "stayed-out days"],
  add_note: ["note", "notes"],
  update_note: ["note change", "note changes"],
  correct_execution: ["correction", "corrections"],
  delete_execution: ["deletion", "deletions"],
  save_why_answer: ["answer", "answers"],
  tag_trades: ["tag change", "tag changes"],
};

/** "1 trade entry and 2 notes". */
export function saveSummary(items: SaveItem[]) {
  const counts = new Map<SaveAction["kind"], number>();
  for (const i of items) if (!i.skipped) counts.set(i.action.kind, (counts.get(i.action.kind) ?? 0) + 1);
  const parts = [...counts].map(([k, n]) => `${n} ${NOUNS[k][n === 1 ? 0 : 1]}`);
  return parts.length <= 1 ? (parts[0] ?? "nothing") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function cardText(items: SaveItem[]) {
  return { title: SAVE_TITLE, summary: `Saves ${saveSummary(items)}. Nothing is written until you approve.` };
}

async function stage(ctx: MutationCtx, journalId: Id<"journals">, threadId: string, item: SaveItem) {
  const order = await latestUserOrder(ctx, threadId);
  const recent = await ctx.db
    .query("proposals")
    .withIndex("by_journalId_and_threadId_and_createdAt", (q) => q.eq("journalId", journalId).eq("threadId", threadId))
    .order("desc")
    .take(10);
  const open = recent.find(
    (p) => p.status === "pending" && p.details.kind === "save" && p.details.proposalUserOrder === order && p.details.items.length < MAX_SAVE_ITEMS,
  );
  let proposalId: Id<"proposals">;
  let items: SaveItem[];
  if (open && open.details.kind === "save") {
    items = [...open.details.items, item];
    await ctx.db.patch("proposals", open._id, { ...cardText(items), details: { ...open.details, items } });
    proposalId = open._id;
  } else {
    items = [item];
    proposalId = await ctx.db.insert("proposals", {
      journalId,
      threadId,
      kind: "save",
      status: "pending",
      ...cardText(items),
      details: { kind: "save", items, proposalUserOrder: order },
      actor: AGENT_ACTOR,
      createdAt: Date.now(),
    });
  }
  return {
    status: "pending_approval" as const,
    proposalId,
    itemNumber: items.length,
    title: item.title,
    lines: item.lines,
    message:
      `Not saved yet: it's item ${items.length} on the approval card, which the trader sees. ` +
      'When you have nothing else to add, say in one sentence what the card saves and end with "Approve it on the card, or reply yes."',
  };
}

// ---- Describing an item (in trading terms, no ids) ----

type ExecLike = { symbol: string; side: string; quantity: number; price: number; tradingDate: string; timeIst?: string | null };

function execLine(e: ExecLike) {
  const time = e.timeIst ? ` at ${e.timeIst.slice(0, 5)}` : "";
  return `${e.side === "buy" ? "Bought" : "Sold"} ${e.quantity} ${e.symbol} @ ₹${e.price} on ${shortDate(e.tradingDate)}${time}`;
}

const timeOf = (e: Doc<"executions">) => (e.executedAt !== undefined ? istTimeOf(e.executedAt) : null);

function docLine(e: Doc<"executions">) {
  return execLine({ ...e, timeIst: timeOf(e) });
}

async function tradesLabel(ctx: QueryCtx, ids: Id<"executions">[]) {
  const docs = (await Promise.all(ids.slice(0, 5).map((id) => ctx.db.get("executions", id)))).filter((e) => e !== null);
  if (docs.length === 0) return "";
  const first = docs.map((e) => docLine(e)).join("; ");
  return ids.length > docs.length ? `${first} and ${ids.length - docs.length} more` : first;
}

const quote = (s: string) => `"${s.trim()}"`;
const feelingLine = (f: string | null | undefined) => (f ? [`Feeling: ${f}`] : []);

/** The editable text of an action (note, reason or answer), if it has one. */
export function textOf(action: SaveAction): string | undefined {
  switch (action.kind) {
    case "log_trade":
      return action.args.note?.text;
    case "record_stayed_out":
      return action.args.reason;
    case "add_note":
      return action.args.text;
    case "save_why_answer":
      return action.args.answer;
    case "update_note":
      return action.args.text;
    default:
      return undefined;
  }
}

function withText(action: SaveAction, text: string): SaveAction {
  switch (action.kind) {
    case "log_trade":
      return action.args.note ? { ...action, args: { ...action.args, note: { ...action.args.note, text } } } : action;
    case "record_stayed_out":
      return { ...action, args: { ...action.args, reason: text } };
    case "add_note":
      return { ...action, args: { ...action.args, text } };
    case "update_note":
      return action.args.text !== undefined ? { ...action, args: { ...action.args, text } } : action;
    case "save_why_answer":
      return { ...action, args: { ...action.args, answer: text } };
    default:
      return action;
  }
}

async function describe(
  ctx: QueryCtx,
  journalId: Id<"journals">,
  action: SaveAction,
  before: Before,
  result: SaveResult,
  opts: { staged: boolean },
): Promise<SaveItem> {
  const base = { action, text: textOf(action) };
  switch (action.kind) {
    case "log_trade": {
      const r = result as Extract<J.LogTradeResult, { status: "saved" }>;
      const lines = [
        ...r.created.map((e) => execLine(e)),
        ...r.matchedExisting.map((e) => `${r.created.length ? "Matches" : "On"} ${execLine(e)}`),
        ...(r.note ? [`Note: ${quote(r.note.text)}`, ...feelingLine(r.note.feeling)] : []),
      ];
      // A trade that's only staged has no id yet; once approved, it's cited like the rest.
      const ids = [...(opts.staged ? [] : r.created.map((e) => e.id)), ...r.matchedExisting.map((e) => e.id)];
      const title = r.created.length === 0 ? "Trade note" : r.created.length === 1 ? "Trade" : `${r.created.length} trades`;
      return { ...base, title, lines, executionIds: ids };
    }
    case "record_stayed_out":
    case "add_note": {
      const r = result as Awaited<ReturnType<typeof J.addNote>>;
      const n = r.note;
      const head =
        n.kind === "stayed_out"
          ? `Stayed out on ${shortDate(n.tradingDate)}`
          : n.executionIds.length
            ? `On ${await tradesLabel(ctx, n.executionIds)}`
            : `For ${shortDate(n.tradingDate)}`;
      const lines = [head, `${n.kind === "stayed_out" ? "Why" : "Note"}: ${quote(n.text)}`, ...feelingLine(n.feeling)];
      if (r.warnings.includes("trades_logged_that_day")) lines.push("Trades are already logged that day.");
      const title = n.kind === "stayed_out" ? "Stayed out" : n.kind === "trade_note" ? "Trade note" : "Day note";
      return { ...base, title, lines, executionIds: n.executionIds };
    }
    case "update_note": {
      const old = before.note!;
      const n = result as Awaited<ReturnType<typeof J.updateNote>>;
      const lines = [`Note on ${shortDate(old.tradingDate)}: ${quote(old.text)}`];
      if (n.text !== old.text) lines.push(`Becomes: ${quote(n.text)}`);
      if ((n.feeling ?? null) !== (old.feeling ?? null)) lines.push(n.feeling ? `Feeling: ${n.feeling}` : "Feeling removed");
      if (action.args.executionIds !== undefined) lines.push(n.executionIds.length ? `Linked to ${await tradesLabel(ctx, n.executionIds)}` : "No longer linked to trades");
      return { ...base, title: "Note change", lines, executionIds: n.executionIds };
    }
    case "correct_execution": {
      const old = before.execution!;
      const n = result as Awaited<ReturnType<typeof J.correctExecution>>;
      const lines = [docLine(old)];
      const was = { ...old, timeIst: timeOf(old) };
      const fields: [keyof ExecLike, string][] = [
        ["symbol", "Symbol"],
        ["side", "Side"],
        ["quantity", "Quantity"],
        ["price", "Price"],
        ["tradingDate", "Date"],
        ["timeIst", "Time"],
      ];
      for (const [k, label] of fields) {
        const a = k === "timeIst" ? (was.timeIst ?? null)?.slice(0, 5) : String(was[k]);
        const b = k === "timeIst" ? (n.timeIst ?? null)?.slice(0, 5) : String(n[k]);
        if (a !== b) lines.push(`${label}: ${k === "tradingDate" ? shortDate(a!) : (a ?? "none")} → ${k === "tradingDate" ? shortDate(b!) : (b ?? "none")}`);
      }
      if (action.args.reason?.trim()) lines.push(`Reason: ${quote(action.args.reason)}`);
      return { ...base, title: "Correction", lines, executionIds: [old._id] };
    }
    case "delete_execution": {
      const old = before.execution!;
      return { ...base, title: "Delete trade", lines: [docLine(old)], executionIds: [old._id] };
    }
    case "save_why_answer": {
      const n = (result as Awaited<ReturnType<typeof saveWhyAnswer>>).note;
      const lines = [`Question: ${quote(action.args.question)}`, `Answer: ${quote(n.text)}`];
      lines.push(n.executionIds.length ? `On ${await tradesLabel(ctx, n.executionIds)}` : `For ${shortDate(n.tradingDate)}`);
      return { ...base, title: "Why answer", lines, executionIds: n.executionIds };
    }
    case "tag_trades": {
      const a = action.args;
      const ids = [...new Set(a.executionIds)];
      const lines = [`On ${await tradesLabel(ctx, ids)}`];
      if (a.set !== undefined) lines.push(a.set.length ? `Tags: ${a.set.join(", ")}` : "Remove every tag");
      if (a.add?.length) lines.push(`Add: ${a.add.join(", ")}`);
      if (a.remove?.length) lines.push(`Remove: ${a.remove.join(", ")}`);
      return { ...base, title: ids.length === 1 ? "Tag trade" : `Tag ${ids.length} fills`, lines, executionIds: ids };
    }
  }
}

// ---- Deciding ----

export type SaveEdit = { index: number; skip?: boolean; text?: string };

/**
 * Approve a save card: apply the trader's edits (skip an item, reword its text), then write every remaining item in
 * order, in this one transaction. Any failure (or a trade that now needs details or matches several imported
 * orders) throws bad_request naming the item, and nothing is saved.
 */
export async function approveSave(ctx: MutationCtx, p: Doc<"proposals">, edits: SaveEdit[] | undefined, via: DecidedVia) {
  const d = p.details;
  if (d.kind !== "save") badRequest("Not a save card.");
  const items: SaveItem[] = d.items.map((i) => ({ ...i }));
  for (const e of edits ?? []) {
    const item = items[e.index];
    if (!item || !Number.isInteger(e.index)) badRequest(`There's no item ${e.index + 1} on this card.`);
    if (e.skip !== undefined) item.skipped = e.skip || undefined;
    if (e.text !== undefined) {
      const text = e.text.trim();
      if (item.text === undefined) badRequest(`Item ${e.index + 1} has no text to edit.`);
      if (!text) badRequest(`Item ${e.index + 1}: the text is empty.`);
      if (text.length > MAX_SAVE_TEXT) badRequest(`Item ${e.index + 1}: keep the text under ${MAX_SAVE_TEXT} characters.`);
      if (text !== item.text) {
        item.originalText ??= item.text;
        item.action = withText(item.action, text);
        item.text = text;
      }
    }
  }
  const todo = items.filter((i) => !i.skipped);
  if (todo.length === 0) badRequest("Every item is left out: decline the card instead.");

  for (let n = 0; n < items.length; n++) {
    const item = items[n];
    if (item.skipped) continue;
    const fail = (msg: string): never => badRequest(`Item ${n + 1} (${item.title.toLowerCase()}) can't be saved: ${msg}`);
    try {
      const before = await loadBefore(ctx, p.journalId, item.action);
      // A why answer was checked against the trader's words when staged; on approval the card's text is theirs.
      const words = item.action.kind === "save_why_answer" ? [item.action.args.answer] : [];
      const result = await performSave(ctx, p.journalId, item.action, words);
      if (notReady(result)) fail(result.message);
      items[n] = { ...(await describe(ctx, p.journalId, item.action, before, result, { staged: false })), originalText: item.originalText, saved: true };
    } catch (e) {
      if (e instanceof ConvexError && (e.data as { message?: string }).message?.startsWith(`Item ${n + 1} `)) throw e;
      const msg = e instanceof ConvexError ? ((e.data as { message?: string }).message ?? "it was refused.") : e instanceof Error ? e.message : String(e);
      fail(msg);
    }
  }
  const outcome = todo.length === items.length ? `Saved ${saveSummary(items)} to your journal.` : `Saved ${todo.length} of ${items.length} to your journal (${saveSummary(items)}).`;
  await ctx.db.patch("proposals", p._id, {
    status: "approved",
    decidedAt: Date.now(),
    decidedVia: via,
    outcome,
    summary: `Saved ${saveSummary(items)}.`,
    details: { ...d, items },
  });
  await trackProposalDecision(ctx, p._id);
  return { saved: items.filter((i) => i.saved).length, outcome };
}

export async function declineSave(ctx: MutationCtx, p: Doc<"proposals">, via: DecidedVia) {
  if (p.details.kind !== "save") badRequest("Not a save card.");
  await ctx.db.patch("proposals", p._id, { status: "declined", decidedAt: Date.now(), decidedVia: via, outcome: "Nothing was saved." });
  await trackProposalDecision(ctx, p._id);
}

/** An edited card: any item reworded or left out. */
export function saveEdited(p: Doc<"proposals">) {
  return p.details.kind === "save" && p.details.items.some((i) => i.skipped || i.originalText !== undefined);
}
