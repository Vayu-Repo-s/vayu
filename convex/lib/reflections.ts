// Saving and reading reflections. A reflection is the agent's short write-up
// of a day or week. Each point must cite entries from that period, and the
// citations are checked here, so every reference in a saved reflection
// resolves to the trader's own executions, notes or dates.

import type { Doc, Id } from "../_generated/dataModel";
import { track } from "./telemetry";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest } from "./auth";
import { istTimeOf, parseTradingDate } from "./ist";
import { addDays, buildReview, loadPeriod, weekOf } from "./review";
import type { Source } from "./journal";

export type PeriodKind = "day" | "week";
export type Basis = "observed" | "trader_said" | "data_gap";
type Ref = { type: "execution"; id: Id<"executions"> } | { type: "note"; id: Id<"notes"> } | { type: "day"; date: string };

export const MAX_POINTS = 8;
export const MAX_QUESTIONS = 3;

export function periodFor(kind: PeriodKind, date: string) {
  const d = parseTradingDate(date);
  if (!d) badRequest(`"${date}" is not a date (use YYYY-MM-DD).`);
  return kind === "day" ? { fromDate: d, toDate: d } : weekOf(d);
}

export type SaveReflectionInput = {
  kind: PeriodKind;
  date: string;
  summary: string;
  points: { text: string; basis: Basis; refs: string[] }[];
  questions?: { text: string; refs: string[] }[];
};

export async function saveReflection(ctx: MutationCtx, journalId: Id<"journals">, source: Source, args: SaveReflectionInput) {
  const { fromDate, toDate } = periodFor(args.kind, args.date);
  const period = await loadPeriod(ctx, journalId, fromDate, toDate);
  const review = buildReview(period, args.kind);
  const execIds = new Set<string>([
    ...period.executions.map((e) => e._id as string),
    ...period.matches.map((m) => m.openExecutionId).filter((id): id is string => !!id),
  ]);
  const noteIds = new Set(period.notes.map((n) => n._id as string));
  const problems: string[] = [];

  const resolve = (raw: string, where: string): Ref | null => {
    const s = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      if (s >= fromDate && s <= toDate) return { type: "day", date: s };
      problems.push(`${where}: date ${s} is outside ${fromDate}..${toDate}`);
      return null;
    }
    const e = ctx.db.normalizeId("executions", s);
    if (e && execIds.has(e)) return { type: "execution", id: e };
    const n = ctx.db.normalizeId("notes", s);
    if (n && noteIds.has(n)) return { type: "note", id: n };
    problems.push(`${where}: "${s}" is not an execution, note or date from this period`);
    return null;
  };

  const summary = args.summary.trim();
  if (!summary) problems.push("summary is empty");
  if (summary.length > 800) problems.push("summary is longer than 800 characters");
  if (!args.points.length) problems.push("add at least one point");
  if (args.points.length > MAX_POINTS) problems.push(`at most ${MAX_POINTS} points`);
  if ((args.questions ?? []).length > MAX_QUESTIONS) problems.push(`at most ${MAX_QUESTIONS} questions`);

  const points = args.points.map((p, i) => {
    const refs = p.refs.map((r) => resolve(r, `point ${i + 1}`)).filter((r): r is Ref => r !== null);
    if (!p.text.trim()) problems.push(`point ${i + 1} is empty`);
    if (!p.refs.length) problems.push(`point ${i + 1} has no references`);
    if (p.basis === "trader_said" && !refs.some((r) => r.type === "note"))
      problems.push(`point ${i + 1} is marked trader_said but cites no note`);
    return { text: p.text.trim(), basis: p.basis, refs };
  });
  const questions = (args.questions ?? []).map((q, i) => ({
    text: q.text.trim(),
    refs: q.refs.map((r) => resolve(r, `question ${i + 1}`)).filter((r): r is Ref => r !== null),
  }));

  if (problems.length) badRequest(`Reflection not saved: ${problems.join("; ")}.`);
  // A week's agreed focus for next week stays when the review is saved again.
  const previous = args.kind === "week" ? await latestReflection(ctx, journalId, "week", fromDate) : null;
  const id = await ctx.db.insert("reflections", {
    journalId,
    kind: args.kind,
    fromDate,
    toDate,
    summary,
    points,
    questions,
    realizedLabel: review.realizedLabel,
    source,
    ...(previous?.nextWeekFocus ? { nextWeekFocus: previous.nextWeekFocus } : {}),
  });
  await track(ctx, journalId, "reflection_saved", { kind: args.kind, points: points.length, questions: questions.length, resaved: !!previous });
  return await reflectionView(ctx, journalId, (await ctx.db.get("reflections", id))!);
}

export async function latestReflection(ctx: QueryCtx, journalId: Id<"journals">, kind: PeriodKind, fromDate: string) {
  return await ctx.db
    .query("reflections")
    .withIndex("by_journalId_and_kind_and_fromDate", (q) => q.eq("journalId", journalId).eq("kind", kind).eq("fromDate", fromDate))
    .order("desc")
    .first();
}

const CHANGE_SCAN_LIMIT = 500;

/**
 * What changed after the reflection was written: notes in the period added, edited or deleted; executions in
 * the period added, corrected, reimported with new values, merged or deleted; and earlier executions on the
 * period's instruments, which change its cost basis. The saved reflection is
 * not rewritten; the UI can offer to ask for a fresh review.
 */
export async function changesSince(ctx: QueryCtx, journalId: Id<"journals">, fromDate: string, toDate: string, since: number) {
  let notes = 0;
  for (const deleted of [false, true]) {
    const rows = await ctx.db
      .query("notes")
      .withIndex("by_journalId_and_deleted_and_tradingDate", (q) =>
        q.eq("journalId", journalId).eq("deleted", deleted).gte("tradingDate", fromDate).lte("tradingDate", toDate),
      )
      .take(CHANGE_SCAN_LIMIT);
    notes += rows.filter((n) => n.updatedAt > since).length;
  }
  const STATUSES = ["active", "merged", "deleted"] as const;
  let executions = 0;
  const keys = new Set<string>();
  for (const status of STATUSES) {
    const rows = await ctx.db
      .query("executions")
      .withIndex("by_journalId_and_status_and_tradingDate", (q) =>
        q.eq("journalId", journalId).eq("status", status).gte("tradingDate", fromDate).lte("tradingDate", toDate),
      )
      .take(CHANGE_SCAN_LIMIT);
    executions += rows.filter((e) => e.updatedAt > since).length;
    for (const e of rows) keys.add(e.symbolKey);
  }
  // Earlier trades on the same instruments set the period's cost basis (e.g. logging a missing buy).
  let earlierExecutions = 0;
  for (const key of keys) {
    for (const status of STATUSES) {
      const rows = await ctx.db
        .query("executions")
        .withIndex("by_journalId_and_status_and_symbolKey_and_tradingDate", (q) =>
          q.eq("journalId", journalId).eq("status", status).eq("symbolKey", key).lt("tradingDate", fromDate),
        )
        .order("desc")
        .take(CHANGE_SCAN_LIMIT);
      earlierExecutions += rows.filter((e) => e.updatedAt > since).length;
    }
  }
  return { notes, executions, earlierExecutions };
}

/** References resolved for display. `stale` means the entry was deleted or merged after the reflection was written. */
export async function reflectionView(ctx: QueryCtx, journalId: Id<"journals">, r: Doc<"reflections">) {
  const resolveRef = async (ref: Ref) => {
    if (ref.type === "day") return { type: "day" as const, id: ref.date, date: ref.date, label: ref.date, stale: false };
    if (ref.type === "execution") {
      const e = await ctx.db.get("executions", ref.id);
      if (!e || e.journalId !== journalId) return { type: "execution" as const, id: ref.id, date: null, label: "(removed)", stale: true };
      const time = e.executedAt !== undefined ? ` ${istTimeOf(e.executedAt).slice(0, 5)}` : "";
      return {
        type: "execution" as const,
        id: ref.id,
        date: e.tradingDate,
        label: `${e.side === "buy" ? "Buy" : "Sell"} ${e.quantity} ${e.symbol} @ ₹${e.price}, ${e.tradingDate}${time}`,
        stale: e.status !== "active",
      };
    }
    const n = await ctx.db.get("notes", ref.id);
    if (!n || n.journalId !== journalId) return { type: "note" as const, id: ref.id, date: null, label: "(removed)", stale: true };
    return {
      type: "note" as const,
      id: ref.id,
      date: n.tradingDate,
      label: n.text.length > 80 ? `${n.text.slice(0, 77)}…` : n.text,
      stale: n.deleted,
    };
  };
  const changed = await changesSince(ctx, journalId, r.fromDate, r.toDate, r._creationTime);
  return {
    id: r._id,
    /**
     * True when, after this reflection was written, notes or trades in the period changed, or earlier trades
     * on the period's instruments changed (they set its cost basis).
     */
    outdated: changed.notes > 0 || changed.executions > 0 || changed.earlierExecutions > 0,
    changedSince: changed,
    kind: r.kind,
    fromDate: r.fromDate,
    toDate: r.toDate,
    summary: r.summary,
    realizedLabelAtWriting: r.realizedLabel,
    points: await Promise.all(r.points.map(async (p) => ({ text: p.text, basis: p.basis, refs: await Promise.all(p.refs.map(resolveRef)) }))),
    questions: await Promise.all(r.questions.map(async (q) => ({ text: q.text, refs: await Promise.all(q.refs.map(resolveRef)) }))),
    createdAt: r._creationTime,
    source: r.source,
    /** Week reflections: the one action for next week the trader agreed to (feature 5), or null. */
    nextWeekFocus: r.nextWeekFocus ?? null,
  };
}
export type ReflectionView = Awaited<ReturnType<typeof reflectionView>>;

export const MAX_FOCUS_CHARS = 200;

/** Saves the one action for next week on the week's latest reflection (the review must be saved first). */
export async function setWeekFocus(ctx: MutationCtx, journalId: Id<"journals">, date: string, text: string) {
  const { fromDate } = periodFor("week", date);
  const focus = text.replace(/\s+/g, " ").trim();
  if (!focus) badRequest("The focus is empty.");
  if (focus.length > MAX_FOCUS_CHARS) badRequest(`Keep the focus under ${MAX_FOCUS_CHARS} characters.`);
  const r = await latestReflection(ctx, journalId, "week", fromDate);
  if (!r) badRequest("Save the week's review first (save_review), then the focus.");
  await ctx.db.patch("reflections", r._id, { nextWeekFocus: { text: focus, setAt: Date.now() } });
  return { weekOf: fromDate, focus, forWeekOf: addDays(fromDate, 7) };
}
