// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import type { WorkbookView } from "@/components/harness/useWorkbook";

const JOURNAL_ID = "j_open" as Id<"journals">;
const WORKBOOK_ID = "wb_1" as Id<"workbooks">;

interface MockWorkbookHook {
  workbook: WorkbookView | undefined;
  downloading: boolean;
  downloadError: string | null;
  download: () => Promise<void>;
}

let mockHookResult: MockWorkbookHook;
let mockThrowError: Error | null = null;

vi.mock("@/components/JournalContext", () => ({
  useJournalId: () => JOURNAL_ID,
}));

vi.mock("@/components/harness/useWorkbook", () => ({
  useWorkbook: () => {
    if (mockThrowError) throw mockThrowError;
    return mockHookResult;
  },
  workbookPath: (journalId: Id<"journals">, workbookId: Id<"workbooks">) =>
    `/?${new URLSearchParams({ journal: journalId, workbook: workbookId })}`,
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

import { WorkbookCard } from "@/components/harness/WorkbookCard";

function makeWorkbookView(overrides: Partial<WorkbookView> = {}): WorkbookView {
  return {
    id: WORKBOOK_ID,
    title: "ORB NIFTY November",
    fromDate: "2026-11-01",
    toDate: "2026-11-30",
    filtersLabel: "tagged ORB · NIFTY",
    sheets: ["P&L", "Trades"],
    version: 2,
    threadId: "thread_1",
    createdAt: 1_764_500_000_000,
    updatedAt: 1_764_600_000_000,
    spec: {
      title: "ORB NIFTY November",
      fromDate: "2026-11-01",
      toDate: "2026-11-30",
      filters: { tags: ["ORB"], symbols: ["NIFTY"], sides: [], exchanges: [] },
      sheets: [{ kind: "pnl", name: "P&L", columns: ["period", "realized"], groupBy: "week" }],
    },
    report: {
      title: "ORB NIFTY November",
      journalName: "F&O Swing",
      fromDate: "2026-11-01",
      toDate: "2026-11-30",
      filters: { tags: ["ORB"], symbols: ["NIFTY"], sides: [], exchanges: [] },
      filtersLabel: "tagged ORB · NIFTY",
      tradeCount: 14,
      fillCount: 28,
      noteCount: 5,
      realized: {
        status: "complete",
        realizedPaise: 125000,
        closedQuantity: 20,
        unknownQuantity: 0,
        winningCloses: 10,
        losingCloses: 4,
        beforeCharges: true,
      },
      realizedLabel: "+₹1,250.00 (14 trades)",
      pnlLabel: "Realized P&L is FIFO before charges.",
      caveats: [],
      truncated: false,
      generatedAt: 1_764_600_000_000,
      sheets: [
        {
          name: "P&L",
          kind: "pnl",
          groupBy: "week",
          columns: [{ key: "period", header: "Period", type: "text" }],
          rows: [["Week of 2026-11-02"]],
          totals: ["Total"],
          truncated: false,
        },
      ],
    },
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

async function renderCard(
  workbookId: Id<"workbooks"> = WORKBOOK_ID,
  onOpen?: () => void,
) {
  await act(async () => {
    root.render(createElement(WorkbookCard, { workbookId, onOpen }));
  });
}

describe("WorkbookCard", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockThrowError = null;
    mockHookResult = {
      workbook: makeWorkbookView(),
      downloading: false,
      downloadError: null,
      download: vi.fn(async () => {}),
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
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders loading skeleton when workbook query is undefined", async () => {
    mockHookResult = { ...mockHookResult, workbook: undefined };
    await renderCard();
    expect(
      host.querySelector('[role="status"][aria-label="Loading workbook"]'),
    ).not.toBeNull();
  });

  it("renders metadata, deep link, onOpen callback, download button, and download errors", async () => {
    const onOpen = vi.fn();
    const download = vi.fn(async () => {});
    mockHookResult = {
      workbook: makeWorkbookView(),
      downloading: false,
      downloadError: null,
      download,
    };
    await renderCard(WORKBOOK_ID, onOpen);

    expect(host.textContent).toContain("ORB NIFTY November");
    expect(host.textContent).toContain("v2");
    expect(host.textContent).toContain("14 trades");
    expect(host.textContent).toContain("tagged ORB · NIFTY");

    const openLink = host.querySelector<HTMLAnchorElement>("a")!;
    expect(openLink.getAttribute("href")).toBe(
      `/?journal=${JOURNAL_ID}&workbook=${WORKBOOK_ID}`,
    );
    await act(async () => {
      openLink.click();
    });
    expect(onOpen).toHaveBeenCalledTimes(1);

    const dlBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Download Excel"),
    )!;
    await act(async () => {
      dlBtn.click();
    });
    expect(download).toHaveBeenCalledTimes(1);

    // Downloading & error state
    mockHookResult = {
      workbook: makeWorkbookView(),
      downloading: true,
      downloadError: "Couldn't generate Excel file.",
      download,
    };
    await renderCard();
    expect(host.textContent).toContain("Downloading…");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't generate Excel file.",
    );
  });

  it("catches deleted or cross-journal not_found inside its own error boundary and resets on id change", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockThrowError = new ConvexError({
      code: "not_found",
      message: "Workbook not found.",
    });

    await renderCard(WORKBOOK_ID);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Workbook unavailable",
    );

    mockThrowError = null;
    await renderCard("wb_2" as Id<"workbooks">);
    expect(host.textContent).toContain("ORB NIFTY November");
    errSpy.mockRestore();
  });
});
