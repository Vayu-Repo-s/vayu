"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ConvexError } from "convex/values";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Skeleton } from "@/components/JournalUI";
import { useJournalId } from "@/components/JournalContext";
import {
  OnboardingFlow,
  newOnboardingDraft,
  type OnboardingDraft,
} from "@/components/OnboardingFlow";
import {
  fromAnswers,
  savedPlan,
  toAnswers,
  toApiStep,
  toUiStep,
  type JournalSetup,
  type OnboardingState,
} from "@/lib/onboarding";
import { formatConvexError } from "@/lib/vayu";
import { useOnboardingImport } from "@/components/useOnboardingImport";

/**
 * Onboarding entry (backend.md §7.9). Sits inside JournalProvider, around the
 * workspace: while `onboarding.get` says `shouldOnboard` (a new trader, or a
 * draft in progress) it shows the eight screens instead of the workspace.
 * Existing traders get `shouldOnboard: false` and open the workspace as before;
 * they can open setup from Trading preferences (`begin`).
 */

interface OnboardingContextValue {
  state: OnboardingState;
  setup: JournalSetup | undefined;
  /** The saved plan for this journal, in the screens' shape. */
  plan: OnboardingDraft;
  /** Reopen the setup screens, prefilled (`onboarding.begin`). */
  edit: () => Promise<void>;
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function useOnboarding() {
  return useContext(OnboardingContext);
}

export function OnboardingGate({ children }: { children: ReactNode }) {
  const journalId = useJournalId();
  const state = useQuery(api.onboarding.get, {});
  const setup = useQuery(api.onboarding.journalSetup, { journalId });
  const begin = useMutation(api.onboarding.begin);
  const edit = useCallback(async () => {
    await begin({ journalId });
  }, [begin, journalId]);
  const plan = useMemo(
    () => (state ? savedPlan(state.profile, setup) : newOnboardingDraft()),
    [state, setup],
  );
  if (state === undefined) {
    return (
      <div className="vayu-auth-loading">
        <Skeleton label="Opening your journal" />
        <p>Opening your journal…</p>
      </div>
    );
  }
  if (state.shouldOnboard) {
    // Keyed on the run so a new begin() starts from its own prefilled draft.
    return (
      <OnboardingHost
        key={`${state.startedAt ?? "new"}`}
        state={state}
        setup={setup}
      />
    );
  }
  return (
    <OnboardingContext.Provider value={{ state, setup, plan, edit }}>
      {children}
    </OnboardingContext.Provider>
  );
}

function initialDraft(state: OnboardingState): OnboardingDraft {
  if (!state.draft) return newOnboardingDraft();
  const step = toUiStep(state.draft.step);
  const draft = fromAnswers(state.draft.answers, step);
  // Re-editing a finished setup opens on the first question, not the welcome.
  const finishedBefore = state.completedAt !== null || state.skippedAt !== null;
  return finishedBefore && step === 0 ? { ...draft, step: 1 } : draft;
}

type Confirmation = NonNullable<
  Parameters<typeof OnboardingFlow>[0]["confirmation"]
>;

function OnboardingHost({
  state,
  setup,
}: {
  state: OnboardingState;
  setup: JournalSetup | undefined;
}) {
  const journalId = useJournalId();
  const saveDraft = useMutation(api.onboarding.saveDraft);
  const tradeImport = useOnboardingImport(journalId);
  const skip = useMutation(api.onboarding.skip);
  const complete = useMutation(api.onboarding.complete);
  const setLossLimit = useMutation(api.onboarding.setLossLimit);
  const [draft, setDraft] = useState(() => initialDraft(state));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const [confirmation, setConfirmation] = useState<Confirmation | undefined>();

  function onChange(next: OnboardingDraft) {
    const moved = next.step !== draft.step;
    setDraft(next);
    if (!moved) return;
    setNotice(undefined);
    // Save answers on every Next/Back so a reload resumes here. Profile and
    // limits wait for complete(); the optional CSV import saves immediately.
    saveDraft({
      step: toApiStep(next.step),
      journalId,
      answers: toAnswers(next),
    }).catch((err: unknown) =>
      setNotice(
        `Your answers aren't saved yet: ${formatConvexError(err)} They're kept on this screen.`,
      ),
    );
  }

  // Re-editing a finished (or skipped) setup: skip() cancels the edit, drops
  // the draft and restores the previous status; saved values are unchanged.
  const editing = state.completedAt !== null || state.skippedAt !== null;
  async function onSkipSetup() {
    setBusy(true);
    setNotice(undefined);
    try {
      await skip({});
      // onboarding.get updates and the workspace opens.
    } catch (err) {
      setNotice(
        `${editing ? "Couldn't cancel" : "Couldn't skip setup"}: ${formatConvexError(err)}`,
      );
      setBusy(false);
    }
  }

  const active = setup?.tradeLimit.active;
  const activeLimit = active && active.status === "active" ? active.limit : null;
  const saved = editing ? savedPlan(state.profile, setup) : null;
  const savedLimits = saved
    ? { tradeLimit: saved.tradeLimit, lossLimit: saved.lossLimit }
    : undefined;

  async function onConfirm(final: OnboardingDraft) {
    const answers = toAnswers(final);
    setBusy(true);
    setNotice(undefined);
    try {
      await complete({
        journalId,
        answers,
        // Only a new or different number needs confirmation: the review
        // screen shows the counting rule and "Confirming starts tracking", and
        // Open my journal is the trader's explicit yes. The same number (or a
        // blank field) keeps the active limit; stopTradeLimit stops it.
        startTradeLimit:
          answers.tradeLimit !== undefined && answers.tradeLimit !== activeLimit,
      });
      // complete() leaves a missing loss limit as it was; clearing the field
      // while re-editing should clear it.
      if (answers.lossLimitRupees === undefined && setup?.lossLimit.rupees != null)
        await setLossLimit({ journalId, rupees: null });
      // onboarding.get flips to completed and the workspace opens.
    } catch (err) {
      setBusy(false);
      if (err instanceof ConvexError) {
        setNotice(`Couldn't save your setup: ${formatConvexError(err)}`);
        return;
      }
      // The write may or may not have landed (network). complete() is
      // idempotent and onboarding.get is reactive: if it landed, the workspace
      // opens on its own. Otherwise nothing was saved.
      setConfirmation({
        state: "check",
        onCheck: () =>
          setConfirmation({
            state: "compare",
            saved: null,
            onKeepDraft: () => setConfirmation(undefined),
            onUseSaved: () => setConfirmation(undefined),
          }),
      });
    }
  }

  return (
    <OnboardingFlow
      draft={draft}
      onChange={onChange}
      onSkipSetup={onSkipSetup}
      onCancel={editing ? onSkipSetup : undefined}
      onConfirm={onConfirm}
      busy={busy}
      notice={notice}
      confirmation={confirmation}
      ruleText={setup?.tradeLimit.ruleText}
      activeLimit={activeLimit}
      savedLimits={savedLimits}
      tradeImport={tradeImport}
    />
  );
}
