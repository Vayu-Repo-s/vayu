"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { useJournalId } from "@/components/JournalContext";

/** One session as `api.sessions.list` returns it (backend.md §7.12). */
export type Session = FunctionReturnType<typeof api.sessions.list>[number];

export interface SessionsState {
  /** Active sessions, newest activity first. `undefined` while loading. */
  sessions: Session[] | undefined;
  /** Archived sessions; returned only while `showArchived` is true. */
  archived: Session[] | undefined;
  /**
   * Whether the journal has any archived session (`undefined` while loading),
   * so the "Show archived" toggle can hide when there is nothing to show.
   */
  hasArchived: boolean | undefined;
  showArchived: boolean;
  setShowArchived(show: boolean): void;
  /** From `?session=<threadId>`; falls back to the "Journal" session. */
  activeThreadId: string | null;
  /** The selected session: `null` = not found, `undefined` = loading. */
  active: Session | null | undefined;
  select(threadId: string): void;
  openToday(options?: { shouldSelect(): boolean }): Promise<void>;
  /** Opens (or creates) the session for an IST date, YYYY-MM-DD. */
  openDay(date: string): Promise<void>;
  openWeekReview(): Promise<void>;
  create(title?: string): Promise<void>;
  rename(threadId: string, title: string): Promise<void>;
  setArchived(threadId: string, archived: boolean): Promise<void>;
  /** An action is running. */
  pending: boolean;
  /** Plain-words message from the last failed action. */
  error: string | null;
  clearError(): void;
}

export const SESSION_PARAM = "session";

/** The backend's message without the `[code]` prefix, for inline errors. */
export function plainError(err: unknown): string {
  if (err instanceof ConvexError) {
    const data = err.data as { message?: string } | string | null | undefined;
    if (typeof data === "string") return data;
    if (data?.message) return data.message;
  }
  return "Something went wrong. Please try again.";
}

/**
 * Sessions of the open journal for the harness sidebar. The selected session
 * lives in the URL (`?session=`), so a reload or a shared link reopens it.
 */
export function useSessions(): SessionsState {
  const journalId = useJournalId();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get(SESSION_PARAM);
  const requestedJournal = params.get("journal");
  const unavailableJournal = requestedJournal !== null && requestedJournal !== journalId;

  const [showArchived, setShowArchived] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sessions = useQuery(api.sessions.list, { journalId });
  const generalThreadId = useQuery(api.chat.getThread, { journalId });

  const activeThreadId = requested ?? generalThreadId ?? null;
  const inActive = sessions?.find((s) => s.threadId === activeThreadId);
  // Always loaded (a journal has few sessions): it tells the sidebar whether
  // to offer "Show archived", feeds that section, and lets an archived
  // session opened by URL be found before calling it not found.
  const archived = useQuery(api.sessions.list, { journalId, archived: true });

  let active: Session | null | undefined;
  if (unavailableJournal && requested) active = null;
  else if (inActive) active = inActive;
  else if (sessions === undefined || generalThreadId === undefined)
    active = undefined;
  else if (activeThreadId === null) active = undefined; // general being created
  else if (archived === undefined) active = undefined;
  else active = archived.find((s) => s.threadId === activeThreadId) ?? null;

  // A journal with no general session yet gets one, once.
  const openGeneral = useMutation(api.sessions.openGeneral);
  const creatingGeneral = useRef(false);
  useEffect(() => {
    if (requested || generalThreadId !== null || creatingGeneral.current)
      return;
    creatingGeneral.current = true;
    openGeneral({ journalId }).catch((err) => setError(plainError(err)));
  }, [requested, generalThreadId, openGeneral, journalId]);

  const select = useCallback(
    (threadId: string) => {
      const next = new URLSearchParams(params.toString());
      next.delete("view");
      next.delete("workbook");
      if (requestedJournal !== null) next.set("journal", journalId);
      next.set(SESSION_PARAM, threadId);
      router.push(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [journalId, params, pathname, requestedJournal, router],
  );

  const run = useCallback(async (action: () => Promise<void>) => {
    setError(null);
    setPending(true);
    try {
      await action();
    } catch (err) {
      setError(plainError(err));
    } finally {
      setPending(false);
    }
  }, []);

  const openDay = useMutation(api.sessions.openDay);
  const openWeek = useMutation(api.sessions.openWeekReview);
  const createSession = useMutation(api.sessions.create);
  const renameSession = useMutation(api.sessions.rename);
  const archiveSession = useMutation(api.sessions.setArchived);

  return {
    sessions,
    archived: showArchived ? archived : undefined,
    hasArchived: archived === undefined ? undefined : archived.length > 0,
    showArchived,
    setShowArchived,
    activeThreadId,
    active,
    select,
    openToday: (options) =>
      run(async () => {
        const { session } = await openDay({ journalId });
        if (!options || options.shouldSelect()) select(session.threadId);
      }),
    openDay: (date: string) =>
      run(async () =>
        select((await openDay({ journalId, date })).session.threadId),
      ),
    openWeekReview: () =>
      run(async () =>
        select((await openWeek({ journalId })).session.threadId),
      ),
    create: (title?: string) =>
      run(async () => {
        const trimmed = title?.trim();
        const session = await createSession(
          trimmed ? { journalId, title: trimmed } : { journalId },
        );
        select(session.threadId);
      }),
    rename: (threadId: string, title: string) =>
      run(async () => {
        await renameSession({ journalId, threadId, title });
      }),
    setArchived: (threadId: string, value: boolean) =>
      run(async () => {
        await archiveSession({ journalId, threadId, archived: value });
      }),
    pending,
    error,
    clearError: () => setError(null),
  };
}
