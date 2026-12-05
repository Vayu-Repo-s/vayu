"use client";

import { useEffect, useRef } from "react";

/** Only a fresh phone visit defaults to Today. Interaction cancels a pending
 * automatic navigation, including while the daily session is being created. */
export function useMobileToday({
  query,
  ready,
  openToday,
}: {
  query: string;
  ready: boolean;
  openToday(options?: { shouldSelect(): boolean }): Promise<void>;
}) {
  const mounted = useRef(false);
  const entry = useRef<{
    query: string;
    phone: boolean;
    cancelled: boolean;
    started: boolean;
  } | null>(null);
  useEffect(() => {
    mounted.current = true;
    const visit = entry.current ??= {
      query,
      phone: window.matchMedia("(max-width: 767px)").matches,
      cancelled: false,
      started: false,
    };
    const cancel = () => {
      visit.cancelled = true;
    };
    document.addEventListener("pointerdown", cancel, true);
    document.addEventListener("keydown", cancel, true);
    window.addEventListener("popstate", cancel);
    return () => {
      mounted.current = false;
      window.removeEventListener("popstate", cancel);
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("keydown", cancel, true);
    };
    // Entry intent is captured once, even when session data is still loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const visit = entry.current;
    if (!visit || visit.cancelled) return;
    if (query !== visit.query) {
      visit.cancelled = true;
      return;
    }
    if (visit.started) return;
    const params = new URLSearchParams(query);
    const explicitDestination = [
      "session", "week", "date", "trade", "execution", "workbook", "view",
    ].some((key) => params.has(key));
    if (!visit.phone || explicitDestination) return;
    if (!ready || document.querySelector('dialog[open], [role="dialog"]')) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    visit.started = true;
    void openToday({
      shouldSelect: () => mounted.current && !visit.cancelled &&
        window.matchMedia("(max-width: 767px)").matches,
    });
  }, [query, ready, openToday]);
}
