// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type {
  Proposal,
  ProposalState,
  RuleDetails,
  SaveItem,
} from "@/components/harness/useProposal";
import type { RulesState, RuleView } from "@/components/harness/useRules";

type CitedExecutions =
  FunctionReturnType<typeof api.harness.evidence>["executions"];

const mockUseProposal = vi.fn<(id: Id<"proposals">) => ProposalState>();
const mockUseCitedTrades =
  vi.fn<(ids: readonly Id<"executions">[]) => CitedExecutions | undefined>();
const mockUseRules = vi.fn<() => RulesState>();

vi.mock("@/components/harness/useProposal", () => ({
  useProposal: (id: Id<"proposals">) => mockUseProposal(id),
  useCitedTrades: (ids: readonly Id<"executions">[]) => mockUseCitedTrades(ids),
}));

vi.mock("@/components/harness/useRules", () => ({
  proposedRule: (list: RulesState["rules"], habitId: Id<"habits">) =>
    list?.proposed.find((r) => r.id === habitId),
  useRules: () => mockUseRules(),
}));

import { ProposalCard } from "@/components/harness/ProposalCard";

function makeLimitProposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "prop_limit_1" as Id<"proposals">,
    kind: "trade_limit",
    status: "pending",
    title: "Start a daily trade limit of 3",
    summary: "Tracks 3 trades a day from 2 Dec.",
    details: {
      kind: "trade_limit",
      habitId: "hab_1" as Id<"habits">,
      limit: 3,
      startDate: "2026-12-02",
    },
    threadId: "t1",
    actor: { type: "agent", name: "vayu-journal" },
    createdAt: 1_764_500_000_000,
    decidedAt: null,
    decidedVia: null,
    outcome: null,
    editedFrom: null,
    ...overrides,
  };
}

function makePatternProposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "prop_pat_1" as Id<"proposals">,
    kind: "pattern",
    status: "pending",
    title: "Remember this pattern",
    summary: "All 4 INFY trades this month closed at a loss.",
    details: {
      kind: "pattern",
      text: "All 4 INFY trades this month closed at a loss.",
      key: "instrument:INFY",
      executionIds: [
        "ex_1" as Id<"executions">,
        "ex_2" as Id<"executions">,
      ],
    },
    threadId: "t1",
    actor: { type: "agent", name: "vayu-journal" },
    createdAt: 1_764_500_000_000,
    decidedAt: null,
    decidedVia: null,
    outcome: null,
    editedFrom: null,
    ...overrides,
  };
}

function makeSaveItems(): SaveItem[] {
  return [
    {
      action: {
        kind: "log_trade",
        args: {
          executions: [
            {
              symbol: "SECRET_SYMBOL_INTERNAL",
              side: "buy",
              quantity: 100,
              price: 812.4,
              date: "2026-11-25",
            },
          ],
          note: { text: "Gap fill SECRET_ARG_ONLY" },
        },
      },
      title: "Trade",
      lines: [
        "Bought 100 SBIN @ ₹812.4 on 25 Nov at 09:40",
        'Note: "Gap fill"',
      ],
      executionIds: [],
      text: "Gap fill",
    },
    {
      action: {
        kind: "correct_execution",
        args: {
          executionId: "ex_secret_internal" as Id<"executions">,
          changes: { quantity: 40 },
        },
      },
      title: "Correction",
      lines: ["Bought 50 INFY @ ₹1,450 on 25 Nov at 10:15", "Quantity: 50 → 40"],
      executionIds: ["ex_1" as Id<"executions">],
    },
    {
      action: {
        kind: "record_stayed_out",
        args: {
          date: "2026-11-26",
          reason: "Choppy open",
        },
      },
      title: "Stayed out",
      lines: ["Stayed out on 26 Nov", 'Why: "Choppy open"'],
      executionIds: [],
      text: "Choppy open",
    },
  ];
}

function makeSaveProposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "prop_save_1" as Id<"proposals">,
    kind: "save",
    status: "pending",
    title: "Save to your journal",
    summary:
      "Saves 1 trade entry, 1 correction and 1 stayed-out day. Nothing is written until you approve.",
    details: {
      kind: "save",
      items: makeSaveItems(),
      proposalUserOrder: 3,
    },
    threadId: "t1",
    actor: { type: "agent", name: "vayu-journal" },
    createdAt: 1_764_500_000_000,
    decidedAt: null,
    decidedVia: null,
    outcome: null,
    editedFrom: null,
    ...overrides,
  };
}

function makeRuleProposal(
  ruleOverrides: Partial<RuleDetails["rule"]> = {},
  overrides: Partial<Proposal> = {},
  detailsOverrides: Partial<Omit<RuleDetails, "kind" | "rule">> = {},
): Proposal {
  return {
    id: "prop_rule_1" as Id<"proposals">,
    kind: "rule",
    status: "pending",
    title: "New rule: NIFTY size cap",
    summary: "Position size at most 150 units (2 lots of 75) in any NIFTY instrument, tracked from 2 Dec.",
    details: {
      kind: "rule",
      habitId: "hab_rule_1" as Id<"habits">,
      rule: {
        ruleKind: "max_size",
        title: "NIFTY size cap",
        sentence:
          "Position size at most 150 units (2 lots of 75) in any NIFTY instrument",
        words: "never hold more than 2 lots of nifty",
        instrument: { match: "underlying", value: "NIFTY" },
        limit: 150,
        lotSize: 75,
        expiryDayOnly: false,
        ...ruleOverrides,
      },
      startDate: "2026-12-02",
      ...detailsOverrides,
    },
    threadId: "t1",
    actor: { type: "agent", name: "vayu-journal" },
    createdAt: 1_764_500_000_000,
    decidedAt: null,
    decidedVia: null,
    outcome: null,
    editedFrom: null,
    ...overrides,
  };
}

function makeProposedRuleView(overrides: Partial<RuleView> = {}): RuleView {
  return {
    id: "hab_rule_1" as Id<"habits">,
    kind: "max_size",
    title: "NIFTY size cap",
    sentence:
      "Position size at most 150 units (2 lots of 75) in any NIFTY instrument",
    words: "never hold more than 2 lots of nifty",
    checkNote:
      "Checked against the largest open position in each instrument during the day, from your fills.",
    instrument: { match: "underlying", value: "NIFTY" },
    limit: 150,
    lotSize: 75,
    lots: 2,
    expiryDayOnly: false,
    time: null,
    startDate: "2026-12-02",
    endDate: null,
    status: "proposed",
    replacesRuleId: null,
    proposedAt: 1_764_500_000_000,
    activatedAt: null,
    ...overrides,
  };
}

function makeState(overrides: Partial<ProposalState> = {}): ProposalState {
  return {
    proposal: makePatternProposal(),
    approve: vi.fn(async () => true),
    decline: vi.fn(async () => true),
    busy: null,
    error: null,
    clearError: vi.fn(),
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

async function renderCard(
  state: ProposalState,
  trades: CitedExecutions | undefined = [],
  rulesList: RulesState["rules"] = undefined,
) {
  mockUseProposal.mockReturnValue(state);
  mockUseCitedTrades.mockReturnValue(trades);
  mockUseRules.mockReturnValue({
    rules: rulesList,
    stop: vi.fn(async () => null),
    busy: null,
    error: null,
    clearError: vi.fn(),
  });
  await act(async () => {
    root.render(
      createElement(ProposalCard, {
        proposalId: (state.proposal?.id ?? "prop_pat_1") as Id<"proposals">,
      }),
    );
  });
}

describe("ProposalCard", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders narrowed trade_limit proposals unchanged and approves or declines", async () => {
    const approve = vi.fn(async () => true);
    await renderCard(
      makeState({
        proposal: makeLimitProposal(),
        approve,
      }),
    );

    expect(host.textContent).toContain("Start a daily trade limit of 3");
    expect(host.textContent).toContain("3 trades a day");
    const approveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Approve",
    )!;
    await act(async () => {
      approveBtn.click();
    });
    expect(approve).toHaveBeenCalledWith();
  });

  it("renders pattern proposal text, expandable cited trades (incl. deleted), and approves/declines", async () => {
    const approve = vi.fn(async () => true);
    const decline = vi.fn(async () => true);
    const trades: CitedExecutions = [
      {
        id: "ex_1" as Id<"executions">,
        symbol: "INFY",
        exchange: "NSE",
        side: "buy",
        quantity: 50,
        price: 1450,
        tradingDate: "2026-11-26",
        executedAt: 1_764_132_300_000,
        timeIst: "10:15:00",
        source: "zerodha_csv",
        status: "active",
        broker: null,
        correctedFields: [],
        original: {
          symbol: "INFY",
          exchange: "NSE",
          side: "buy",
          quantity: 50,
          price: 1450,
          tradingDate: "2026-11-26",
          executedAt: 1_764_132_300_000,
        },
        mergedInto: null,
        warnings: [],
      },
      null,
    ];

    await renderCard(
      makeState({ proposal: makePatternProposal(), approve, decline }),
      trades,
    );

    expect(host.textContent).toContain("Remember this pattern");
    expect(host.textContent).toContain(
      "All 4 INFY trades this month closed at a loss.",
    );

    const citeToggle = host.querySelector<HTMLButtonElement>(
      'button[aria-expanded="false"]',
    )!;
    expect(citeToggle.textContent).toContain("2 cited trades");
    await act(async () => {
      citeToggle.click();
    });
    expect(host.textContent).toContain("Buy 50 INFY");
    expect(host.textContent).toContain("(NSE)");
    expect(host.textContent).toContain("No longer in your journal");

    const approveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Approve",
    )!;
    const declineBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Not now",
    )!;
    await act(async () => {
      approveBtn.click();
      declineBtn.click();
    });
    expect(approve).toHaveBeenCalledWith();
    expect(decline).toHaveBeenCalledTimes(1);
  });

  it("supports inline editing of pattern wording (1-200 chars), Escape cancel, and server errors", async () => {
    const approve = vi.fn(async () => true);
    const clearError = vi.fn();

    await renderCard(
      makeState({
        proposal: makePatternProposal(),
        approve,
        clearError,
      }),
    );

    const editBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Edit"),
    )!;
    await act(async () => {
      editBtn.click();
    });

    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textarea.value).toBe(
      "All 4 INFY trades this month closed at a loss.",
    );

    const setValue = (next: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      setter.call(textarea, next);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    };

    await act(async () => {
      setValue("   ");
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "1–200 characters",
    );
    expect(approve).not.toHaveBeenCalled();

    await act(async () => {
      setValue("Skip INFY swings after two red days");
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(approve).toHaveBeenCalledWith({
      text: "Skip INFY swings after two red days",
    });

    const reopenedEditBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Edit"),
    )!;
    await act(async () => {
      reopenedEditBtn.click();
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
    });
    expect(host.querySelector("textarea")).toBeNull();

    const approveFail = vi.fn(async () => false);
    clearError.mockClear();
    await renderCard(
      makeState({
        proposal: makePatternProposal(),
        approve: approveFail,
        clearError,
      }),
    );
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Edit"))!
        .click();
    });
    expect(clearError).toHaveBeenCalledTimes(1);

    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await renderCard(
      makeState({
        proposal: makePatternProposal(),
        approve: approveFail,
        error: "That pattern is already in memory.",
        clearError,
      }),
    );
    expect(host.querySelector("textarea")).toBeTruthy();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "That pattern is already in memory.",
    );
  });

  it("displays decided pattern states: Edited and approved, via chat, and superseded outcomes", async () => {
    await renderCard(
      makeState({
        proposal: makePatternProposal({
          status: "approved",
          decidedVia: "chat",
          summary: "Avoid INFY reversals",
          details: {
            kind: "pattern",
            text: "Avoid INFY reversals",
            executionIds: [],
            patternId: "pat_1" as Id<"patterns">,
          },
          outcome: "Saved to memory.",
          editedFrom: { text: "INFY losses" },
        }),
      }),
    );

    expect(host.textContent).toContain("Edited and approved");
    expect(host.textContent).toContain("via chat");
    expect(host.textContent).toContain("Avoid INFY reversals");
    expect(host.textContent).toContain("Saved to memory.");
    expect(host.textContent).toContain("INFY losses");

    await renderCard(
      makeState({
        proposal: makePatternProposal({
          status: "superseded",
          outcome: "Already in memory.",
        }),
      }),
    );
    expect(host.textContent).toContain("Replaced");
    expect(host.textContent).toContain("Already in memory.");
  });

  it("renders save item rows without leaking action args and shows optional existing trades", async () => {
    const trades: CitedExecutions = [
      {
        id: "ex_1" as Id<"executions">,
        symbol: "INFY",
        exchange: "NSE",
        side: "buy",
        quantity: 50,
        price: 1450,
        tradingDate: "2026-11-25",
        executedAt: 1_764_045_900_000,
        timeIst: "10:15:00",
        source: "zerodha_csv",
        status: "active",
        broker: null,
        correctedFields: [],
        original: {
          symbol: "INFY",
          exchange: "NSE",
          side: "buy",
          quantity: 50,
          price: 1450,
          tradingDate: "2026-11-25",
          executedAt: 1_764_045_900_000,
        },
        mergedInto: null,
        warnings: [],
      },
    ];

    await renderCard(
      makeState({ proposal: makeSaveProposal() }),
      trades,
    );

    expect(host.textContent).toContain("Save to your journal");
    expect(host.textContent).toContain("Nothing is written until you approve.");
    expect(host.textContent).toContain("Trade");
    expect(host.textContent).toContain("Bought 100 SBIN @ ₹812.4 on 25 Nov at 09:40");
    expect(host.textContent).toContain("Correction");
    expect(host.textContent).toContain("Quantity: 50 → 40");
    expect(host.textContent).toContain("Stayed out");

    // Must never render raw action or action.args values.
    expect(host.innerHTML).not.toContain("SECRET_SYMBOL_INTERNAL");
    expect(host.innerHTML).not.toContain("SECRET_ARG_ONLY");
    expect(host.innerHTML).not.toContain("ex_secret_internal");
    expect(host.innerHTML).not.toContain("correct_execution");
    expect(host.innerHTML).not.toContain("record_stayed_out");

    const citeToggle = host.querySelector<HTMLButtonElement>(
      'button[aria-expanded="false"]',
    )!;
    expect(citeToggle.textContent).toContain("1 existing trade");
    await act(async () => {
      citeToggle.click();
    });
    expect(host.textContent).toContain("Buy 50 INFY");
  });

  it("edits save items (changed-only skip/text payload), validates 1-2000 chars, supports Escape, and surfaces errors", async () => {
    const approve = vi.fn(async () => true);
    const clearError = vi.fn();

    await renderCard(
      makeState({
        proposal: makeSaveProposal(),
        approve,
        clearError,
      }),
    );

    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Edit"))!
        .click();
    });

    // Only items with `text` have a textarea (item 0 & item 2; correction item 1 has none).
    const textareas = host.querySelectorAll<HTMLTextAreaElement>("textarea");
    expect(textareas).toHaveLength(2);

    // Leave out item 2 ("Stayed out"), keep item 1 unchanged, reword item 0.
    const leaveOutBtns = Array.from(
      host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
    );
    expect(leaveOutBtns).toHaveLength(3);
    await act(async () => {
      leaveOutBtns[2]!.click();
    });

    const setTextarea = (el: HTMLTextAreaElement, next: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      setter.call(el, next);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    // Empty wording is rejected cleanly.
    await act(async () => {
      setTextarea(textareas[0]!, "   ");
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "1–2,000",
    );
    expect(approve).not.toHaveBeenCalled();

    // > 2000 chars is rejected cleanly.
    await act(async () => {
      setTextarea(textareas[0]!, "a".repeat(2001));
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "2,000",
    );
    expect(approve).not.toHaveBeenCalled();

    // Valid edit submits only changed items (0 reworded, 2 skipped; 1 omitted).
    await act(async () => {
      setTextarea(textareas[0]!, "Gap fill, entered late");
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(approve).toHaveBeenCalledWith({
      items: [
        { index: 0, text: "Gap fill, entered late" },
        { index: 2, skip: true },
      ],
    });

    // Reopen Edit and cancel with Escape; reopens clean without server closure.
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Edit"))!
        .click();
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
    });
    expect(host.querySelector("textarea")).toBeNull();

    // Backend error on approve keeps the card pending and shows the message.
    const approveFail = vi.fn(async () => false);
    await renderCard(
      makeState({
        proposal: makeSaveProposal(),
        approve: approveFail,
        error: "Item 2 (correction) can't be saved: Execution was deleted.",
        clearError,
      }),
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Item 2 (correction) can't be saved: Execution was deleted.",
    );
  });

  it("blocks Approve when every save item is left out and offers Not now", async () => {
    const approve = vi.fn(async () => true);
    const decline = vi.fn(async () => true);

    await renderCard(
      makeState({
        proposal: makeSaveProposal(),
        approve,
        decline,
      }),
    );

    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Edit"))!
        .click();
    });

    const leaveOutBtns = Array.from(
      host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
    );
    await act(async () => {
      for (const btn of leaveOutBtns) btn.click();
    });

    expect(host.textContent).toContain(
      "Every item is left out. Keep at least one item, or choose Not now.",
    );
    const submitBtn = host.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    expect(submitBtn.getAttribute("aria-disabled")).toBe("true");

    await act(async () => {
      submitBtn.click();
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(approve).not.toHaveBeenCalled();

    const notNowBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Not now",
    )!;
    await act(async () => {
      notNowBtn.click();
    });
    expect(decline).toHaveBeenCalledTimes(1);
  });

  it("renders decided save cards for approved (saved/skipped/originalText), typed-yes chat settlement, and declined states", async () => {
    const [trade, , stayedOut] = makeSaveItems();
    const pendingState = makeState({
      proposal: makeSaveProposal({
        details: {
          kind: "save",
          items: [trade, stayedOut],
          proposalUserOrder: 3,
        },
      }),
    });
    await renderCard(pendingState);

    // Reactive settlement via typed "yes" in chat (`decidedVia: "chat"`).
    await renderCard(
      makeState({
        proposal: makeSaveProposal({
          status: "approved",
          decidedVia: "chat",
          summary: "Saved 1 trade entry.",
          outcome: "Saved 1 of 2 to your journal (1 trade entry).",
          details: {
            kind: "save",
            items: [
              {
                ...trade,
                lines: [
                  "Bought 100 SBIN @ ₹812.4 on 25 Nov at 09:40",
                  'Note: "Gap fill, entered late"',
                ],
                text: "Gap fill, entered late",
                originalText: "Gap fill",
                saved: true,
              },
              {
                ...stayedOut,
                skipped: true,
              },
            ],
            proposalUserOrder: 3,
          },
        }),
      }),
    );

    expect(host.textContent).toContain("Edited and approved");
    expect(host.textContent).toContain("via chat");
    expect(host.textContent).toContain(
      "Saved 1 of 2 to your journal (1 trade entry).",
    );
    expect(host.textContent).toContain("Saved");
    expect(host.textContent).toContain("Left out");
    expect(host.textContent).toContain('Originally "Gap fill"');

    await renderCard(
      makeState({
        proposal: makeSaveProposal({
          status: "declined",
          decidedVia: "card",
          outcome: "Nothing was saved.",
        }),
      }),
    );
    expect(host.textContent).toContain("Declined");
    expect(host.textContent).toContain("Nothing was saved.");
  });

  it("renders rule proposals (words, sentence, startDate, replaces, checkNote) and shows 5-rule cap error", async () => {
    const proposal = makeRuleProposal(
      {},
      { title: 'Change the rule "Old NIFTY cap"' },
      { replaces: { habitId: "hab_old" as Id<"habits">, title: "Old NIFTY cap" } },
    );
    const rulesList: RulesState["rules"] = {
      active: [],
      proposed: [makeProposedRuleView()],
      count: 5,
      maxActive: 5,
    };

    await renderCard(
      makeState({
        proposal,
        error: "You already track 5 rules. Stop one before starting a new rule.",
      }),
      [],
      rulesList,
    );

    expect(host.textContent).toContain('Change the rule "Old NIFTY cap"');
    expect(host.textContent).toContain("never hold more than 2 lots of nifty");
    expect(host.textContent).toContain(
      "Position size at most 150 units (2 lots of 75) in any NIFTY instrument",
    );
    expect(host.textContent).toContain("2 Dec");
    expect(host.textContent).toContain('Stops “Old NIFTY cap” the day before');
    expect(host.textContent).toContain(
      "Checked against the largest open position in each instrument during the day, from your fills.",
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "You already track 5 rules.",
    );
  });

  it("edits rule proposals by kind (lots preview, units, instrument limit, cooldown, time_cutoff side removal) and displays editedFrom.rule", async () => {
    const approveLots = vi.fn(async () => true);
    await renderCard(
      makeState({
        proposal: makeRuleProposal(),
        approve: approveLots,
      }),
    );

    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Edit"))!
        .click();
    });
    expect(host.textContent).toContain("150 units (2 lots of 75)");

    const setInputValue = (el: HTMLInputElement, next: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(el, next);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    const lotInput = host.querySelector<HTMLInputElement>('input[type="number"]')!;
    await act(async () => {
      setInputValue(lotInput, "3");
    });
    expect(host.textContent).toContain("225 units (3 lots of 75)");

    const titleInput = host.querySelector<HTMLInputElement>('input[type="text"]')!;
    await act(async () => {
      setInputValue(titleInput, "Strict NIFTY lots");
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(approveLots).toHaveBeenCalledWith({
      title: "Strict NIFTY lots",
      lots: 3,
    });

    // time_cutoff: remove one side and validate that at least one side stays.
    const approveTime = vi.fn(async () => true);
    const timeProposal = makeRuleProposal({
      ruleKind: "time_cutoff",
      title: "Session window",
      sentence: "No new trades before 09:30 or after 14:30 (IST)",
      limit: undefined,
      lotSize: undefined,
      time: { before: "09:30", after: "14:30" },
    });
    await renderCard(makeState({ proposal: timeProposal, approve: approveTime }));
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Edit"))!
        .click();
    });

    const removeBefore = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove before cut-off time"]',
    )!;
    const removeAfter = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove after cut-off time"]',
    )!;
    await act(async () => {
      removeBefore.click();
      removeAfter.click();
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "at least one cut-off time",
    );
    expect(approveTime).not.toHaveBeenCalled();

    const afterInput = Array.from(
      host.querySelectorAll<HTMLInputElement>('input[type="time"]'),
    )[1]!;
    await act(async () => {
      setInputValue(afterInput, "15:00");
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(approveTime).toHaveBeenCalledWith({
      before: "",
      after: "15:00",
    });

    // loss_cooldown: enforces 1-240 minutes
    const approveCooldown = vi.fn(async () => true);
    const cooldownProposal = makeRuleProposal({
      ruleKind: "loss_cooldown",
      title: "Pause after loss",
      sentence: "No new trade within 30 minutes after a losing exit",
      limit: 30,
      lotSize: undefined,
    });
    await renderCard(
      makeState({ proposal: cooldownProposal, approve: approveCooldown }),
    );
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Edit"))!
        .click();
    });
    await act(async () => {
      setInputValue(
        host.querySelector<HTMLInputElement>('input[type="number"]')!,
        "300",
      );
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("240");
    expect(approveCooldown).not.toHaveBeenCalled();

    // Decided state with editedFrom.rule
    await renderCard(
      makeState({
        proposal: makeRuleProposal(
          {
            title: "Strict NIFTY lots",
            sentence:
              "Position size at most 225 units (3 lots of 75) in any NIFTY instrument",
            limit: 225,
          },
          {
            status: "approved",
            decidedVia: "chat",
            outcome: 'Tracking "Strict NIFTY lots" from 2 Dec.',
            editedFrom: {
              rule: {
                title: "NIFTY size cap",
                sentence:
                  "Position size at most 150 units (2 lots of 75) in any NIFTY instrument",
                startDate: "2026-12-01",
              },
            },
          },
          { startDate: "2026-12-02" },
        ),
      }),
    );

    expect(host.textContent).toContain("Edited and approved");
    expect(host.textContent).toContain("via chat");
    expect(host.textContent).toContain("Vayu proposed:");
    expect(host.textContent).toContain(
      "Position size at most 150 units (2 lots of 75) in any NIFTY instrument",
    );
    expect(host.textContent).toContain("NIFTY size cap");
  });
});
