"use client";

import dynamic from "next/dynamic";

// OpenUI creates library IDs while importing the interactive workspace. Workers
// forbids that random generation during SSR module initialization.
export const HarnessEntry = dynamic(
  () => import("./HarnessApp").then(module => module.HarnessApp),
  { ssr: false, loading: () => <div className="loading-shell">Opening your journal…</div> },
);
