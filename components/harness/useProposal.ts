"use client";

import { useCallback, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useJournalId } from "@/components/JournalContext";
import { plainError } from "@/components/harness/useSessions";

/** One approval card as `api.proposals.get` returns it (backend.md §7.13). */
export type Proposal = FunctionReturnType<typeof api.proposals.get>;
/** `details` of a trade-limit card: `{ kind: "trade_limit", habitId, limit, startDate, replacesLimit? }`. */
export type TradeLimitDetails = Extract<Proposal["details"], { kind: "trade_limit" }>;
/** `details` of a pattern card: `{ kind: "pattern", text, key?, executionIds, patternId? }` (backend.md §7.17). */
export type PatternDetails = Extract<Proposal["details"], { kind: "pattern" }>;
/** `details` of a save card ("Ask before saving", backend.md §7.18): `{ kind: "save", items, proposalUserOrder }`. */
export type SaveDetails = Extract<Proposal["details"], { kind: "save" }>;
/**
 * One staged write on a save card. Show `title` and `lines` (ready text, no ids);
 * never render `action.args`. `text` is the rewordable part (note, stay-out
 * reason, answer); `originalText` is set once reworded; `saved`/`skipped` after
 * approval. `executionIds` are existing trades it touches (none for a new trade).
 */
export type SaveItem = SaveDetails["items"][number];
/**
 * `details` of a rule card (backend.md §7.19): `{ kind: "rule", habitId, rule, startDate, replaces? }`.
 * `rule` = `{ ruleKind, title, sentence, words?, instrument?, limit?, lotSize?, expiryDayOnly?, time? }`.
 * Title "New rule: <title>", or `Change the rule "<old title>"` when `replaces` is set.
 * `checkNote` is on the matching `useRules().rules.proposed` entry (`id === habitId`).
 */
export type RuleDetails = Extract<Proposal["details"], { kind: "rule" }>;

/** Per-item edit on a save card, by 0-based index into `items`. */
export interface SaveItemEdit {
  index: number;
  /** Leave the item out. Leaving every item out is refused: decline instead. */
  skip?: true;
  /** Reworded text, 1–2,000 characters; only on items that have `text`. */
  text?: string;
}

/** Agent tools whose output carries a `proposalId` for a card in the conversation. */
export const PROPOSAL_TOOLS: ReadonlySet<string> = new Set([
  "set_trade_limit",
  "propose_pattern",
  "propose_rule",
]);

export interface ProposalEdits {
  /**
   * Trade-limit cards: whole number, 1–20. Rule cards: the rule's number
   * (trades a day 1–20, units, or minutes 1–240; none for a time cutoff).
   */
  limit?: number;
  /** Trade-limit and rule cards: YYYY-MM-DD (IST). */
  startDate?: string;
  /** Rule cards: the short title. */
  title?: string;
  /** Rule cards with a confirmed `lotSize`: the size in lots (sets `limit` = lots × lotSize). */
  lots?: number;
  /** Rule cards (time cutoff): IST "HH:MM"; `""` removes that side. */
  after?: string;
  before?: string;
  /** Pattern cards: the trader's wording, 1–200 characters. */
  text?: string;
  /** Save cards: items reworded or left out (unchanged items are omitted). */
  items?: SaveItemEdit[];
}

export interface ProposalState {
  /** `undefined` while loading. Not found throws to the nearest error boundary. */
  proposal: Proposal | undefined;
  /**
   * Approve, with `edits` when the trader changed the number or start date
   * (trade limit), the title, number, lots, times or start date (rule), the
   * wording (pattern), or reworded / left out items (save). A bad rule edit, or
   * 5 rules already active, is refused and the card stays pending.
   * A save card approves all-or-nothing: if one kept item can't be saved now,
   * nothing is saved, `error` explains which, and the card stays pending.
   * Resolves true once the card is decided (approved now, or already decided
   * elsewhere), false when the backend refused (see `error`) or another
   * decision from this card is still in flight (the call is dropped).
   */
  approve(edits?: ProposalEdits): Promise<boolean>;
  /** "Not now". Same resolution as `approve`. */
  decline(): Promise<boolean>;
  /** The action in flight, if any. */
  busy: "approve" | "decline" | null;
  /** Plain-words message from the last failed action; the card stays pending. */
  error: string | null;
  clearError(): void;
}

/** Reactive state and actions for one approval card. */
export function useProposal(proposalId: Id<"proposals">): ProposalState {
  const journalId = useJournalId();
  const proposal = useQuery(api.proposals.get, { journalId, proposalId });
  const approveMutation = useMutation(api.proposals.approve);
  const declineMutation = useMutation(api.proposals.decline);
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // `busy` is state, so clicks in the same tick all see null. The ref drops
  // repeats synchronously, so only one decision request is ever in flight.
  const inFlight = useRef(false);

  const run = useCallback(
    async (which: "approve" | "decline", action: () => Promise<unknown>) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setError(null);
      setBusy(which);
      try {
        await action();
        return true;
      } catch (err) {
        setError(plainError(err));
        return false;
      } finally {
        inFlight.current = false;
        setBusy(null);
      }
    },
    [],
  );

  return {
    proposal,
    approve: (edits) =>
      run("approve", () =>
        approveMutation(
          edits &&
            (edits.limit !== undefined ||
              edits.startDate !== undefined ||
              edits.title !== undefined ||
              edits.lots !== undefined ||
              edits.after !== undefined ||
              edits.before !== undefined ||
              edits.text !== undefined ||
              (edits.items !== undefined && edits.items.length > 0))
            ? { journalId, proposalId, edits }
            : { journalId, proposalId },
        ),
      ),
    decline: () =>
      run("decline", () => declineMutation({ journalId, proposalId })),
    busy,
    error,
    clearError: () => setError(null),
  };
}

/**
 * The `proposalId` in a finished tool part's output, if any. For the card to
 * render at a part, use `cardProposalIdOf`.
 */
export function proposalIdOf(part: {
  state?: string;
  output?: unknown;
}): Id<"proposals"> | null {
  if (part.state !== "output-available") return null;
  const out = part.output;
  if (!out || typeof out !== "object" || Array.isArray(out)) return null;
  const id = (out as { proposalId?: unknown }).proposalId;
  return typeof id === "string" && id ? (id as Id<"proposals">) : null;
}

/**
 * The approval card to render at this tool part, if any:
 * - `set_trade_limit` / `propose_pattern` / `propose_rule` parts that created a card;
 * - the **first** staged write of a save card (`status: "pending_approval"`,
 *   `itemNumber: 1`). Later items of the same card render nothing here (their
 *   tool rows are hidden by `toolRow`), so each save card shows once.
 */
export function cardProposalIdOf(
  toolName: string,
  part: { state?: string; output?: unknown },
): Id<"proposals"> | null {
  const id = proposalIdOf(part);
  if (!id) return null;
  if (PROPOSAL_TOOLS.has(toolName)) return id;
  const out = part.output as { status?: unknown; itemNumber?: unknown };
  return out.status === "pending_approval" && out.itemNumber === 1 ? id : null;
}

/**
 * The trades a pending pattern card cites (`PatternDetails.executionIds`),
 * resolved reactively; `null` where a trade was deleted since. `undefined`
 * while loading. Saved patterns come resolved from `api.memory.list` instead.
 */
export function useCitedTrades(
  executionIds: readonly Id<"executions">[],
): FunctionReturnType<typeof api.harness.evidence>["executions"] | undefined {
  const journalId = useJournalId();
  const loaded = useQuery(
    api.harness.evidence,
    executionIds.length > 0
      ? { journalId, executionIds: executionIds.slice(0, 20), noteIds: [] }
      : "skip",
  );
  return executionIds.length === 0 ? [] : loaded?.executions;
}
