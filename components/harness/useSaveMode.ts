"use client";

import { useCallback, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { plainError } from "@/components/harness/useSessions";
import type { ProfileView } from "@/lib/onboarding";

/**
 * "Ask before saving" (backend.md §7.18): `ask` (default) puts every journal
 * write the chat agent makes on a save card; `auto` saves directly. User-wide
 * (all journals). The trader's own form, CSV and `/import` never ask.
 */
export type SaveMode = ProfileView["saveMode"];

/** Menu wording for each mode. */
export const SAVE_MODE_LABELS: Record<SaveMode, string> = {
  ask: "Ask before saving",
  auto: "Save automatically",
};

export interface SaveModeState {
  /** `undefined` while loading. Reactive: a change elsewhere shows here. */
  saveMode: SaveMode | undefined;
  /**
   * Switch the mode. Applies from the agent's next tool call; no reload.
   * Resolves true once saved (or already that mode); false when refused
   * (see `error`) or another change is still in flight.
   */
  setSaveMode(mode: SaveMode): Promise<boolean>;
  /** A change is in flight. */
  busy: boolean;
  /** Plain-words message from the last failed change. */
  error: string | null;
  clearError(): void;
}

/** The trader's save mode, for the composer's mode menu and settings. */
export function useSaveMode(): SaveModeState {
  const state = useQuery(api.onboarding.get, {});
  const update = useMutation(api.onboarding.updateProfile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const saveMode = state?.profile.saveMode;

  const setSaveMode = useCallback(
    async (mode: SaveMode) => {
      if (inFlight.current) return false;
      if (mode === saveMode) return true;
      inFlight.current = true;
      setError(null);
      setBusy(true);
      try {
        // A single field: last write wins, so no expectedUpdatedAt (a
        // concurrent profile edit elsewhere shouldn't block the toggle).
        await update({ saveMode: mode });
        return true;
      } catch (err) {
        setError(plainError(err));
        return false;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [saveMode, update],
  );

  return {
    saveMode,
    setSaveMode,
    busy,
    error,
    clearError: () => setError(null),
  };
}
