import { describe, expect, it } from "vitest";
import { chartIdOf, pinLimitOf } from "@/components/harness/useChart";

describe("chartIdOf", () => {
  it("reads the chart a finished show_chart call started", () => {
    expect(chartIdOf({ state: "output-available", output: { chartId: "c1", status: "building" } })).toBe("c1");
  });
  it("ignores running calls, errors and outputs without a chart", () => {
    expect(chartIdOf({ state: "input-available", output: { chartId: "c1" } })).toBeNull();
    expect(chartIdOf({ state: "output-available", output: { error: "busy" } })).toBeNull();
    expect(chartIdOf({ state: "output-available", output: "c1" })).toBeNull();
  });
});

describe("pinLimitOf", () => {
  it("lists the pinned charts from a pin_limit result", () => {
    const result = {
      status: "pin_limit",
      chartId: "new",
      message: "Unpin one first.",
      pinnedCount: 4,
      pinned: [{ chartId: "a", title: "Win rate" }, { chartId: "b", title: "" }, { title: "no id" }],
    };
    expect(pinLimitOf(result)).toEqual([
      { chartId: "a", title: "Win rate" },
      { chartId: "b", title: "Untitled chart" },
    ]);
  });
  it("is null for a successful pin or anything else", () => {
    expect(pinLimitOf({ status: "ok", chartId: "a", pinned: true, pinnedCount: 1, dashboardId: "d" })).toBeNull();
    expect(pinLimitOf(undefined)).toBeNull();
    expect(pinLimitOf("pin_limit")).toBeNull();
  });
});
