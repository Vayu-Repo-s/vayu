// Getting-started checklist (decided with the user 2026-12-05, backend.md §7.9): four steps per journal that tick
// themselves off from what the trader actually did. It pops up once (after onboarding, frontend), stays reachable
// until every step is done or the trader dismisses it; the dismissal is saved per journal, so it holds on every device.

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { plansEnabled } from "./access";

export const CHECKLIST_STEPS = ["trades", "chat", "rule", "review"] as const;
export type ChecklistStep = (typeof CHECKLIST_STEPS)[number];

/** Steps that use Vayu AI: with a plan provider they need the trial or Pro (`payment_required` otherwise). */
const AI_STEPS: ReadonlySet<ChecklistStep> = new Set(["chat", "review"]);

export type ChecklistView = {
  steps: { id: ChecklistStep; done: boolean; needsPro: boolean }[];
  doneCount: number;
  allDone: boolean;
  dismissed: boolean;
  /** Show the "Getting started" entry: not all done and not dismissed. */
  visible: boolean;
  /** Open the pop-up by itself now (once per journal); the client then calls `checklistShown`. */
  autoOpen: boolean;
};

export async function checklistOf(ctx: QueryCtx, journal: Doc<"journals">): Promise<ChecklistView> {
  const journalId = journal._id;
  const trade = await ctx.db
    .query("executions")
    .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", journalId).eq("status", "active"))
    .first();
  const rule = await ctx.db
    .query("habits")
    .withIndex("by_journalId_and_status", (q) => q.eq("journalId", journalId).eq("status", "active"))
    .first();
  const review = await ctx.db
    .query("reflections")
    .withIndex("by_journalId_and_kind_and_fromDate", (q) => q.eq("journalId", journalId))
    .first();
  const done: Record<ChecklistStep, boolean> = {
    trades: trade !== null,
    // A saved review also means the trader has chatted (journals from before firstChatAt existed).
    chat: journal.firstChatAt !== undefined || review !== null,
    rule: rule !== null,
    review: review !== null,
  };
  const steps = CHECKLIST_STEPS.map((id) => ({ id, done: done[id], needsPro: plansEnabled() && AI_STEPS.has(id) }));
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  const dismissed = journal.checklistDismissedAt !== undefined;
  const visible = !allDone && !dismissed;
  return { steps, doneCount, allDone, dismissed, visible, autoOpen: visible && journal.checklistShownAt === undefined };
}
