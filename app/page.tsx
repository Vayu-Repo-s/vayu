import { Suspense } from "react";
import type { Metadata } from "next";
import { HarnessEntry } from "@/components/harness/HarnessEntry";

export const metadata: Metadata = {
  title: "Vayu — Sessions",
};

/** The Vayu workspace (design.md §0): sessions, conversation and the right panel. */
export default function Home() {
  return (
    <Suspense
      fallback={<div className="loading-shell">Opening your journal…</div>}
    >
      <HarnessEntry />
    </Suspense>
  );
}
