"use client";

import { createContext } from "react";

/**
 * Set by a dashboard that can open a day (`DashboardPanel`'s `onOpenDay`).
 * By-day charts inside it then open the day clicked; elsewhere (dashboard
 * cards in chat) they stay read-only.
 */
export const OpenChartDayContext = createContext<
  ((date: string) => void) | null
>(null);
