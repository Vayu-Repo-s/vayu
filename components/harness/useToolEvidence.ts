"use client";

import { useMemo } from "react";
import { useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { ToolRow } from "@/convex/lib/toolRows";
import { useJournalId } from "@/components/JournalContext";

type Evidence = FunctionReturnType<typeof api.harness.evidence>;
/** A trade a row points at; `null` = deleted since (show "No longer in the journal"). */
export type EvidenceExecution = Evidence["executions"][number];
/** A note a row points at; `null` = deleted since. */
export type EvidenceNote = Evidence["notes"][number];

export interface EvidenceDay {
  /** YYYY-MM-DD (IST). */
  date: string;
  /** `undefined` while loading. */
  fills: number | undefined;
  notes: number | undefined;
}

export interface ToolEvidenceState {
  /** Nothing to expand: the row has no trades, notes or days. */
  empty: boolean;
  /** Same order as `row.evidence.executionIds`; `undefined` while loading. */
  executions: EvidenceExecution[] | undefined;
  /** Same order as `row.evidence.noteIds`; `undefined` while loading. */
  notes: EvidenceNote[] | undefined;
  /** One summary per `row.evidence.dates` (at most 7). */
  days: EvidenceDay[];
}

const MAX_IDS = 50;
const MAX_DAYS = 7;

/**
 * What an expanded tool row shows (backend.md §7.14): the trades and notes it
 * touched, and the days it read. Loads (reactively) only while `open`.
 */
export function useToolEvidence(
  evidence: ToolRow["evidence"],
  open: boolean,
): ToolEvidenceState {
  const journalId = useJournalId();
  const executionIds = evidence.executionIds.slice(0, MAX_IDS);
  const noteIds = evidence.noteIds.slice(0, MAX_IDS);
  const dates = evidence.dates.slice(0, MAX_DAYS);
  const hasIds = executionIds.length + noteIds.length > 0;

  const loaded = useQuery(
    api.harness.evidence,
    open && hasIds
      ? {
          journalId,
          executionIds: executionIds as Id<"executions">[],
          noteIds: noteIds as Id<"notes">[],
        }
      : "skip",
  );

  const dayQueries = useDayQueries(journalId, open ? dates.join(",") : "");
  const dayResults = useQueries(dayQueries);

  const days = dates.map((date): EvidenceDay => {
    const day = dayResults[date] as
      | FunctionReturnType<typeof api.journal.getDay>
      | Error
      | undefined;
    if (!day || day instanceof Error)
      return { date, fills: undefined, notes: undefined };
    return { date, fills: day.executions.length, notes: day.notes.length };
  });

  return {
    empty: !hasIds && dates.length === 0,
    executions: executionIds.length === 0 ? [] : loaded?.executions,
    notes: noteIds.length === 0 ? [] : loaded?.notes,
    days,
  };
}

/**
 * `useQueries` resubscribes whenever its object changes identity, so build it
 * from primitives and keep it stable while the dates stay the same.
 */
function useDayQueries(journalId: Id<"journals">, datesKey: string) {
  return useMemo(
    () =>
      Object.fromEntries(
        datesKey
          .split(",")
          .filter(Boolean)
          .map((date) => [
            date,
            { query: api.journal.getDay, args: { journalId, date } },
          ]),
      ),
    [journalId, datesKey],
  );
}
