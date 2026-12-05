import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useBilling } from "@/components/BillingProvider";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { ChecklistStepId } from "./GettingStartedChecklistDialog";

export function useGettingStartedChecklist({
  journalId,
  available,
  canAutoOpen,
  onStep,
}: {
  journalId: Id<"journals">;
  available: boolean;
  canAutoOpen: boolean;
  onStep: (id: ChecklistStepId) => void;
}) {
  const checklist = useQuery(api.onboarding.checklist, available ? { journalId } : "skip");
  const markShown = useMutation(api.onboarding.checklistShown);
  const dismissChecklist = useMutation(api.onboarding.dismissChecklist);
  const billing = useBilling();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(false);
  const dismissingRef = useRef(false);
  const visible = available && checklist?.visible === true && !dismissed;
  const autoOpen = visible && checklist.autoOpen && canAutoOpen && !billing?.planOpen;

  useEffect(() => {
    if (!autoOpen || shown.current) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || shown.current) return;
      shown.current = true;
      setOpen(true);
      void markShown({ journalId }).catch(() => {
        if (!cancelled) setError("Couldn’t save that this checklist opened.");
      });
    });
    return () => { cancelled = true; };
  }, [autoOpen, journalId, markShown]);

  function onOpenChange(next: boolean) {
    if (dismissingRef.current) return;
    setError(null);
    setOpen(next);
  }

  function selectStep(id: ChecklistStepId) {
    const step = checklist?.steps.find((candidate) => candidate.id === id);
    if (!visible || !step || step.done || dismissingRef.current) return;
    onOpenChange(false);
    onStep(id);
  }

  async function dismiss() {
    if (!visible || dismissingRef.current) return;
    dismissingRef.current = true;
    setDismissing(true);
    setError(null);
    try {
      await dismissChecklist({ journalId });
      setDismissed(true);
      setOpen(false);
    } catch {
      setError("Couldn’t dismiss the checklist. Try again.");
    } finally {
      dismissingRef.current = false;
      setDismissing(false);
    }
  }

  return { checklist, visible, open: visible && open, onOpenChange, selectStep, dismiss, dismissing, error };
}
