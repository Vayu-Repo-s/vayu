import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DailyPnlChart, CumulativeChart } from "./OverviewPanel";
import { signedMoney } from "./JournalUI";

// Contract cases that can be tested without a signed-in browser or live Convex data.
type Day = Parameters<typeof DailyPnlChart>[0]["days"][number];
function day(
  date: string,
  status: Day["realized"]["status"],
  realizedPaise: number | null,
): Day {
  return {
    date,
    weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
    executionCount: status === "none" ? 0 : 1,
    symbols: [],
    realized: {
      status,
      realizedPaise,
      closedQuantity: status === "none" ? 0 : 1,
      unknownQuantity: status === "unknown" || status === "partial" ? 1 : 0,
      winningCloses: 0,
      losingCloses: 0,
      beforeCharges: true,
    },
    realizedLabel:
      status === "unknown"
        ? "Unknown P&L"
        : status === "none"
          ? "No positions closed"
          : `${signedMoney(realizedPaise ?? 0)} before charges`,
    stayedOut: false,
    noteCount: 0,
    issueCount: 0,
    hasActivity: status !== "none",
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-26T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());
describe("honest journal charts", () => {
  it("keeps unknown/no-close days distinct from a complete numeric zero", () => {
    const markup = renderToStaticMarkup(
      <DailyPnlChart
        days={[
          day("2026-11-23", "unknown", null),
          day("2026-11-24", "none", null),
          day("2026-11-25", "complete", 0),
        ]}
        onOpenDay={() => {}}
      />,
    );
    const svg = markup.split("</svg>")[0];
    expect(svg.match(/<circle/g)).toHaveLength(1);
    expect(svg).toContain('class="chart-unknown">?');
    expect(svg).not.toContain('fill="#16b76f"');
    expect(markup).toContain("Unknown P&amp;L");
    expect(markup).toContain("No positions closed");
    expect(markup).toContain("₹0.00");
  });
  it("retains negative signs and partial qualifications", () => {
    const markup = renderToStaticMarkup(
      <DailyPnlChart
        days={[
          day("2026-11-23", "partial", 133750),
          day("2026-11-24", "complete", -60500),
        ]}
        onOpenDay={() => {}}
      />,
    );
    expect(markup).toContain("+₹1,337.50");
    expect(markup).toContain("−₹605.00");
    expect(markup).toContain("Partial · 1 units unknown");
    expect(markup).toContain('fill-opacity="0.55"');
  });
  it("withholds a continuous cumulative curve across unknown or partial closes", () => {
    for (const status of ["unknown", "partial"] as const) {
      const markup = renderToStaticMarkup(
        <CumulativeChart
          days={[
            day("2026-11-23", "complete", 20500),
            day("2026-11-24", status, status === "unknown" ? null : -60500),
          ]}
        />,
      );
      expect(markup).toContain("Cumulative total is incomplete");
      expect(markup).not.toContain("<svg");
      expect(markup).not.toContain("₹0.00");
    }
  });
  it("carries a no-close day's known cumulative total and excludes future dates", () => {
    const markup = renderToStaticMarkup(
      <CumulativeChart
        days={[
          day("2026-11-23", "complete", 20500),
          day("2026-11-24", "none", null),
          day("2026-11-27", "none", null),
        ]}
      />,
    );
    expect(markup).toContain("+₹205.00");
    expect(markup).toContain("No closes; total unchanged");
    expect(markup).not.toContain("2026-11-27");
  });
  it("formats paise exactly once with Indian grouping", () => {
    expect(signedMoney(12345678)).toBe("+₹1,23,456.78");
    expect(signedMoney(-12345678)).toBe("−₹1,23,456.78");
    expect(signedMoney(0)).toBe("₹0.00");
  });
});
