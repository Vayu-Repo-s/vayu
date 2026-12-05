"use client";

import { useCallback, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useJournalId } from "@/components/JournalContext";
import { plainError } from "@/components/harness/useSessions";

/** `api.memory.list` (backend.md §7.17): `{ rules, patterns, limits }`. */
export type MemoryView = FunctionReturnType<typeof api.memory.list>;
/** This journal's daily trade limit(s), newest first; `weeks` only on the active one. */
export type MemoryRule = MemoryView["rules"][number];
/** A confirmed pattern, user-wide (the same in every journal), oldest first. */
export type MemoryPattern = MemoryView["patterns"][number];

export interface MemoryCounts {
  /** Active rules only. */
  rules: number;
  patterns: number;
}

/** Counts for the sidebar's Memory entry ("Rules · 1", "Patterns · 4"); null while loading. */
export function memoryCounts(memory: MemoryView | undefined): MemoryCounts | null {
  if (!memory) return null;
  return {
    rules: memory.rules.filter((r) => r.status === "active").length,
    patterns: memory.patterns.length,
  };
}

export interface MemoryState {
  /** `undefined` while loading. Reactive: approving a pattern card adds it here. */
  memory: MemoryView | undefined;
  /**
   * Reword a pattern (1–`limits.maxPatternText` characters; evidence and live
   * count stay). Resolves true once saved; false when refused (see `error`).
   */
  updatePattern(patternId: Id<"patterns">, text: string): Promise<boolean>;
  /** Forget a pattern. Confirm with the trader first. Resolves true once deleted. */
  deletePattern(patternId: Id<"patterns">): Promise<boolean>;
  /** The pattern action in flight, if any (one at a time). */
  busy: { patternId: Id<"patterns">; action: "update" | "delete" } | null;
  /** Plain-words message from the last failed action, and which pattern it was for. */
  error: { patternId: Id<"patterns">; message: string } | null;
  clearError(): void;
}

/** Reactive memory for the open journal, with pattern edit and delete (the Memory tab). */
export function useMemory(): MemoryState {
  const journalId = useJournalId();
  const memory = useQuery(api.memory.list, { journalId });
  const update = useMutation(api.memory.updatePattern);
  const remove = useMutation(api.memory.deletePattern);
  const [busy, setBusy] = useState<MemoryState["busy"]>(null);
  const [error, setError] = useState<MemoryState["error"]>(null);
  const inFlight = useRef(false);

  const run = useCallback(
    async (
      patternId: Id<"patterns">,
      action: "update" | "delete",
      call: () => Promise<unknown>,
    ) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setError(null);
      setBusy({ patternId, action });
      try {
        await call();
        return true;
      } catch (err) {
        setError({ patternId, message: plainError(err) });
        return false;
      } finally {
        inFlight.current = false;
        setBusy(null);
      }
    },
    [],
  );

  return {
    memory,
    updatePattern: (patternId, text) =>
      run(patternId, "update", () => update({ journalId, patternId, text })),
    deletePattern: (patternId) =>
      run(patternId, "delete", () => remove({ journalId, patternId })),
    busy,
    error,
    clearError: () => setError(null),
  };
}
