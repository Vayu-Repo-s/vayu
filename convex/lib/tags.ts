// Tags on fills (feature 9, decided with the user 2026-12-02): free text the trader puts on fills ("ORB", "scalp",
// "expiry day"). A strategy is just a tag; there's no strategy object. Tags aren't broker values, so they aren't
// corrections: a reimport keeps them, and they don't touch the fill's original or corrected values.
// Matching ignores case and extra spaces; the trader's spelling of the first use is kept for display.

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest } from "./auth";
import { getOwnedExecution } from "./journal";

export const MAX_TAGS_PER_FILL = 10;
export const MAX_TAG_LENGTH = 32;
export const MAX_FILLS_PER_TAG_CALL = 100;
export const JOURNAL_TAGS_LIMIT = 200;

export const normalizeTag = (t: string) => t.trim().replace(/^#/, "").replace(/\s+/g, " ");
export const tagKey = (t: string) => normalizeTag(t).toLowerCase();

export function checkTags(tags: string[]) {
  const out = new Map<string, string>();
  for (const raw of tags) {
    const t = normalizeTag(raw);
    if (!t) continue;
    if (t.length > MAX_TAG_LENGTH) badRequest(`Keep a tag under ${MAX_TAG_LENGTH} characters ("${t.slice(0, 40)}").`);
    if (!out.has(tagKey(t))) out.set(tagKey(t), t);
  }
  if (out.size > MAX_TAGS_PER_FILL) badRequest(`At most ${MAX_TAGS_PER_FILL} tags on one fill.`);
  return [...out.values()];
}

async function journalTag(ctx: QueryCtx, journalId: Id<"journals">, key: string) {
  return await ctx.db
    .query("journalTags")
    .withIndex("by_journalId_and_key", (q) => q.eq("journalId", journalId).eq("key", key))
    .unique();
}

/** The journal's spelling of a tag, recording a new one (so the same tag reads the same everywhere). */
async function spellTag(ctx: MutationCtx, journalId: Id<"journals">, tag: string) {
  const existing = await journalTag(ctx, journalId, tagKey(tag));
  const now = Date.now();
  if (existing) {
    await ctx.db.patch("journalTags", existing._id, { lastUsedAt: now });
    return existing.name;
  }
  await ctx.db.insert("journalTags", { journalId, key: tagKey(tag), name: tag, lastUsedAt: now });
  return tag;
}

export type TagChange = { executionIds: Id<"executions">[]; add?: string[]; remove?: string[]; set?: string[] };

/** Add, remove or replace tags on fills (all of the journal's own). Returns each fill's tags after. */
export async function setTags(ctx: MutationCtx, journalId: Id<"journals">, args: TagChange) {
  const ids = [...new Set(args.executionIds)];
  if (!ids.length) badRequest("No fills given.");
  if (ids.length > MAX_FILLS_PER_TAG_CALL) badRequest(`Tag at most ${MAX_FILLS_PER_TAG_CALL} fills at a time.`);
  if (args.set === undefined && !args.add?.length && !args.remove?.length) badRequest("No tags given.");
  const add = checkTags(args.add ?? []);
  const set = args.set === undefined ? undefined : checkTags(args.set);
  const remove = new Set((args.remove ?? []).map(tagKey));
  const names = new Map<string, string>();
  for (const t of [...add, ...(set ?? [])]) names.set(tagKey(t), await spellTag(ctx, journalId, t));

  const out: { id: Id<"executions">; tags: string[] }[] = [];
  for (const id of ids) {
    const e = await getOwnedExecution(ctx, journalId, id);
    if (e.status !== "active") badRequest("Only active fills can be tagged.");
    const next = new Map((set ?? e.tags ?? []).map((t) => [tagKey(t), names.get(tagKey(t)) ?? t]));
    for (const t of add) next.set(tagKey(t), names.get(tagKey(t))!);
    for (const k of remove) next.delete(k);
    if (next.size > MAX_TAGS_PER_FILL) badRequest(`At most ${MAX_TAGS_PER_FILL} tags on one fill.`);
    const tags = [...next.values()];
    await ctx.db.patch("executions", e._id, { tags: tags.length ? tags : undefined, updatedAt: Date.now() });
    out.push({ id: e._id, tags });
  }
  return { updated: out };
}

/** Tags carried from a chat entry onto the broker fills it merged into. */
export async function carryTags(ctx: MutationCtx, entry: Doc<"executions">, fillIds: Id<"executions">[]) {
  if (!entry.tags?.length) return;
  for (const id of fillIds) {
    const f = await ctx.db.get("executions", id);
    if (!f) continue;
    const next = new Map((f.tags ?? []).map((t) => [tagKey(t), t]));
    for (const t of entry.tags) if (!next.has(tagKey(t))) next.set(tagKey(t), t);
    await ctx.db.patch("executions", id, { tags: [...next.values()].slice(0, MAX_TAGS_PER_FILL) });
  }
}

/** The journal's tags, most recently used first. */
export async function journalTags(ctx: QueryCtx, journalId: Id<"journals">) {
  const rows = await ctx.db
    .query("journalTags")
    .withIndex("by_journalId_and_lastUsedAt", (q) => q.eq("journalId", journalId))
    .order("desc")
    .take(JOURNAL_TAGS_LIMIT);
  return rows.map((r) => r.name);
}

/**
 * Which of the journal's tags a strategy name could mean: an exact match (ignoring case and spaces), else tags that
 * contain it or that it contains. One exact match is unambiguous; anything else the agent asks about.
 */
export function matchTags(known: string[], name: string) {
  const k = tagKey(name);
  const exact = known.filter((t) => tagKey(t) === k);
  if (exact.length) return { exact: exact[0], candidates: exact };
  const squash = (s: string) => tagKey(s).replace(/[^a-z0-9]/g, "");
  const q = squash(name);
  const candidates = q ? known.filter((t) => squash(t).includes(q) || (squash(t) && q.includes(squash(t)))) : [];
  return { exact: null, candidates };
}
