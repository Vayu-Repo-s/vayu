// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/JournalUI";
import { PinnedChartsList } from "@/components/harness/PinnedChartsList";
import type { ChartView } from "@/components/harness/useChart";

function makePinnedChart(id: string, title: string): ChartView {
  return {
    chartId: id as ChartView["chartId"],
    title,
    status: "ready",
    artifactId: `art_${id}`,
    lastError: null,
    period: "this_month",
    pinned: true,
    createdAt: 1_764_500_000_000,
  };
}

let host: HTMLDivElement;
let root: Root;

async function flushFrames() {
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}

describe("PinnedChartsList", () => {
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

  it("renders nothing while loading or when zero charts are pinned", async () => {
    const onUnpin = vi.fn();
    await act(async () => {
      root.render(createElement(PinnedChartsList, { charts: undefined, onUnpin }));
    });
    expect(host.innerHTML).toBe("");

    await act(async () => {
      root.render(createElement(PinnedChartsList, { charts: [], onUnpin }));
    });
    expect(host.innerHTML).toBe("");
  });

  it("lists pinned charts with count, unpin action, busy state, and accessible error", async () => {
    const onUnpin = vi.fn(async () => true);
    const onDismissError = vi.fn();
    const charts = [
      makePinnedChart("c1", "P&L by hour"),
      makePinnedChart("c2", "Trades opened vs limit"),
    ];

    await act(async () => {
      root.render(
        createElement(PinnedChartsList, {
          charts,
          onUnpin,
          busyChartId: null,
          error: null,
        }),
      );
    });

    expect(host.textContent).toContain("Pinned charts");
    expect(host.textContent).toContain("2 of 4");
    expect(host.textContent).toContain("P&L by hour");
    expect(host.textContent).toContain("Trades opened vs limit");

    const unpinFirst = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Unpin P&L by hour"]',
    )!;
    await act(async () => {
      unpinFirst.click();
    });
    expect(onUnpin).toHaveBeenCalledWith("c1");

    await act(async () => {
      root.render(
        createElement(PinnedChartsList, {
          charts,
          onUnpin,
          busyChartId: "c2",
          error: "Dashboard is currently busy.",
          onDismissError,
        }),
      );
    });

    const buttons = host.querySelectorAll<HTMLButtonElement>("li button");
    expect(buttons[0]!.getAttribute("aria-disabled")).toBe("true");
    expect(buttons[1]!.getAttribute("aria-disabled")).toBe("true");
    expect(buttons[1]!.textContent).toContain("Unpinning…");
    expect(onUnpin).toHaveBeenCalledTimes(1);
    await act(async () => {
      buttons[0]!.click();
    });
    expect(onUnpin).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Dashboard is currently busy.",
    );

    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Dismiss error"]')!
        .click();
    });
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it("confirms before clearing all pinned charts, keeps focus while clearing, and disables row unpin", async () => {
    const onUnpin = vi.fn(async () => true);
    const onClearAll = vi.fn(async () => true);
    const charts = [
      makePinnedChart("c1", "P&L by hour"),
      makePinnedChart("c2", "Trades opened vs limit"),
    ];

    const renderWithConfirm = async (props: {
      clearing?: boolean;
      chartsOverride?: ChartView[];
    } = {}) => {
      await act(async () => {
        root.render(
          createElement(
            ConfirmProvider,
            null,
            createElement(PinnedChartsList, {
              charts: props.chartsOverride ?? charts,
              onUnpin,
              onClearAll,
              clearing: props.clearing ?? false,
            }),
          ),
        );
      });
    };

    await renderWithConfirm();

    const clearButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Clear pinned charts"]',
    )!;
    expect(clearButton).toBeTruthy();
    clearButton.focus();

    await act(async () => {
      clearButton.click();
    });
    const dialog = host.querySelector<HTMLDialogElement>("dialog[open]")!;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain("Clear pinned charts?");
    expect(dialog.textContent).toContain("Take all 2 charts off your dashboard.");

    const cancelButton = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent === "Cancel")!;
    await act(async () => {
      cancelButton.click();
    });
    expect(onClearAll).not.toHaveBeenCalled();
    await flushFrames();
    expect(document.activeElement).toBe(clearButton);

    await act(async () => {
      clearButton.click();
    });
    const confirmDialog = host.querySelector<HTMLDialogElement>("dialog[open]")!;
    const confirmAction = Array.from(
      confirmDialog.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent === "Clear")!;
    await act(async () => {
      confirmAction.click();
    });
    await flushFrames();
    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(clearButton);

    await renderWithConfirm({ clearing: true });
    const clearingButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Clearing pinned charts"]',
    )!;
    expect(clearingButton.textContent).toContain("Clearing…");
    expect(clearingButton.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(clearingButton);

    const rowUnpinButtons = host.querySelectorAll<HTMLButtonElement>("li button");
    expect(rowUnpinButtons[0]!.getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      rowUnpinButtons[0]!.click();
      clearingButton.click();
    });
    expect(onUnpin).not.toHaveBeenCalled();
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });
});
