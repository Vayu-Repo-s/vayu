// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import type { Session } from "@/components/harness/useSessions";

const mockUseQuery = vi.fn();
const mockUseMutation = vi.fn(() => vi.fn(async () => ({ messageId: "m_1", queued: false })));
const mockUseUIMessages = vi.fn();

vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => mockUseQuery(...args),
  useMutation: () => mockUseMutation(),
  useAction: () => vi.fn(async () => ({})),
}));

vi.mock("@convex-dev/agent/react", () => ({
  useUIMessages: (...args: unknown[]) => mockUseUIMessages(...args),
}));

vi.mock("@/components/JournalContext", () => ({
  useJournalId: () => "j_1" as Id<"journals">,
}));

vi.mock("@/components/BillingProvider", () => ({
  useBilling: () => ({ access: "pro", showPlan: vi.fn() }),
}));

vi.mock("@/components/DashboardCloudProvider", () => ({
  useDashboardRuntime: () => ({
    interpret: vi.fn(),
    triggerDataRefresh: vi.fn(),
    triggerListRefresh: vi.fn(),
    dataRefreshTick: 0,
    tokenError: null,
    resetArtifactStreams: vi.fn(),
  }),
}));

vi.mock("@/components/harness/useAttachments", () => ({
  ATTACHMENT_ACCEPT: ".png,.jpg,.pdf,.csv",
  filesFromTransfer: () => [],
  formatFileSize: (n: number) => `${n} B`,
  useAttachments: () => ({
    items: [],
    add: vi.fn(),
    remove: vi.fn(),
    retry: vi.fn(),
    notice: null,
    clearNotice: vi.fn(),
    uploading: false,
    ready: [],
    hasFailed: false,
    clear: vi.fn(),
    remaining: 4,
  }),
  useThreadAttachments: () => ({ byMessage: new Map() }),
  useAttachmentImport: () => undefined,
}));

vi.mock("@/components/harness/useSaveMode", () => ({
  SAVE_MODE_LABELS: { ask: "Ask before saving", auto: "Save automatically" },
  SaveModeErrorBanner: () => null,
  SaveModeMenu: () =>
    createElement("button", { type: "button", "data-slot": "button" }, "Ask before saving"),
  useSaveMode: () => ({
    saveMode: "ask",
    setSaveMode: vi.fn(async () => true),
    busy: false,
    error: null,
    clearError: vi.fn(),
  }),
}));

vi.mock("@/lib/browserAnalytics", () => ({
  captureWebError: vi.fn(),
}));

import { ChatPanel } from "@/components/ChatPanel";
import { OverviewPanel } from "@/components/OverviewPanel";
import { ChatPresentationContext } from "@/components/WorkspaceChat";

const session: Session = {
  threadId: "thread_general",
  kind: "general",
  title: "Journal",
  date: null,
  createdBy: "trader",
  createdAt: 1_764_260_000_000,
  lastActivityAt: 1_764_260_520_000,
  unread: false,
  archived: false,
  replyRunning: false,
};

let host: HTMLDivElement;
let root: Root;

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

describe("Linear OverviewPanel and empty ChatPanel", () => {
  it("groups OverviewPanel metrics into one quiet hairline section without uppercase eyebrows", async () => {
    let q = 0;
    mockUseQuery.mockImplementation(() => {
      q += 1;
      if (q % 2 === 1) {
        return {
          days: [
            {
              date: "2026-11-30",
              weekday: 1,
              executionCount: 4,
              symbols: ["NIFTY"],
              realized: {
                status: "partial",
                realizedPaise: 120000,
                closedQuantity: 50,
                unknownQuantity: 25,
                winningCloses: 1,
                losingCloses: 0,
                beforeCharges: true,
              },
              realizedLabel: "+₹1,200.00 before charges",
              stayedOut: false,
              noteCount: 0,
              issueCount: 1,
              hasActivity: true,
            },
          ],
          realized: {
            status: "partial",
            realizedPaise: 120000,
            closedQuantity: 50,
            unknownQuantity: 25,
            winningCloses: 1,
            losingCloses: 0,
            beforeCharges: true,
          },
          byInstrument: [],
          matches: [],
          issues: [],
          assumptions: [],
          tradeLimit: null,
        };
      }
      return [];
    });

    await act(async () => {
      root.render(
        createElement(OverviewPanel, {
          week: "2026-11-30",
          onSelectWeek: vi.fn(),
          onOpenDay: vi.fn(),
        }),
      );
    });

    expect(host.textContent).not.toContain("THE WEEK AT A GLANCE");
    expect(host.textContent).not.toContain("ONE HABIT, TRACKED SEPARATELY");
    expect(host.querySelector(".vayu-kpi-grid")).toBeNull();
    expect(host.querySelector(".eyebrow")).toBeNull();

    const metricsSection = host.querySelector(
      'section[aria-label="Weekly summary metrics"]',
    )!;
    expect(metricsSection).not.toBeNull();
    expect(metricsSection.className).toContain("divide-y");
    expect(metricsSection.textContent).toContain("+₹1,200.00");
    expect(metricsSection.textContent).toContain("Partial");
    expect(metricsSection.textContent).toContain("25 units unknown");
    expect(metricsSection.textContent).toContain("Executions");
    expect(metricsSection.textContent).toContain("Closed quantity");

    // Chart mode toggle buttons carry explicit data-slot="button"
    const toggleButtons = Array.from(
      host.querySelectorAll('[aria-label="P&L view"] button'),
    );
    expect(toggleButtons.length).toBe(2);
    for (const btn of toggleButtons) {
      expect(btn.getAttribute("data-slot")).toBe("button");
    }
  });

  it("centers the greeting and composer with suggestion rows below the input, pre-fills starters, and preserves the exact composer instance & focus after messages arrive", async () => {
    mockUseQuery.mockImplementation((_ref: unknown, args: unknown) =>
      args === "skip" ? undefined : [],
    );
    let messages: Array<{
      id: string;
      key: string;
      role: string;
      order: number;
      status: string;
      text: string;
      parts: [];
    }> = [];
    mockUseUIMessages.mockImplementation(() => ({
      results: messages,
      status: "Exhausted",
      loadMore: vi.fn(),
    }));

    const renderChat = () =>
      root.render(
        createElement(
          ChatPresentationContext.Provider,
          { value: { expanded: true, revealWorkspace: vi.fn() } },
          createElement(ChatPanel, {
            openContext: {},
            activeDashboardId: null,
            chatState: { lastSend: null },
            onChatSent: vi.fn(),
            onOpenDashboard: vi.fn(async () => true),
            selectedWeek: "2026-11-30",
            sessionThreadId: session.threadId,
            harness: {
              session,
              selectSession: vi.fn(),
            },
          }),
        ),
      );

    await act(async () => {
      renderChat();
    });

    const section = host.querySelector<HTMLElement>(
      'section[aria-label="Journal conversation"]',
    )!;
    expect(section.getAttribute("data-chat-empty")).toBe("true");
    expect(host.querySelectorAll("textarea[data-session-composer]")).toHaveLength(1);
    const suggestions = host.querySelector("[data-chat-suggestions]")!;
    expect(host.querySelector("[data-chat-empty-footer]")?.contains(suggestions)).toBe(true);
    expect(suggestions.querySelectorAll("button")).toHaveLength(4);
    expect(suggestions.compareDocumentPosition(host.querySelector("form")!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(host.textContent).not.toContain("Get started with an example");

    // Starter click populates SessionComposer textarea and keeps focus
    const reviewExample = Array.from(
      host.querySelectorAll<HTMLButtonElement>("[data-chat-suggestions] button"),
    ).find((b) => b.textContent?.includes("Review this week"))!;
    await act(async () => {
      reviewExample.click();
    });
    const textareaBefore = host.querySelector<HTMLTextAreaElement>(
      "textarea[data-session-composer]",
    )!;
    expect(textareaBefore.value).toBe(
      "Review my trading week starting 2026-11-30.",
    );
    expect(document.activeElement).toBe(textareaBefore);

    // Transition from empty (0 messages) to 1 message without remounting or losing focus/draft
    messages = [
      {
        id: "m_user",
        key: "m_user",
        role: "user",
        order: 1,
        status: "done",
        text: "First question",
        parts: [],
      },
    ];
    await act(async () => {
      renderChat();
    });

    const textareaAfter = host.querySelector<HTMLTextAreaElement>(
      "textarea[data-session-composer]",
    )!;
    expect(section.getAttribute("data-chat-empty")).toBeNull();
    expect(host.querySelector("[data-chat-suggestions]")).toBeNull();
    expect(textareaAfter).toBe(textareaBefore);
    expect(textareaAfter.value).toBe(
      "Review my trading week starting 2026-11-30.",
    );
    expect(document.activeElement).toBe(textareaAfter);
  });
});
