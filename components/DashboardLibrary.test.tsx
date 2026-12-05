import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ThemeProvider } from "@openuidev/dashboard-library";
import { Renderer } from "@openuidev/react-lang";
import { ensureIndianInrLocale, vayuDashboardLibrary } from "@/lib/vayuDashboardLibrary";

describe("vayuDashboardLibrary en-IN INR formatting", () => {
  it("applies Indian digit grouping for INR without affecting USD", () => {
    ensureIndianInrLocale();

    const inr = new Intl.NumberFormat("en-US", {
      signDisplay: "negative",
      style: "currency",
      currency: "INR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    expect(inr.format(123456.78)).toBe("₹1,23,456.78");
    expect(inr.format(-123456.78)).toBe("-₹1,23,456.78");

    const inrCompact = new Intl.NumberFormat("en-US", {
      signDisplay: "negative",
      style: "currency",
      currency: "INR",
      notation: "compact",
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
    expect(inrCompact.format(123456.78)).toBe("₹1.2L");
    expect(inrCompact.format(12345678)).toBe("₹1.2Cr");

    const usd = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    expect(usd.format(123456.78)).toBe("$123,456.78");
  });

  it("renders ₹1,23,456.78 across Kpi, Stat, KeyValues, Table, Bars, and TimeSeries", () => {
    const program = [
      'root = Dashboard([sec])',
      'sec = Section("Weekly Trading Review", [kpis, row1, row2])',
      'kpis = Kpis([kpiPrecise, kpiCompact])',
      'kpiPrecise = Kpi("Weekly realized P&L", 123456.78, "currency-precise", 100000)',
      'kpiCompact = Kpi("Compact realized P&L", 123456.78, "currency-compact")',
      'row1 = Row([cardStat, cardKv])',
      'cardStat = Card("Stat", [Stat(-123456.78, {type: "currency", currency: "USD", decimals: 2}, null, "up", "Before charges")], "half")',
      'cardKv = Card("KeyValues", [KeyValues([KeyValue("Net realized", 123456.78, "currency-precise")])], "half")',
      'row2 = Row([cardTable, cardBars, cardTs])',
      'cardTable = Card("Table", [Table([Column("Symbol", ["RELIANCE"], "primary"), Column("Realized P&L", [123456.78], "number", "currency-precise")], 10, false)], "third")',
      'cardBars = Card("Bars", [Bars(["Mon", "Tue"], [Series("Realized P&L", [123456.78, -123456.78])], {type: "currency", currency: "USD", decimals: 2})], "third")',
      'cardTs = Card("TimeSeries", [TimeSeries(["2026-11-23", "2026-11-24"], [Series("Cumulative P&L", [123456.78, 246913.56])], "line", "currency-precise")], "third")',
    ].join("\n");

    let parseErrors: unknown[] = [];
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { mode: "light" },
        createElement(Renderer, {
          response: program,
          library: vayuDashboardLibrary,
          onParseResult: (result) => {
            if (result?.meta?.errors) {
              parseErrors = result.meta.errors;
            }
          },
        })
      )
    );

    expect(parseErrors).toEqual([]);
    expect(html).toContain("₹1,23,456.78");
    expect(html).toContain("-₹1,23,456.78");
    expect(html).toContain("₹1.2L");
    expect(html).toContain("₹2,46,913.56");
    expect(html).not.toContain("$");
    expect(html).not.toContain("₹123,456.78");
  });
});
