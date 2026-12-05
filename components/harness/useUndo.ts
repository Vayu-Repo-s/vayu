"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { useJournalId } from "@/components/JournalContext";
import { useDashboardRuntime } from "@/components/DashboardCloudProvider";
import { plainError } from "./useSessions";

export type UndoStatus = FunctionReturnType<typeof api.undo.status>[number];

/** One exact direct save; availability is checked live by the backend. */
export function useUndo(undoId: string) {
  const journalId = useJournalId();
  const rows = useQuery(api.undo.status, { journalId, undoIds: [undoId] });
  const mutate = useMutation(api.undo.undo);
  const { triggerDataRefresh } = useDashboardRuntime();
  const loaded = rows?.find((row) => row.undoId === undoId);
  const key = `${journalId}:${undoId}`;
  const expiryKey = `${key}:${loaded?.expiresAt}`;
  const [expiredKey, setExpiredKey] = useState<string | null>(null);
  const [completed, setCompleted] = useState<{ key: string; status: UndoStatus } | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const running = useRef(false);

  // Time alone doesn't invalidate a Convex query. Stop offering Undo at expiry,
  // even if nothing in the journal changes while this conversation is open.
  useEffect(() => {
    if (!loaded || loaded.state !== "available") return;
    const timer = setTimeout(() => setExpiredKey(expiryKey), Math.max(0, loaded.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [loaded, expiryKey]);

  const status: UndoStatus | undefined = completed?.key === key
    ? completed.status
    : loaded?.state === "available" && expiredKey === expiryKey
      ? { ...loaded, state: "expired", reason: "Undo is only available for 10 minutes after saving." }
      : loaded;

  async function undo() {
    if (running.current || status?.state !== "available") return;
    running.current = true;
    setPendingKey(key);
    setFailure(null);
    try {
      const result = await mutate({ journalId, undoId });
      setCompleted({ key, status: { ...status, state: "undone", undoneAt: result.undoneAt, reason: "Undone." } });
      triggerDataRefresh();
    } catch (error) {
      setFailure({ key, message: plainError(error) });
    } finally {
      running.current = false;
      setPendingKey(null);
    }
  }

  return {
    status,
    loading: rows === undefined,
    pending: pendingKey === key,
    error: failure?.key === key ? failure.message : null,
    undo,
  };
}
