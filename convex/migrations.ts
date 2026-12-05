// One-off data migrations, run by an admin with `npx convex run migrations:<name>`.

import { internalMutation } from "./_generated/server";
import { legacyFields } from "./lib/sessions";
import type { Id } from "./_generated/dataModel";

const TABLES = [
  "executions",
  "executionCorrections",
  "notes",
  "imports",
  "questions",
  "reflections",
  "habits",
  "dashboards",
  "chatThreads",
] as const;

/**
 * Multi-journal migration, step 1 (2026-11-26): give every trader a first journal ("My journal") and point
 * each of their rows at it. Safe to rerun: rows that already have a journalId are left alone.
 */
export const assignDefaultJournals = internalMutation({
  args: {},
  handler: async (ctx) => {
    const journals = new Map<string, Id<"journals">>();
    const counts: Record<string, number> = {};
    for (const table of TABLES) {
      counts[table] = 0;
      for await (const row of ctx.db.query(table)) {
        const r = row as { _id: Id<typeof table>; ownerId?: string; journalId?: Id<"journals"> };
        if (r.journalId || !r.ownerId) continue;
        let journalId = journals.get(r.ownerId);
        if (!journalId) {
          const existing = await ctx.db
            .query("journals")
            .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", r.ownerId!).eq("status", "active"))
            .first();
          journalId =
            existing?._id ??
            (await ctx.db.insert("journals", {
              ownerId: r.ownerId,
              name: "My journal",
              nameKey: "my journal",
              status: "active",
              createdAt: Date.now(),
            }));
          journals.set(r.ownerId, journalId);
        }
        await ctx.db.patch(table, r._id as never, { journalId } as never);
        counts[table]++;
      }
    }
    return { journals: journals.size, patched: counts };
  },
});

/**
 * Multi-journal migration, step 2: drop the legacy ownerId from journal data (it now lives on the journal).
 * Run after assignDefaultJournals; refuses rows that still have no journal.
 */
export const clearLegacyOwners = internalMutation({
  args: {},
  handler: async (ctx) => {
    const counts: Record<string, number> = {};
    for (const table of TABLES) {
      counts[table] = 0;
      for await (const row of ctx.db.query(table)) {
        const r = row as { _id: Id<typeof table>; ownerId?: string; journalId?: Id<"journals"> };
        if (r.ownerId === undefined) continue;
        if (!r.journalId) throw new Error(`${table} ${r._id} has no journalId; run assignDefaultJournals first.`);
        await ctx.db.patch(table, r._id as never, { ownerId: undefined } as never);
        counts[table]++;
      }
    }
    return counts;
  },
});

/**
 * Sessions migration (2026-11-30, backend.md §7.12): the one thread each journal had becomes its general session.
 * Safe to rerun: rows that already have a kind are left alone. Run on prod before clients rely on api.sessions.
 */
export const backfillSessions = internalMutation({
  args: {},
  handler: async (ctx) => {
    let patched = 0;
    for await (const row of ctx.db.query("chatThreads")) {
      if (row.kind) continue;
      await ctx.db.patch("chatThreads", row._id, legacyFields(row));
      patched++;
    }
    return { patched };
  },
});
