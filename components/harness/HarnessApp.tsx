"use client";

import { AuthLoading, Authenticated, Unauthenticated } from "convex/react";
import { useUser } from "@clerk/nextjs";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { BillingProvider } from "@/components/BillingProvider";
import { DashboardCloudProvider } from "@/components/DashboardCloudProvider";
import { JournalProvider } from "@/components/JournalContext";
import { ConfirmProvider, Skeleton } from "@/components/JournalUI";
import { OnboardingGate } from "@/components/OnboardingGate";
import { VayuWordmark } from "@/components/VayuWordmark";
import { HarnessShell } from "@/components/harness/HarnessShell";
import { authEntryHref } from "@/lib/authEntry";

function useAppEntry(search: string) {
  const { isLoaded, isSignedIn } = useUser();
  const router = useRouter();

  useEffect(() => {
    if (!isLoaded) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const url = new URL(window.location.href);
      const hasPlan = false;
      if (!isSignedIn) {
        router.replace(authEntryHref(hasPlan ? "sign-up" : "sign-in", url.pathname + url.search + url.hash));
        return;
      }
    });
    return () => { cancelled = true; };
  }, [isLoaded, isSignedIn, router, search]);

}

/**
 * Auth and providers for the harness, the same stack as JournalWorkspace:
 * Clerk session, journal, onboarding and the dashboard runtime.
 * Everything below remounts when the trader switches journal.
 */
export function HarnessApp() {
  const { user } = useUser();
  const params = useSearchParams();
  useAppEntry(params.toString());
  return (
    <div className="vayu-app">
      <AuthLoading>
        <div className="vayu-auth-loading">
          <div className="tw mb-6 flex justify-center">
            <VayuWordmark />
          </div>
          <Skeleton label="Connecting your journal" />
          <p>Connecting your journal…</p>
        </div>
      </AuthLoading>
      <Unauthenticated>
        <div className="loading-shell" role="status">Opening your account…</div>
      </Unauthenticated>
      <Authenticated>
        <ConfirmProvider key={user?.id}>
          <JournalProvider
            landingQuery={params.get("view") === "automations" ? "view=automations" : ""}
            requestedJournal={params.get("journal")}
          >
            {(journalId) => (
              <OnboardingGate>
                <BillingProvider
                >
                  <DashboardCloudProvider>
                    <HarnessShell key={journalId} />
                  </DashboardCloudProvider>
                </BillingProvider>
              </OnboardingGate>
            )}
          </JournalProvider>
        </ConfirmProvider>
      </Authenticated>
    </div>
  );
}
