import { describe, expect, it } from "vitest";
import { dayAtIndex, isDayChart } from "@/lib/charts/dayPick";

const week = ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"];

describe("clickable chart days", () => {
  it("maps a column to its trading date", () => {
    expect(dayAtIndex(week, 1, "2026-12-01")).toBe("2026-11-24");
    expect(dayAtIndex(week, 0.6, "2026-12-01")).toBe("2026-11-24");
  });

  it("ignores days after today and clicks outside the columns", () => {
    expect(dayAtIndex(week, 3, "2026-11-25")).toBeNull();
    expect(dayAtIndex(week, 2, "2026-11-25")).toBe("2026-11-25");
    expect(dayAtIndex(week, -1, "2026-12-01")).toBeNull();
    expect(dayAtIndex(week, 4, "2026-12-01")).toBeNull();
    expect(dayAtIndex(week, Number.NaN, "2026-12-01")).toBeNull();
  });

  it("only treats all-date labels as a day chart", () => {
    expect(isDayChart(week)).toBe(true);
    expect(isDayChart([])).toBe(false);
    expect(isDayChart(["2026-11-23", "RELIANCE"])).toBe(false);
    expect(dayAtIndex(["Mon", "Tue"], 0, "2026-12-01")).toBeNull();
  });
});
