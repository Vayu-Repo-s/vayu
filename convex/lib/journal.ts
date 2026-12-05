// Journal operations shared by every entry route (CSV import, chat agent,
// structured form API). Callers resolve the owner first; every function here
// trusts `journalId` and checks that referenced documents belong to it.

import { carryTags } from "./tags";
import { track } from "./telemetry";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest, notFound } from "./auth";
import {
  applyCorrections,
  describeGroup,
  entryMatchesGroup,
  executionView,
  groupFillsByOrder,
  noteView,
  sameValues,
  symbolKey,
  validateEntry,
  type Corrections,
  type EntryInput,
  type EntryProblem,
  type ExecutionValues,
  type ExecutionView,
  type FillGroup,
  type NoteView,
} from "./executions";
import { istDateOf, istToEpoch, marketWarnings, parseTimeOfDay, parseTradingDate } from "./ist";
import { zerodhaDedupeKey, type ZerodhaFill } from "./zerodha";

export type Source = "zerodha_csv" | "chat" | "manual";
export type NoteKind = "trade_note" | "stayed_out" | "day_note";

const DAY_SCAN_LIMIT = 1000;
const MAX_LINKED_EXECUTIONS = 200;

export function todayIst(now = Date.now()) {
  return istDateOf(now);
}

export async function getOwnedExecution(ctx: QueryCtx, journalId: Id<"journals">, id: Id<"executions">) {
  const doc = await ctx.db.get("executions", id);
  if (!doc || doc.journalId !== journalId) notFound("Execution");
  return doc;
}

export async function getOwnedNote(ctx: QueryCtx, journalId: Id<"journals">, id: Id<"notes">) {
  const doc = await ctx.db.get("notes", id);
  if (!doc || doc.journalId !== journalId || doc.deleted) notFound("Note");
  return doc;
}

export async function activeExecutionsOn(ctx: QueryCtx, journalId: Id<"journals">, tradingDate: string) {
  return await ctx.db
    .query("executions")
    .withIndex("by_journalId_and_status_and_tradingDate", (q) =>
      q.eq("journalId", journalId).eq("status", "active").eq("tradingDate", tradingDate),
    )
    .take(DAY_SCAN_LIMIT);
}

export async function notesOn(ctx: QueryCtx, journalId: Id<"journals">, tradingDate: string) {
  return await ctx.db
    .query("notes")
    .withIndex("by_journalId_and_deleted_and_tradingDate", (q) =>
      q.eq("journalId", journalId).eq("deleted", false).eq("tradingDate", tradingDate),
    )
    .take(DAY_SCAN_LIMIT);
}

async function insertExecution(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  source: Source,
  values: ExecutionValues,
  extra: Partial<Pick<Doc<"executions">, "dedupeKey" | "broker" | "lastImportId" | "keepSeparate">> = {},
) {
  const id = await ctx.db.insert("executions", {
    journalId,
    ...values,
    symbolKey: symbolKey(values.symbol),
    source,
    original: values,
    corrections: {},
    status: "active",
    warnings: marketWarnings(values.tradingDate, values.executedAt, values.exchange),
    updatedAt: Date.now(),
    ...extra,
  });
  return (await ctx.db.get("executions", id))!;
}

async function writeEffective(ctx: MutationCtx, doc: Doc<"executions">, original: ExecutionValues, corrections: Corrections) {
  const eff = applyCorrections(original, corrections);
  await ctx.db.replace("executions", doc._id, {
    ...stripSystem(doc),
    symbol: eff.symbol,
    exchange: eff.exchange,
    side: eff.side,
    quantity: eff.quantity,
    price: eff.price,
    tradingDate: eff.tradingDate,
    executedAt: eff.executedAt,
    symbolKey: symbolKey(eff.symbol),
    original,
    corrections,
    warnings: marketWarnings(eff.tradingDate, eff.executedAt, eff.exchange),
    updatedAt: Date.now(),
  });
  return (await ctx.db.get("executions", doc._id))!;
}

function stripSystem<T extends { _id: unknown; _creationTime: unknown }>(doc: T) {
  const { _id, _creationTime, ...rest } = doc;
  void _id;
  void _creationTime;
  return rest;
}

async function insertNote(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  args: {
    kind: NoteKind;
    tradingDate: string;
    text: string;
    feeling?: string;
    executionIds: Id<"executions">[];
    source: Source;
    reviewQuestion?: { weekOf: string; question: string };
  },
) {
  const text = args.text.trim();
  if (!text) badRequest("Note text is empty.");
  if (args.executionIds.length > MAX_LINKED_EXECUTIONS) badRequest("Too many executions linked to one note.");
  const id = await ctx.db.insert("notes", {
    journalId,
    kind: args.kind,
    tradingDate: args.tradingDate,
    text,
    feeling: args.feeling?.trim() || undefined,
    executionIds: [...new Set(args.executionIds)],
    source: args.source,
    updatedAt: Date.now(),
    deleted: false,
    ...(args.reviewQuestion ? { reviewQuestion: args.reviewQuestion } : {}),
  });
  return (await ctx.db.get("notes", id))!;
}

// ---- Logging trades (chat + form) -------------------------------------------

export type LogTradeInput = {
  executions: EntryInput[];
  note?: { text: string; feeling?: string };
  /** Attach the note to these existing executions instead of creating new ones. */
  linkToExecutionIds?: Id<"executions">[];
  /** Save as new executions even if they look like existing broker fills. */
  forceNew?: boolean;
};

export type Candidate = { executionIds: Id<"executions">[]; label: string };

export type LogTradeResult =
  | { status: "needs_info"; problems: EntryProblem[]; message: string }
  | { status: "ambiguous"; entries: { index: number; candidates: Candidate[] }[]; message: string }
  | {
      status: "saved";
      created: ExecutionView[];
      matchedExisting: ExecutionView[];
      note: NoteView | null;
      message: string;
    };

export async function logTrade(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  source: Source,
  input: LogTradeInput,
): Promise<LogTradeResult> {
  const r = await logTradeWrite(ctx, journalId, source, input);
  if (r.status === "saved")
    await track(ctx, journalId, "trade_logged", { source, fills: r.created.length, matched_existing: r.matchedExisting.length, with_note: !!r.note });
  return r;
}

async function logTradeWrite(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  source: Source,
  input: LogTradeInput,
): Promise<LogTradeResult> {
  const today = todayIst();

  if (input.linkToExecutionIds && input.linkToExecutionIds.length > 0) {
    const linked: Doc<"executions">[] = [];
    for (const id of input.linkToExecutionIds) linked.push(await getOwnedExecution(ctx, journalId, id));
    const note = input.note
      ? await insertNote(ctx, journalId, {
          kind: "trade_note",
          tradingDate: linked[0].tradingDate,
          text: input.note.text,
          feeling: input.note.feeling,
          executionIds: linked.map((e) => e._id),
          source,
        })
      : null;
    return {
      status: "saved",
      created: [],
      matchedExisting: linked.map(executionView),
      note: note && noteView(note),
      message: note ? "Note attached to the existing executions." : "Nothing new to save.",
    };
  }

  if (input.executions.length === 0) badRequest("Give at least one execution.");
  if (input.executions.length > 50) badRequest("Log at most 50 executions at once.");

  const values: ExecutionValues[] = [];
  const problems: EntryProblem[] = [];
  input.executions.forEach((e, i) => {
    const r = validateEntry(e, i, today);
    if (r.ok) values.push(r.value);
    else problems.push(r.problem);
  });
  if (problems.length > 0) {
    return { status: "needs_info", problems, message: "Some required trade facts are missing or invalid. Nothing was saved." };
  }

  // Reconcile against broker fills already in the journal.
  const matches: (FillGroup | null)[] = [];
  const ambiguous: { index: number; candidates: Candidate[] }[] = [];
  const claimed = new Set<string>();
  for (let i = 0; i < values.length; i++) {
    if (input.forceNew) {
      matches.push(null);
      continue;
    }
    const day = await activeExecutionsOn(ctx, journalId, values[i].tradingDate);
    const groups = groupFillsByOrder(day.filter((e) => e.dedupeKey !== undefined));
    const candidates = groups.filter((g) => !claimed.has(g.key) && entryMatchesGroup(values[i], g));
    if (candidates.length === 1) {
      claimed.add(candidates[0].key);
      matches.push(candidates[0]);
    } else {
      matches.push(null);
      if (candidates.length > 1) {
        ambiguous.push({
          index: i,
          candidates: candidates.map((g) => ({ executionIds: g.executions.map((e) => e._id), label: describeGroup(g) })),
        });
      }
    }
  }
  if (ambiguous.length > 0) {
    return {
      status: "ambiguous",
      entries: ambiguous,
      message:
        "More than one imported broker order fits. Ask which one was meant, then call again with linkToExecutionIds, or with forceNew to keep it separate. Nothing was saved.",
    };
  }

  const created: Doc<"executions">[] = [];
  const matched: Doc<"executions">[] = [];
  for (let i = 0; i < values.length; i++) {
    const m = matches[i];
    if (m) matched.push(...m.executions);
    else created.push(await insertExecution(ctx, journalId, source, values[i], input.forceNew ? { keepSeparate: true } : {}));
  }
  const all = [...created, ...matched];
  const note = input.note
    ? await insertNote(ctx, journalId, {
        kind: "trade_note",
        tradingDate: all[0].tradingDate,
        text: input.note.text,
        feeling: input.note.feeling,
        executionIds: all.map((e) => e._id),
        source,
      })
    : null;
  return {
    status: "saved",
    created: created.map(executionView),
    matchedExisting: matched.map(executionView),
    note: note && noteView(note),
    message:
      matched.length > 0
        ? "Some trades matched broker fills already imported; the note was linked to those instead of creating duplicates."
        : "Saved.",
  };
}

// ---- Notes and decisions ------------------------------------------------------

export async function addNote(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  source: Source,
  args: {
    kind: NoteKind;
    text: string;
    date?: string;
    feeling?: string;
    executionIds?: Id<"executions">[];
    reviewQuestion?: { weekOf: string; question: string };
  },
) {
  const linked: Doc<"executions">[] = [];
  for (const id of args.executionIds ?? []) linked.push(await getOwnedExecution(ctx, journalId, id));
  let tradingDate = todayIst();
  if (args.date) {
    const parsed = parseTradingDate(args.date);
    if (!parsed) badRequest(`"${args.date}" is not a date (use YYYY-MM-DD).`);
    if (parsed > tradingDate) badRequest("That date is in the future.");
    tradingDate = parsed;
  } else if (linked.length > 0) {
    tradingDate = linked[0].tradingDate;
  }
  if (args.kind === "stayed_out" && linked.length > 0) badRequest("A stayed-out decision can't be linked to trades.");

  const note = await insertNote(ctx, journalId, {
    kind: args.kind,
    tradingDate,
    text: args.text,
    feeling: args.feeling,
    executionIds: linked.map((e) => e._id),
    source,
    reviewQuestion: args.reviewQuestion,
  });
  const warnings: string[] = [];
  if (args.kind === "stayed_out") {
    const trades = await activeExecutionsOn(ctx, journalId, tradingDate);
    if (trades.length > 0) warnings.push("trades_logged_that_day");
  }
  await track(ctx, journalId, "note_added", { kind: args.kind, source, linked_trades: linked.length, with_feeling: !!args.feeling });
  return { note: noteView(note), warnings };
}

export async function updateNote(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  args: { noteId: Id<"notes">; text?: string; feeling?: string | null; executionIds?: Id<"executions">[] },
) {
  const note = await getOwnedNote(ctx, journalId, args.noteId);
  const patch: Partial<Doc<"notes">> = { updatedAt: Date.now() };
  if (args.text !== undefined) {
    if (!args.text.trim()) badRequest("Note text is empty.");
    patch.text = args.text.trim();
  }
  if (args.feeling !== undefined) patch.feeling = args.feeling?.trim() || undefined;
  if (args.executionIds !== undefined) {
    if (note.kind === "stayed_out" && args.executionIds.length > 0) badRequest("A stayed-out decision can't be linked to trades.");
    for (const id of args.executionIds) await getOwnedExecution(ctx, journalId, id);
    patch.executionIds = [...new Set(args.executionIds)];
  }
  await ctx.db.patch("notes", note._id, patch);
  return noteView((await ctx.db.get("notes", note._id))!);
}

export async function deleteNote(ctx: MutationCtx, journalId: Id<"journals">, noteId: Id<"notes">) {
  const note = await getOwnedNote(ctx, journalId, noteId);
  await ctx.db.patch("notes", note._id, { deleted: true, updatedAt: Date.now() });
  return { deleted: note._id };
}

// ---- Corrections -----------------------------------------------------------------

export type CorrectionInput = {
  symbol?: string;
  side?: "buy" | "sell";
  quantity?: number;
  price?: number;
  date?: string;
  time?: string;
  exchange?: string;
};

export async function correctExecution(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  source: Source,
  args: { executionId: Id<"executions">; changes: CorrectionInput; reason?: string },
) {
  const exec = await getOwnedExecution(ctx, journalId, args.executionId);
  if (exec.status !== "active") badRequest("Only active executions can be corrected.");
  const c = args.changes;
  const changes: Corrections = {};
  if (c.symbol !== undefined) {
    if (!c.symbol.trim()) badRequest("Symbol can't be empty.");
    changes.symbol = c.symbol.trim().toUpperCase();
  }
  if (c.exchange !== undefined) changes.exchange = c.exchange.trim().toUpperCase() || undefined;
  if (c.side !== undefined) changes.side = c.side;
  if (c.quantity !== undefined) {
    if (!Number.isFinite(c.quantity) || c.quantity <= 0) badRequest("Quantity must be a positive number.");
    changes.quantity = c.quantity;
  }
  if (c.price !== undefined) {
    if (!Number.isFinite(c.price) || c.price < 0) badRequest("Price must be zero or more.");
    changes.price = c.price;
  }
  let date = exec.tradingDate;
  if (c.date !== undefined) {
    const parsed = parseTradingDate(c.date);
    if (!parsed) badRequest(`"${c.date}" is not a date (use YYYY-MM-DD).`);
    if (parsed > todayIst()) badRequest("That date is in the future.");
    changes.tradingDate = date = parsed;
  }
  if (c.time !== undefined) {
    const secs = parseTimeOfDay(c.time);
    if (secs === null) badRequest(`"${c.time}" is not a time (use HH:mm, IST).`);
    changes.executedAt = istToEpoch(date, secs);
  } else if (changes.tradingDate !== undefined && exec.executedAt !== undefined) {
    // Moving the date keeps the same IST wall-clock time.
    const secs = Math.floor(((exec.executedAt + 330 * 60_000) % 86_400_000) / 1000);
    changes.executedAt = istToEpoch(date, secs);
  }
  if (Object.keys(changes).length === 0) badRequest("No changes given.");

  const merged: Corrections = { ...exec.corrections, ...changes };
  // Drop corrections that just restate the original value.
  for (const k of Object.keys(merged) as (keyof Corrections)[]) {
    if (merged[k] === exec.original[k]) delete merged[k];
  }
  await ctx.db.insert("executionCorrections", {
    journalId,
    executionId: exec._id,
    before: exec.corrections,
    changes,
    reason: args.reason?.trim() || undefined,
    source,
  });
  const updated = await writeEffective(ctx, exec, exec.original, merged);
  return executionView(updated);
}

export async function deleteExecution(ctx: MutationCtx, journalId: Id<"journals">, executionId: Id<"executions">) {
  const exec = await getOwnedExecution(ctx, journalId, executionId);
  await ctx.db.patch("executions", exec._id, { status: "deleted", updatedAt: Date.now() });
  return { deleted: exec._id };
}

// ---- Broker import -------------------------------------------------------------

export type UpsertOutcome = "inserted" | "updated" | "unchanged";

export async function upsertZerodhaFill(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  importId: Id<"imports">,
  fill: ZerodhaFill,
): Promise<UpsertOutcome> {
  const dedupeKey = zerodhaDedupeKey(fill.exchange, fill.tradeId);
  const values: ExecutionValues = {
    symbol: fill.symbol,
    exchange: fill.exchange,
    side: fill.side,
    quantity: fill.quantity,
    price: fill.price,
    tradingDate: fill.tradingDate,
    executedAt: fill.executedAt,
  };
  const broker = {
    name: "zerodha" as const,
    tradeId: fill.tradeId,
    orderId: fill.orderId,
    isin: fill.isin,
    segment: fill.segment,
    series: fill.series,
    expiryDate: fill.expiryDate,
    auction: fill.auction,
  };
  const existing = await ctx.db
    .query("executions")
    .withIndex("by_journalId_and_dedupeKey", (q) => q.eq("journalId", journalId).eq("dedupeKey", dedupeKey))
    .unique();
  if (!existing) {
    await insertExecution(ctx, journalId, "zerodha_csv", values, { dedupeKey, broker, lastImportId: importId });
    return "inserted";
  }
  if (sameValues(existing.original, values)) {
    await ctx.db.patch("executions", existing._id, { lastImportId: importId });
    return "unchanged";
  }
  // Broker data changed: refresh the original, keep the trader's corrections
  // (and keep deleted executions deleted).
  const refreshed = await writeEffective(ctx, existing, values, existing.corrections);
  await ctx.db.patch("executions", refreshed._id, { broker, lastImportId: importId });
  return "updated";
}

/** Move a chat/manual entry's notes onto the broker fills it describes. */
export async function mergeEntryIntoFills(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  entry: Doc<"executions">,
  fillIds: Id<"executions">[],
) {
  for (const id of fillIds) {
    const f = await getOwnedExecution(ctx, journalId, id);
    if (f.status !== "active") badRequest("That broker fill is no longer active.");
  }
  const notes = await notesOn(ctx, journalId, entry.tradingDate);
  for (const n of notes) {
    if (!n.executionIds.includes(entry._id)) continue;
    const ids = [...new Set([...n.executionIds.filter((x) => x !== entry._id), ...fillIds])];
    await ctx.db.patch("notes", n._id, { executionIds: ids, updatedAt: Date.now() });
  }
  await carryTags(ctx, entry, fillIds);
  await ctx.db.patch("executions", entry._id, { status: "merged", mergedInto: fillIds, updatedAt: Date.now() });
}

function describeEntry(e: Doc<"executions">) {
  return `${e.side === "buy" ? "bought" : "sold"} ${e.quantity} ${e.symbol} @ ₹${e.price} on ${e.tradingDate}`;
}

/**
 * Link chat/manual entries to imported broker orders on the given dates.
 * One entry ↔ one order: merge. Several possible pairings: open a question.
 */
export async function reconcileDates(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  dates: string[],
  importId?: Id<"imports">,
) {
  let merged = 0;
  let questions = 0;
  for (const date of dates) {
    const day = await activeExecutionsOn(ctx, journalId, date);
    const entries = day.filter((e) => e.dedupeKey === undefined && !e.keepSeparate);
    if (entries.length === 0) continue;
    const groups = groupFillsByOrder(day.filter((e) => e.dedupeKey !== undefined));

    const entryCands = new Map<Id<"executions">, FillGroup[]>();
    const groupCands = new Map<string, Id<"executions">[]>();
    for (const e of entries) {
      const cands = groups.filter((g) => entryMatchesGroup(e, g));
      entryCands.set(e._id, cands);
      for (const g of cands) groupCands.set(g.key, [...(groupCands.get(g.key) ?? []), e._id]);
    }

    for (const e of entries) {
      const cands = entryCands.get(e._id)!;
      if (cands.length === 0) continue;
      const unambiguous = cands.length === 1 && groupCands.get(cands[0].key)!.length === 1;
      if (unambiguous) {
        await mergeEntryIntoFills(ctx, journalId, e, cands[0].executions.map((x) => x._id));
        merged++;
        continue;
      }
      const open = await ctx.db
        .query("questions")
        .withIndex("by_entryId_and_status", (q) => q.eq("entryId", e._id).eq("status", "open"))
        .first();
      if (open) continue;
      await ctx.db.insert("questions", {
        journalId,
        kind: "ambiguous_match",
        status: "open",
        tradingDate: date,
        entryId: e._id,
        candidates: cands.map((g) => ({ executionIds: g.executions.map((x) => x._id), label: describeGroup(g) })),
        prompt: `You logged that you ${describeEntry(e)}. More than one imported order could be that trade. Which one was it?`,
        importId,
      });
      questions++;
    }
  }
  return { merged, questions };
}

export async function resolveQuestion(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  args: { questionId: Id<"questions">; choice: number | "keep_separate" },
) {
  const q = await ctx.db.get("questions", args.questionId);
  if (!q || q.journalId !== journalId) notFound("Question");
  if (q.status !== "open") badRequest("That question was already answered.");
  const entry = await getOwnedExecution(ctx, journalId, q.entryId);
  if (args.choice !== "keep_separate") {
    const cand = q.candidates[args.choice];
    if (!cand) badRequest("That option doesn't exist.");
    if (entry.status === "active") await mergeEntryIntoFills(ctx, journalId, entry, cand.executionIds);
  } else {
    await ctx.db.patch("executions", entry._id, { keepSeparate: true, updatedAt: Date.now() });
  }
  await ctx.db.patch("questions", q._id, { status: "resolved", resolution: args.choice });
  return { questionId: q._id, resolution: args.choice, entry: executionView((await ctx.db.get("executions", entry._id))!) };
}
