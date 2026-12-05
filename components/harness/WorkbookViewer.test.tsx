// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/JournalUI";
import type { JournalView } from "@/components/JournalContext";
import type { WorkbookView } from "@/components/harness/useWorkbook";
import type { Id } from "@/convex/_generated/dataModel";

const JOURNAL_ID = "j_open" as Id<"journals">;
const WORKBOOK_ID = "wb_1" as Id<"workbooks">;
const JOURNAL: JournalView = {
  id: JOURNAL_ID,
  name: "Main Journal",
  status: "active",
  isDefault: true,
  archivedAt: null,
  createdAt: 1_764_000_000_000,
};

let mockWorkbook: WorkbookView | undefined;
let mockThrowWorkbookError: Error | null = null;
let mockDownloading = false;
let mockDownloadError: string | null = null;
const mockDownload = vi.fn(async () => {});
const mockRemove = vi.fn(async () => null);
const mockReplace = vi.fn();
let mockListData: Array<{
  id: Id<"workbooks">;
  title: string;
  fromDate: string;
  toDate: string;
  filtersLabel: string;
  sheets: string[];
  version: number;
  threadId: string | null;
  createdAt: number;
  updatedAt: number;
}> = [];

vi.mock("@/components/JournalContext", () => ({
  useJournal: () => ({
    journalId: JOURNAL_ID,
    journal: JOURNAL,
    journals: [JOURNAL],
    switchJournal: vi.fn(async () => true),
  }),
  useJournalId: () => JOURNAL_ID,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/harness",
  useRouter: () => ({ replace: mockReplace, push: vi.fn() }),
  useSearchParams: () =>
    new URLSearchParams({ journal: JOURNAL_ID, workbook: WORKBOOK_ID }),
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

vi.mock("@/components/harness/useWorkbook", () => ({
  useWorkbook: () => {
    if (mockThrowWorkbookError) throw mockThrowWorkbookError;
    return {
      workbook: mockWorkbook,
      downloading: mockDownloading,
      downloadError: mockDownloadError,
      download: mockDownload,
    };
  },
  workbookPath: (journalId: Id<"journals">, workbookId: Id<"workbooks">) =>
    `/harness?${new URLSearchParams({ journal: journalId, workbook: workbookId })}`,
}));

vi.mock("@/components/harness/UniverReport", () => ({
  UniverReport: ({ report }: { report: WorkbookView["report"] }) =>
    createElement(
      "div",
      { "data-testid": "mock-univer-report" },
      `${report.title}:${report.sheets.map((s) => s.name).join(",")}`,
    ),
}));

vi.mock("convex/react", () => ({
  useQuery: (
    queryRef: FunctionReference<"query">,
    args: Record<string, unknown>,
  ) => {
    if (args.journalId !== JOURNAL_ID) return undefined;
    if (getFunctionName(queryRef) === "workbooks:list") return mockListData;
    return undefined;
  },
  useMutation: (mutationRef: FunctionReference<"mutation">) => {
    if (getFunctionName(mutationRef) === "workbooks:remove") return mockRemove;
    return vi.fn();
  },
}));

import { WorkbookViewer } from "@/components/harness/WorkbookViewer";

function makeWorkbook(overrides: Partial<WorkbookView> = {}): WorkbookView {
  return {
    id: WORKBOOK_ID,
    title: "Weekly NIFTY Report",
    fromDate: "2026-11-01",
    toDate: "2026-11-30",
    filtersLabel: "tagged ORB",
    sheets: ["P&L", "Trades"],
    version: 2,
    threadId: "thread_src",
    createdAt: 1_764_500_000_000,
    updatedAt: 1_764_600_000_000,
    spec: {
      title: "Weekly NIFTY Report",
      fromDate: "2026-11-01",
      toDate: "2026-11-30",
      filters: { tags: ["ORB"], symbols: [], sides: [], exchanges: [] },
      sheets: [{ kind: "pnl", name: "P&L", columns: ["period", "realized"], groupBy: "week" }],
    },
    report: {
      title: "Weekly NIFTY Report",
      journalName: "Main Journal",
      fromDate: "2026-11-01",
      toDate: "2026-11-30",
      filters: { tags: ["ORB"], symbols: [], sides: [], exchanges: [] },
      filtersLabel: "tagged ORB",
      tradeCount: 9,
      fillCount: 18,
      noteCount: 3,
      realized: {
        status: "unknown",
        realizedPaise: null,
        closedQuantity: 0,
        unknownQuantity: 50,
        winningCloses: 0,
        losingCloses: 0,
        beforeCharges: true,
      },
      realizedLabel: "Unknown P&L (missing basis on 50 units)",
      pnlLabel: "Realized P&L is FIFO before charges.",
      caveats: [
        "Missing earlier buy for 50 RELIANCE",
        "Assumed short open on 25 BANKNIFTY",
        "Partial cost basis on 12 Nov",
        "Fourth caveat line",
      ],
      truncated: true,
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
        {
          name: "Trades",
          kind: "trades",
          groupBy: null,
          columns: [{ key: "symbol", header: "Symbol", type: "text" }],
          rows: [["NIFTY"]],
          totals: null,
          truncated: true,
        },
      ],
    },
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

async function renderViewer(id: Id<"workbooks"> = WORKBOOK_ID) {
  await act(async () => {
    root.render(
      createElement(
        ConfirmProvider,
        null,
        createElement(WorkbookViewer, { workbookId: id }),
      ),
    );
  });
}

describe("WorkbookViewer", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const proto = HTMLDialogElement.prototype;
    proto.showModal = function () {
      this.setAttribute("open", "");
    };
    proto.close = function () {
      this.removeAttribute("open");
    };
    mockWorkbook = makeWorkbook();
    mockThrowWorkbookError = null;
    mockDownloading = false;
    mockDownloadError = null;
    mockDownload.mockReset();
    mockRemove.mockReset().mockResolvedValue(null);
    mockReplace.mockReset();
    mockListData = [
      {
        id: WORKBOOK_ID,
        title: "Weekly NIFTY Report",
        fromDate: "2026-11-01",
        toDate: "2026-11-30",
        filtersLabel: "tagged ORB",
        sheets: ["P&L", "Trades"],
        version: 2,
        threadId: "thread_src",
        createdAt: 1_764_500_000_000,
        updatedAt: 1_764_600_000_000,
      },
    ];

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

  it("renders realizedLabel, truncation warnings, expandable caveats, UniverReport, and download action", async () => {
    await renderViewer();

    expect(host.textContent).toContain("Weekly NIFTY Report");
    expect(host.textContent).toContain("Unknown P&L (missing basis on 50 units)");
    expect(host.textContent).toContain("Realized P&L is FIFO before charges.");
    expect(host.textContent).toContain("This period hit a journal load limit");
    expect(host.textContent).toContain("Row limit (5,000 rows per tab) reached on: Trades");
    expect(host.textContent).toContain("P&L caveats (4)");
    expect(host.textContent).not.toContain("Fourth caveat line");

    const showMoreCaveats = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Show 1 more"),
    )!;
    await act(async () => {
      showMoreCaveats.click();
    });
    expect(host.textContent).toContain("Fourth caveat line");

    expect(
      host.querySelector('[data-testid="mock-univer-report"]')?.textContent,
    ).toBe("Weekly NIFTY Report:P&L,Trades");

    const dlBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Download Excel"),
    )!;
    await act(async () => {
      dlBtn.click();
    });
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it("confirms remove, deletes workbook, and navigates back cleanly without triggering not_found", async () => {
    await renderViewer();
    const deleteBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Delete"),
    )!;
    await act(async () => {
      deleteBtn.click();
    });

    const confirmBtn = Array.from(
      document.body.querySelectorAll("button"),
    ).find((b) => b.textContent === "Delete workbook")!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(mockRemove).toHaveBeenCalledWith({
      journalId: JOURNAL_ID,
      workbookId: WORKBOOK_ID,
    });
    expect(mockReplace).toHaveBeenCalledWith(
      `/harness?journal=${JOURNAL_ID}`,
      { scroll: false },
    );
    expect(host.textContent).toContain("Workbook deleted");
  });

  it("catches deleted/foreign not_found errors inside its own boundary", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockThrowWorkbookError = new ConvexError({
      code: "not_found",
      message: "Workbook not found.",
    });

    await renderViewer();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Workbook unavailable",
    );
    const backLink = host.querySelector<HTMLAnchorElement>("a")!;
    expect(backLink.getAttribute("href")).toBe(`/harness?journal=${JOURNAL_ID}`);
    errSpy.mockRestore();
  });
});
