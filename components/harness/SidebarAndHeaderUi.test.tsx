// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Session, SessionsState } from "@/components/harness/useSessions";
import type { SidebarToggleState } from "@/components/SidebarToggle";

const mockMarketsQuery = vi.fn();

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown) => mockMarketsQuery(ref),
  useMutation: () => vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onNavigate,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    onNavigate?: () => void;
    [key: string]: unknown;
  }) =>
    createElement(
      "a",
      {
        href,
        onClick: () => onNavigate?.(),
        ...rest,
      },
      children,
    ),
}));

vi.mock("@/components/JournalSwitcher", () => ({
  JournalSwitcher: () =>
    createElement("button", { type: "button", "data-slot": "button" }, "Options"),
}));

vi.mock("@/components/UserMenu", () => ({
  UserMenu: () =>
    createElement("button", { type: "button", "data-slot": "button" }, "RK"),
}));

vi.mock("@/lib/vayu", async () => {
  const actual = await vi.importActual<typeof import("@/lib/vayu")>("@/lib/vayu");
  return {
    ...actual,
    todayIst: () => "2026-12-03",
    defaultReviewWeek: () => "2026-11-23",
  };
});

import { SidebarMarkets } from "@/components/SidebarMarkets";
import { SessionHeader } from "@/components/harness/SessionHeader";
import { SessionsSidebar } from "@/components/harness/SessionsSidebar";

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    threadId: "t_general",
    kind: "general",
    title: "Journal",
    date: null,
    createdBy: "trader",
    createdAt: 1_764_260_000_000,
    lastActivityAt: 1_764_260_520_000,
    unread: false,
    archived: false,
    replyRunning: false,
    ...overrides,
  };
}

function makeSessionsState(
  overrides: Partial<SessionsState> = {},
): SessionsState {
  const general = makeSession();
  return {
    sessions: [general],
    archived: [],
    hasArchived: false,
    showArchived: false,
    setShowArchived: vi.fn(),
    activeThreadId: general.threadId,
    active: general,
    select: vi.fn(),
    openToday: vi.fn(async () => {}),
    openDay: vi.fn(async () => {}),
    openWeekReview: vi.fn(async () => {}),
    create: vi.fn(async () => {}),
    rename: vi.fn(async () => {}),
    setArchived: vi.fn(async () => {}),
    pending: false,
    error: null,
    clearError: vi.fn(),
    ...overrides,
  };
}

const toggleState: SidebarToggleState = {
  collapsed: false,
  toggle: vi.fn(),
  shortcut: "⌘B",
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mockMarketsQuery.mockReturnValue(undefined);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Linear sidebar, markets footer, and session header", () => {
  it("renders borderless 28px/44px nav rows, header New session icon, unboxed markets, and single-line sessions", async () => {
    const create = vi.fn(async () => {});
    const openToday = vi.fn(async () => {});
    const openWeekReview = vi.fn(async () => {});
    const sessions = [
      makeSession(),
      makeSession({
        threadId: "t_today",
        kind: "today",
        title: "BankNifty expiry",
        date: "2026-12-03",
        unread: true,
      }),
      makeSession({
        threadId: "t_week",
        kind: "week_review",
        title: "Choppy week",
        date: "2026-11-23",
        replyRunning: true,
      }),
    ];

    await act(async () => {
      root.render(
        createElement(
          TooltipProvider,
          null,
          createElement(SessionsSidebar, {
            sessionsState: makeSessionsState({
              sessions: [sessions[0]!],
              create,
              openToday,
              openWeekReview,
            }),
            sidebarToggle: toggleState,
            mode: "desktop",
            automationsHref: "/?view=automations",
            onOpenMemory: vi.fn(),
            onOpenSheet: vi.fn(),
          }),
        ),
      );
    });

    // No dashed hint box even when only Journal is active
    expect(host.textContent).not.toContain("Only Journal is active so far");
    expect(host.innerHTML).not.toContain("border-dashed");

    // Compact New session icon button in header invokes exact create handler
    const newSessionBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="New session"]',
    )!;
    expect(newSessionBtn).not.toBeNull();
    expect(newSessionBtn.className).toContain("size-7");
    expect(newSessionBtn.className).toContain("max-md:size-11");
    await act(async () => {
      newSessionBtn.click();
    });
    expect(create).toHaveBeenCalledTimes(1);

    // Primary nav rows: full-width transparent 28px desktop / 44px mobile, no underline on Automations
    const todayBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Today",
    )!;
    const weekBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Week review",
    )!;
    const autoLink = host.querySelector<HTMLAnchorElement>(
      'a[href="/?view=automations"]',
    )!;
    for (const el of [todayBtn, weekBtn, autoLink]) {
      expect(el.className).toContain("h-7");
      expect(el.className).toContain("max-md:h-11");
      expect(el.className).toContain("bg-transparent");
      expect(el.className).toContain("border-0");
    }
    expect(autoLink.className).toContain("no-underline");

    await act(async () => {
      todayBtn.click();
      weekBtn.click();
    });
    expect(openToday).toHaveBeenCalledTimes(1);
    expect(openWeekReview).toHaveBeenCalledTimes(1);

    // Rerender with Today + Week review sessions and verify single-line rows keep date/status/a11y
    await act(async () => {
      root.render(
        createElement(
          TooltipProvider,
          null,
          createElement(SessionsSidebar, {
            sessionsState: makeSessionsState({ sessions }),
            sidebarToggle: toggleState,
            mode: "desktop",
            automationsHref: "/?view=automations",
          }),
        ),
      );
    });

    const renamedTodayBtn = Array.from(
      host.querySelectorAll<HTMLButtonElement>('section[aria-label="Sessions"] button'),
    ).find((b) => b.textContent?.includes("BankNifty expiry"))!;
    expect(renamedTodayBtn.className).toContain("h-7");
    expect(renamedTodayBtn.className).toContain("max-md:h-11");
    expect(renamedTodayBtn.textContent).toContain("Today");
    expect(renamedTodayBtn.textContent).toContain("Unread");
    expect(renamedTodayBtn.getAttribute("title")).toContain("3 Dec 2026 IST");

    const weekSessionBtn = Array.from(
      host.querySelectorAll<HTMLButtonElement>('section[aria-label="Sessions"] button'),
    ).find((b) => b.textContent?.includes("Choppy week"))!;
    expect(weekSessionBtn.textContent).toContain("Replying…");
    expect(weekSessionBtn.getAttribute("title")).toContain("23–29 Nov 2026 IST");

    // Markets footer sits on sidebar surface (not floating card) and is separated below scroll region
    const marketsSection = host.querySelector<HTMLElement>(
      'section[aria-label="Markets and exchange rate"]',
    )!;
    expect(marketsSection.className).not.toContain("bg-card-elevated");
    expect(marketsSection.className).not.toContain("rounded-lg");
    expect(marketsSection.parentElement?.className).toContain(
      "border-t border-sidebar-border",
    );
  });

  it("keeps SidebarMarkets data intact without card border chrome", async () => {
    let call = 0;
    mockMarketsQuery.mockImplementation(() => {
      call += 1;
      return call % 2 === 1
        ? {
            tradingDate: "2026-12-03",
            holidaysThrough: "2026-12-31",
            segments: [
              {
                id: "equity",
                label: "Equity (NSE/BSE)",
                state: "open",
                reason: null,
                holidayName: null,
                opensAt: null,
                preOpenAt: null,
                closesAt: Date.now() + 3_600_000,
                sessionLabel: "Regular session",
              },
            ],
          }
        : {
            rateDate: "2026-12-03",
            previousRateDate: "2026-12-02",
            lastError: null,
            rates: [{ code: "USD", inrPerUnit: 92.97, changePct: -0.02 }],
          };
    });

    await act(async () => {
      root.render(createElement(SidebarMarkets));
    });

    const section = host.querySelector<HTMLElement>(
      'section[aria-label="Markets and exchange rate"]',
    )!;
    expect(section.className).toContain("bg-transparent");
    expect(section.className).not.toContain("bg-card-elevated");
    expect(section.textContent).toContain("Indian markets");
    expect(section.textContent).toContain("Equity");
    expect(section.textContent).toContain("Rupee rate");
    expect(section.textContent).toContain("1 USD = ₹92.97");
  });

  it("renders SessionHeader as a 40px desktop context bar with mobile touch targets and complete metadata tooltip", async () => {
    const session = makeSession({
      kind: "week_review",
      title: "Week of 23 Nov",
      date: "2026-11-23",
    });

    await act(async () => {
      root.render(
        createElement(
          TooltipProvider,
          null,
          createElement(SessionHeader, {
            session,
            activeThreadId: session.threadId,
            sidebarToggle: { ...toggleState, collapsed: true },
            onOpenMobileDrawer: vi.fn(),
            onTogglePanel: vi.fn(),
            panelOpen: true,
            panelTab: "dashboard",
          }),
        ),
      );
    });

    const header = host.querySelector("header")!;
    expect(header.className).toContain("md:h-10");
    expect(header.querySelector('button[aria-label="Open sessions sidebar"]')?.className).toContain(
      "size-11",
    );
    expect(header.querySelector('button[aria-label="Hide dashboard panel"]')?.className).toContain(
      "h-7",
    );
    expect(header.querySelector('button[aria-label="Hide dashboard panel"]')?.className).toContain(
      "max-md:h-11",
    );
    const titleSummary = header.querySelector("[title*='Weekly review']")!;
    expect(titleSummary).not.toBeNull();
    expect(titleSummary.getAttribute("title")).toContain("23–29 Nov 2026 · IST");
  });
});
