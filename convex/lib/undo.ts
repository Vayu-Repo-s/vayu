// Undo for direct writes (backend.md §7.22, decided with the user 2026-12-02). In "Save automatically" mode the
// agent's trades, notes, stay-outs and why answers are saved straight away; each such write gets an undo id that
// works for 10 minutes. Undo removes exactly the rows that write created (soft delete, like the trader's own
// deletes) and never touches broker fills. It refuses when anything since depends on or changed those rows.
// Corrections, deletes, tags, imports, rules and card approvals have no undo.

import { ConvexError } from "convex/values";
import { track } from "./telemetry";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const UNDO_WINDOW_MS = 10 * 60 * 1000;
/** Rows are kept this long after they expire, so an old undo id still reads as expired; then the cron deletes them. */
export const UNDO_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export type UndoKind = Doc<"undoableWrites">["kind"];
export const UNDO_KINDS: readonly string[] = ["log_trade", "record_stayed_out", "add_note", "save_why_answer"] satisfies UndoKind[];

export type UndoState = "available" | "undone" | "expired" | "conflict";
export type UndoStatus = {
  undoId: Id<"undoableWrites">;
  state: UndoState;
  /** Plain words for what undo removes, e.g. "2 trades and a note". */
  summary: string;
  expiresAt: number;
  undoneAt: number | null;
  /** Why it can't be undone (expired, conflict) or that it was; null when available. */
  reason: string | null;
};

const plural = (n: number, one: string) => (n === 1 ? `a ${one}` : `${n} ${one}s`);

function summaryOf(kind: UndoKind, executions: number, notes: number): string {
  if (kind === "record_stayed_out") return "the stay-out you recorded";
  if (kind === "save_why_answer") return "your saved answer";
  const parts = [executions ? plural(executions, "trade") : null, notes ? plural(notes, "note") : null].filter(Boolean);
  return parts.join(" and ");
}

type Created = { executionIds: string[]; noteIds: string[] };

/** The rows a saved write created, from performSave's result. Matched broker fills aren't the write's own. */
function createdBy(kind: UndoKind, result: unknown): Created {
  const r = (result ?? {}) as { status?: string; created?: { id: string }[]; note?: { id: string } | null };
  if (kind === "log_trade") {
    if (r.status !== "saved") return { executionIds: [], noteIds: [] };
    return { executionIds: (r.created ?? []).map((e) => e.id), noteIds: r.note ? [r.note.id] : [] };
  }
  return { executionIds: [], noteIds: r.note ? [r.note.id] : [] };
}

/**
 * Called after an auto-mode agent write. Records the undo and returns the result with
 * `undo: { undoId, expiresAt, summary }` added, or the result unchanged when the write created nothing.
 */
export async function recordUndo<R>(ctx: MutationCtx, journalId: Id<"journals">, threadId: string, kind: string, result: R): Promise<R> {
  if (!UNDO_KINDS.includes(kind) || typeof result !== "object" || result === null) return result;
  const k = kind as UndoKind;
  const created = createdBy(k, result);
  if (!created.executionIds.length && !created.noteIds.length) return result;

  const executions: Doc<"undoableWrites">["executions"] = [];
  for (const id of created.executionIds) {
    const e = await ctx.db.get("executions", id as Id<"executions">);
    if (e) executions.push({ id: e._id, updatedAt: e.updatedAt });
  }
  const notes: Doc<"undoableWrites">["notes"] = [];
  for (const id of created.noteIds) {
    const n = await ctx.db.get("notes", id as Id<"notes">);
    if (n) notes.push({ id: n._id, updatedAt: n.updatedAt });
  }
  const now = Date.now();
  const summary = summaryOf(k, executions.length, notes.length);
  const expiresAt = now + UNDO_WINDOW_MS;
  const undoId = await ctx.db.insert("undoableWrites", {
    journalId,
    threadId,
    kind: k,
    executions,
    notes,
    summary,
    createdAt: now,
    expiresAt,
    status: "active",
  });
  return { ...result, undo: { undoId, expiresAt, summary } };
}

/** Why undoing this write would be unsafe now, or null. Reads only; reactive in queries. */
async function conflictOf(ctx: QueryCtx, w: Doc<"undoableWrites">): Promise<string | null> {
  const execIds = new Set<string>(w.executions.map((e) => e.id));
  const noteIds = new Set<string>(w.notes.map((n) => n.id));
  const dates: string[] = [];

  for (const s of w.executions) {
    const e = await ctx.db.get("executions", s.id);
    if (!e || e.status === "deleted") return "This trade was already removed.";
    if (e.status === "merged") return "This trade has since been matched to a broker fill from an import.";
    if (e.updatedAt !== s.updatedAt || Object.keys(e.corrections).length > 0 || e.tags?.length)
      return "This trade was changed after it was saved.";
    dates.push(e.tradingDate);
    const question = await ctx.db
      .query("questions")
      .withIndex("by_entryId_and_status", (q) => q.eq("entryId", s.id).eq("status", "open"))
      .first();
    if (question) return "An open question about matching this trade to a broker fill depends on it.";
  }
  for (const s of w.notes) {
    const n = await ctx.db.get("notes", s.id);
    if (!n || n.deleted) return "This note was already removed.";
    if (n.updatedAt !== s.updatedAt) return "This note was edited after it was saved.";
    dates.push(n.tradingDate);
  }
  if (!execIds.size) return await citedElsewhere(ctx, w, noteIds, dates);

  // A later note linked to one of these trades (a note is dated by its trades, or later for a why answer).
  const from = dates.sort()[0];
  const notes = await ctx.db
    .query("notes")
    .withIndex("by_journalId_and_deleted_and_tradingDate", (q) => q.eq("journalId", w.journalId).eq("deleted", false).gte("tradingDate", from))
    .take(1000);
  for (const n of notes)
    if (!noteIds.has(n._id) && n.executionIds.some((id) => execIds.has(id))) return "A later note is linked to this trade.";

  const journal = await ctx.db.get("journals", w.journalId);
  if (journal) {
    const patterns = await ctx.db.query("patterns").withIndex("by_ownerId", (q) => q.eq("ownerId", journal.ownerId)).take(500);
    if (patterns.some((p) => p.evidence.some((ev) => execIds.has(ev.executionId)))) return "A pattern you confirmed cites this trade.";
  }
  return await citedElsewhere(ctx, w, new Set([...noteIds, ...execIds]), dates);
}

/** A saved review or a pending save card refers to one of the rows. */
async function citedElsewhere(ctx: QueryCtx, w: Doc<"undoableWrites">, ids: Set<string>, dates: string[]): Promise<string | null> {
  if (!ids.size) return null;
  const last = [...dates].sort().at(-1)!;
  for (const kind of ["day", "week"] as const) {
    const reflections = await ctx.db
      .query("reflections")
      .withIndex("by_journalId_and_kind_and_fromDate", (q) => q.eq("journalId", w.journalId).eq("kind", kind).lte("fromDate", last))
      .order("desc")
      .take(50);
    for (const r of reflections) {
      const refs = [...r.points.flatMap((p) => p.refs), ...r.questions.flatMap((q) => q.refs)];
      if (refs.some((ref) => ref.type !== "day" && ids.has(ref.id))) return "A saved review cites this.";
    }
  }
  const pending = await ctx.db
    .query("proposals")
    .withIndex("by_journalId_and_status_and_createdAt", (q) => q.eq("journalId", w.journalId).eq("status", "pending"))
    .take(50);
  for (const p of pending) {
    const text = JSON.stringify(p.details);
    if ([...ids].some((id) => text.includes(id))) return "A save card waiting for your approval refers to this.";
  }
  return null;
}

async function statusOf(ctx: QueryCtx, w: Doc<"undoableWrites">, now: number): Promise<UndoStatus> {
  const base = { undoId: w._id, summary: w.summary, expiresAt: w.expiresAt, undoneAt: w.undoneAt ?? null };
  if (w.status === "undone") return { ...base, state: "undone", reason: "Undone." };
  if (now >= w.expiresAt) return { ...base, state: "expired", reason: "Undo is only available for 10 minutes after saving." };
  const conflict = await conflictOf(ctx, w);
  if (conflict) return { ...base, state: "conflict", reason: `Can't undo: ${conflict}` };
  return { ...base, state: "available", reason: null };
}

async function ownedWrite(ctx: QueryCtx, journalId: Id<"journals">, raw: string) {
  const id = ctx.db.normalizeId("undoableWrites", raw);
  const w = id ? await ctx.db.get("undoableWrites", id) : null;
  return w && w.journalId === journalId ? w : null;
}

/**
 * Statuses for up to 50 undo ids, in the order given. Ids that aren't this journal's are left out.
 * Note: `expired` turns over at `expiresAt` without a database change; clients count down to it themselves.
 */
export async function undoStatuses(ctx: QueryCtx, journalId: Id<"journals">, undoIds: string[]): Promise<UndoStatus[]> {
  if (undoIds.length > 50) throw new ConvexError({ code: "bad_request", message: "Ask for at most 50 undo ids at once." });
  const now = Date.now();
  const out: UndoStatus[] = [];
  for (const raw of [...new Set(undoIds)]) {
    const w = await ownedWrite(ctx, journalId, raw);
    if (w) out.push(await statusOf(ctx, w, now));
  }
  return out;
}

export type UndoResult = {
  undoId: Id<"undoableWrites">;
  state: "undone";
  summary: string;
  undoneAt: number;
  /** True when it had already been undone (undo is idempotent). */
  alreadyUndone: boolean;
  executionIds: Id<"executions">[];
  noteIds: Id<"notes">[];
  tradingDates: string[];
};

/** Undo one write, all or nothing. Errors: not_found, undo_expired, undo_conflict (each with a plain message). */
export async function undoWrite(ctx: MutationCtx, journalId: Id<"journals">, undoId: string): Promise<UndoResult> {
  const w = await ownedWrite(ctx, journalId, undoId);
  if (!w) throw new ConvexError({ code: "not_found", message: "There's nothing to undo here." });
  const done = (undoneAt: number, alreadyUndone: boolean, tradingDates: string[]): UndoResult => ({
    undoId: w._id,
    state: "undone",
    summary: w.summary,
    undoneAt,
    alreadyUndone,
    executionIds: w.executions.map((e) => e.id),
    noteIds: w.notes.map((n) => n.id),
    tradingDates,
  });
  if (w.status === "undone") {
    const dates = new Set<string>();
    for (const s of w.executions) dates.add((await ctx.db.get("executions", s.id))?.tradingDate ?? "");
    for (const s of w.notes) dates.add((await ctx.db.get("notes", s.id))?.tradingDate ?? "");
    dates.delete("");
    return done(w.undoneAt ?? w.createdAt, true, [...dates].sort());
  }

  const status = await statusOf(ctx, w, Date.now());
  if (status.state === "expired") throw new ConvexError({ code: "undo_expired", message: status.reason! });
  if (status.state === "conflict") throw new ConvexError({ code: "undo_conflict", message: status.reason! });

  const now = Date.now();
  const dates = new Set<string>();
  for (const s of w.executions) {
    const e = (await ctx.db.get("executions", s.id))!;
    dates.add(e.tradingDate);
    await ctx.db.patch("executions", s.id, { status: "deleted", updatedAt: now });
  }
  for (const s of w.notes) {
    const n = (await ctx.db.get("notes", s.id))!;
    dates.add(n.tradingDate);
    await ctx.db.patch("notes", s.id, { deleted: true, updatedAt: now });
  }
  await ctx.db.patch("undoableWrites", w._id, { status: "undone", undoneAt: now });
  await track(ctx, journalId, "write_undone", { kind: w.kind, executions: w.executions.length, notes: w.notes.length });
  console.log(JSON.stringify({ event: "undo", journalId, undoId: w._id, kind: w.kind, executions: w.executions.length, notes: w.notes.length }));
  return done(now, false, [...dates].sort());
}

/** Journal purge: delete up to `limit` undo rows; returns how many. */
export async function purgeUndo(ctx: MutationCtx, journalId: Id<"journals">, limit: number): Promise<number> {
  const rows = await ctx.db.query("undoableWrites").withIndex("by_journalId", (q) => q.eq("journalId", journalId)).take(limit);
  for (const r of rows) await ctx.db.delete("undoableWrites", r._id);
  return rows.length;
}
