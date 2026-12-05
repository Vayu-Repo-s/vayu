"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ThemeToggleButton } from "./ThemeToggleButton";
import { VayuMascot } from "./VayuMascot";
import { VayuWordmark } from "./VayuWordmark";
import { OnboardingImportStep } from "./OnboardingImportStep";
import {
  days,
  focuses,
  instruments,
  styles,
  OnboardingReviewCard,
  type OnboardingDraft,
  type SetupStep,
} from "./OnboardingReviewCard";
import type { OnboardingImportController } from "./useOnboardingImport";
export {
  newOnboardingDraft,
  type OnboardingDraft,
} from "./OnboardingReviewCard";

type Confirmation =
  | { state: "check"; onCheck: () => void }
  | {
      state: "compare";
      saved: OnboardingDraft | null;
      onKeepDraft: () => void;
      onUseSaved: () => void;
    };

export interface OnboardingFlowProps {
  draft: OnboardingDraft;
  onChange: (next: OnboardingDraft) => void;
  onSkipSetup: () => void;
  onConfirm: (draft: OnboardingDraft) => void;
  busy?: boolean;
  notice?: string;
  confirmation?: Confirmation;
  /** Counting rule for the review screen (journalSetup.tradeLimit.ruleText). */
  ruleText?: string;
  /** The journal's active trade limit, if any: offers keep / change / stop. */
  activeLimit?: number | null;
  /** Re-editing a finished setup: shows Cancel, which keeps the saved setup. */
  onCancel?: () => void;
  /** Re-editing: the saved limits, which "Skip for now" on the limits screen restores. */
  savedLimits?: { tradeLimit: string; lossLimit: string };
  /** Immediate Zerodha CSV import state for step 3 ("Bring your trades"). */
  tradeImport?: OnboardingImportController;
}

const pages = [
  [
    "Your trades. Your journal.",
    "Log your trades, review your decisions, and build a routine that fits how you trade.",
  ],
  ["How do you trade?", "Pick the style you use most often."],
  [
    "What do you trade?",
    "Select all that apply. Your choices make the right fields easier to find.",
  ],
  [
    "Bring your trades",
    "Upload your Zerodha tradebook CSV to start with your real fills, or skip and log trades later.",
  ],
  [
    "What do you want to work on?",
    "Choose the focus for your first reflection prompt.",
  ],
  [
    "Set your own limits",
    "Enter the rules you already use for this journal. You can leave either field blank.",
  ],
  [
    "When should Vayu remind you?",
    "Choose the days and time you want to close out your journal.",
  ],
  ["Your journal setup", "Review these choices before opening Vayu."],
];

function Choices<K extends string>({
  options,
  values,
  onPick,
  multiple,
  label,
}: {
  options: Record<K, readonly [string, string]>;
  values: (K | null)[];
  onPick: (key: K) => void;
  multiple?: boolean;
  label: string;
}) {
  const name = useId();
  return (
    <fieldset aria-label={label} className="space-y-2.5">
      {(Object.keys(options) as K[]).map((key) => {
        const checked = values.includes(key);
        return (
          <label
            key={key}
            className="relative flex min-h-14 cursor-pointer items-start gap-3.5 rounded-lg border border-border bg-card-elevated px-4 py-3.5 transition-colors hover:border-foreground/20 hover:bg-muted/40 has-checked:border-primary has-checked:bg-chart-area/55 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
          >
            <input
              className="sr-only"
              type={multiple ? "checkbox" : "radio"}
              name={name}
              checked={checked}
              onChange={() => onPick(key)}
            />
            <span
              aria-hidden="true"
              className={`mt-0.5 flex size-4.5 shrink-0 items-center justify-center border transition-colors ${
                multiple ? "rounded-[5px]" : "rounded-full"
              } ${
                checked
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-muted-foreground/50 bg-background"
              }`}
            >
              {checked &&
                (multiple ? (
                  <Check className="size-3" strokeWidth={2.75} />
                ) : (
                  <span className="size-1.5 rounded-full bg-primary-foreground" />
                ))}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm leading-5 font-medium text-foreground">
                {options[key][0]}
              </span>
              <span className="mt-0.5 block text-[13px] leading-5 text-muted-foreground">
                {options[key][1]}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** What "Skip for now" on the limits screen sets: the saved limits while re-editing, otherwise none. */
export function limitsSkipPatch(
  savedLimits?: OnboardingFlowProps["savedLimits"],
): Partial<OnboardingDraft> {
  return {
    tradeLimit: savedLimits?.tradeLimit ?? "",
    stopTradeLimit: false,
    lossLimit: savedLimits?.lossLimit ?? "",
  };
}

const pillPrimary = "h-11 w-full rounded-full px-5 sm:h-10 sm:w-auto";
const pillSecondary = "h-11 w-full rounded-full px-5 sm:h-10 sm:w-auto";

export function OnboardingFlow({
  draft,
  onChange,
  onSkipSetup,
  onConfirm,
  busy = false,
  notice,
  confirmation,
  ruleText,
  activeLimit = null,
  onCancel,
  savedLimits,
  tradeImport,
}: OnboardingFlowProps) {
  const step = confirmation ? 7 : draft.step;
  const importBusy = !!tradeImport && tradeImport.phase !== "idle";
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(step);
  const id = useId();
  useEffect(() => {
    if (previous.current !== step) heading.current?.focus();
    previous.current = step;
  }, [step]);
  const update = (patch: Partial<OnboardingDraft>) =>
    onChange({ ...draft, ...patch });
  const advance = (patch: Partial<OnboardingDraft> = {}) =>
    update({ ...patch, step: (step + 1) as SetupStep });
  const tradeInvalid =
    !!draft.tradeLimit &&
    (!/^\d+$/.test(draft.tradeLimit) ||
      +draft.tradeLimit < 1 ||
      +draft.tradeLimit > 20);
  const loss = draft.lossLimit.replaceAll(",", "");
  const lossInvalid =
    !!draft.lossLimit &&
    (!/^(?:\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(
      draft.lossLimit,
    ) ||
      +loss <= 0 ||
      +loss > 10000000);
  const scheduleInvalid =
    !draft.weekdays.length || !/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time);
  let content: ReactNode;
  let nextDisabled = false;
  let next = () => advance();
  let skip = onSkipSetup;
  switch (step) {
    case 1:
      content = (
        <Choices
          label="Trading style"
          options={styles}
          values={[draft.style]}
          onPick={(style) => update({ style })}
        />
      );
      nextDisabled = !draft.style;
      skip = () => advance({ style: null });
      break;
    case 2:
      content = (
        <Choices
          label="Instruments"
          multiple
          options={instruments}
          values={draft.instruments}
          onPick={(key) => {
            const current = draft.instruments;
            const selected = current.includes(key)
              ? current.filter((item) => item !== key)
              : key === "exploring"
                ? [key]
                : [...current.filter((item) => item !== "exploring"), key];
            update({ instruments: selected });
          }}
        />
      );
      nextDisabled = !draft.instruments.length;
      skip = () => advance({ instruments: [] });
      break;
    case 3:
      content = <OnboardingImportStep tradeImport={tradeImport} />;
      nextDisabled = importBusy;
      skip = () => advance();
      break;
    case 4:
      content = (
        <Choices
          label="Daily focus"
          options={focuses}
          values={[draft.focus]}
          onPick={(focus) => update({ focus })}
        />
      );
      nextDisabled = !draft.focus;
      skip = () => advance({ focus: null });
      break;
    case 5:
      content = (
        <div className="space-y-6">
          <div>
            <label
              htmlFor={id + "-trades"}
              className="mb-1.5 block text-[13px] font-medium text-foreground"
            >
              Maximum trades per day
            </label>
            <Input
              id={id + "-trades"}
              className="h-11 rounded-lg bg-background px-3.5 text-base tabular-nums sm:h-10 md:text-sm"
              placeholder="4"
              inputMode="numeric"
              disabled={draft.stopTradeLimit}
              value={draft.tradeLimit}
              onChange={(e) => update({ tradeLimit: e.target.value })}
              aria-invalid={tradeInvalid}
              aria-describedby={id + "-th"}
            />
            <p
              id={id + "-th"}
              className={
                tradeInvalid
                  ? "mt-1.5 text-xs leading-5 text-loss"
                  : "mt-1.5 text-xs leading-5 text-muted-foreground"
              }
            >
              {tradeInvalid
                ? "Enter a whole number from 1 to 20."
                : activeLimit != null && !draft.stopTradeLimit
                  ? `Your current limit is ${activeLimit}. Change the number to replace it from today.`
                  : "Choose a cap from 1 to 20 new trades."}
            </p>
            {activeLimit != null && (
              <label className="mt-3.5 flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-muted/35 p-3.5">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-primary"
                  checked={draft.stopTradeLimit}
                  onChange={(e) =>
                    update({
                      stopTradeLimit: e.target.checked,
                      tradeLimit: e.target.checked ? "" : String(activeLimit),
                    })
                  }
                />
                <span>
                  <span className="block text-sm font-medium text-foreground">
                    Stop tracking my {activeLimit}-trade limit
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                    Applies from today when you confirm. Days already tracked
                    keep their results.
                  </span>
                </span>
              </label>
            )}
          </div>
          <div>
            <label
              htmlFor={id + "-loss"}
              className="mb-1.5 block text-[13px] font-medium text-foreground"
            >
              Daily loss limit
            </label>
            <div className="relative">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm text-muted-foreground"
              >
                ₹
              </span>
              <Input
                id={id + "-loss"}
                className="h-11 rounded-lg bg-background pl-8 text-base tabular-nums sm:h-10 md:text-sm"
                placeholder="2,500"
                inputMode="decimal"
                value={draft.lossLimit}
                onChange={(e) => update({ lossLimit: e.target.value })}
                aria-invalid={lossInvalid}
                aria-describedby={id + "-lh"}
              />
            </div>
            <div
              id={id + "-lh"}
              className="mt-1.5 text-xs leading-5 text-muted-foreground"
            >
              {lossInvalid && (
                <p className="mb-1 text-loss">
                  Enter a positive INR amount up to ₹1,00,00,000 with up to two
                  decimal places.
                </p>
              )}
              Vayu saves this limit. Tracking needs net P&amp;L after charges.
              Your journal currently records P&amp;L before charges.
            </div>
          </div>
        </div>
      );
      nextDisabled = tradeInvalid || lossInvalid;
      next = () => advance({ lossLimit: loss });
      // First run: skipping leaves both limits unset. Re-edit: skipping
      // restores the saved limits (and drops an unconfirmed stop); clearing a
      // field and pressing Continue is how a limit is removed.
      skip = () => advance(limitsSkipPatch(savedLimits));
      break;
    case 6:
      content = (
        <div className="space-y-6">
          <fieldset>
            <legend className="mb-2 block text-[13px] font-medium text-foreground">
              Trading days
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {days.map((day, index) => {
                const value = index + 1;
                const selected = draft.weekdays.includes(value);
                return (
                  <Button
                    type="button"
                    key={day}
                    variant={selected ? "default" : "outline"}
                    aria-pressed={selected}
                    className="h-10 min-w-11 rounded-full px-3 text-xs font-medium shadow-none sm:h-9"
                    onClick={() =>
                      update({
                        weekdays: selected
                          ? draft.weekdays.filter((x) => x !== value)
                          : [...draft.weekdays, value],
                      })
                    }
                  >
                    {day}
                  </Button>
                );
              })}
            </div>
            {!draft.weekdays.length && (
              <p className="mt-1.5 text-xs leading-5 text-loss">
                Select at least one trading day.
              </p>
            )}
          </fieldset>
          <div>
            <label
              htmlFor={id + "-time"}
              className="mb-1.5 block text-[13px] font-medium text-foreground"
            >
              Reminder time (IST)
            </label>
            <Input
              type="time"
              id={id + "-time"}
              value={draft.time}
              className="h-11 w-full rounded-lg bg-background px-3.5 text-base tabular-nums sm:h-10 sm:w-44 md:text-sm"
              onChange={(e) => update({ time: e.target.value })}
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            Reviewing this schedule marks the reminder as requested. Browser
            delivery is unavailable. Choose “Keep reminders off” to skip it.
          </p>
        </div>
      );
      nextDisabled = scheduleInvalid;
      next = () => advance({ reminder: "requested" });
      skip = () => advance({ reminder: "off" });
      break;
    case 7:
      content = (
        <OnboardingReviewCard
          draft={draft}
          ruleText={ruleText}
          activeLimit={activeLimit}
          onEdit={confirmation ? undefined : () => update({ step: 1 })}
        />
      );
      next = () => onConfirm(draft);
      skip = () => update({ step: 1 });
      break;
  }
  const title = pages[step][0];
  const primary = [
    "Set up my journal",
    "Continue",
    "Continue",
    "Continue",
    "Continue",
    "Continue",
    "Review my setup",
    "Open my journal",
  ][step];
  const secondary = [
    "Skip setup",
    "Skip for now",
    "Skip for now",
    "Skip, I'll add trades later",
    "Skip for now",
    "Skip for now",
    "Keep reminders off",
    "Edit answers",
  ][step];

  const statusNotice = (
    <div aria-live="polite">
      {(busy || notice) && (
        <p className="rounded-lg border border-border bg-muted/60 px-3.5 py-2.5 text-sm text-foreground">
          {busy ? "Please wait…" : notice}
        </p>
      )}
    </div>
  );

  return (
    <section
      aria-label="Journal setup"
      aria-busy={busy || importBusy}
      className={`tw min-h-dvh font-sans text-foreground ${
        step === 0 ? "bg-muted" : "bg-background"
      }`}
    >
      <fieldset disabled={busy} className="flex min-h-dvh min-w-0 flex-col">
        <header className="flex h-14 w-full items-center justify-between px-5 sm:h-16 sm:px-8">
          <VayuWordmark />
          <div className="flex items-center gap-1.5">
            <ThemeToggleButton />
            {onCancel && step > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="rounded-full px-3 text-muted-foreground hover:text-foreground"
                disabled={!!confirmation || importBusy}
                onClick={() => {
                  if (!importBusy) onCancel();
                }}
                aria-label="Cancel editing and keep your saved setup"
              >
                Cancel
              </Button>
            )}
          </div>
        </header>
        {step > 0 && (
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={1}
            aria-valuemax={7}
            aria-valuenow={step}
            className="h-0.5 w-full bg-border"
          >
            <div
              className="h-full bg-primary transition-[width] duration-200 ease-out motion-reduce:transition-none"
              style={{ width: `${Math.round((step / 7) * 100)}%` }}
            />
          </div>
        )}
        {step === 0 ? (
          <main className="flex flex-1 items-center justify-center px-5 py-8 sm:py-12">
            <div className="w-full max-w-[440px] rounded-xl border border-border bg-card-elevated p-7 shadow-xs sm:p-9">
              <div className="mb-5 inline-flex size-11 items-center justify-center rounded-full bg-chart-area text-primary">
                <VayuMascot className="size-6" />
              </div>
              <h1
                ref={heading}
                tabIndex={-1}
                className="text-balance text-[26px] leading-[1.2] font-semibold tracking-[-0.02em] text-foreground outline-none sm:text-[28px]"
              >
                {title}
              </h1>
              <p className="mt-2.5 text-sm leading-6 text-muted-foreground">
                {pages[step][1]}
              </p>
              <div className="mt-5 space-y-4">
                {statusNotice}
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    className={pillPrimary}
                    onClick={next}
                    disabled={nextDisabled}
                  >
                    {primary}
                    <ArrowRight />
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className={pillSecondary}
                    onClick={skip}
                  >
                    {secondary}
                  </Button>
                </div>
              </div>
            </div>
          </main>
        ) : (
          <main className="mx-auto w-full max-w-[480px] flex-1 px-5 pt-10 pb-14 sm:pt-16 sm:pb-20">
            <h1
              ref={heading}
              tabIndex={-1}
              className="text-balance text-[26px] leading-[1.2] font-semibold tracking-[-0.02em] text-foreground outline-none sm:text-[28px]"
            >
              {title}
            </h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {pages[step][1]}
            </p>
            {step >= 1 && step <= 6 && !confirmation && (
              <button
                type="button"
                data-slot="button"
                disabled={importBusy}
                onClick={() => {
                  if (!importBusy) skip();
                }}
                className="mt-3 inline-flex items-center gap-0.5 rounded text-sm font-medium text-link transition-colors hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {secondary}
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            )}
            <div className="mt-6 space-y-5">
              {content}
              {confirmation && (
                <section
                  aria-label="Saved plan"
                  className="space-y-3 rounded-lg border border-chart-grid bg-chart-area/60 p-4"
                >
                  <h2 className="text-base font-semibold text-foreground">
                    Saved plan
                  </h2>
                  {confirmation.state === "check" ? (
                    <p className="text-sm text-foreground">
                      Vayu couldn’t confirm the save. Check the saved plan
                      before trying again.
                    </p>
                  ) : (
                    <>
                      <p className="text-sm text-foreground">
                        The saved plan differs from your draft.
                      </p>
                      {confirmation.saved ? (
                        <OnboardingReviewCard
                          draft={confirmation.saved}
                          saved
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          No plan was saved.
                        </p>
                      )}
                    </>
                  )}
                </section>
              )}
            </div>
            <div className="mt-7 space-y-4">
              {statusNotice}
              {confirmation?.state === "check" ? (
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    className={pillPrimary}
                    onClick={confirmation.onCheck}
                  >
                    Check saved plan
                  </Button>
                </div>
              ) : confirmation?.state === "compare" ? (
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    className={pillPrimary}
                    onClick={confirmation.onKeepDraft}
                  >
                    Keep my draft
                  </Button>
                  {confirmation.saved && (
                    <Button
                      type="button"
                      variant="secondary"
                      className={pillSecondary}
                      onClick={confirmation.onUseSaved}
                    >
                      Use saved plan
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    variant="secondary"
                    className={pillSecondary}
                    disabled={!!confirmation || importBusy}
                    onClick={() => {
                      if (!importBusy) update({ step: (step - 1) as SetupStep });
                    }}
                  >
                    <ArrowLeft />
                    Back
                  </Button>
                  <Button
                    type="button"
                    className={pillPrimary}
                    onClick={() => {
                      if (!importBusy) next();
                    }}
                    disabled={nextDisabled || importBusy}
                  >
                    {primary}
                    <ArrowRight />
                  </Button>
                </div>
              )}
            </div>
          </main>
        )}
      </fieldset>
    </section>
  );
}
