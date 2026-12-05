import { describe, expect, it } from "vitest";
import { newOnboardingDraft } from "./OnboardingReviewCard";
import {
  fromAnswers,
  parseLossLimit,
  savedPlan,
  toAnswers,
  toApiStep,
  toUiStep,
  type JournalSetup,
  type ProfileView,
} from "@/lib/onboarding";

describe("onboarding API boundary (backend.md §7.9)", () => {
  it("maps UI ids, ISO weekdays and steps to the backend's", () => {
    const answers = toAnswers({
      ...newOnboardingDraft(),
      step: 5,
      style: "swing",
      instruments: ["equity", "options"],
      focus: "follow_exits",
      tradeLimit: "4",
      lossLimit: "1,25,000.50",
      weekdays: [1, 5, 6, 7],
      time: "16:30",
      reminder: "requested",
    });
    expect(answers).toEqual({
      tradingStyle: "swing_trading",
      instruments: ["stocks", "options"],
      focus: "follow_exit_rules",
      tradeLimit: 4,
      lossLimitRupees: 125000.5,
      reminder: { enabled: true, weekdays: [0, 1, 5, 6], time: "16:30" },
    });
    expect(toApiStep(0)).toBe(1);
    expect(toApiStep(6)).toBe(7);
    expect(toUiStep(7)).toBe(6);
    expect(toApiStep(3)).toBe(4);
    expect(toApiStep(7)).toBe(8);
    expect(toUiStep(4)).toBe(3);
    expect(toUiStep(8)).toBe(7);
    expect(toUiStep(99)).toBe(7);
    expect(toUiStep(1)).toBe(0);
  });

  it("sends skipped and invalid fields as absent, and a kept-off reminder as disabled", () => {
    const answers = toAnswers({
      ...newOnboardingDraft(),
      instruments: [],
      tradeLimit: "21",
      lossLimit: "12.345",
    });
    expect(answers).toEqual({
      reminder: { enabled: false, weekdays: [1, 2, 3, 4, 5], time: "16:30" },
    });
    expect(toAnswers({ ...newOnboardingDraft(), instruments: ["exploring"] }).instruments).toEqual(["exploring"]);
    expect(parseLossLimit("0")).toBeUndefined();
    expect(parseLossLimit("1,00,00,001")).toBeUndefined();
    expect(parseLossLimit("1,00,00,000")).toBe(10000000);
  });

  it("sends stop tracking instead of a number, and resumes it", () => {
    const stop = toAnswers({ ...newOnboardingDraft(), tradeLimit: "3", stopTradeLimit: true });
    expect(stop.stopTradeLimit).toBe(true);
    expect(stop.tradeLimit).toBeUndefined();
    expect(fromAnswers(stop, 6)).toMatchObject({ stopTradeLimit: true, tradeLimit: "" });
    expect(toAnswers({ ...newOnboardingDraft(), tradeLimit: "3" }).stopTradeLimit).toBeUndefined();
  });

  it("round-trips a saved draft for resume", () => {
    const draft = {
      ...newOnboardingDraft(),
      step: 4 as const,
      style: "day" as const,
      instruments: ["futures" as const],
      focus: "fewer_unplanned" as const,
      tradeLimit: "3",
      lossLimit: "2500",
      weekdays: [2, 7],
      time: "09:05",
      reminder: "requested" as const,
    };
    expect(fromAnswers(toAnswers(draft), 4)).toEqual(draft);
  });

  it("builds the saved plan from the profile and this journal's limits", () => {
    const profile = {
      tradingStyle: "scalping",
      instruments: ["exploring"],
      focus: "review_setups",
      reflectionPrompt: { focus: "review_setups", question: "Which setups worked, and which didn't?" },
      reminder: { status: "off", weekdays: [], time: null, timezone: "Asia/Kolkata", delivery: "not_available" },
      saveMode: "ask",
      updatedAt: 1,
    } as ProfileView;
    const setup = {
      tradeLimit: { active: { limit: 5, status: "active" }, proposal: null, ruleText: "rule" },
      lossLimit: { rupees: 1500.5, setAt: 1, tracking: "unavailable", trackingNote: "" },
      hasActivity: true,
    } as unknown as JournalSetup;
    const plan = savedPlan(profile, setup);
    expect(plan).toMatchObject({
      step: 7,
      style: "scalping",
      instruments: ["exploring"],
      focus: "review_setups",
      tradeLimit: "5",
      lossLimit: "1500.50",
      reminder: "off",
    });
  });
});
