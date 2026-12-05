// Journals: a trader keeps up to MAX_JOURNALS fully separate journals. Every row of journal data
// (executions, notes, imports, questions, reflections, habits, dashboards, chat threads) belongs to one
// journal, and every public function takes a `journalId` that's checked against the signed-in trader here.

import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest, notFound, requireOwner } from "./auth";

/** Free-plan cap (decided 2026-11-26). Paid plans may raise it per account later. */
export const MAX_JOURNALS = 3;
export const MAX_JOURNAL_NAME = 40;
export const DEFAULT_JOURNAL_NAME = "My journal";

/** The signed-in trader's journal, or not_found (also for another trader's journal, or one being deleted). */
export async function requireJournal(ctx: QueryCtx, journalId: Id<"journals">): Promise<Doc<"journals">> {
  const ownerId = await requireOwner(ctx);
  const journal = await ctx.db.get("journals", journalId);
  if (!journal || journal.ownerId !== ownerId || journal.status === "deleting") notFound("Journal");
  return journal;
}

/** Trimmed, whitespace-collapsed name (1–40 characters) and its uniqueness key. */
export function cleanName(raw: string): { name: string; nameKey: string } {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) badRequest("Give the journal a name.");
  if (name.length > MAX_JOURNAL_NAME) badRequest(`Journal names can be up to ${MAX_JOURNAL_NAME} characters.`);
  return { name, nameKey: name.toLowerCase() };
}

export async function journalsOf(ctx: QueryCtx, ownerId: string, status: Doc<"journals">["status"]) {
  return await ctx.db
    .query("journals")
    .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", ownerId).eq("status", status))
    .take(50);
}

/** The trader's default journal: the oldest active one. */
export async function defaultJournal(ctx: QueryCtx, ownerId: string): Promise<Doc<"journals"> | null> {
  return (await journalsOf(ctx, ownerId, "active"))[0] ?? null;
}

async function assertNameFree(ctx: QueryCtx, ownerId: string, nameKey: string, except?: Id<"journals">) {
  const clash = await ctx.db
    .query("journals")
    .withIndex("by_ownerId_and_nameKey", (q) => q.eq("ownerId", ownerId).eq("nameKey", nameKey))
    .take(5);
  if (clash.some((j) => j._id !== except && j.status !== "deleting"))
    throw new ConvexError({ code: "conflict", message: "You already have a journal with that name." });
}

export async function createJournal(ctx: MutationCtx, ownerId: string, rawName: string): Promise<Id<"journals">> {
  const { name, nameKey } = cleanName(rawName);
  const [active, archived] = [await journalsOf(ctx, ownerId, "active"), await journalsOf(ctx, ownerId, "archived")];
  if (active.length + archived.length >= MAX_JOURNALS)
    throw new ConvexError({
      code: "limit_reached",
      message: `You can have up to ${MAX_JOURNALS} journals (archived ones count). Delete one to make room.`,
    });
  await assertNameFree(ctx, ownerId, nameKey);
  return await ctx.db.insert("journals", { ownerId, name, nameKey, status: "active", createdAt: Date.now() });
}

/** The default journal, created ("My journal") if the trader has none. */
export async function ensureDefaultJournal(ctx: MutationCtx, ownerId: string): Promise<{ journalId: Id<"journals">; created: boolean }> {
  const existing = await defaultJournal(ctx, ownerId);
  if (existing) return { journalId: existing._id, created: false };
  // Only archived journals left (shouldn't happen: the last active one can't be archived): reopen the oldest.
  const archived = (await journalsOf(ctx, ownerId, "archived"))[0];
  if (archived) {
    await ctx.db.patch("journals", archived._id, { status: "active", archivedAt: undefined });
    return { journalId: archived._id, created: false };
  }
  return { journalId: await createJournal(ctx, ownerId, DEFAULT_JOURNAL_NAME), created: true };
}

export async function renameJournal(ctx: MutationCtx, journal: Doc<"journals">, rawName: string) {
  const { name, nameKey } = cleanName(rawName);
  if (name === journal.name) return;
  await assertNameFree(ctx, journal.ownerId, nameKey, journal._id);
  await ctx.db.patch("journals", journal._id, { name, nameKey });
}

/** Archiving or deleting the trader's only active journal is refused: there must always be one to open. */
export async function assertNotLastActive(ctx: QueryCtx, journal: Doc<"journals">) {
  if (journal.status !== "active") return;
  const active = await journalsOf(ctx, journal.ownerId, "active");
  if (active.length <= 1)
    throw new ConvexError({ code: "last_journal", message: "This is your only open journal. Create or unarchive another one first." });
}

export type JournalView = {
  id: Id<"journals">;
  name: string;
  status: "active" | "archived";
  createdAt: number;
  archivedAt: number | null;
  /** The oldest active journal: the one to open when nothing is selected. */
  isDefault: boolean;
};

export function journalView(j: Doc<"journals">, defaultId: Id<"journals"> | null): JournalView {
  return {
    id: j._id,
    name: j.name,
    status: j.status === "archived" ? "archived" : "active",
    createdAt: j.createdAt,
    archivedAt: j.archivedAt ?? null,
    isDefault: j._id === defaultId,
  };
}

/** The journal id after checking the signed-in trader owns it (queries and mutations). */
export async function scope(ctx: QueryCtx, journalId: Id<"journals">): Promise<Id<"journals">> {
  return (await requireJournal(ctx, journalId))._id;
}

/** A journal id plus its trader, for actions (OpenUI Cloud is keyed by trader). */
export type JournalRef = { journalId: Id<"journals">; ownerId: string };
