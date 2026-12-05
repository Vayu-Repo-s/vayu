import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import {
  newOnboardingDraft,
  type OnboardingDraft,
  type SetupStep,
} from "@/components/OnboardingReviewCard";

/**
 * The boundary between the onboarding screens (`OnboardingDraft`, design.md
 * "Journal onboarding") and the backend (`api.onboarding.*`, backend.md §7.9).
 *
 * - UI steps are 0–7 (welcome … review, import after instruments); API steps are 1–8.
 * - UI weekdays are ISO 1–7 (Mon = 1, Sun = 7); API weekdays are 0–6 (Sun = 0).
 * - UI ids `day`/`swing`/`position`, `equity`, `fewer_unplanned`/`follow_exits`
 *   map to the backend's longer ids.
 * - A blank or invalid optional field is sent as absent (skipped).
 */

export type Answers = FunctionArgs<typeof api.onboarding.saveDraft>["answers"];
export type OnboardingState = FunctionReturnType<typeof api.onboarding.get>;
export type ProfileView = OnboardingState["profile"];
export type JournalSetup = FunctionReturnType<typeof api.onboarding.journalSetup>;

type ApiStyle = NonNullable<Answers["tradingStyle"]>;
type ApiInstrument = NonNullable<Answers["instruments"]>[number];
type ApiFocus = NonNullable<Answers["focus"]>;
type UiStyle = NonNullable<OnboardingDraft["style"]>;
type UiInstrument = OnboardingDraft["instruments"][number];
type UiFocus = NonNullable<OnboardingDraft["focus"]>;

const STYLE: Record<UiStyle, ApiStyle> = {
  day: "day_trading",
  scalping: "scalping",
  swing: "swing_trading",
  position: "position_trading",
  mixed: "mixed",
};
const INSTRUMENT: Record<UiInstrument, ApiInstrument> = {
  equity: "stocks",
  options: "options",
  futures: "futures",
  exploring: "exploring",
};
const FOCUS: Record<UiFocus, ApiFocus> = {
  fewer_unplanned: "fewer_unplanned_trades",
  log_consistently: "log_consistently",
  review_setups: "review_setups",
  follow_exits: "follow_exit_rules",
};

function invert<K extends string, V extends string>(m: Record<K, V>) {
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k])) as Record<V, K>;
}
const STYLE_UI = invert(STYLE);
const INSTRUMENT_UI = invert(INSTRUMENT);
const FOCUS_UI = invert(FOCUS);

/** ISO weekday (Mon 1 … Sun 7) → API weekday (Sun 0 … Sat 6). */
export const toApiWeekday = (iso: number) => iso % 7;
/** API weekday (Sun 0 … Sat 6) → ISO weekday (Mon 1 … Sun 7). */
export const toIsoWeekday = (d: number) => (d === 0 ? 7 : d);

export const toApiStep = (step: SetupStep) => step + 1;
export function toUiStep(step: number): SetupStep {
  return Math.min(7, Math.max(0, Math.round(step) - 1)) as SetupStep;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Whole 1–20, or undefined when blank or invalid. */
export function parseTradeLimit(text: string): number | undefined {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 1 && n <= 20 ? n : undefined;
}

/** Positive rupees (Indian grouping allowed), ≤ 2 decimals, ≤ ₹1 crore; undefined when blank or invalid. */
export function parseLossLimit(text: string): number | undefined {
  const t = text.trim();
  if (!/^(?:\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(t)) return undefined;
  const n = Number(t.replaceAll(",", ""));
  return n > 0 && n <= 1_00_00_000 ? n : undefined;
}

/** The screens' draft as backend answers. Skipped or invalid fields are left out. */
export function toAnswers(draft: OnboardingDraft): Answers {
  const a: Answers = {};
  if (draft.style) a.tradingStyle = STYLE[draft.style];
  if (draft.instruments.length)
    a.instruments = draft.instruments.includes("exploring")
      ? ["exploring"]
      : draft.instruments.map((i) => INSTRUMENT[i]);
  if (draft.focus) a.focus = FOCUS[draft.focus];
  const tradeLimit = parseTradeLimit(draft.tradeLimit);
  // Stopping and a new number are exclusive (bad_request together).
  if (draft.stopTradeLimit) a.stopTradeLimit = true;
  else if (tradeLimit !== undefined) a.tradeLimit = tradeLimit;
  const loss = parseLossLimit(draft.lossLimit);
  if (loss !== undefined) a.lossLimitRupees = loss;
  const weekdays = [...new Set(draft.weekdays.map(toApiWeekday))].sort((x, y) => x - y);
  if (draft.reminder === "requested" && weekdays.length && TIME.test(draft.time))
    a.reminder = { enabled: true, weekdays, time: draft.time };
  else if (TIME.test(draft.time))
    // Off, but keep the chosen schedule so Back/resume shows it again.
    a.reminder = { enabled: false, weekdays, time: draft.time };
  return a;
}

function formatRupeesInput(rupees: number) {
  return Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2);
}

/** Backend answers (a saved draft) as the screens' draft. */
export function fromAnswers(answers: Answers, step: SetupStep): OnboardingDraft {
  const base = newOnboardingDraft();
  const reminder = answers.reminder;
  const weekdays = reminder ? reminder.weekdays.map(toIsoWeekday).sort((x, y) => x - y) : base.weekdays;
  return {
    step,
    style: answers.tradingStyle ? STYLE_UI[answers.tradingStyle] : null,
    instruments: (answers.instruments ?? []).map((i) => INSTRUMENT_UI[i]),
    focus: answers.focus ? FOCUS_UI[answers.focus] : null,
    tradeLimit: answers.tradeLimit !== undefined && !answers.stopTradeLimit ? String(answers.tradeLimit) : "",
    stopTradeLimit: answers.stopTradeLimit === true,
    lossLimit: answers.lossLimitRupees !== undefined ? formatRupeesInput(answers.lossLimitRupees) : "",
    weekdays: reminder && weekdays.length ? weekdays : base.weekdays,
    time: reminder?.time ?? base.time,
    reminder: reminder?.enabled ? "requested" : "off",
  };
}

/** The saved plan (profile + this journal's limits) in the screens' shape, for the preferences dialog. */
export function savedPlan(profile: ProfileView, setup: JournalSetup | undefined): OnboardingDraft {
  const answers: Answers = {};
  if (profile.tradingStyle) answers.tradingStyle = profile.tradingStyle;
  if (profile.instruments) answers.instruments = profile.instruments;
  if (profile.focus) answers.focus = profile.focus;
  if (profile.reminder.time)
    answers.reminder = {
      enabled: profile.reminder.status === "requested",
      weekdays: profile.reminder.weekdays,
      time: profile.reminder.time,
    };
  const active = setup?.tradeLimit.active;
  if (active && active.status === "active") answers.tradeLimit = active.limit;
  if (setup?.lossLimit.rupees != null) answers.lossLimitRupees = setup.lossLimit.rupees;
  return fromAnswers(answers, 7);
}
