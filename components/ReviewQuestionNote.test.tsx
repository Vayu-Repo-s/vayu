// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EvidenceNote,
  ToolEvidenceState,
} from "@/components/harness/useToolEvidence";
import type { KeyedToolRow } from "@/components/harness/toolRowsView";

const mockUseToolEvidence = vi.fn<() => ToolEvidenceState>();

vi.mock("@/components/harness/useToolEvidence", () => ({
  useToolEvidence: () => mockUseToolEvidence(),
}));

import {
  ReviewQuestionNote,
  formatReviewWeekLabel,
} from "@/components/ReviewQuestionNote";
import { ToolActivity } from "@/components/harness/ToolActivity";
import { todayIst } from "@/lib/vayu";

let host: HTMLDivElement;
let root: Root;

describe("formatReviewWeekLabel", () => {
  it("formats same-year Mondays without year and different years with year", () => {
    const currentYear = Number(todayIst().slice(0, 4));
    expect(formatReviewWeekLabel(`${currentYear}-11-23`)).toBe("Week of 23 Nov");
    expect(formatReviewWeekLabel(`${currentYear - 1}-11-24`)).toBe(
      `Week of 24 Nov ${currentYear - 1}`,
    );
    expect(formatReviewWeekLabel("not-a-date")).toBeNull();
  });
});

describe("ReviewQuestionNote", () => {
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

  it("renders nothing when reviewQuestion is null or blank", async () => {
    await act(async () => {
      root.render(createElement(ReviewQuestionNote, { reviewQuestion: null }));
    });
    expect(host.innerHTML).toBe("");

    await act(async () => {
      root.render(
        createElement(ReviewQuestionNote, {
          reviewQuestion: { weekOf: "2026-11-23", question: "   " },
        }),
      );
    });
    expect(host.innerHTML).toBe("");
  });

  it("renders the week review label, weekOf time tag, and clamped wrapped question", async () => {
    const currentYear = todayIst().slice(0, 4);
    const weekOf = `${currentYear}-11-23`;
    const question =
      "Why did you re-enter BANKNIFTY at 14:15 after hitting your stop?";

    await act(async () => {
      root.render(
        createElement(ReviewQuestionNote, {
          reviewQuestion: { weekOf, question },
        }),
      );
    });

    const p = host.querySelector("p")!;
    expect(p).toBeTruthy();
    expect(p.textContent).toContain("Week review");
    expect(p.textContent).toContain("Week of 23 Nov");
    expect(p.textContent).toContain(question);
    expect(p.getAttribute("title")).toBe(question);
    expect(p.className).toContain("line-clamp-2");
    expect(p.className).toContain("wrap-anywhere");

    const time = p.querySelector("time")!;
    expect(time.getAttribute("dateTime")).toBe(weekOf);
    expect(time.getAttribute("title")).toBe(`Week starting ${weekOf} (IST)`);
  });

  it("shows reviewQuestion inside expanded ToolActivity evidence notes and hides it for ordinary notes", async () => {
    const currentYear = todayIst().slice(0, 4);
    const now = 1_764_500_000_000;
    const notes: EvidenceNote[] = [
      {
        id: "n1" as NonNullable<EvidenceNote>["id"],
        kind: "trade_note",
        text: "Wanted to make back the morning stop.",
        feeling: null,
        tradingDate: `${currentYear}-11-26`,
        executionIds: [],
        source: "chat",
        createdAt: now,
        updatedAt: now,
        reviewQuestion: {
          weekOf: `${currentYear}-11-23`,
          question: "What triggered the second entry?",
        },
      },
      {
        id: "n2" as NonNullable<EvidenceNote>["id"],
        kind: "day_note",
        text: "Followed my checklist cleanly.",
        feeling: null,
        tradingDate: `${currentYear}-11-27`,
        executionIds: [],
        source: "manual",
        createdAt: now,
        updatedAt: now,
        reviewQuestion: null,
      },
    ];

    mockUseToolEvidence.mockReturnValue({
      executions: [],
      notes,
      days: [],
      empty: false,
    });

    const rows: KeyedToolRow[] = [
      {
        key: "k1",
        row: {
          label: "Saved your answer to the trade",
          status: "done",
          kind: "write",
          hidden: false,
          error: null,
          evidence: {
            executionIds: [],
            noteIds: [notes[0]!.id, notes[1]!.id],
            dates: [],
            proposalId: null,
          },
        },
      },
    ];

    await act(async () => {
      root.render(createElement(ToolActivity, { rows, line: null }));
    });

    const expandButton = host.querySelector<HTMLButtonElement>("button")!;
    await act(async () => {
      expandButton.click();
    });

    const listItems = host.querySelectorAll("li");
    expect(listItems).toHaveLength(2);
    expect(listItems[0]!.textContent).toContain("Week review");
    expect(listItems[0]!.textContent).toContain("What triggered the second entry?");
    expect(listItems[0]!.textContent).toContain(
      "Wanted to make back the morning stop.",
    );
    expect(listItems[1]!.textContent).not.toContain("Week review");
    expect(listItems[1]!.textContent).toContain(
      "Followed my checklist cleanly.",
    );
  });
});
