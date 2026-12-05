"use client";

import { useCallback, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useJournalId } from "@/components/JournalContext";
import { plainError } from "@/components/harness/useSessions";

/** `api.rules.list` (backend.md §7.19): `{ active, proposed, count, maxActive }`. */
export type RulesList = FunctionReturnType<typeof api.rules.list>;
/**
 * One rule, any kind, the daily trade limit included. `title` is the trader's
 * short title; `sentence` is the rule as checked; `words` the trader's own words
 * (null for the trade limit); `checkNote` how it's checked, in plain words.
 */
export type RuleView = RulesList["active"][number];
/** `api.rules.week` / `api.rules.days`: `{ fromDate, toDate, rules: RuleResult[] }`. */
export type RulePeriod = FunctionReturnType<typeof api.rules.week>;
/**
 * One rule's results for a period. Show `summary.label` ("Kept on 2 of 3 days
 * it applied…"), or `tradeLimitLabel` when present (trade limit only).
 */
export type RuleResult = RulePeriod["rules"][number];
/** One tracked IST day of a rule: kept / broken / in progress / can't check / no trades. */
export type RuleDay = RuleResult["days"][number];
/** A trade that broke the rule that day, with `why` in plain words. */
export type RuleBreak = RuleDay["broken"][number];
/** `api.rules.stop`'s result. */
export type StopRuleResult = FunctionReturnType<typeof api.rules.stop>;

/** Most days `useRuleDays` asks for at once (the backend refuses more). */
export const MAX_RULE_DAYS = 62;

/** "N of 5" for the rules list header; null while loading. */
export function ruleSlots(list: RulesList | undefined): string | null {
  return list ? `${list.count} of ${list.maxActive}` : null;
}

/** The line to show for a rule's period result (`tradeLimitLabel` wins for the trade limit). */
export function ruleResultLabel(result: RuleResult): string {
  return result.tradeLimitLabel ?? result.summary.label;
}

/** The proposed rule a pending rule card refers to (for its `checkNote`); undefined while loading or gone. */
export function proposedRule(
  list: RulesList | undefined,
  habitId: Id<"habits">,
): RuleView | undefined {
  return list?.proposed.find((r) => r.id === habitId);
}

export interface RulesState {
  /** `undefined` while loading. Reactive: approving a rule card adds it to `active`. */
  rules: RulesList | undefined;
  /**
   * Stop a rule (any kind, the trade limit included). Days up to `endDate`
   * (default and at most today) keep their result; a proposed rule is declined
   * instead. Confirm with the trader first. Resolves the result once done
   * (`stopped`, `not_tracking` if already stopped, `proposal_cancelled`), or
   * null when refused (see `error`) or another stop is in flight.
   */
  stop(ruleId: Id<"habits">, endDate?: string): Promise<StopRuleResult | null>;
  /** The rule being stopped, if any (one at a time). */
  busy: Id<"habits"> | null;
  /** Plain-words message from the last failed stop, and which rule it was for. */
  error: { ruleId: Id<"habits">; message: string } | null;
  clearError(): void;
}

/** The open journal's rules ("N of 5"), with Stop. */
export function useRules(): RulesState {
  const journalId = useJournalId();
  const rules = useQuery(api.rules.list, { journalId });
  const stopMutation = useMutation(api.rules.stop);
  const [busy, setBusy] = useState<Id<"habits"> | null>(null);
  const [error, setError] = useState<RulesState["error"]>(null);
  const inFlight = useRef(false);

  const stop = useCallback(
    async (ruleId: Id<"habits">, endDate?: string) => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setError(null);
      setBusy(ruleId);
      try {
        return await stopMutation(
          endDate ? { journalId, ruleId, endDate } : { journalId, ruleId },
        );
      } catch (err) {
        setError({ ruleId, message: plainError(err) });
        return null;
      } finally {
        inFlight.current = false;
        setBusy(null);
      }
    },
    [journalId, stopMutation],
  );

  return { rules, stop, busy, error, clearError: () => setError(null) };
}

/**
 * Every rule that tracked a day of the Monday–Sunday week containing `date`
 * (YYYY-MM-DD, IST): the trade limit first, then custom rules, active or
 * stopped. `undefined` while loading; pass null to skip.
 */
export function useRuleWeek(date: string | null): RulePeriod | undefined {
  const journalId = useJournalId();
  return useQuery(api.rules.week, date ? { journalId, date } : "skip");
}

/**
 * The same for any range of at most `MAX_RULE_DAYS` days (per-day results:
 * broken trades with `why`, `unknownReasons` for "Can't check"). `undefined`
 * while loading; pass null to skip. A longer range is refused by the backend.
 */
export function useRuleDays(
  range: { fromDate: string; toDate: string } | null,
): RulePeriod | undefined {
  const journalId = useJournalId();
  return useQuery(
    api.rules.days,
    range ? { journalId, fromDate: range.fromDate, toDate: range.toDate } : "skip",
  );
}
