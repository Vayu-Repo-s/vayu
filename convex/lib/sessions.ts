// Sessions (backend.md §7.12): a journal has several agent threads, shown in the harness sidebar.
// - general: the long-lived "Journal" thread (the only one before sessions; old clients and the MCP bridge use it).
// - today: one per IST date, for logging that day.
// - week_review: one per week (Monday to Sunday), for the weekly review.
// - topic: any number of free sessions the trader starts.
// today and week_review are idempotent by `key`, so opening them twice returns the same session.
// Every session's agent thread has userId = journalId, so the agent's tools stay scoped to the journal.

import { createThread, saveMessage } from "@convex-dev/agent";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { badRequest, notFound } from "./auth";
import { istWeekday, shortDate } from "./ist";
import { weekOf } from "./review";

export type SessionKind = NonNullable<Doc<"chatThreads">["kind"]>;
export const GENERAL_KEY = "general";
export const MAX_TITLE = 80;
export const LIST_LIMIT = 100;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayTitle = (date: string) => `${WEEKDAYS[istWeekday(date)]} ${shortDate(date)}`;

/** The journal's general session; rows from before sessions (no kind) count as it. */
export async function generalSession(ctx: QueryCtx, journalId: Id<"journals">): Promise<Doc<"chatThreads"> | null> {
  const keyed = await ctx.db
    .query("chatThreads")
    .withIndex("by_journalId_and_key", (q) => q.eq("journalId", journalId).eq("key", GENERAL_KEY))
    .unique();
  if (keyed) return keyed;
  // Only legacy rows have no key (topics get "topic:<threadId>").
  return await ctx.db
    .query("chatThreads")
    .withIndex("by_journalId_and_key", (q) => q.eq("journalId", journalId).eq("key", undefined))
    .first();
}

/** Fill in the session fields on a row from before sessions. */
async function upgradeLegacy(ctx: MutationCtx, row: Doc<"chatThreads">) {
  if (row.kind) return row;
  await ctx.db.patch("chatThreads", row._id, legacyFields(row));
  return (await ctx.db.get("chatThreads", row._id))!;
}

export function legacyFields(row: Doc<"chatThreads">) {
  return {
    kind: "general" as const,
    key: GENERAL_KEY,
    title: "Journal",
    createdBy: "trader" as const,
    createdAt: row._creationTime,
    lastActivityAt: row.lastActivityAt ?? row._creationTime,
    archived: false,
  };
}

async function insertSession(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  fields: { kind: SessionKind; key?: string; title: string; date?: string; createdBy: "trader" | "automation"; intro?: string },
) {
  const threadId = await createThread(ctx, components.agent, { userId: journalId, title: fields.title });
  const now = Date.now();
  const id = await ctx.db.insert("chatThreads", {
    journalId,
    threadId,
    kind: fields.kind,
    key: fields.key ?? `topic:${threadId}`,
    title: fields.title,
    date: fields.date,
    createdBy: fields.createdBy,
    createdAt: now,
    lastActivityAt: now,
    // A session an automation opened waits for the trader, so it starts unread.
    lastReplyAt: fields.createdBy === "automation" ? now : undefined,
    archived: false,
  });
  if (fields.intro) {
    // What this session is for, as the first message of its history: the system prompt stays the same for every
    // session (prompt caching), and UIs hide role "system" messages.
    await saveMessage(ctx, components.agent, { threadId, userId: journalId, message: { role: "system", content: fields.intro } });
  }
  return (await ctx.db.get("chatThreads", id))!;
}

export async function ensureGeneral(ctx: MutationCtx, journalId: Id<"journals">) {
  const existing = await generalSession(ctx, journalId);
  if (existing) return await upgradeLegacy(ctx, existing);
  return await insertSession(ctx, journalId, { kind: "general", key: GENERAL_KEY, title: "Journal", createdBy: "trader" });
}

async function byKey(ctx: QueryCtx, journalId: Id<"journals">, key: string) {
  return await ctx.db
    .query("chatThreads")
    .withIndex("by_journalId_and_key", (q) => q.eq("journalId", journalId).eq("key", key))
    .unique();
}

async function reopen(ctx: MutationCtx, row: Doc<"chatThreads">) {
  if (row.archived) await ctx.db.patch("chatThreads", row._id, { archived: false });
  return { session: (await ctx.db.get("chatThreads", row._id))!, created: false };
}

/** The session for one IST date (created on first open). */
export async function ensureDay(ctx: MutationCtx, journalId: Id<"journals">, date: string, createdBy: "trader" | "automation" = "trader") {
  const key = `today:${date}`;
  const existing = await byKey(ctx, journalId, key);
  if (existing) return await reopen(ctx, existing);
  const title = dayTitle(date);
  const session = await insertSession(ctx, journalId, {
    kind: "today",
    key,
    title,
    date,
    createdBy,
    intro: `[Session] This session is the trader's log for ${title} (${date}, IST). Unless they say another date, trades, notes and stay-out decisions here are for that date.`,
  });
  return { session, created: true };
}

/** The weekly review session for the week (Monday to Sunday, IST) containing `date`. */
export async function ensureWeekReview(ctx: MutationCtx, journalId: Id<"journals">, date: string, createdBy: "trader" | "automation" = "trader") {
  const { fromDate, toDate } = weekOf(date);
  const key = `week:${fromDate}`;
  const existing = await byKey(ctx, journalId, key);
  if (existing) return await reopen(ctx, existing);
  const session = await insertSession(ctx, journalId, {
    kind: "week_review",
    key,
    title: `Week of ${shortDate(fromDate)}`,
    date: fromDate,
    createdBy,
    intro:
      `[Session] This is the trader's weekly review session for ${fromDate} to ${toDate} (IST). Call week_review with ${fromDate} and ` +
      `work through it in order (the first reply covers 1 to 3 and asks the first question): (1) the rule result first; (2) what worked and what didn't, from the fills; ` +
      `(3) what repeats from earlier weeks; (4) two or three short "why" questions, one at a time, saving each answer in the trader's ` +
      `own words with save_why_answer, then the review with save_review; (5) one action for next week: a trade limit on a card, or a ` +
      `focus saved with set_week_focus once the trader agrees.`,
  });
  return { session, created: true };
}

export async function createTopic(ctx: MutationCtx, journalId: Id<"journals">, title: string | undefined) {
  return await insertSession(ctx, journalId, { kind: "topic", title: cleanTitle(title ?? "New session"), createdBy: "trader" });
}

export function cleanTitle(title: string) {
  const t = title.replace(/\s+/g, " ").trim();
  if (!t) badRequest("The title is empty.");
  if (t.length > MAX_TITLE) badRequest(`The title can be at most ${MAX_TITLE} characters.`);
  return t;
}

/** A session of this journal by its agent thread id; another journal's (or an unknown) thread is not_found. */
export async function requireSession(ctx: QueryCtx, journalId: Id<"journals">, threadId: string) {
  const row = await ctx.db
    .query("chatThreads")
    .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
    .unique();
  if (!row || row.journalId !== journalId) notFound("Session");
  return row;
}

export async function listSessions(ctx: QueryCtx, journalId: Id<"journals">, archived: boolean) {
  const rows = await ctx.db
    .query("chatThreads")
    .withIndex("by_journalId_and_archived_and_lastActivityAt", (q) => q.eq("journalId", journalId).eq("archived", archived))
    .order("desc")
    .take(LIST_LIMIT);
  if (!archived) {
    // A general session from before sessions isn't in the index range until migrated.
    const general = await generalSession(ctx, journalId);
    if (general && !general.kind) {
      const at = general.lastActivityAt ?? general._creationTime;
      const i = rows.findIndex((r) => (r.lastActivityAt ?? 0) < at);
      rows.splice(i === -1 ? rows.length : i, 0, general);
    }
  }
  return rows;
}

export function sessionView(row: Doc<"chatThreads">) {
  const f = row.kind ? row : { ...row, ...legacyFields(row) };
  return {
    threadId: row.threadId,
    kind: f.kind!,
    title: f.title ?? "Journal",
    date: row.date ?? null,
    createdBy: f.createdBy ?? "trader",
    createdAt: f.createdAt ?? row._creationTime,
    lastActivityAt: f.lastActivityAt ?? row._creationTime,
    unread: (row.lastReplyAt ?? 0) > (row.lastReadAt ?? 0),
    archived: f.archived === true,
    replyRunning: row.replyRunning === true,
  };
}
export type SessionView = ReturnType<typeof sessionView>;
