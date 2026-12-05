// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import { toAnswers } from "@/lib/onboarding";
import {
  limitsSkipPatch,
  newOnboardingDraft,
  OnboardingFlow,
  type OnboardingDraft,
  type OnboardingFlowProps,
} from "./OnboardingFlow";
import type {
  OnboardingImportController,
  OnboardingImportResult,
} from "./useOnboardingImport";

function render(props: Partial<OnboardingFlowProps>) {
  return renderToStaticMarkup(
    <OnboardingFlow
      draft={newOnboardingDraft()}
      onChange={vi.fn()}
      onConfirm={vi.fn()}
      onSkipSetup={vi.fn()}
      {...props}
    />,
  );
}

function makeImportResult(
  overrides: Partial<OnboardingImportResult> = {},
): OnboardingImportResult {
  const counts: OnboardingImportResult["counts"] = {
    rows: 6,
    inserted: 2,
    updated: 1,
    unchanged: 1,
    duplicateRowsInFile: 1,
    invalidRows: 1,
    mergedEntries: 1,
    questions: 1,
    ...overrides.counts,
  };
  return {
    id: "import-1" as Id<"imports">,
    broker: "zerodha",
    fileName: "tradebook.csv",
    status: "completed",
    error: null,
    rowErrors: [{ rowNumber: 5, message: "Invalid price" }],
    tradingDates: ["2026-12-01"],
    startedAt: 1000,
    completedAt: 2000,
    ...overrides,
    counts,
  };
}

function makeController(
  overrides: Partial<OnboardingImportController> = {},
): OnboardingImportController {
  return {
    phase: "idle",
    result: null,
    error: null,
    fileName: null,
    importFile: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

let mountedRoot: Root | null = null;
let mountedHost: HTMLDivElement | null = null;

async function mountFlow(ui: React.ReactElement) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mountedHost = document.createElement("div");
  document.body.append(mountedHost);
  mountedRoot = createRoot(mountedHost);
  await act(async () => {
    mountedRoot!.render(ui);
  });
  return mountedHost;
}

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => {
      mountedRoot!.unmount();
    });
    mountedRoot = null;
  }
  mountedHost?.remove();
  mountedHost = null;
});

function buttonByText(container: HTMLElement, text: string) {
  return Array.from(container.querySelectorAll("button")).find((btn) =>
    btn.textContent?.includes(text),
  );
}

it("requires reconciliation before showing the confirm action after an uncertain save", () => {
  const checking = render({
    confirmation: { state: "check", onCheck: vi.fn() },
  });
  expect(checking).toContain("Check saved plan");
  expect(checking).not.toContain("Open my journal");
  const empty = render({
    confirmation: {
      state: "compare",
      saved: null,
      onKeepDraft: vi.fn(),
      onUseSaved: vi.fn(),
    },
  });
  expect(empty).toContain("Keep my draft");
  expect(empty).not.toContain("Use saved plan");
});

it("qualifies the loss limit and requested reminder on the final review", () => {
  const html = render({
    draft: {
      ...newOnboardingDraft(),
      step: 7,
      reminder: "requested",
      lossLimit: "125000",
      tradeLimit: "3",
    },
  });
  expect(html).toContain("₹1,25,000.00");
  expect(html).toContain("Saved · tracking unavailable");
  expect(html).toContain("Confirming starts tracking");
  expect(html).toContain("Mon–Fri · 4:30 pm IST · Requested");
});

it("shows keep, change and stop for an active trade limit on the review", () => {
  const review = { ...newOnboardingDraft(), step: 7 as const };
  const kept = render({ draft: { ...review, tradeLimit: "3" }, activeLimit: 3 });
  expect(kept).toContain("3 trades per day · Already tracking");
  expect(kept).not.toContain("Confirming starts tracking");
  const blank = render({ draft: review, activeLimit: 3 });
  expect(blank).toContain("Already tracking");
  expect(blank).not.toContain("No limits set");
  const changed = render({ draft: { ...review, tradeLimit: "5" }, activeLimit: 3 });
  expect(changed).toContain("5 trades per day · Confirming starts tracking");
  expect(changed).toContain("Replaces your current 3-trade limit from today");
  const stopped = render({
    draft: { ...review, stopTradeLimit: true },
    activeLimit: 3,
  });
  expect(stopped).toContain("Stop tracking your 3-trade limit from today");
  expect(stopped).toContain("Days already tracked keep their results");
});

it("offers stop tracking on the limits screen only with an active limit", () => {
  const limits = { ...newOnboardingDraft(), step: 5 as const, tradeLimit: "3" };
  expect(render({ draft: limits, activeLimit: 3 })).toContain(
    "Stop tracking my 3-trade limit",
  );
  expect(render({ draft: limits })).not.toContain("Stop tracking");
});

it("shows Cancel only while re-editing", () => {
  const draft = { ...newOnboardingDraft(), step: 2 as const };
  expect(render({ draft, onCancel: vi.fn() })).toContain(
    "Cancel editing and keep your saved setup",
  );
  expect(render({ draft })).not.toContain("Cancel editing");
});

it("Skip for now on the limits screen restores saved limits while re-editing", () => {
  // After unsaved edits (a stop ticked, a new loss amount), skipping puts back
  // the saved cap and loss limit and drops the unconfirmed stop.
  expect(limitsSkipPatch({ tradeLimit: "3", lossLimit: "2500" })).toEqual({
    tradeLimit: "3",
    stopTradeLimit: false,
    lossLimit: "2500",
  });
  // First run: skipping leaves both unset.
  expect(limitsSkipPatch()).toEqual({
    tradeLimit: "",
    stopTradeLimit: false,
    lossLimit: "",
  });
  // A deliberate removal (clear + Continue) still reaches the API as absent.
  expect(
    toAnswers({ ...newOnboardingDraft(), tradeLimit: "3", lossLimit: "" })
      .lossLimitRupees,
  ).toBeUndefined();
});

describe("Bring your trades import step (step 3)", () => {
  it("lets the trader inspect errors beyond the first five for completed and failed imports", () => {
    for (const status of ["completed", "failed"] as const) {
      const html = render({
        draft: { ...newOnboardingDraft(), step: 3 },
        tradeImport: makeController({
          result: makeImportResult({
            status,
            rowErrors: Array.from({ length: 8 }, (_, index) => ({ rowNumber: index + 2, message: `Invalid row ${index + 2}` })),
          }),
        }),
      });
      expect(html).toContain("Show 3 more row errors");
      expect(html).toContain("<details>");
      expect(html).toContain("Row 9: Invalid row 9");
    }
  });

  it("renders step 3 copy, progress over 7 steps, immediate/preserved/free explanation, and exact skip link", () => {
    const html = render({
      draft: { ...newOnboardingDraft(), step: 3 },
      tradeImport: makeController(),
    });
    expect(html).toContain("Bring your trades");
    expect(html).toContain("Skip, I&#x27;ll add trades later");
    expect(html).toContain("Pick CSV");
    expect(html).toContain('aria-valuemax="7"');
    expect(html).toContain('aria-valuenow="3"');
    expect(html).toContain("right away");
    expect(html).toContain("skip or cancel");
    expect(html).toContain("free on all plans");
  });

  it("picks a CSV, forwards it to tradeImport, resets the file input so the same file can be retried, and advances on Skip or Continue", async () => {
    const importFile = vi.fn().mockResolvedValue(undefined);
    const onChange = vi.fn();
    const controller = makeController({ importFile });
    const host = await mountFlow(
      <OnboardingFlow
        draft={{ ...newOnboardingDraft(), step: 3 }}
        onChange={onChange}
        onSkipSetup={vi.fn()}
        onConfirm={vi.fn()}
        tradeImport={controller}
      />,
    );

    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    const clickSpy = vi.spyOn(input, "click");
    await act(async () => {
      buttonByText(host, "Pick CSV")!.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const file = new File(["symbol,price\nINFY,1500"], "tradebook.csv", {
      type: "text/csv",
    });
    let cleared = "";
    Object.defineProperty(input, "value", {
      configurable: true,
      get: () => cleared,
      set: (next: string) => {
        cleared = next;
      },
    });
    Object.defineProperty(input, "files", {
      configurable: true,
      get: () => [file],
    });
    cleared = "C:\\fakepath\\tradebook.csv";

    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(importFile).toHaveBeenCalledWith(file);
    expect(cleared).toBe("");

    // Retry with exact same file works cleanly because input value was cleared.
    cleared = "C:\\fakepath\\tradebook.csv";
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(importFile).toHaveBeenCalledTimes(2);
    expect(cleared).toBe("");

    await act(async () => {
      buttonByText(host, "Skip, I'll add trades later")!.click();
    });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ step: 4 }));

    await act(async () => {
      buttonByText(host, "Continue")!.click();
    });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("displays completed counts (added, updated, unchanged, duplicateRowsInFile, rowErrors, matches), failed reports, and upload errors", () => {
    const completed = render({
      draft: { ...newOnboardingDraft(), step: 3 },
      tradeImport: makeController({
        fileName: "tradebook.csv",
        result: makeImportResult(),
      }),
    });
    expect(completed).toContain("2 fills added to this journal");
    expect(completed).toContain("6 rows");
    expect(completed).toContain("2 added");
    expect(completed).toContain("1 updated");
    expect(completed).toContain("1 already in journal");
    expect(completed).toContain("1 duplicate in file");
    expect(completed).toContain("1 row error");
    expect(completed).toContain("Row 5: Invalid price");
    expect(completed).toContain("1 entry matched");
    expect(completed).toContain("1 to review");

    const failed = render({
      draft: { ...newOnboardingDraft(), step: 3 },
      tradeImport: makeController({
        fileName: "bad.csv",
        result: makeImportResult({
          status: "failed",
          error: "Missing trade_id column",
          counts: {
            rows: 2,
            inserted: 0,
            updated: 0,
            unchanged: 0,
            duplicateRowsInFile: 0,
            invalidRows: 2,
            mergedEntries: 0,
            questions: 0,
          },
          rowErrors: [{ rowNumber: 1, message: "Missing trade_id column" }],
        }),
      }),
    });
    expect(failed).toContain("Couldn&#x27;t import bad.csv");
    expect(failed).toContain("Missing trade_id column");
    expect(failed).toContain("Row 1: Missing trade_id column");

    const uploadError = render({
      draft: { ...newOnboardingDraft(), step: 3 },
      tradeImport: makeController({
        error: "Choose a Zerodha tradebook CSV with trades in it.",
      }),
    });
    expect(uploadError).toContain("Choose a Zerodha tradebook CSV");
  });

  it("blocks Back, Continue, Skip, Pick CSV, and Cancel while uploading or importing", async () => {
    for (const phase of ["uploading", "importing"] as const) {
      const onChange = vi.fn();
      const onCancel = vi.fn();
      const onSkipSetup = vi.fn();
      const controller = makeController({
        phase,
        fileName: "trades.csv",
      });

      const host = await mountFlow(
        <OnboardingFlow
          draft={{ ...newOnboardingDraft(), step: 3 }}
          onChange={onChange}
          onCancel={onCancel}
          onSkipSetup={onSkipSetup}
          onConfirm={vi.fn()}
          tradeImport={controller}
        />,
      );

      const back = buttonByText(host, "Back")!;
      const next = buttonByText(host, "Continue")!;
      const skip = buttonByText(host, "Skip, I'll add trades later")!;
      const cancel = buttonByText(host, "Cancel")!;
      const pick = buttonByText(host, "Pick CSV")!;
      const input = host.querySelector('input[type="file"]') as HTMLInputElement;

      expect(back.disabled).toBe(true);
      expect(next.disabled).toBe(true);
      expect(skip.disabled).toBe(true);
      expect(cancel.disabled).toBe(true);
      expect(pick.disabled).toBe(true);
      expect(input.disabled).toBe(true);
      expect(host.textContent).toContain(
        phase === "uploading" ? "Uploading trades.csv" : "Importing trades from trades.csv",
      );

      await act(async () => {
        back.click();
        next.click();
        skip.click();
        cancel.click();
        pick.click();
      });
      expect(onChange).not.toHaveBeenCalled();
      expect(onCancel).not.toHaveBeenCalled();
      expect(onSkipSetup).not.toHaveBeenCalled();

      await act(async () => {
        mountedRoot!.unmount();
      });
      mountedRoot = null;
      mountedHost?.remove();
      mountedHost = null;
    }
  });

  it("preserves import result and error when moving away from step 3 and returning", async () => {
    const controller = makeController({
      fileName: "trades.csv",
      result: makeImportResult({ counts: { rows: 3, inserted: 3, updated: 0, unchanged: 0, duplicateRowsInFile: 0, invalidRows: 0, mergedEntries: 0, questions: 0 }, rowErrors: [] }),
      error: "Choose a Zerodha tradebook CSV with trades in it.",
    });

    function Harness() {
      const [draft, setDraft] = useState<OnboardingDraft>({
        ...newOnboardingDraft(),
        step: 3,
      });
      return (
        <OnboardingFlow
          draft={draft}
          onChange={setDraft}
          onSkipSetup={vi.fn()}
          onConfirm={vi.fn()}
          tradeImport={controller}
        />
      );
    }

    const host = await mountFlow(<Harness />);
    expect(host.textContent).toContain("3 fills added to this journal");
    expect(host.textContent).toContain("Choose a Zerodha tradebook CSV");

    await act(async () => {
      buttonByText(host, "Continue")!.click();
    });
    expect(host.textContent).toContain("What do you want to work on?");

    await act(async () => {
      buttonByText(host, "Back")!.click();
    });
    expect(host.textContent).toContain("Bring your trades");
    expect(host.textContent).toContain("3 fills added to this journal");
    expect(host.textContent).toContain("Choose a Zerodha tradebook CSV");
  });
});

