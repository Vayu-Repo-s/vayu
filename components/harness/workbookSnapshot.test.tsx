import { describe, expect, it } from "vitest";
import { workbookSnapshot } from "./workbookSnapshot";

describe("the Univer report snapshot", () => {
  it("preserves tabs, numeric rupees, unknown blanks, literal text and totals", () => {
    const snapshot = workbookSnapshot({
      title: "ORB review",
      sheets: [
        {
          name: "Weekly P&L", kind: "pnl", groupBy: "week", truncated: false,
          columns: [
            { key: "period", header: "Week", type: "text" },
            { key: "realized", header: "P&L", type: "rupees" },
          ],
          rows: [["2026-11-23", 1234.56], ["2026-11-30", null]],
          totals: ["Total", 1234.56],
        },
        {
          name: "Notes", kind: "notes", groupBy: null, truncated: false,
          columns: [{ key: "text", header: "Note", type: "text" }],
          rows: [["=SUM(A1:A2)"], ["+ literal note"]], totals: null,
        },
      ],
    });
    expect(snapshot.sheetOrder).toEqual(["report-tab-0", "report-tab-1"]);
    const pnl = snapshot.sheets?.["report-tab-0"];
    expect(pnl?.name).toBe("Weekly P&L");
    expect(pnl?.cellData?.[1][1]).toMatchObject({ v: 1234.56, t: 2, s: { n: { pattern: expect.stringContaining("₹") } } });
    expect(pnl?.cellData?.[2][1]).toBeUndefined();
    expect(pnl?.cellData?.[3][1]).toMatchObject({ v: 1234.56, s: { bl: 1 } });
    expect(pnl?.freeze?.ySplit).toBe(1);
    expect(snapshot.sheets?.["report-tab-1"]?.cellData?.[1][0]).toMatchObject({ v: "=SUM(A1:A2)", t: 1 });
    expect(snapshot.sheets?.["report-tab-1"]?.cellData?.[1][0].f).toBeUndefined();
  });
});
