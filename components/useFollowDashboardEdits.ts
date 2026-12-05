"use client";

import { useEffect } from "react";
import {
  noteArtifactVersion,
  useArtifactStorage,
} from "@openuidev/react-headless";

/**
 * Loads the main dashboard again as soon as the backend saves a change to it
 * (a pin or unpin, a chat edit), instead of on the renderer's next 30 s poll.
 *
 * `getMain.lastEditedAt` moves on every save (backend.md §7.15). OpenUI keeps
 * one stream per artifact id, so re-keying the renderer doesn't refetch; a
 * version the stream hasn't seen does. The first version recorded only marks
 * where we start, so the first render doesn't fetch twice.
 */
export function useFollowDashboardEdits(
  dashboardId: string | null,
  lastEditedAt: number | null,
): void {
  const storage = useArtifactStorage();
  useEffect(() => {
    if (!storage || !dashboardId || lastEditedAt === null) return;
    noteArtifactVersion(storage, dashboardId, `vayu-edit:${lastEditedAt}`);
  }, [storage, dashboardId, lastEditedAt]);
}
