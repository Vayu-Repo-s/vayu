// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { Id } from "@/convex/_generated/dataModel";
import type { JournalView } from "@/components/JournalContext";
import type {
  AutomationRunView,
  AutomationsListData,
  AutomationView,
} from "@/components/harness/AutomationsPage";
import type { useWebPush } from "@/components/harness/useWebPush";

type PushMock = ReturnType<typeof useWebPush>;

const JOURNAL_ID = "j_alpha" as Id<"journals">;
const JOURNAL: JournalView = {
  id: JOURNAL_ID,
  name: "F&O Swing",
  status: "active",
  isDefault: true,
  archivedAt: null,
  createdAt: 1_764_000_000_000,
};

let mockListData: AutomationsListData | undefined;
let mockRunsData: AutomationRunView[] | undefined;
let mockPushState: PushMock;
const mockSave = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetPaused = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock("@/components/JournalContext", () => ({
  useJournal: () => ({
    journalId: JOURNAL_ID,
    journal: JOURNAL,
    journals: [JOURNAL],
    switchJournal: vi.fn(async () => true),
  }),
}));

vi.mock("@/components/harness/useWebPush", () => ({
  useWebPush: () => mockPushState,
}));

vi.mock("convex/react", () => ({
  useQuery: (
    queryRef: FunctionReference<"query">,
    args: Record<string, unknown>,
  ) => {
    const name = getFunctionName(queryRef);
    if (args.journalId !== JOURNAL_ID) return undefined;
    if (name === "automations:list") return mockListData;
    if (name === "automations:runs") return mockRunsData;
    return undefined;
  },
  useMutation: (mutationRef: FunctionReference<"mutation">) => {
    const name = getFunctionName(mutationRef);
    if (name === "automations:save") return mockSave;
    if (name === "automations:setPaused") return mockSetPaused;
    return vi.fn();
  },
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

import {
  AutomationsPage,
  describeRunStatus,
  formatIstTimestampLabel,
  formatScheduleSummary,
} from "@/components/harness/AutomationsPage";

function makePush(overrides: Partial<PushMock> = {}): PushMock {
  return {
    state: "off",
    devices: 0,
    pending: false,
    error: null,
    notice: null,
    enable: vi.fn(async () => {}),
    disable: vi.fn(async () => {}),
    sendTest: vi.fn(async () => {}),
    ...overrides,
  };
}

function makeAutomation(
  overrides: Partial<AutomationView> = {},
): AutomationView {
  return {
    id: "auto_1" as Id<"automations">,
    kind: "daily_log",
    weekdays: [1, 2, 3, 4, 5],
    time: "15:45",
    timezone: "Asia/Kolkata",
    status: "active",
    // 2026-12-02 15:45 IST = 2026-12-02T10:15:00Z
    nextRunAt: Date.UTC(2026, 11, 2, 10, 15),
    nextRunDate: "2026-12-02",
    pausedAt: null,
    updatedAt: 1_764_600_000_000,
    ...overrides,
  };
}

function makeList(
  overrides: Partial<AutomationsListData> = {},
): AutomationsListData {
  return {
    dailyLog: null,
    weekReview: null,
    defaults: {
      daily_log: { weekdays: [1, 2, 3, 4, 5], time: "15:45" },
      week_review: { weekdays: [0], time: "10:00" },
    },
    timezone: "Asia/Kolkata",
    devices: 0,
    pushPublicKey: "BTestKey",
    ...overrides,
  };
}

function makeRun(
  overrides: Partial<AutomationRunView> = {},
): AutomationRunView {
  return {
    id: "run_1" as Id<"automationRuns">,
    kind: "daily_log",
    scheduledFor: Date.UTC(2026, 11, 2, 10, 15),
    date: "2026-12-02",
    status: "sent",
    threadId: "thread_today_1",
    sessionCreated: true,
    devices: 1,
    delivered: 1,
    error: null,
    finishedAt: Date.UTC(2026, 11, 2, 10, 15, 2),
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

async function renderPage() {
  await act(async () => {
    root.render(createElement(AutomationsPage));
  });
}

async function flushFrames() {
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}

function findButton(label: string, scope: ParentNode = host): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find((btn) =>
    btn.textContent?.includes(label),
  );
  if (!match) {
    throw new Error(`Button "${label}" not found inside host`);
  }
  return match;
}

describe("AutomationsPage helpers", () => {
  it("formats IST dates and schedules independently of device timezone", () => {
    // 2026-12-01T19:00:00Z is already 2026-12-02 00:30 AM IST (Wednesday)
    const afterUtcMidnightIst = Date.UTC(2026, 11, 1, 19, 0);
    expect(
      formatIstTimestampLabel(afterUtcMidnightIst, "2026-12-02"),
    ).toBe("Today, Wed 2 Dec · 12:30 am IST");
    expect(
      formatIstTimestampLabel(Date.UTC(2026, 11, 3, 4, 30), "2026-12-02"),
    ).toBe("Tomorrow, Thu 3 Dec · 10:00 am IST");
    expect(
      formatIstTimestampLabel(Date.UTC(2027, 0, 4, 10, 15), "2026-12-02"),
    ).toBe("Mon 4 Jan 2027 · 3:45 pm IST");

    expect(formatScheduleSummary("daily_log", [1, 2, 3, 4, 5], "15:45")).toBe(
      "Mon–Fri · 3:45 pm IST",
    );
    expect(formatScheduleSummary("daily_log", [1, 3, 5], "09:05")).toBe(
      "Mon, Wed, Fri · 9:05 am IST",
    );
    expect(formatScheduleSummary("week_review", [0], "10:00")).toBe(
      "Every Sunday · 10:00 am IST",
    );
  });

  it("translates all backend run statuses into readable trader text", () => {
    expect(describeRunStatus(makeRun({ status: "sent", delivered: 2, devices: 2 }))).toMatchObject({
      badgeLabel: "Sent",
      detail: "Opened new session · Sent to 2 browsers",
    });
    expect(describeRunStatus(makeRun({ status: "sending", sessionCreated: false }))).toMatchObject({
      badgeLabel: "Sending",
      detail: "Updating session · Sending browser alert…",
    });
    expect(describeRunStatus(makeRun({ status: "no_devices" }))).toMatchObject({
      badgeLabel: "No browser on",
      detail: "Opened new session · No browser had reminders turned on",
    });
    expect(
      describeRunStatus(makeRun({ status: "failed", error: "push_not_configured" })),
    ).toMatchObject({
      badgeLabel: "Failed",
      detail: "Opened new session · Browser reminders aren’t set up on this server.",
    });
    expect(
      describeRunStatus(makeRun({ status: "failed", error: "subscription_expired" })),
    ).toMatchObject({
      badgeLabel: "Failed",
      detail: "Opened new session · Browser permission expired — turn reminders on again.",
    });
    expect(
      describeRunStatus(makeRun({ status: "skipped_paused", threadId: null })),
    ).toMatchObject({
      badgeLabel: "Skipped · paused",
      detail: "Paused when due — no session opened",
    });
    expect(
      describeRunStatus(makeRun({ status: "skipped_archived", threadId: null })),
    ).toMatchObject({
      badgeLabel: "Skipped · archived",
      detail: "Journal was archived — no session opened",
    });
  });
});

describe("AutomationsPage component", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.UTC(2026, 11, 2, 6, 0)); // 2026-12-02 11:30 IST
    mockListData = makeList();
    mockRunsData = [];
    mockPushState = makePush();
    mockSave.mockReset().mockResolvedValue(makeAutomation());
    mockSetPaused.mockReset().mockResolvedValue(makeAutomation());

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

  it("renders loading skeletons before queries resolve and default turn-on actions when unconfigured", async () => {
    mockListData = undefined;
    mockRunsData = undefined;
    mockPushState = makePush({ state: "loading" });

    await renderPage();
    expect(
      host.querySelector('[role="status"][aria-label="Checking browser reminders"]'),
    ).not.toBeNull();
    expect(
      host.querySelector('[role="status"][aria-label="Loading automation schedules"]'),
    ).not.toBeNull();
    expect(
      host.querySelector('[role="status"][aria-label="Loading recent runs"]'),
    ).not.toBeNull();

    mockListData = makeList();
    mockRunsData = [];
    mockPushState = makePush({ state: "off", devices: 0 });
    await renderPage();

    expect(host.textContent).toContain("Automations");
    expect(host.textContent).toContain("F&O Swing");
    expect(host.textContent).toContain("Mon–Fri · 3:45 pm IST");
    expect(host.textContent).toContain("Every Sunday · 10:00 am IST");
    expect(host.textContent).toContain("No runs yet");

    const dailyCard = host.querySelector('article[aria-label="Daily log"]')!;
    const turnOnBtn = findButton("Turn on", dailyCard);
    await act(async () => {
      turnOnBtn.click();
    });

    expect(mockSave).toHaveBeenCalledWith({
      journalId: JOURNAL_ID,
      kind: "daily_log",
      weekdays: [1, 2, 3, 4, 5],
      time: "15:45",
    });
  });

  it("covers all web push states, test reminder, errors, and notices", async () => {
    const enable = vi.fn(async () => {});
    const sendTest = vi.fn(async () => {});
    const disable = vi.fn(async () => {});

    // Off on this browser with 2 other devices connected
    mockPushState = makePush({ state: "off", devices: 2, enable, sendTest });
    await renderPage();
    expect(host.textContent).toContain("Off in this browser");
    expect(host.textContent).toContain("2 other browsers currently subscribed");

    await act(async () => {
      findButton("Turn on reminders").click();
    });
    expect(enable).toHaveBeenCalledTimes(1);

    await act(async () => {
      findButton("Send test").click();
    });
    expect(sendTest).toHaveBeenCalledTimes(1);

    // On with notice and error
    mockPushState = makePush({
      state: "on",
      devices: 1,
      notice: "Test requested for 1 subscribed device.",
      error: "Couldn’t send a test reminder. Please try again.",
      disable,
      sendTest,
    });
    await renderPage();
    expect(host.textContent).toContain("On in this browser");
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Test requested for 1 subscribed device.",
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn’t send a test reminder.",
    );

    await act(async () => {
      findButton("Turn off on this browser").click();
    });
    expect(disable).toHaveBeenCalledTimes(1);

    // iOS install / denied / unsupported / unconfigured guidance
    for (const [state, snippet] of [
      ["ios-install", "Add to Home Screen"],
      ["denied", "Notifications are blocked for Vayu"],
      ["unsupported", "doesn’t support web notifications"],
      ["unconfigured", "Web push keys aren’t configured"],
    ] as const) {
      mockPushState = makePush({ state, devices: 0 });
      await renderPage();
      expect(host.textContent).toContain(snippet);
      expect(
        Array.from(host.querySelectorAll("button")).some((b) =>
          b.textContent?.includes("Turn on reminders"),
        ),
      ).toBe(false);
    }
  });

  it("validates schedule edits, handles weekly single-day radio, dirty flag, Escape focus, and server errors", async () => {
    mockListData = makeList({
      dailyLog: makeAutomation(),
      weekReview: makeAutomation({
        id: "auto_2" as Id<"automations">,
        kind: "week_review",
        weekdays: [0],
        time: "10:00",
        status: "paused",
        nextRunAt: Date.UTC(2026, 11, 6, 4, 30),
        nextRunDate: "2026-12-06",
        pausedAt: Date.UTC(2026, 11, 1, 9, 0),
      }),
    });
    await renderPage();

    const dailyCard = host.querySelector('article[aria-label="Daily log"]')!;
    const reviewCard = host.querySelector('article[aria-label="Weekly review"]')!;

    expect(dailyCard.textContent).toContain("Today, Wed 2 Dec · 3:45 pm IST");
    expect(reviewCard.textContent).toContain("Paused · skips Sun 6 Dec · 10:00 am IST");

    // Open Daily log editor and test empty weekday validation
    const editDailyBtn = findButton("Edit schedule", dailyCard);
    await act(async () => {
      editDailyBtn.click();
    });
    await flushFrames();

    for (const label of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) {
      const cb = dailyCard.querySelector<HTMLInputElement>(
        `input[type="checkbox"][aria-label="${label}"]`,
      )!;
      await act(async () => {
        cb.click();
      });
    }
    await act(async () => {
      findButton("Save schedule", dailyCard).click();
    });
    expect(dailyCard.querySelector('[role="alert"]')?.textContent).toContain(
      "Pick at least one day.",
    );
    expect(mockSave).not.toHaveBeenCalled();

    // Pick Monday & Friday at 16:15 IST, verify dirty attribute, and test server error retention
    for (const label of ["Monday", "Friday"]) {
      const cb = dailyCard.querySelector<HTMLInputElement>(
        `input[type="checkbox"][aria-label="${label}"]`,
      )!;
      await act(async () => {
        cb.click();
      });
    }
    const timeInput = dailyCard.querySelector<HTMLInputElement>('input[type="time"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(timeInput, "16:15");
      timeInput.dispatchEvent(new Event("input", { bubbles: true }));
      timeInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const form = dailyCard.querySelector("form")!;
    expect(form.getAttribute("data-vayu-dirty")).toBe("true");

    mockSave.mockRejectedValueOnce(
      new ConvexError({ code: "bad_request", message: "Backend rejected schedule." }),
    );
    await act(async () => {
      findButton("Save schedule", dailyCard).click();
    });
    expect(dailyCard.querySelector('[role="alert"]')?.textContent).toContain(
      "Backend rejected schedule.",
    );
    expect(dailyCard.querySelector("form")).not.toBeNull();

    // Retry succeeds and closes form
    mockSave.mockResolvedValueOnce(makeAutomation({ weekdays: [1, 5], time: "16:15" }));
    await act(async () => {
      findButton("Save schedule", dailyCard).click();
    });
    expect(mockSave).toHaveBeenLastCalledWith({
      journalId: JOURNAL_ID,
      kind: "daily_log",
      weekdays: [1, 5],
      time: "16:15",
    });
    expect(dailyCard.querySelector("form")).toBeNull();

    // Edit paused Weekly review -> shows paused hint, single-day radio, Escape restores focus
    const editReviewBtn = findButton("Edit schedule", reviewCard);
    await act(async () => {
      editReviewBtn.click();
    });
    await flushFrames();
    expect(reviewCard.textContent).toContain(
      "keeping this automation paused until you resume it",
    );
    const satRadio = reviewCard.querySelector<HTMLInputElement>(
      'input[type="radio"][aria-label="Saturday"]',
    )!;
    await act(async () => {
      satRadio.click();
    });
    await act(async () => {
      reviewCard.querySelector("form")!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await flushFrames();
    expect(reviewCard.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(findButton("Edit schedule", reviewCard));

    // Pause active daily log & resume paused week review
    await act(async () => {
      findButton("Pause", dailyCard).click();
    });
    expect(mockSetPaused).toHaveBeenCalledWith({
      journalId: JOURNAL_ID,
      kind: "daily_log",
      paused: true,
    });

    await act(async () => {
      findButton("Resume", reviewCard).click();
    });
    expect(mockSetPaused).toHaveBeenCalledWith({
      journalId: JOURNAL_ID,
      kind: "week_review",
      paused: false,
    });
  });

  it("renders short run history with session deep links, filter pills, and expand toggle", async () => {
    mockListData = makeList({ dailyLog: makeAutomation() });
    mockRunsData = [
      makeRun({
        id: "r1" as Id<"automationRuns">,
        kind: "daily_log",
        status: "sent",
        threadId: "thread_day_1",
      }),
      makeRun({
        id: "r2" as Id<"automationRuns">,
        kind: "week_review",
        status: "no_devices",
        threadId: "thread_week_1",
        sessionCreated: false,
        devices: 0,
        delivered: 0,
      }),
      makeRun({
        id: "r3" as Id<"automationRuns">,
        kind: "daily_log",
        status: "skipped_paused",
        threadId: null,
        sessionCreated: false,
      }),
      makeRun({
        id: "r4" as Id<"automationRuns">,
        kind: "daily_log",
        status: "failed",
        error: "subscription_expired",
        threadId: "thread_day_4",
      }),
      makeRun({ id: "r5" as Id<"automationRuns">, kind: "daily_log" }),
      makeRun({ id: "r6" as Id<"automationRuns">, kind: "daily_log" }),
      makeRun({ id: "r7" as Id<"automationRuns">, kind: "daily_log" }),
      makeRun({ id: "r8" as Id<"automationRuns">, kind: "week_review" }),
    ];

    await renderPage();

    const runsSection = host.querySelector('section[aria-label="Recent runs"]')!;
    expect(runsSection.querySelectorAll("li")).toHaveLength(6);

    const links = Array.from(runsSection.querySelectorAll("a"));
    expect(links.some((a) => a.getAttribute("href") === `/?journal=${JOURNAL_ID}&session=thread_day_1`)).toBe(true);
    expect(links.some((a) => a.getAttribute("href") === `/?journal=${JOURNAL_ID}&session=thread_week_1`)).toBe(true);
    // Skipped paused run has no link
    expect(runsSection.textContent).toContain("Paused when due — no session opened");

    // Expand to all 8
    await act(async () => {
      findButton("Show earlier runs (2)", runsSection).click();
    });
    expect(runsSection.querySelectorAll("li")).toHaveLength(8);

    // Filter by Weekly review -> shows 2 weekly review runs
    await act(async () => {
      findButton("Weekly review", runsSection).click();
    });
    expect(runsSection.querySelectorAll("li")).toHaveLength(2);
  });
});
