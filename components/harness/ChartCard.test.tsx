// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartState, ChartView } from "@/components/harness/useChart";

const mockUseChart = vi.fn<(chartId: string) => ChartState>();
const mockInterpret = vi.fn(async () => ({}));
const mockUseDashboardRuntime = vi.fn(() => ({
  interpret: mockInterpret,
  dataRefreshTick: 3,
}));
const mockLiveArtifactProps: Array<Record<string, unknown>> = [];

vi.mock("@/components/harness/useChart", () => ({
  useChart: (chartId: string) => mockUseChart(chartId),
}));

vi.mock("@/components/DashboardCloudProvider", () => ({
  useDashboardRuntime: () => mockUseDashboardRuntime(),
}));

vi.mock("@/lib/vayuDashboardLibrary", () => ({
  vayuDashboardLibrary: { __testLibrary: true },
}));

vi.mock("@openuidev/react-ui/cloud", () => ({
  LiveArtifactRenderer: (props: Record<string, unknown>) => {
    mockLiveArtifactProps.push(props);
    return createElement(
      "div",
      { "data-testid": "live-chart-stub", "data-artifact-id": props.id },
      `Artifact ${String(props.id)}`,
    );
  },
}));

import { ChartCard, formatChartPeriod } from "@/components/harness/ChartCard";

function makeChart(overrides: Partial<ChartView> = {}): ChartView {
  return {
    chartId: "chart_1" as ChartView["chartId"],
    title: "Trades opened vs limit",
    status: "ready",
    artifactId: "art_123",
    lastError: null,
    period: "this_month",
    pinned: false,
    createdAt: 1_764_500_000_000,
    ...overrides,
  };
}

function makeState(overrides: Partial<ChartState> = {}): ChartState {
  return {
    chart: makeChart(),
    pin: vi.fn(async () => true),
    unpin: vi.fn(async () => true),
    replace: vi.fn(async () => true),
    busy: null,
    error: null,
    pinLimit: null,
    dismiss: vi.fn(),
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

async function renderCard(state: ChartState, chartId = "chart_1") {
  mockUseChart.mockReturnValue(state);
  await act(async () => {
    root.render(createElement(ChartCard, { chartId }));
  });
}

async function flushFrames() {
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}

describe("formatChartPeriod", () => {
  it("formats documented period tokens cleanly", () => {
    expect(formatChartPeriod("")).toBe("This week");
    expect(formatChartPeriod("this_week")).toBe("This week");
    expect(formatChartPeriod("last_week")).toBe("Last week");
    expect(formatChartPeriod("this_month")).toBe("This month");
    expect(formatChartPeriod("last_month")).toBe("Last month");
    expect(formatChartPeriod("30d")).toBe("Last 30 days");
    expect(formatChartPeriod("1d")).toBe("Today");
    expect(formatChartPeriod("6m")).toBe("Last 6 months");
    expect(formatChartPeriod("2026-11")).toBe("November 2026");
    expect(formatChartPeriod("2026-11-23..2026-11-29")).toBe("23–29 Nov 2026");
  });
});

describe("ChartCard", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockLiveArtifactProps.length = 0;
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

  it("renders a loading skeleton while chart is undefined and nothing when null", async () => {
    await renderCard(makeState({ chart: undefined }));
    const status = host.querySelector('[role="status"]');
    expect(status?.getAttribute("aria-label")).toBe("Loading chart");

    await renderCard(makeState({ chart: null }));
    expect(host.innerHTML).toBe("");
  });

  it("renders a building placeholder with the title and timeframe", async () => {
    await renderCard(
      makeState({
        chart: makeChart({
          status: "building",
          artifactId: null,
          period: "last_week",
        }),
      }),
    );
    expect(host.textContent).toContain("Trades opened vs limit");
    expect(host.textContent).toContain("Last week");
    expect(host.textContent).toContain("Making your chart…");
    expect(host.textContent).toContain("5–45 seconds");
    expect(host.querySelector("button")).toBeNull();
  });

  it("renders failed builds with lastError and a calm fallback", async () => {
    await renderCard(
      makeState({
        chart: makeChart({
          status: "failed",
          artifactId: null,
          lastError: "Pro subscription required.",
        }),
      }),
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Pro subscription required.",
    );

    await renderCard(
      makeState({
        chart: makeChart({
          status: "failed",
          artifactId: null,
          lastError: null,
        }),
      }),
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "The chart couldn't be made. Ask for it again.",
    );
  });

  it("renders the ready LiveArtifactRenderer, Pin/Unpin states, and busy indicators", async () => {
    const pin = vi.fn(async () => true);
    const unpin = vi.fn(async () => true);

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
        pin,
        unpin,
      }),
    );

    expect(mockLiveArtifactProps).toHaveLength(1);
    expect(mockLiveArtifactProps[0]).toMatchObject({
      id: "art_123",
      preview: false,
      pollInterval: false,
      interpreter: mockInterpret,
      library: { __testLibrary: true },
    });
    expect(host.querySelector('[data-testid="live-chart-stub"]')).toBeTruthy();

    const pinButton = host.querySelector<HTMLButtonElement>(
      'button[aria-pressed="false"]',
    )!;
    expect(pinButton.textContent).toContain("Pin to dashboard");
    pinButton.focus();
    expect(document.activeElement).toBe(pinButton);

    await act(async () => {
      pinButton.click();
    });
    expect(pin).toHaveBeenCalledTimes(1);

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
        busy: "pin",
        pin,
      }),
    );
    const pinningButton = host.querySelector<HTMLButtonElement>("button")!;
    expect(pinningButton.disabled).toBe(false);
    expect(pinningButton.getAttribute("aria-disabled")).toBe("true");
    expect(pinningButton.textContent).toContain("Pinning…");
    expect(document.activeElement).toBe(pinningButton);
    await act(async () => {
      pinningButton.click();
    });
    expect(pin).toHaveBeenCalledTimes(1);

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: true }),
        unpin,
      }),
    );
    expect(host.textContent).toContain("On your dashboard");
    const unpinButton = host.querySelector<HTMLButtonElement>(
      'button[aria-pressed="true"]',
    )!;
    expect(unpinButton.textContent).toContain("Unpin");
    expect(document.activeElement).toBe(unpinButton);
    await act(async () => {
      unpinButton.click();
    });
    expect(unpin).toHaveBeenCalledTimes(1);

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: true }),
        busy: "unpin",
        unpin,
      }),
    );
    const unpinningButton = host.querySelector<HTMLButtonElement>("button")!;
    expect(unpinningButton.disabled).toBe(false);
    expect(unpinningButton.getAttribute("aria-disabled")).toBe("true");
    expect(unpinningButton.textContent).toContain("Unpinning…");
    expect(document.activeElement).toBe(unpinningButton);

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
        pin,
      }),
    );
    expect(document.activeElement).toBe(
      host.querySelector<HTMLButtonElement>('button[aria-pressed="false"]'),
    );
  });

  it("moves focus into the 4-pin chooser on open, ignores busy clicks, and restores focus on Escape/replace", async () => {
    const replace = vi.fn(async () => true);
    const dismiss = vi.fn();
    const pinnedList = [
      { chartId: "p1", title: "P&L by hour" },
      { chartId: "p2", title: "Win vs loss closes" },
      { chartId: "p3", title: "NIFTY vs BANKNIFTY" },
      { chartId: "p4", title: "Daily trade count" },
    ];

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
      }),
    );
    const pinButton = host.querySelector<HTMLButtonElement>(
      'button[aria-pressed="false"]',
    )!;
    pinButton.focus();

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
        pinLimit: pinnedList,
        replace,
        dismiss,
        error: "Something failed earlier.",
      }),
    );

    const chooser = host.querySelector('[role="region"]')!;
    expect(chooser).toBeTruthy();
    expect(chooser.textContent).toContain("already has 4 pinned charts");
    for (const item of pinnedList) {
      expect(chooser.textContent).toContain(item.title);
    }

    const replaceButtons = chooser.querySelectorAll<HTMLButtonElement>("li button");
    expect(replaceButtons).toHaveLength(4);
    await flushFrames();
    expect(document.activeElement).toBe(replaceButtons[0]);

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Something failed earlier.",
    );

    await act(async () => {
      replaceButtons[1]!.focus();
      replaceButtons[1]!.click();
    });
    expect(replace).toHaveBeenCalledWith("p2");

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
        pinLimit: pinnedList,
        busy: "replace",
        replace,
        dismiss,
      }),
    );
    expect(document.activeElement).toBe(replaceButtons[1]);
    expect(replaceButtons[1]!.getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      replaceButtons[1]!.click();
    });
    expect(replace).toHaveBeenCalledTimes(1);

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
        pinLimit: pinnedList,
        replace,
        dismiss,
      }),
    );

    const cancelButton = Array.from(
      chooser.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.includes("Cancel"))!;
    await act(async () => {
      cancelButton.click();
    });
    expect(dismiss).toHaveBeenCalledTimes(1);

    await act(async () => {
      replaceButtons[0]!.focus();
      chooser.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(dismiss).toHaveBeenCalledTimes(2);
    await flushFrames();
    expect(document.activeElement).toBe(pinButton);

    await act(async () => {
      replaceButtons[0]!.focus();
    });
    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: true }),
        pinLimit: pinnedList,
      }),
    );
    await flushFrames();
    expect(document.activeElement).toBe(
      host.querySelector<HTMLButtonElement>('button[aria-pressed="true"]'),
    );

    await renderCard(
      makeState({
        chart: makeChart({ status: "ready", pinned: false }),
        pinLimit: pinnedList,
        error: "Retry failed.",
        dismiss,
      }),
    );
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Dismiss error"]')!
        .click();
    });
    expect(dismiss).toHaveBeenCalledTimes(3);
  });
});
