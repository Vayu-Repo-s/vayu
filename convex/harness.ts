// Harness shell reads (backend.md §7.14): the "@" mention picker and the evidence behind a quiet tool row.
// Tool-row labels themselves are worded by the pure lib/toolRows.ts, which the frontend imports.

import { v } from "convex/values";
import { query } from "./_generated/server";
import { scope } from "./lib/journals";
import { executionView, noteView } from "./lib/executions";
import { searchMentions as search, vMentionKind } from "./lib/mentions";

const MAX_EVIDENCE_IDS = 50;

/** Options for the composer's "@" picker. `text` is what follows "@"; `kind` limits it to one kind. */
export const searchMentions = query({
  args: { journalId: v.id("journals"), text: v.string(), kind: v.optional(vMentionKind) },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    return await search(ctx, journalId, args.text, args.kind);
  },
});

/**
 * The trades and notes a tool row points at (its `evidence` ids), for the expanded row. Ids from another
 * journal, or deleted since, come back as null in their place, so the row can say "no longer in the journal".
 */
export const evidence = query({
  args: {
    journalId: v.id("journals"),
    executionIds: v.array(v.id("executions")),
    noteIds: v.array(v.id("notes")),
  },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    const executionIds = args.executionIds.slice(0, MAX_EVIDENCE_IDS);
    const noteIds = args.noteIds.slice(0, MAX_EVIDENCE_IDS);
    const executions = await Promise.all(
      executionIds.map(async (id) => {
        const e = await ctx.db.get("executions", id);
        return e && e.journalId === journalId ? executionView(e) : null;
      }),
    );
    const notes = await Promise.all(
      noteIds.map(async (id) => {
        const n = await ctx.db.get("notes", id);
        return n && n.journalId === journalId && !n.deleted ? noteView(n) : null;
      }),
    );
    return { executions, notes };
  },
});
