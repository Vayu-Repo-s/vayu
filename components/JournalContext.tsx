"use client";

import { Button } from "@/components/ui/button";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useUser } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { Skeleton, useConfirm } from "@/components/JournalUI";
import { formatConvexError } from "@/lib/vayu";

/** One journal as `api.journals.list` returns it (backend.md §7.0). */
export type JournalView = FunctionReturnType<typeof api.journals.list>[number];

export interface JournalContextValue {
  /** The open journal. Every per-journal Convex call takes this id. */
  journalId: Id<"journals">;
  journal: JournalView;
  /** Active journals, oldest first. */
  journals: JournalView[];
  /**
   * Opens another journal: asks first if a draft is unsaved, then lands on its
   * Dashboard with day/trade/filters cleared. Resolves false if the trader kept
   * editing. Everything under the workspace remounts on switch, so late
   * responses for the old journal are dropped.
   */
  switchJournal: (journalId: Id<"journals">) => Promise<boolean>;
}

const JournalContext = createContext<JournalContextValue | null>(null);

export function useJournal(): JournalContextValue {
  const ctx = useContext(JournalContext);
  if (!ctx) throw new Error("useJournal must be used inside <JournalProvider>");
  return ctx;
}

export function useJournalId(): Id<"journals"> {
  return useJournal().journalId;
}

const STORAGE_PREFIX = "vayu.journal.v1:";
const storageEvent = "vayu-journal-selection";

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function subscribeStored(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(storageEvent, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(storageEvent, onChange);
  };
}

/**
 * Resolves which journal is open for the signed-in trader and provides it.
 * - `list` empty: calls `ensureDefault` once (creates "My journal").
 * - Selection is kept per Clerk user in localStorage.
 * - A stored id that is gone (deleted, archived, another account): falls back
 *   to the journal marked `isDefault`.
 * Children render only once a journal is resolved, keyed by its id.
 */
export function JournalProvider({
  children,
  landingQuery = "view=dashboard",
  requestedJournal,
}: {
  children: (journalId: Id<"journals">) => ReactNode;
  /**
   * Query string a journal switch lands on (no leading "?"). The old app
   * opens the Dashboard; the harness passes "" for a clean URL.
   */
  landingQuery?: string;
  /** An explicit journal from a workspace link, resolved against active journals. */
  requestedJournal?: string | null;
}) {
  const { user } = useUser();
  const storageKey = `${STORAGE_PREFIX}${user?.id ?? "anon"}`;
  const journals = useQuery(api.journals.list, {});
  const ensureDefault = useMutation(api.journals.ensureDefault);
  const confirm = useConfirm();
  const router = useRouter();
  const pathname = usePathname();

  const stored = useSyncExternalStore(
    subscribeStored,
    () => readStored(storageKey),
    () => null,
  );

  // Used only when localStorage can't be written (private mode, blocked
  // storage), so a switch still takes effect for this tab.
  const [memorySelection, setMemorySelection] = useState<string | null>(null);
  const selected = memorySelection ?? stored;

  const [ensureError, setEnsureError] = useState<string | null>(null);
  const [ensureAttempt, setEnsureAttempt] = useState(0);
  const ensuredFor = useRef<string | null>(null);
  const needsDefault = journals !== undefined && journals.length === 0;
  useEffect(() => {
    if (!needsDefault) return;
    const attemptKey = `${storageKey}#${ensureAttempt}`;
    if (ensuredFor.current === attemptKey) return;
    ensuredFor.current = attemptKey;
    ensureDefault({})
      .then(({ journalId }) => {
        setEnsureError(null);
        try {
          window.localStorage.setItem(storageKey, journalId);
          window.dispatchEvent(new Event(storageEvent));
        } catch {
          // Storage unavailable: the default journal opens anyway.
        }
      })
      .catch((err: unknown) => setEnsureError(formatConvexError(err)));
  }, [ensureAttempt, ensureDefault, needsDefault, storageKey]);

  const journal = useMemo(() => {
    if (!journals || journals.length === 0) return null;
    return (
      journals.find((j) => j.id === requestedJournal) ??
      journals.find((j) => j.id === selected) ??
      journals.find((j) => j.isDefault) ??
      journals[0]
    );
  }, [journals, requestedJournal, selected]);

  // When the open journal disappears without a switch (archived or deleted
  // here or in another tab), the fallback must not inherit the old journal's
  // ?day / ?trade, so land on its Dashboard. After switchJournal this repeats
  // the URL it just pushed, which is harmless.
  const landing = landingQuery ? `${pathname}?${landingQuery}` : pathname;
  const shownId = useRef<string | null>(null);
  const previousRequest = useRef(requestedJournal);
  useEffect(() => {
    const id = journal?.id ?? null;
    if (!id) return;
    const previous = shownId.current;
    shownId.current = id;
    const requestChanged = previousRequest.current !== requestedJournal;
    previousRequest.current = requestedJournal;
    if (!requestedJournal && !requestChanged && previous && previous !== id) {
      router.replace(landing, { scroll: false });
    }
  }, [journal?.id, landing, requestedJournal, router]);

  const switchJournal = useCallback(
    async (next: Id<"journals">) => {
      if (next === journal?.id) return true;
      if (
        document.querySelector('[data-vayu-dirty="true"]') &&
        !(await confirm({
          title: "Discard unsaved changes?",
          description:
            "Your correction hasn’t been saved. Keep editing to finish it, or discard the draft to open another journal.",
          action: "Discard changes",
        }))
      )
        return false;
      try {
        window.localStorage.setItem(storageKey, next);
        setMemorySelection(null);
      } catch {
        // Storage unavailable: selection lasts for this tab only.
        setMemorySelection(next);
      }
      window.dispatchEvent(new Event(storageEvent));
      router.push(landing, { scroll: false });
      return true;
    },
    [confirm, journal?.id, landing, router, storageKey],
  );

  const value = useMemo<JournalContextValue | null>(
    () =>
      journal && journals
        ? { journalId: journal.id, journal, journals, switchJournal }
        : null,
    [journal, journals, switchJournal],
  );

  if (!value) {
    if (ensureError) {
      return (
        <div className="vayu-auth-loading" role="alert">
          <p>Couldn’t open your journal. {ensureError}</p>
          <Button
            variant="outline"
            type="button"
            onClick={() => setEnsureAttempt((n) => n + 1)}
          >
            Retry
          </Button>
        </div>
      );
    }
    return (
      <div className="vayu-auth-loading">
        <Skeleton label="Opening your journal" />
        <p>Opening your journal…</p>
      </div>
    );
  }

  return (
    <JournalContext.Provider value={value}>
      {children(value.journalId)}
    </JournalContext.Provider>
  );
}
