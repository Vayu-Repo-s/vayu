// Proposals (backend.md §7.13): a change the agent wants to make to the journal, shown to the trader as an
// approval card. The trader approves it on the card or with a typed yes in chat; either way the change itself
// goes through the same operation as every other route (lib/habits for the trade limit).
//
// A proposal mirrors the state of what it proposes. For the trade limit the habit row stays the source of truth
// (status "proposed"), and every place that moves a proposed habit on calls settleHabitProposal, so the card and
// the habit can't disagree whichever route (card, chat, the old habit buttons, onboarding) made the change.

import { listMessages, saveMessage } from "@convex-dev/agent";
import { trackProposalDecision } from "./telemetry";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { notFound } from "./auth";
import { shortDate } from "./ist";

export type ProposalStatus = Doc<"proposals">["status"];
export type DecidedVia = NonNullable<Doc<"proposals">["decidedVia"]>;

export const AGENT_ACTOR = { type: "agent" as const, name: "vayu-journal" };

/** The card's title and one-line summary for a trade-limit proposal. */
export function tradeLimitText(limit: number, startDate: string, replacesLimit: number | undefined) {
  return replacesLimit !== undefined
    ? {
        title: `Change the daily trade limit to ${limit}`,
        summary: `Stops the ${replacesLimit}-trade limit and tracks ${limit} trades a day from ${shortDate(startDate)}. Days so far keep their result.`,
      }
    : {
        title: `Start a daily trade limit of ${limit}`,
        summary: `Tracks ${limit} trades a day from ${shortDate(startDate)}. A trade is each new position you open; adds, exits and partial fills don't count.`,
      };
}

/** Record the agent's trade-limit proposal for the habit it just proposed. */
export async function createTradeLimitProposal(
  ctx: MutationCtx,
  journalId: Id<"journals">,
  args: { habitId: Id<"habits">; limit: number; startDate: string; replacesLimit?: number; threadId?: string },
) {
  const id = await ctx.db.insert("proposals", {
    journalId,
    threadId: args.threadId,
    kind: "trade_limit",
    status: "pending",
    ...tradeLimitText(args.limit, args.startDate, args.replacesLimit),
    details: {
      kind: "trade_limit",
      habitId: args.habitId,
      limit: args.limit,
      startDate: args.startDate,
      replacesLimit: args.replacesLimit,
    },
    actor: AGENT_ACTOR,
    createdAt: Date.now(),
  });
  return (await ctx.db.get("proposals", id))!;
}

/**
 * The habit behind a pending proposal changed: settle the proposal to match. Safe to call for a habit without a
 * proposal (nothing happens) or one already settled (left alone).
 */
export async function settleHabitProposal(
  ctx: MutationCtx,
  habitId: Id<"habits">,
  status: Exclude<ProposalStatus, "pending">,
  via: DecidedVia | undefined,
  outcome: string,
) {
  const rows = await ctx.db
    .query("proposals")
    .withIndex("by_habitId", (q) => q.eq("details.habitId", habitId))
    .take(5);
  for (const p of rows) {
    if (p.status !== "pending") continue;
    await ctx.db.patch("proposals", p._id, {
      status,
      decidedAt: Date.now(),
      decidedVia: status === "superseded" ? undefined : via,
      outcome,
    });
    await trackProposalDecision(ctx, p._id);
  }
}

/**
 * Order of the trader's latest message in a session. A typed yes must come after the proposal (a later order
 * than the one saved with it), so the model can't approve in the turn it proposed.
 */
export async function latestUserOrder(ctx: QueryCtx, threadId: string) {
  const recent = await listMessages(ctx, components.agent, {
    threadId,
    paginationOpts: { numItems: 30, cursor: null },
    excludeToolMessages: true,
  });
  return Math.max(-1, ...recent.page.filter((m) => m.message?.role === "user").map((m) => m.order));
}

export async function requireProposal(ctx: QueryCtx, journalId: Id<"journals">, proposalId: Id<"proposals">) {
  const p = await ctx.db.get("proposals", proposalId);
  if (!p || p.journalId !== journalId) notFound("Proposal");
  return p;
}

export function proposalView(p: Doc<"proposals">) {
  return {
    id: p._id,
    kind: p.kind,
    status: p.status,
    title: p.title,
    summary: p.summary,
    details: p.details,
    threadId: p.threadId ?? null,
    actor: p.actor,
    createdAt: p.createdAt,
    decidedAt: p.decidedAt ?? null,
    decidedVia: p.decidedVia ?? null,
    outcome: p.outcome ?? null,
    editedFrom: p.editedFrom ?? null,
  };
}
export type ProposalView = ReturnType<typeof proposalView>;

/**
 * After a decision on the card, tell the agent in the proposal's session with a hidden `[Card]` system message, so
 * its next turn doesn't ask again. A typed yes needs none: the agent made that call itself.
 */
export async function noteCardDecision(ctx: MutationCtx, p: Doc<"proposals">) {
  if (!p.threadId || p.decidedVia !== "card") return;
  const edited = !p.editedFrom
    ? ""
    : "text" in p.editedFrom
      ? ` (reworded from the agent's "${p.editedFrom.text}")`
      : "rule" in p.editedFrom
        ? ` (the agent proposed "${p.editedFrom.rule.sentence}" from ${shortDate(p.editedFrom.rule.startDate)})`
        : ` (the agent proposed ${p.editedFrom.limit} from ${shortDate(p.editedFrom.startDate)})`;
  const d = p.details;
  const name = d.kind === "pattern" ? `the pattern "${d.text}"` : d.kind === "save" ? "the save card" : `"${p.title}"`;
  // A save card's edits live on its items: a reworded text or an item left out.
  const saveEdits =
    d.kind === "save"
      ? d.items.flatMap((item, i) => [
          ...(item.skipped ? [`left out item ${i + 1} (${item.title.toLowerCase()})`] : []),
          ...(item.originalText !== undefined ? [`reworded item ${i + 1} from "${item.originalText}" to "${item.text}"`] : []),
        ])
      : [];
  const wasEdited = !!p.editedFrom || saveEdits.length > 0;
  const editNote = saveEdits.length ? ` (${saveEdits.join("; ")})` : edited;
  const what = p.status === "approved" ? `${wasEdited ? "edited and approved" : "approved"} ${name}${editNote}` : `declined ${name}`;
  await saveMessage(ctx, components.agent, {
    threadId: p.threadId,
    userId: p.journalId,
    message: { role: "system", content: `[Card] The trader ${what} on the card. ${p.outcome ?? ""}`.trim() },
  });
}
