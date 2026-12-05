// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@openuidev/dashboard-library";
import { Renderer } from "@openuidev/react-lang";
import { describe, expect, it, vi } from "vitest";
import { vayuDashboardLibrary } from "@/lib/vayuDashboardLibrary";

const fixtureDir = path.join(__dirname, "../convex/fixtures/openui");

function loadLayout(filename: string): string {
  return readFileSync(path.join(fixtureDir, "layouts", filename), "utf8")
    .split("\n")
    .filter((line) => !line.startsWith("]]>openui:"))
    .join("\n");
}

function resolveFixtureQueries(layout: string, prefix: "tracked" | "untracked"): string {
  return layout.replace(/^([\w]+) = Query\("(\w+)".*$/gm, (_, variable: string, tool: string) => {
    const data = JSON.parse(
      readFileSync(path.join(fixtureDir, "data", `${prefix}--${tool}--this_week.json`), "utf8"),
    );
    return `${variable} = ${JSON.stringify(data)}`;
  });
}

function renderOpenUi(response: string): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { mode: "light" },
      createElement(Renderer, { library: vayuDashboardLibrary, response }),
    ),
  );
  return host;
}

describe("Recent trades dashboard feed", () => {
  it("matches the 6-column Recent trades shape across all tracked fixture statuses", () => {
    const response = resolveFixtureQueries(
      loadLayout("09-default-with-recent-trades.openui"),
      "tracked",
    );
    const host = renderOpenUi(response);

    const unknownPnlCard = host.querySelector('.openui-dashboard-row [aria-label="Trades with unknown P&L"]')!;
    const tradeLimitCard = host.querySelector('.openui-dashboard-row [aria-label="Daily trade limit"]')!;
    const recentCard = host.querySelector('.openui-dashboard-row [aria-label="Recent trades"]')!;

    // Non-matching tables keep stock Table rendering.
    expect(unknownPnlCard.querySelector("table.openui-dashboard-table")).toBeTruthy();
    expect(unknownPnlCard.querySelector(".vayu-trade-feed")).toBeNull();
    expect(tradeLimitCard.querySelector("table.openui-dashboard-table")).toBeTruthy();
    expect(tradeLimitCard.querySelector(".vayu-trade-feed")).toBeNull();

    // Recent trades renders the two-line feed instead of stock table.
    expect(recentCard.querySelector("table.openui-dashboard-table")).toBeNull();
    const rows = Array.from(recentCard.querySelectorAll(".vayu-trade-row"));
    expect(rows).toHaveLength(7);

    // 1. Unknown P&L (null amount -> amber text, never — or ₹0, capitalised side, IST date with ISO title/dateTime)
    expect(rows[0].textContent).toContain("CRUDEOIL26DECFUT");
    expect(rows[0].textContent).toContain("Long · MCX · Entered Wed 25 Nov · IST");
    expect(rows[0].textContent).toContain("Unknown P&L");
    expect(rows[0].textContent).not.toContain("Before charges");
    expect(rows[0].textContent).not.toContain("—");
    expect(rows[0].textContent).not.toContain("₹0");
    expect(rows[0].querySelector('[data-tone="warning"]')).toBeTruthy();
    const unknownTime = rows[0].querySelector("time")!;
    expect(unknownTime.getAttribute("dateTime")).toBe("2026-11-25");
    expect(unknownTime.getAttribute("title")).toBe("2026-11-25");

    // 2. Short Win (₹200 -> +₹200.00 gain + Before charges)
    expect(rows[1].textContent).toContain("TATASTEEL");
    expect(rows[1].textContent).toContain("Short · NSE · Entered Wed 25 Nov · IST");
    expect(rows[1].textContent).toContain("+₹200.00");
    expect(rows[1].textContent).toContain("Before charges");
    expect(rows[1].querySelector('.vayu-trade-amount[data-tone="good"]')).toBeTruthy();

    // 3. Derivatives Win (Indian grouping +₹1,537.50)
    expect(rows[2].textContent).toContain("NIFTY26DEC24500CE");
    expect(rows[2].textContent).toContain("Short · NFO · Entered Tue 24 Nov · IST");
    expect(rows[2].textContent).toContain("+₹1,537.50");
    expect(rows[2].querySelector('.vayu-trade-amount[data-tone="good"]')).toBeTruthy();

    // 4. Open (null amount -> "Open" neutral text, never — or ₹0)
    expect(rows[3].textContent).toContain("RELIANCE");
    expect(rows[3].textContent).toContain("Long · NSE · Entered Tue 24 Nov · IST");
    expect(rows[3].textContent).toContain("Open");
    expect(rows[3].textContent).not.toContain("Before charges");
    expect(rows[3].textContent).not.toContain("—");
    expect(rows[3].textContent).not.toContain("₹0");
    expect(rows[3].querySelector('.vayu-trade-status-text[data-tone="neutral"]')).toBeTruthy();

    // 5. Loss (−₹100.00 bad + Before charges)
    expect(rows[4].textContent).toContain("−₹100.00");
    expect(rows[4].textContent).toContain("Before charges");
    expect(rows[4].querySelector('.vayu-trade-amount[data-tone="bad"]')).toBeTruthy();

    // 6. Partly closed with realized amount -> amber warning ink, exact signed amount, no "~"
    expect(rows[5].textContent).toContain("INFY");
    expect(rows[5].textContent).toContain("Long · NSE · Entered Mon 23 Nov · IST");
    expect(rows[5].textContent).toContain("−₹505.00");
    expect(rows[5].textContent).toContain("Partly closed · before charges");
    expect(rows[5].textContent).not.toContain("~");
    expect(rows[5].querySelector('.vayu-trade-amount[data-tone="warning"]')).toBeTruthy();

    // No row anchor links in this round.
    expect(recentCard.querySelectorAll("a")).toHaveLength(0);
  });

  it("matches by column shape even when card title and column labels are renamed", () => {
    const program = [
      'root = Dashboard([Section("", [Row([card])])])',
      'tbl = Table([Column("Ticker", ["INFY", "TCS", "HDFCBANK", "SBIN"], "primary"), Column("Direction", ["long", "short", "long", "short"], "chip"), Column("Venue", ["NSE", "NSE", "NSE", "NSE"], "text"), Column("Day", ["2026-11-25", "2026-11-25", "2026-11-24", "2026-11-23"], "date"), Column("Realized", [420, 0, null, 123456.78], "number", {type: "currency", currency: "INR", decimals: 2}), Column("Outcome", ["Partly closed", "Breakeven", "Partly closed", "Win"], "badge", null, {"Partly closed": "neutral", "Breakeven": "neutral", "Win": "good"})], 10, false)',
      'card = Card("Renamed execution stream", [tbl], "full")',
    ].join("\n");

    const host = renderOpenUi(program);
    const card = host.querySelector('[aria-label="Renamed execution stream"]')!;
    const rows = Array.from(card.querySelectorAll(".vayu-trade-row"));
    expect(rows).toHaveLength(4);

    // Positive Partly closed: "+₹420.00" without "~", amber warning ink, "Partly closed · before charges"
    expect(rows[0].textContent).toContain("INFY");
    expect(rows[0].textContent).toContain("+₹420.00");
    expect(rows[0].textContent).toContain("Partly closed · before charges");
    expect(rows[0].textContent).not.toContain("~");
    expect(rows[0].querySelector('.vayu-trade-amount[data-tone="warning"]')).toBeTruthy();

    // Exact zero Breakeven: "₹0.00" neutral ink + "Before charges"
    expect(rows[1].textContent).toContain("Short · NSE · Entered Wed 25 Nov · IST");
    expect(rows[1].textContent).toContain("₹0.00");
    expect(rows[1].textContent).toContain("Before charges");
    expect(rows[1].querySelector('.vayu-trade-amount[data-tone="neutral"]')).toBeTruthy();

    // Partly closed with null amount -> "Partly closed" amber text, no "~", no "—"
    expect(rows[2].textContent).toContain("Partly closed");
    expect(rows[2].textContent).not.toContain("Before charges");
    expect(rows[2].textContent).not.toContain("—");
    expect(rows[2].textContent).not.toContain("₹0");
    expect(rows[2].querySelector('.vayu-trade-status-text[data-tone="warning"]')).toBeTruthy();

    // Reversal / large win row -> Indian digit grouping +₹1,23,456.78
    expect(rows[3].textContent).toContain("+₹1,23,456.78");
    expect(rows[3].querySelector('.vayu-trade-amount[data-tone="good"]')).toBeTruthy();
  });

  it("renders both reversal position rows cleanly as distinct entries", () => {
    const program = [
      'root = Dashboard([Section("", [Row([card])])])',
      'tbl = Table([Column("Instrument", ["HDFCBANK", "HDFCBANK"], "primary"), Column("Side", ["long", "short"], "chip"), Column("Exchange", ["NSE", "NSE"], "text"), Column("Entered", ["2026-11-24", "2026-11-24"], "date"), Column("P&L", [-240.5, null], "number", {type: "currency", currency: "INR", decimals: 2}), Column("Result", ["Loss", "Open"], "badge", null, {"Loss": "bad", "Open": "neutral"})], 10, false)',
      'card = Card("Recent trades", [tbl], "full")',
    ].join("\n");

    const host = renderOpenUi(program);
    const rows = Array.from(host.querySelectorAll(".vayu-trade-row"));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Long · NSE · Entered Tue 24 Nov · IST");
    expect(rows[0].textContent).toContain("−₹240.50");
    expect(rows[1].textContent).toContain("Short · NSE · Entered Tue 24 Nov · IST");
    expect(rows[1].textContent).toContain("Open");
    expect(rows[1].textContent).not.toContain("₹0");
  });

  it("falls back to standard Table when totals, groupBy, search, or metric columns exist", () => {
    const fallbackWithTotals = [
      'root = Dashboard([Section("", [Row([card])])])',
      'tbl = Table([Column("Instrument", ["TATASTEEL", "RELIANCE"], "primary"), Column("Side", ["short", "long"], "chip"), Column("Exchange", ["NSE", "NSE"], "text"), Column("Entered", ["2026-11-25", "2026-11-24"], "date"), Column("P&L", [200, null], "number", {type: "currency", currency: "INR", decimals: 2}), Column("Result", ["Win", "Open"], "badge", null, {"Win": "good", "Open": "neutral"})], 10, true)',
      'card = Card("Recent trades", [tbl], "full")',
    ].join("\n");

    const fallbackWithBar = [
      'root = Dashboard([Section("", [Row([card])])])',
      'tbl = Table([Column("Instrument", ["TATASTEEL", "RELIANCE"], "primary"), Column("Side", ["short", "long"], "chip"), Column("Exchange", ["NSE", "NSE"], "text"), Column("Entered", ["2026-11-25", "2026-11-24"], "date"), Column("P&L", [200, null], "number", {type: "currency", currency: "INR", decimals: 2}), Column("Result", ["Win", "Open"], "badge", null, {"Win": "good", "Open": "neutral"}), Column("Qty", [100, 5], "bar")], 10, false)',
      'card = Card("Recent trades", [tbl], "full")',
    ].join("\n");

    for (const program of [fallbackWithTotals, fallbackWithBar]) {
      const host = renderOpenUi(program);
      expect(host.querySelector(".vayu-trade-feed")).toBeNull();
      const table = host.querySelector("table.openui-dashboard-table")!;
      expect(table).toBeTruthy();
      expect(table.querySelector(".openui-dashboard-cell-chip")?.textContent).toContain("short");
      expect(table.textContent).toContain("—");
      expect(table.textContent).toContain("Open");
    }
  });

  it("renders the untracked empty branch cleanly", () => {
    const response = resolveFixtureQueries(
      loadLayout("10-default-with-recent-trades-untracked.openui"),
      "untracked",
    );
    const host = renderOpenUi(response);
    const recentCard = host.querySelector('[aria-label="Recent trades"]')!;

    expect(recentCard).toBeTruthy();
    expect(recentCard.textContent).toContain("No trades in this period");
    expect(recentCard.querySelector(".vayu-trade-row")).toBeNull();
  });

  it("supports paging and preserves page navigation inside Expand", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const proto = HTMLDialogElement.prototype;
    proto.showModal = function () {
      this.setAttribute("open", "");
    };
    proto.close = function () {
      this.removeAttribute("open");
    };

    const symbols = Array.from({ length: 12 }, (_, idx) => `SYM${idx + 1}`);
    const sides = symbols.map((_, idx) => (idx % 2 === 0 ? "long" : "short"));
    const exchanges = symbols.map(() => "NSE");
    const dates = symbols.map(() => "2026-11-25");
    const pnls = symbols.map((_, idx) => (idx === 11 ? null : (idx + 1) * 100));
    const results = symbols.map((_, idx) => (idx === 11 ? "Open" : "Win"));

    const program = [
      'root = Dashboard([Section("", [Row([card])])])',
      `tbl = Table([Column("Instrument", ${JSON.stringify(symbols)}, "primary"), Column("Side", ${JSON.stringify(sides)}, "chip"), Column("Exchange", ${JSON.stringify(exchanges)}, "text"), Column("Entered", ${JSON.stringify(dates)}, "date"), Column("P&L", ${JSON.stringify(pnls)}, "number", {type: "currency", currency: "INR", decimals: 2}), Column("Result", ${JSON.stringify(results)}, "badge", null, {"Win": "good", "Open": "neutral"})], 10, false)`,
      'card = Card("Recent trades", [tbl], "full")',
    ].join("\n");

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          createElement(
            ThemeProvider,
            { mode: "light" },
            createElement(Renderer, { library: vayuDashboardLibrary, response: program }),
          ),
        );
      });

      expect(host.querySelectorAll(".vayu-trade-row")).toHaveLength(10);
      expect(host.textContent).toContain("SYM1");
      expect(host.textContent).not.toContain("SYM12");

      const expand = host.querySelector<HTMLButtonElement>('[aria-label="Expand Recent trades"]')!;
      await act(async () => expand.click());

      const dialog = host.querySelector<HTMLDialogElement>("dialog[open]")!;
      expect(dialog.querySelectorAll(".vayu-trade-row")).toHaveLength(10);

      const nextBtn = dialog.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!;
      await act(async () => nextBtn.click());

      expect(dialog.querySelectorAll(".vayu-trade-row")).toHaveLength(2);
      expect(dialog.textContent).toContain("SYM11");
      expect(dialog.textContent).toContain("SYM12");
      expect(dialog.textContent).toContain("Open");
    } finally {
      await act(async () => root.unmount());
      host.remove();
      Reflect.deleteProperty(proto, "close");
      Reflect.deleteProperty(proto, "showModal");
      vi.unstubAllGlobals();
    }
  });
});
