// Public proposals API: the approval cards (backend.md §7.13). The agent proposes, the trader approves or
// declines. Approving runs the same operation a typed yes would (lib/habits for the trade limit, lib/rules for a
// rule, lib/saves for a save card), so the result
// is identical whichever way the trader answers. Approving or declining doesn't call the model, so it isn't
// billing-gated.

import { v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { trackProposalDecision } from "./lib/telemetry";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { badRequest } from "./lib/auth";
import { activateTradeLimit, cancelTradeLimitProposal, proposeTradeLimit } from "./lib/habits";
import { activateRule, cancelRuleProposal, editProposedRule, requireRule, ruleSentence, ruleTitle } from "./lib/rules";
import { requireJournal, scope } from "./lib/journals";
import { approvePattern, declinePattern } from "./lib/memory";
import { approveSave, declineSave } from "./lib/saves";
import { noteCardDecision, proposalView, requireProposal, tradeLimitText } from "./lib/proposals";
import { requireSession } from "./lib/sessions";

const LIST_LIMIT = 50;

/**
 * Proposals, newest first (at most 50). Default: pending ones in the whole journal. With threadId, that
 * session's proposals of any status (so a card in the conversation can show "Approved" after the fact).
 */
export const list = query({
  args: { journalId: v.id("journals"), threadId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const journalId = await scope(ctx, args.journalId);
    if (args.threadId) {
      await requireSession(ctx, journalId, args.threadId);
      const rows = await ctx.db
        .query("proposals")
        .withIndex("by_journalId_and_threadId_and_createdAt", (q) => q.eq("journalId", journalId).eq("threadId", args.threadId))
        .order("desc")
        .take(LIST_LIMIT);
      return rows.map(proposalView);
    }
    const rows = await ctx.db
      .query("proposals")
      .withIndex("by_journalId_and_status_and_createdAt", (q) => q.eq("journalId", journalId).eq("status", "pending"))
      .order("desc")
      .take(LIST_LIMIT);
    return rows.map(proposalView);
  },
});

export const get = query({
  args: { journalId: v.id("journals"), proposalId: v.id("proposals") },
  handler: async (ctx, args) => proposalView(await requireProposal(ctx, await scope(ctx, args.journalId), args.proposalId)),
});

/** What `approve` may change on the card before approving (see its doc). */
export const vProposalEdits = v.optional(
  v.object({
    /** Trade limit: trades a day. Rule cards (§7.19): the rule's number (trades a day, units or minutes). */
    limit: v.optional(v.number()),
    startDate: v.optional(v.string()),
    /** Rule cards: the title, a size in lots (× the rule's lot size), the IST times ("HH:MM"; "" removes one). */
    title: v.optional(v.string()),
    lots: v.optional(v.number()),
    after: v.optional(v.string()),
    before: v.optional(v.string()),
    /** Pattern cards: the pattern in the trader's own words (1–200 characters). */
    text: v.optional(v.string()),
    /** Save cards (§7.18): by 0-based item index, leave an item out or reword its text (note, reason or answer). */
    items: v.optional(v.array(v.object({ index: v.number(), skip: v.optional(v.boolean()), text: v.optional(v.string()) }))),
  }),
);

/**
 * Approve on the card. `edits` changes the proposal before approving it (trade limit: another number or start
 * date, with the same rules as proposing one). The card stays the same proposal: it is approved with the edited
 * values and `editedFrom` keeps what the agent first proposed. A proposal that is no longer pending returns
 * `already_decided` with its current state, so a double click is safe.
 */
export const approve = mutation({
  args: { journalId: v.id("journals"), proposalId: v.id("proposals"), edits: vProposalEdits },
  handler: async (ctx, args) => approveProposal(ctx, await requireJournal(ctx, args.journalId), args.proposalId, args.edits),
});

/** Approve a card of a journal already checked to be the caller's: the public `approve`, and the evals' card clicks. */
export async function approveProposal(
  ctx: MutationCtx,
  journal: Doc<"journals">,
  proposalId: Id<"proposals">,
  editArgs: Infer<typeof vProposalEdits>,
) {
  const args = { proposalId, edits: editArgs };
  const journalId = journal._id;
  const p = await requireProposal(ctx, journalId, args.proposalId);
  if (p.status !== "pending") return { status: "already_decided" as const, proposal: proposalView(p), habit: null, patternId: null, rule: null };

  const d = p.details;
  if (d.kind === "save") {
    await approveSave(ctx, p, args.edits?.items, "card");
    const after = (await ctx.db.get("proposals", p._id))!;
    await noteCardDecision(ctx, after);
    return { status: "approved" as const, proposal: proposalView(after), habit: null, patternId: null, rule: null };
  }
  if (d.kind === "pattern") {
    const r = await approvePattern(ctx, journal, p, args.edits?.text, "card");
    const after = (await ctx.db.get("proposals", p._id))!;
    await noteCardDecision(ctx, after);
    return {
      status: r.status === "saved" ? ("approved" as const) : ("already_decided" as const),
      proposal: proposalView(after),
      habit: null,
      patternId: r.patternId,
      rule: null,
    };
  }
  if (d.kind === "rule") {
    const e = args.edits ?? {};
    const edited = e.title !== undefined || e.limit !== undefined || e.lots !== undefined || e.after !== undefined || e.before !== undefined || e.startDate !== undefined;
    const h = await requireRule(ctx, journalId, d.habitId);
    if (edited && h.status === "proposed") {
      const before = { title: ruleTitle(h), sentence: ruleSentence(h), startDate: h.startDate };
      const r = await editProposedRule(ctx, h, e);
      if (r.rule.sentence !== before.sentence || r.habit.startDate !== before.startDate || r.rule.title !== before.title)
        await ctx.db.patch("proposals", p._id, {
          title: r.title,
          summary: r.summary,
          details: { ...d, rule: r.rule, startDate: r.habit.startDate },
          editedFrom: p.editedFrom ?? { rule: before },
        });
    }
    const r = await activateRule(ctx, journalId, d.habitId, "card");
    const after = (await ctx.db.get("proposals", p._id))!;
    await noteCardDecision(ctx, after);
    return {
      status: after.status === "approved" ? ("approved" as const) : ("already_decided" as const),
      proposal: proposalView(after),
      habit: null,
      patternId: null,
      rule: r.rule,
    };
  }

  let habitId = d.habitId;
  const limit = args.edits?.limit ?? d.limit;
  const startDate = args.edits?.startDate ?? d.startDate;
  if (limit !== d.limit || startDate !== d.startDate) {
    const r = await proposeTradeLimit(ctx, journalId, "manual", { limit, startDate });
    if (r.status !== "proposed") badRequest(r.message);
    // proposeTradeLimit settled this card as superseded along with its old habit; reopen it on the new habit.
    const replacesLimit = r.replaces?.limit;
    await ctx.db.patch("proposals", p._id, {
      status: "pending",
      decidedAt: undefined,
      decidedVia: undefined,
      outcome: undefined,
      ...tradeLimitText(r.habit.limit, r.habit.startDate, replacesLimit),
      details: { kind: "trade_limit", habitId: r.habit.id, limit: r.habit.limit, startDate: r.habit.startDate, replacesLimit },
      editedFrom: { limit: d.limit, startDate: d.startDate },
    });
    habitId = r.habit.id;
  }
  const r = await activateTradeLimit(ctx, journalId, habitId, "card");
  // Another limit became active meanwhile (e.g. set in onboarding): this card has nothing left to do.
  if ((await ctx.db.get("proposals", p._id))!.status === "pending")
    await ctx.db.patch("proposals", p._id, {
      status: "superseded",
      decidedAt: Date.now(),
      outcome: `A ${r.habit.limit}-trade limit is already active.`,
    });
  const after = (await ctx.db.get("proposals", p._id))!;
  await noteCardDecision(ctx, after);
  return {
    status: after.status === "approved" ? ("approved" as const) : ("already_decided" as const),
    proposal: proposalView(after),
    habit: r.habit,
    patternId: null,
    rule: null,
  };
}

/** Decline on the card. Nothing changes in the journal. Safe to retry. */
export const decline = mutation({
  args: { journalId: v.id("journals"), proposalId: v.id("proposals") },
  handler: async (ctx, args) => declineProposal(ctx, await scope(ctx, args.journalId), args.proposalId),
});

/** Decline a card of a journal already checked to be the caller's: the public `decline`, and the evals. */
export async function declineProposal(ctx: MutationCtx, journalId: Id<"journals">, proposalId: Id<"proposals">) {
  const p = await requireProposal(ctx, journalId, proposalId);
  if (p.status !== "pending") return { status: "already_decided" as const, proposal: proposalView(p) };
  if (p.details.kind === "pattern") await declinePattern(ctx, p, "card");
  else if (p.details.kind === "save") await declineSave(ctx, p, "card");
  else if (p.details.kind === "rule") await cancelRuleProposal(ctx, journalId, p.details.habitId, "card");
  else await cancelTradeLimitProposal(ctx, journalId, { habitId: p.details.habitId }, "card");
  const after = (await ctx.db.get("proposals", p._id))!;
  // A habit already moved on elsewhere leaves nothing to cancel; close the card anyway.
  if (after.status === "pending") {
    await ctx.db.patch("proposals", p._id, { status: "declined", decidedAt: Date.now(), decidedVia: "card", outcome: "Declined. Nothing changed." });
    await trackProposalDecision(ctx, p._id);
  }
  const decided = (await ctx.db.get("proposals", p._id))!;
  await noteCardDecision(ctx, decided);
  return { status: "declined" as const, proposal: proposalView(decided) };
}

