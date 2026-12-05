// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import { ConfirmProvider } from "@/components/JournalUI";
import type { MemoryState, MemoryView } from "@/components/harness/useMemory";
import type {
  RulePeriod,
  RuleResult,
  RulesState,
  RuleView,
} from "@/components/harness/useRules";

const openJournalId = "journal_open" as Id<"journals">;

vi.mock("@/components/JournalContext", () => ({
  useJournalId: () => openJournalId,
}));

import { MemoryPanel } from "@/components/harness/MemoryPanel";

function makeMemory(overrides: Partial<MemoryView> = {}): MemoryView {
  return {
    rules: [],
    patterns: [],
    limits: { maxPatterns: 20, maxPatternText: 200 },
    ...overrides,
  };
}

function makeMemoryState(overrides: Partial<MemoryState> = {}): MemoryState {
  return {
    memory: makeMemory(),
    updatePattern: vi.fn(async () => true),
    deletePattern: vi.fn(async () => true),
    busy: null,
    error: null,
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeRuleView(overrides: Partial<RuleView> = {}): RuleView {
  return {
    id: "h1" as Id<"habits">,
    kind: "daily_trade_limit",
    title: "Max 3 trades a day",
    sentence: "At most 3 trades a day",
    words: null,
    checkNote: "Checked per day.",
    instrument: null,
    limit: 3,
    lotSize: null,
    lots: null,
    expiryDayOnly: false,
    time: null,
    startDate: "2026-11-10",
    endDate: null,
    status: "active",
    replacesRuleId: null,
    proposedAt: 1000,
    activatedAt: 1001,
    ...overrides,
  };
}

function makeRulesState(overrides: Partial<RulesState> = {}): RulesState {
  return {
    rules: {
      active: [],
      proposed: [],
      count: 0,
      maxActive: 5,
    },
    stop: vi.fn(async () => null),
    busy: null,
    error: null,
    clearError: vi.fn(),
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

async function flushFrames() {
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}

async function renderMemory(
  memoryState: MemoryState,
  opts: {
    rulesState?: RulesState;
    ruleWeek?: RulePeriod;
    inspectedRuleWeek?: RulePeriod;
    onInspectWeekRange?: (
      range: { fromDate: string; toDate: string } | null,
    ) => void;
    onOpenDay?: (date: string) => void;
  } = {},
) {
  const onOpenDay = opts.onOpenDay ?? vi.fn<(date: string) => void>();
  await act(async () => {
    root.render(
      createElement(
        ConfirmProvider,
        null,
        createElement(MemoryPanel, {
          memoryState,
          rulesState: opts.rulesState,
          ruleWeek: opts.ruleWeek,
          inspectedRuleWeek: opts.inspectedRuleWeek,
          onInspectWeekRange: opts.onInspectWeekRange,
          onOpenDay,
        }),
      ),
    );
  });
  return onOpenDay;
}

describe("MemoryPanel", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const proto = HTMLDialogElement.prototype;
    proto.showModal = function () {
      this.setAttribute("open", "");
    };
    proto.close = function () {
      this.removeAttribute("open");
    };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders a loading skeleton and calm empty states with 0 of 5 slots and no Add button", async () => {
    await renderMemory(makeMemoryState({ memory: undefined }));
    expect(
      host.querySelector('[role="status"]')?.getAttribute("aria-label"),
    ).toBe("Loading memory");

    await renderMemory(makeMemoryState({ memory: makeMemory() }), {
      rulesState: makeRulesState(),
    });
    expect(host.textContent).toContain("No active rules");
    expect(host.textContent).toContain("0 of 5");
    expect(host.textContent).toContain("0 of 20");
    expect(host.textContent).toContain(
      "Patterns appear here after a review, when Vayu suggests one and you approve it.",
    );
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it("renders the active rule's 5-week track record and stopped rule change history across rule kinds", async () => {
    await renderMemory(
      makeMemoryState({
        memory: makeMemory({
          rules: [
            {
              id: "h1" as Id<"habits">,
              kind: "daily_trade_limit",
              text: "At most 3 trades a day",
              title: "Max 3 trades a day",
              limit: 3,
              startDate: "2026-11-10",
              endDate: null,
              status: "active",
              weeks: [
                { fromDate: "2026-11-02", toDate: "2026-11-08", result: "not_tracked", trackedDays: 0, daysOver: [] },
                { fromDate: "2026-11-09", toDate: "2026-11-15", result: "held", trackedDays: 4, daysOver: [] },
                { fromDate: "2026-11-16", toDate: "2026-11-22", result: "broken", trackedDays: 5, daysOver: ["2026-11-19"] },
                { fromDate: "2026-11-23", toDate: "2026-11-29", result: "held", trackedDays: 5, daysOver: [] },
                { fromDate: "2026-11-30", toDate: "2026-12-06", result: "in_progress", trackedDays: 1, daysOver: [] },
              ],
            },
            {
              id: "h0" as Id<"habits">,
              kind: "daily_trade_limit",
              text: "At most 5 trades a day",
              title: "Max 5 trades a day",
              limit: 5,
              startDate: "2026-10-01",
              endDate: "2026-11-09",
              status: "stopped",
              weeks: [],
            },
          ],
        }),
      }),
    );

    expect(host.textContent).toContain("Max 3 trades a day");
    expect(host.textContent).toContain("At most 3 trades a day");
    expect(host.textContent).toContain("Active");
    const weekCells = host.querySelectorAll(
      '[aria-label="Weekly rule track record"] li > :first-child',
    );
    expect(weekCells).toHaveLength(5);
    expect(weekCells[1]!.getAttribute("aria-label")).toContain("Kept rule");
    expect(weekCells[2]!.getAttribute("aria-label")).toContain(
      "Broken on 1 day",
    );
    expect(weekCells[4]!.getAttribute("aria-label")).toContain("in progress");

    const historyToggle = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Previous rules (1)"),
    )!;
    await act(async () => {
      historyToggle.click();
    });
    expect(host.textContent).toContain("Max 5 trades a day");
    expect(host.textContent).toContain("At most 5 trades a day");
    expect(host.textContent).toContain("Stopped");
  });

  it("renders all rule kinds with N of 5 slots, ruleResultLabel, Stop confirm/busy/error, and expandable per-day results", async () => {
    const onOpenDay = vi.fn();
    const stop = vi.fn(async () => ({
      status: "stopped" as const,
      rule: makeRuleView({ id: "h2" as Id<"habits">, status: "stopped" }),
    }));
    const onInspectWeekRange = vi.fn();

    const tradeLimitView = makeRuleView();
    const cutoffView = makeRuleView({
      id: "h2" as Id<"habits">,
      kind: "time_cutoff",
      title: "Morning cutoff",
      sentence: "No new trades after 14:30 (IST)",
      words: "stop after 2:30",
      limit: null,
      time: { after: "14:30" },
    });

    const tradeLimitResult: RuleResult = {
      rule: tradeLimitView,
      trackedFrom: "2026-11-30",
      trackedTo: "2026-12-01",
      trackedDays: 2,
      summary: {
        keptDays: 1,
        appliedDays: 1,
        brokenDays: 0,
        unknownDays: 0,
        inProgressDays: 1,
        label: "Generic fallback",
        brokenDates: [],
        unknownDates: [],
      },
      tradeLimitLabel: "Held limit on 1 of 1 finished days.",
      days: [
        {
          date: "2026-11-30",
          status: "kept",
          statusLabel: "Kept",
          broken: [],
          unknownReasons: [],
        },
        {
          date: "2026-12-01",
          status: "in_progress",
          statusLabel: "In progress",
          broken: [],
          unknownReasons: [],
        },
      ],
    };

    const cutoffResult: RuleResult = {
      rule: cutoffView,
      trackedFrom: "2026-11-30",
      trackedTo: "2026-12-01",
      trackedDays: 3,
      summary: {
        keptDays: 0,
        appliedDays: 1,
        brokenDays: 1,
        unknownDays: 1,
        inProgressDays: 0,
        label: "Kept on 0 of 1 days it applied; 1 day can't be checked.",
        brokenDates: ["2026-11-30"],
        unknownDates: ["2026-12-01"],
      },
      days: [
        {
          date: "2026-11-30",
          status: "broken",
          statusLabel: "Broken",
          broken: [
            {
              executionId: "ex_b1" as Id<"executions">,
              symbol: "NIFTY26DEC24500CE",
              side: "buy",
              quantity: 75,
              price: 120.5,
              timeIst: "14:45",
              why: "Opened at 14:45, after 14:30.",
            },
          ],
          unknownReasons: [],
        },
        {
          date: "2026-12-01",
          status: "unknown",
          statusLabel: "Can't check",
          broken: [],
          unknownReasons: ["RELIANCE buy 10 has no time, so the cut-off can't be checked."],
        },
        {
          date: "2026-11-29",
          status: "no_trades",
          statusLabel: "No trades it applies to",
          broken: [],
          unknownReasons: [],
        },
      ],
    };

    const memoryData = makeMemory({
      rules: [
        {
          id: "h1" as Id<"habits">,
          kind: "daily_trade_limit",
          title: "Max 3 trades a day",
          text: "At most 3 trades a day",
          limit: 3,
          startDate: "2026-11-10",
          endDate: null,
          status: "active",
          weeks: [
            { fromDate: "2026-11-23", toDate: "2026-11-29", result: "broken", trackedDays: 5, daysOver: ["2026-11-25"] },
            { fromDate: "2026-11-30", toDate: "2026-12-06", result: "in_progress", trackedDays: 2, daysOver: [] },
          ],
        },
        {
          id: "h2" as Id<"habits">,
          kind: "time_cutoff",
          title: "Morning cutoff",
          text: "No new trades after 14:30 (IST)",
          limit: null,
          startDate: "2026-11-25",
          endDate: null,
          status: "active",
          weeks: [
            { fromDate: "2026-11-23", toDate: "2026-11-29", result: "held", trackedDays: 2, daysOver: [] },
            { fromDate: "2026-11-30", toDate: "2026-12-06", result: "broken", trackedDays: 3, daysOver: ["2026-11-30"] },
          ],
        },
      ],
    });

    await renderMemory(makeMemoryState({ memory: memoryData }), {
      rulesState: makeRulesState({
        rules: {
          active: [tradeLimitView, cutoffView],
          proposed: [],
          count: 2,
          maxActive: 5,
        },
        stop,
        error: {
          ruleId: "h1" as Id<"habits">,
          message: "Could not stop rule right now.",
        },
      }),
      ruleWeek: {
        fromDate: "2026-11-30",
        toDate: "2026-12-06",
        rules: [tradeLimitResult, cutoffResult],
      },
      onInspectWeekRange,
      onOpenDay,
    });

    expect(host.textContent).toContain("2 of 5");
    expect(host.textContent).toContain("Max 3 trades a day");
    expect(host.textContent).toContain("Morning cutoff");
    expect(host.textContent).toContain("No new trades after 14:30 (IST)");
    // Uses tradeLimitLabel instead of summary.label for daily trade limit
    expect(host.textContent).toContain("Held limit on 1 of 1 finished days.");
    expect(host.textContent).not.toContain("Generic fallback");
    expect(host.textContent).toContain(
      "Kept on 0 of 1 days it applied; 1 day can't be checked.",
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not stop rule right now.",
    );

    // Expand per-day results for Morning cutoff
    const dayToggles = Array.from(host.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("This week ("),
    );
    await act(async () => {
      dayToggles[1]!.click();
    });

    expect(host.textContent).toContain("Broken");
    expect(host.textContent).toContain("Can't check");
    expect(host.textContent).toContain("No trades it applies to");
    expect(host.textContent).toContain("Buy 75 NIFTY26DEC24500CE");
    expect(host.textContent).toContain("14:45 IST");
    expect(host.textContent).toContain("Opened at 14:45, after 14:30.");
    expect(host.textContent).toContain(
      "RELIANCE buy 10 has no time, so the cut-off can't be checked.",
    );

    // Day links call onOpenDay
    const brokenDayLink = host.querySelector<HTMLButtonElement>(
      'button[aria-label*="Open"][aria-label*="30 Nov"]',
    )!;
    await act(async () => {
      brokenDayLink.click();
    });
    expect(onOpenDay).toHaveBeenCalledWith("2026-11-30");

    // Clicking an earlier week cell requests that week range and displays its days
    const weekBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label*="23–29 Nov"][aria-label*="Kept rule"]',
    )!;
    await act(async () => {
      weekBtn.click();
    });
    expect(onInspectWeekRange).toHaveBeenCalledWith({
      fromDate: "2026-11-23",
      toDate: "2026-11-29",
    });

    await renderMemory(makeMemoryState({ memory: memoryData }), {
      rulesState: makeRulesState({
        rules: {
          active: [tradeLimitView, cutoffView],
          proposed: [],
          count: 2,
          maxActive: 5,
        },
        stop,
      }),
      ruleWeek: {
        fromDate: "2026-11-30",
        toDate: "2026-12-06",
        rules: [tradeLimitResult, cutoffResult],
      },
      inspectedRuleWeek: {
        fromDate: "2026-11-23",
        toDate: "2026-11-29",
        rules: [
          {
            ...cutoffResult,
            summary: {
              ...cutoffResult.summary,
              label: "Kept on all 2 days it applied.",
            },
            days: [
              {
                date: "2026-11-26",
                status: "kept",
                statusLabel: "Kept",
                broken: [],
                unknownReasons: [],
              },
            ],
          },
        ],
      },
      onInspectWeekRange,
      onOpenDay,
    });
    expect(host.textContent).toContain("Kept on all 2 days it applied.");
    expect(host.textContent).toContain("Thu 26 Nov");

    // Confirm Stop action
    const stopBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Stop rule: Morning cutoff"]',
    )!;
    await act(async () => {
      stopBtn.click();
    });
    const dialog = host.querySelector<HTMLDialogElement>("dialog[open]")!;
    expect(dialog.textContent).toContain('Stop rule "Morning cutoff"?');
    const confirmStop = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent === "Stop rule",
    )!;
    await act(async () => {
      confirmStop.click();
    });
    expect(stop).toHaveBeenCalledWith("h2");
  });

  it("renders patterns with live counts, cross-journal labels, open-journal day links, and evidenceRemoved", async () => {
    const onOpenDay = vi.fn();
    await renderMemory(
      makeMemoryState({
        memory: makeMemory({
          patterns: [
            {
              id: "p1" as Id<"patterns">,
              text: "Skip INFY after a gap up",
              key: "instrument:INFY",
              evidence: [
                {
                  journalId: openJournalId,
                  journalName: "Main",
                  executionId: "e1" as Id<"executions">,
                  symbol: "INFY",
                  side: "buy",
                  quantity: 25,
                  price: 1500,
                  tradingDate: "2026-11-26",
                  timeIst: "09:45",
                },
                {
                  journalId: "journal_other" as Id<"journals">,
                  journalName: "Swing book",
                  executionId: "e2" as Id<"executions">,
                  symbol: "INFY",
                  side: "sell",
                  quantity: 10,
                  price: 1480,
                  tradingDate: "2026-11-20",
                  timeIst: null,
                },
              ],
              evidenceRemoved: 2,
              live: {
                label: "INFY trades",
                unit: "losing_trades",
                count: 4,
                of: 4,
                weeks: [
                  { fromDate: "2026-11-02", toDate: "2026-11-08", count: 0, of: 0, inProgress: false },
                  { fromDate: "2026-11-09", toDate: "2026-11-15", count: 1, of: 1, inProgress: false },
                  { fromDate: "2026-11-16", toDate: "2026-11-22", count: 1, of: 1, inProgress: false },
                  { fromDate: "2026-11-23", toDate: "2026-11-29", count: 2, of: 2, inProgress: false },
                  { fromDate: "2026-11-30", toDate: "2026-12-06", count: 0, of: 0, inProgress: true },
                ],
              },
              journalId: openJournalId,
              confirmedAt: 1000,
              updatedAt: 1000,
            },
            {
              id: "p2" as Id<"patterns">,
              text: "Walk away after any red stop",
              key: "reentry_after_loss",
              evidence: [],
              evidenceRemoved: 1,
              live: {
                label: "re-entries",
                unit: "reentries",
                count: 3,
                of: null,
                weeks: [
                  { fromDate: "2026-11-02", toDate: "2026-11-08", count: 0, of: null, inProgress: false },
                  { fromDate: "2026-11-09", toDate: "2026-11-15", count: 1, of: null, inProgress: false },
                  { fromDate: "2026-11-16", toDate: "2026-11-22", count: 0, of: null, inProgress: false },
                  { fromDate: "2026-11-23", toDate: "2026-11-29", count: 2, of: null, inProgress: false },
                  { fromDate: "2026-11-30", toDate: "2026-12-06", count: 0, of: null, inProgress: true },
                ],
              },
              journalId: openJournalId,
              confirmedAt: 2000,
              updatedAt: 2000,
            },
          ],
        }),
      }),
      { onOpenDay },
    );

    expect(host.textContent).toContain("4 of 4 INFY trades lost · last 5 weeks");
    expect(host.textContent).toContain("3 re-entries · last 5 weeks");
    expect(host.textContent).toContain("+2 no longer in your journal");
    expect(host.textContent).toContain("1 cited trade no longer in your journal");

    const citeButton = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("2 cited trades"),
    )!;
    await act(async () => {
      citeButton.click();
    });

    expect(host.textContent).toContain("Swing book");
    const openDayBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label*="Open"][aria-label*="INFY"]',
    )!;
    expect(openDayBtn).toBeTruthy();
    await act(async () => {
      openDayBtn.click();
    });
    expect(onOpenDay).toHaveBeenCalledWith("2026-11-26");
  });

  it("supports inline edit, confirmation before delete, and busy focus guards for patterns", async () => {
    const updatePattern = vi.fn(async () => true);
    const deletePattern = vi.fn(async () => true);
    const pattern = {
      id: "p1" as Id<"patterns">,
      text: "Avoid late entries",
      key: null,
      evidence: [],
      evidenceRemoved: 0,
      live: null,
      journalId: openJournalId,
      confirmedAt: 1000,
      updatedAt: 1000,
    };

    await renderMemory(
      makeMemoryState({
        memory: makeMemory({ patterns: [pattern] }),
        updatePattern,
        deletePattern,
      }),
    );

    const editBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit pattern: Avoid late entries"]',
    )!;
    await act(async () => {
      editBtn.click();
    });

    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(textarea, "No new entries after 2:30 PM");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(updatePattern).toHaveBeenCalledWith(
      "p1",
      "No new entries after 2:30 PM",
    );

    await flushFrames();
    const deleteBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Delete pattern: Avoid late entries"]',
    )!;
    await act(async () => {
      deleteBtn.click();
    });
    const dialog = host.querySelector<HTMLDialogElement>("dialog[open]")!;
    expect(dialog.textContent).toContain("Delete this pattern?");

    const cancelBtn = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent === "Cancel",
    )!;
    await act(async () => {
      cancelBtn.click();
    });
    expect(deletePattern).not.toHaveBeenCalled();

    await act(async () => {
      deleteBtn.click();
    });
    const confirmDelete = Array.from(
      host.querySelectorAll<HTMLButtonElement>("dialog[open] button"),
    ).find((b) => b.textContent === "Delete")!;
    await act(async () => {
      confirmDelete.click();
    });
    expect(deletePattern).toHaveBeenCalledWith("p1");
  });
});
