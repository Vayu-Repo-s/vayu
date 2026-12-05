"use client";

import { useEffect } from "react";
import { useUser } from "@clerk/nextjs";
import { usePathname, useSearchParams } from "next/navigation";
import { analyticsScreen } from "@/lib/webAnalytics";
import { trackWebVisit } from "@/lib/browserAnalytics";

export function WebAnalytics() {
  const { isLoaded, user } = useUser();
  const pathname = usePathname();
  const params = useSearchParams();
  const screen = analyticsScreen(pathname, params.get("view"));
  const userId = user?.id ?? null;
  useEffect(() => {
    trackWebVisit(isLoaded, userId, screen);
  }, [isLoaded, userId, screen]);
  return null;
}
