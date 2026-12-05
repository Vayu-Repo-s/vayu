// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider, JournalActionsContext } from "@/components/JournalUI";
import type { JournalView } from "@/components/JournalContext";
import type {
  SheetFill,
  SheetRowsData,
} from "@/components/harness/SheetPanel";
import type { Id } from "@/convex/_generated/dataModel";

const JOURNAL_ID = "j_open" as Id<"journals">;
const JOURNAL: JournalView = {
  id: JOURNAL_ID,
  name: "Intraday NSE",
  status: "active",
  isDefault: true,
  archivedAt: null,
  createdAt: 1_764_000_000_000,
};

let mockRowsData: SheetRowsData | undefined;
let mockTagsList: string[] | undefined = ["ORB", "VWAP"];
const mockAskVayu = vi.fn();
const mockSetTags = vi.fn(async () => ({ updated: [] }));
const mockCorrectExecution = vi.fn(async () => ({}));
const mockDeleteExecution = vi.fn(async () => ({}));
const mockAddNote = vi.fn(async () => ({}));
const mockUpdateNote = vi.fn(async () => ({}));
const mockDeleteNote = vi.fn(async () => ({}));
const mockResolveQuestion = vi.fn(async () => ({}));

vi.mock("@/components/JournalContext", () => ({
  useJournal: () => ({
    journalId: JOURNAL_ID,
    journal: JOURNAL,
    journals: [JOURNAL],
    switchJournal: vi.fn(async () => true),
  }),
  useJournalId: () => JOURNAL_ID,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => createElement("a", { href, ...rest }, children),
}));

vi.mock("convex/react", () => ({
  useQuery: (
    queryRef: FunctionReference<"query">,
    args: Record<string, unknown> | "skip",
  ) => {
    if (args === "skip" || args.journalId !== JOURNAL_ID) return undefined;
    const name = getFunctionName(queryRef);
    if (name === "sheet:rows") return mockRowsData;
    if (name === "tags:list") return mockTagsList;
    if (name === "workbooks:list") return [];
    return undefined;
  },
  useMutation: (mutationRef: FunctionReference<"mutation">) => {
    switch (getFunctionName(mutationRef)) {
      case "tags:set":
        return mockSetTags;
      case "journal:correctExecution":
        return mockCorrectExecution;
      case "journal:deleteExecution":
        return mockDeleteExecution;
      case "journal:addNote":
        return mockAddNote;
      case "journal:updateNote":
        return mockUpdateNote;
      case "journal:deleteNote":
        return mockDeleteNote;
      case "journal:resolveQuestion":
        return mockResolveQuestion;
      default:
        return vi.fn();
    }
  },
}));

import {
  formatSheetFillPnl,
  SheetPanel,
  validateSheetRange,
} from "@/components/harness/SheetPanel";

function makeFill(overrides: Partial<SheetFill> = {}): SheetFill {
  return {
    id: "ex_1" as Id<"executions">,
    symbol: "RELIANCE",
    exchange: "NSE",
    side: "sell",
    quantity: 10,
    price: 2510,
    tradingDate: "2026-12-01",
    executedAt: Date.UTC(2026, 11, 1, 5, 0),
    timeIst: "10:30:00",
    source: "zerodha_csv",
    status: "active",
    broker: { tradeId: "t_101", orderId: "ord_1" },
    correctedFields: ["price"],
    original: {
      symbol: "RELIANCE",
      exchange: "NSE",
      side: "sell",
      quantity: 10,
      price: 2500,
      tradingDate: "2026-12-01",
      executedAt: Date.UTC(2026, 11, 1, 5, 0),
    },
    mergedInto: null,
    warnings: [],
    tags: ["VWAP"],
    inheritedTags: ["ORB"],
    opensTrade: false,
    realized: 1250.5,
    pnlStatus: "complete",
    pnlIssues: [],
    noteIds: ["n_1"],
    questionId: "q_1" as Id<"questions">,
    ...overrides,
  };
}

function makeRowsData(overrides: Partial<SheetRowsData> = {}): SheetRowsData {
  return {
    fromDate: "2026-11-03",
    toDate: "2026-12-02",
    fills: [makeFill()],
    notes: [
      {
        id: "n_1" as Id<"notes">,
        kind: "trade_note",
        tradingDate: "2026-12-01",
        text: "Waited for VWAP reclaim",
        feeling: "calm",
        executionIds: ["ex_1" as Id<"executions">],
        source: "manual",
        createdAt: 1_764_550_000_000,
        updatedAt: 1_764_550_000_000,
        reviewQuestion: {
          weekOf: "2026-11-30",
          question: "Did you follow your entry trigger?",
        },
      },
    ],
    questions: [
      {
        id: "q_1" as Id<"questions">,
        entryId: "ex_1" as Id<"executions">,
        tradingDate: "2026-12-01",
        prompt: "Link manual note with Zerodha sell fill?",
        candidates: [
          {
            executionIds: ["ex_1" as Id<"executions">],
            label: "Sold 10 RELIANCE @ ₹2,510",
          },
        ],
      },
    ],
    tags: ["ORB", "VWAP"],
    pnlLabel: "Realized P&L is FIFO before charges.",
    truncated: false,
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

async function renderSheet() {
  await act(async () => {
    root.render(
      createElement(
        ConfirmProvider,
        null,
        createElement(
          JournalActionsContext.Provider,
          { value: { askVayu: mockAskVayu, openLog: vi.fn() } },
          createElement(SheetPanel),
        ),
      ),
    );
  });
}

describe("SheetPanel helpers", () => {
  it("validates 366-day range limit and formats fill P&L honestly", () => {
    expect(validateSheetRange("2025-01-01", "2026-01-01")).toBeNull(); // 366 days
    expect(validateSheetRange("2025-01-01", "2026-01-02")).toContain("at most 366 days");
    expect(validateSheetRange("2026-12-02", "2026-12-01")).toContain("before end date");

    expect(
      formatSheetFillPnl(makeFill({ realized: null, pnlStatus: "unknown" })),
    ).toMatchObject({ headline: "Unknown P&L" });
    expect(
      formatSheetFillPnl(makeFill({ realized: 1234.5, pnlStatus: "complete" })),
    ).toMatchObject({ headline: "+₹1,234.50", sublabel: "Before charges" });
    expect(
      formatSheetFillPnl(makeFill({ realized: -500, pnlStatus: "partial" })),
    ).toMatchObject({ headline: "−₹500.00", sublabel: "Partial · before charges" });
    expect(
      formatSheetFillPnl(
        makeFill({ realized: null, pnlStatus: "no_exit", opensTrade: true }),
      ),
    ).toMatchObject({ headline: "—", sublabel: "Opens position" });
  });
});

describe("SheetPanel component", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.UTC(2026, 11, 2, 6, 0));
    mockRowsData = makeRowsData();
    mockTagsList = ["ORB", "VWAP"];
    mockAskVayu.mockReset();
    mockSetTags.mockClear();
    mockCorrectExecution.mockClear();
    mockResolveQuestion.mockClear();

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("displays fills, inherited tags, broker originals, review-question notes, and resolves questions", async () => {
    await renderSheet();

    expect(host.textContent).toContain("RELIANCE");
    expect(host.textContent).toContain("+₹1,250.50");
    expect(host.textContent).toContain("VWAP");
    expect(host.textContent).toContain("ORBentry");
    expect(host.textContent).toContain("price corrected, was ₹2,500.00");
    expect(host.textContent).toContain("Original broker record");
    expect(host.textContent).toContain("Waited for VWAP reclaim");
    expect(host.textContent).toContain("Did you follow your entry trigger?");

    // Resolve ambiguous question
    const keepSeparateBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent === "Keep separate",
    )!;
    await act(async () => {
      keepSeparateBtn.click();
    });
    expect(mockResolveQuestion).toHaveBeenCalledWith({
      journalId: JOURNAL_ID,
      questionId: "q_1",
      choice: "keep_separate",
    });

    // Export to Excel opens chat prompt via askVayu
    const exportBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Export to Excel"),
    )!;
    await act(async () => {
      exportBtn.click();
    });
    expect(mockAskVayu).toHaveBeenCalledTimes(1);
    expect(mockAskVayu.mock.calls[0][0]).toContain("Create an Excel workbook");
  });

  it("supports direct free tag add/remove, inline execution correction, and validates >366d range", async () => {
    await renderSheet();

    // Remove own tag VWAP
    const removeVwapBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove tag VWAP from RELIANCE"]',
    )!;
    await act(async () => {
      removeVwapBtn.click();
    });
    expect(mockSetTags).toHaveBeenCalledWith({
      journalId: JOURNAL_ID,
      executionIds: ["ex_1"],
      remove: ["VWAP"],
    });

    // Add tag from fill tag popover using autocomplete input
    const addTagToggle = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Tag",
    )!;
    await act(async () => {
      addTagToggle.click();
    });
    const tagInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="Add strategy tag…"]',
    )!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(tagInput, "#Breakout  Day");
      tagInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const addBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Add",
    )!;
    await act(async () => {
      addBtn.click();
    });
    expect(mockSetTags).toHaveBeenLastCalledWith({
      journalId: JOURNAL_ID,
      executionIds: ["ex_1"],
      add: ["Breakout Day"],
    });

    // Inline execution correction
    const editBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Edit",
    )!;
    await act(async () => {
      editBtn.click();
    });
    const priceInput = host.querySelector<HTMLInputElement>(
      'input[type="number"][value="2510"]',
    )!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(priceInput, "2525");
      priceInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = host.querySelector("form[data-vayu-dirty='true']")!;
    expect(form).not.toBeNull();
    const saveBtn = Array.from(form.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save correction"),
    )!;
    await act(async () => {
      saveBtn.click();
    });
    expect(mockCorrectExecution).toHaveBeenCalledWith({
      journalId: JOURNAL_ID,
      executionId: "ex_1",
      changes: { price: 2525 },
      reason: undefined,
    });

    // Setting From date > 366 days before To date renders validation error and skips query
    const fromInput = host.querySelector<HTMLInputElement>("#sheet-from-date")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(fromInput, "2024-01-01");
      fromInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "at most 366 days",
    );
  });
});
