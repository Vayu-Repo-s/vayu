import { describe, expect, it } from "vitest";
import {
  activityLine,
  hasEvidence,
  rowsFor,
} from "@/components/harness/toolRowsView";

describe("harness tool rows", () => {
  it("keeps failures, drops hidden rows and dashboard cards", () => {
    const rows = rowsFor(
      [
        { type: "tool-find_day", toolCallId: "a", state: "input-available", input: { date: "2026-11-26" } },
        { type: "tool-get_dashboard", toolCallId: "b", state: "output-available", output: {} },
        { type: "tool-create_dashboard", toolCallId: "c", state: "output-available", output: "x" },
        { type: "tool-add_note", toolCallId: "d", state: "output-error", input: {}, errorText: "Trade not found." },
        { type: "tool-mystery", state: "output-available", output: {} },
      ],
      "m1",
    );
    expect(rows.map((r) => r.key)).toEqual(["a", "d", "m1-4"]);
    expect(rows[0].row.status).toBe("running");
    expect(rows[1].row.status).toBe("failed");
    expect(rows[1].row.error).toBe("Trade not found.");
    expect(rows[1].row.label).toMatch(/didn't work$/);
    for (const r of rows) expect(r.row.label).not.toMatch(/_/);
  });

  it("drops set_trade_limit when it made a proposal card", () => {
    const rows = rowsFor(
      [
        {
          type: "tool-set_trade_limit",
          state: "output-available",
          input: { limit: 3 },
          output: { proposalId: "p1", habit: { limit: 3 } },
        },
      ],
      "m2",
    );
    expect(rows).toEqual([]);
  });

  it("shows a status line only while nothing else says what's happening", () => {
    expect(activityLine("pending", false, [])).toEqual({ text: "Thinking…", tone: "working" });
    expect(activityLine("streaming", true, [])?.text).toBe("Replying…");
    const running = rowsFor([{ type: "tool-find_day", state: "input-available", input: {} }], "m");
    expect(activityLine("streaming", false, running)).toBeNull();
    expect(activityLine("success", true, [])).toBeNull();
    expect(activityLine("failed", false, [])?.tone).toBe("failed");
  });

  it("knows when a row has evidence to expand", () => {
    const base = { executionIds: [], noteIds: [], dates: [], proposalId: null };
    const row = rowsFor([{ type: "tool-mystery", state: "output-available", output: {} }], "m")[0].row;
    expect(hasEvidence({ ...row, evidence: base })).toBe(false);
    expect(hasEvidence({ ...row, evidence: { ...base, dates: ["2026-11-26"] } })).toBe(true);
  });
});
