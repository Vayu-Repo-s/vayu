import { describe, expect, it } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import { cardProposalIdOf } from "@/components/harness/useProposal";
import {
  proposedRule,
  ruleResultLabel,
  ruleSlots,
  type RuleResult,
  type RulesList,
  type RuleView,
} from "@/components/harness/useRules";

const done = (output: unknown) => ({ state: "output-available", output });

function rule(overrides: Partial<RuleView> = {}): RuleView {
  return {
    id: "h1" as Id<"habits">,
    kind: "time_cutoff",
    title: "No trades after 2:30",
    sentence: "No new trades after 14:30 (IST)",
    words: "stop trading after 2:30",
    checkNote: "Checked from the time of each fill that opens a position.",
    instrument: null,
    limit: null,
    lotSize: null,
    lots: null,
    expiryDayOnly: false,
    time: { after: "14:30" },
    startDate: "2026-12-01",
    endDate: null,
    status: "active",
    replacesRuleId: null,
    proposedAt: 1,
    activatedAt: 2,
    ...overrides,
  };
}

function result(overrides: Partial<RuleResult> = {}): RuleResult {
  return {
    rule: rule(),
    trackedFrom: "2026-11-30",
    trackedTo: "2026-12-01",
    trackedDays: 2,
    summary: {
      keptDays: 1,
      appliedDays: 1,
      brokenDays: 0,
      unknownDays: 0,
      inProgressDays: 1,
      label: "Kept on all 1 days it applied.",
      brokenDates: [],
      unknownDates: [],
    },
    days: [],
    ...overrides,
  };
}

describe("rules (backend.md §7.19)", () => {
  it("renders a rule card at propose_rule only when it created one", () => {
    expect(cardProposalIdOf("propose_rule", done({ proposalId: "r1" }))).toBe("r1");
    expect(cardProposalIdOf("propose_rule", done({ status: "rule_limit" }))).toBeNull();
    expect(cardProposalIdOf("confirm_rule", done({ proposalId: "r1" }))).toBeNull();
  });

  it("shows slots as N of 5", () => {
    const list: RulesList = { active: [rule()], proposed: [], count: 1, maxActive: 5 };
    expect(ruleSlots(list)).toBe("1 of 5");
    expect(ruleSlots(undefined)).toBeNull();
  });

  it("finds the proposed rule behind a card for its checkNote", () => {
    const pending = rule({ id: "h2" as Id<"habits">, status: "proposed" });
    const list: RulesList = { active: [rule()], proposed: [pending], count: 1, maxActive: 5 };
    expect(proposedRule(list, "h2" as Id<"habits">)?.checkNote).toBe(pending.checkNote);
    expect(proposedRule(list, "h1" as Id<"habits">)).toBeUndefined();
    expect(proposedRule(undefined, "h2" as Id<"habits">)).toBeUndefined();
  });

  it("prefers the trade limit's own label", () => {
    expect(ruleResultLabel(result())).toBe("Kept on all 1 days it applied.");
    expect(
      ruleResultLabel(result({ tradeLimitLabel: "Held the limit on 3 of 4 days." })),
    ).toBe("Held the limit on 3 of 4 days.");
  });
});
