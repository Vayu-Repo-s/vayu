import { describe, expect, it } from "vitest";
import { cardProposalIdOf } from "@/components/harness/useProposal";
import { SAVE_MODE_LABELS } from "@/components/harness/useSaveMode";

const done = (output: unknown) => ({ state: "output-available", output });

describe("save cards (backend.md §7.18)", () => {
  it("renders at the first staged write only", () => {
    expect(
      cardProposalIdOf(
        "log_trade",
        done({ status: "pending_approval", proposalId: "p1", itemNumber: 1 }),
      ),
    ).toBe("p1");
    expect(
      cardProposalIdOf(
        "record_stayed_out",
        done({ status: "pending_approval", proposalId: "p1", itemNumber: 2 }),
      ),
    ).toBeNull();
  });

  it("ignores writes saved directly and parts still running", () => {
    expect(cardProposalIdOf("log_trade", done({ status: "logged" }))).toBeNull();
    expect(
      cardProposalIdOf("log_trade", {
        state: "input-available",
        output: { status: "pending_approval", proposalId: "p1", itemNumber: 1 },
      }),
    ).toBeNull();
  });

  it("still renders trade-limit and pattern cards", () => {
    expect(cardProposalIdOf("set_trade_limit", done({ proposalId: "t1" }))).toBe("t1");
    expect(cardProposalIdOf("propose_pattern", done({ proposalId: "q1" }))).toBe("q1");
    expect(cardProposalIdOf("propose_pattern", done({ status: "already_saved" }))).toBeNull();
    // A proposalId on another tool's output isn't a card by itself.
    expect(cardProposalIdOf("confirm_save", done({ proposalId: "p1" }))).toBeNull();
  });

  it("names both modes", () => {
    expect(SAVE_MODE_LABELS).toEqual({
      ask: "Ask before saving",
      auto: "Save automatically",
    });
  });
});
