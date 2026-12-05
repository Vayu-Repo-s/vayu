import { describe, expect, it } from "vitest";
import { memoryCounts, type MemoryView } from "@/components/harness/useMemory";
import { PROPOSAL_TOOLS, proposalIdOf } from "@/components/harness/useProposal";

describe("memoryCounts", () => {
  it("is null while loading", () => {
    expect(memoryCounts(undefined)).toBeNull();
  });

  it("counts active rules only, and every pattern", () => {
    const memory = {
      rules: [{ status: "active" }, { status: "stopped" }],
      patterns: [{}, {}, {}],
      limits: { maxPatterns: 20, maxPatternText: 200 },
    } as unknown as MemoryView;
    expect(memoryCounts(memory)).toEqual({ rules: 1, patterns: 3 });
  });
});

describe("pattern cards", () => {
  it("propose_pattern parts get a card, like set_trade_limit", () => {
    expect(PROPOSAL_TOOLS.has("propose_pattern")).toBe(true);
    expect(PROPOSAL_TOOLS.has("set_trade_limit")).toBe(true);
    expect(PROPOSAL_TOOLS.has("confirm_pattern")).toBe(false);
  });

  it("reads the proposalId from a finished propose_pattern part", () => {
    expect(
      proposalIdOf({ state: "output-available", output: { proposalId: "p1" } }),
    ).toBe("p1");
    // already_saved / memory_full answers carry no card.
    expect(
      proposalIdOf({ state: "output-available", output: { status: "already_saved" } }),
    ).toBeNull();
  });
});
