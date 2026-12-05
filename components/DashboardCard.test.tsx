// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@openuidev/dashboard-library";
import { Renderer } from "@openuidev/react-lang";
import { expect, it, vi } from "vitest";
import { vayuDashboardLibrary } from "@/lib/vayuDashboardLibrary";

it("expands the live card, returns focus on Escape, and runs its Query only once", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom does not implement the browser's dialog top layer.
  const proto = HTMLDialogElement.prototype;
  proto.showModal = function () {
    this.setAttribute("open", "");
  };
  proto.close = function () {
    this.removeAttribute("open");
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const interpret = vi.fn(async () => ({ count: 17 }));
  const response = [
    'root = Dashboard([Section("Activity", [Row([card])])])',
    'activity = Query("get_activity", {}, {count: null})',
    'card = Card("Trades opened", [Stat(activity.count, "number")], "half", "Position openings")',
  ].join("\n");
  try {
    await act(async () => root.render(createElement(ThemeProvider, { mode: "light" },
      createElement(Renderer, { library: vayuDashboardLibrary, response, toolProvider: { get_activity: interpret } }))));
    await vi.waitFor(() => expect(host.textContent).toContain("17"));
    expect(interpret).toHaveBeenCalledTimes(1);
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Expand Trades opened"]')!;
    const card = host.querySelector(".openui-dashboard-card")!;
    await act(async () => trigger.click());
    const dialog = host.querySelector<HTMLDialogElement>("dialog[open]")!;
    expect(dialog.querySelector(".openui-dashboard-card")).toBe(card);
    expect(dialog.textContent).toContain("17");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close Trades opened");
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector("dialog[open]")).toBeNull();
    expect(host.querySelector(".vayu-card-inline .openui-dashboard-card")).toBe(card);
    expect(document.activeElement).toBe(trigger);
    expect(interpret).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    Reflect.deleteProperty(proto, "close");
    Reflect.deleteProperty(proto, "showModal");
    vi.unstubAllGlobals();
  }
});

const fixtureDir = path.join(__dirname, "../convex/fixtures/openui");
const grid = readFileSync(path.join(fixtureDir, "layouts/08-default-card-grid.openui"), "utf8")
  .split("\n").filter(line => !line.startsWith("]]>openui:")).join("\n");

it.each(["untracked", "tracked"])("renders the default grid for a %s journal", (status) => {
  const host = document.createElement("div");
  const data = (name: string) => JSON.parse(readFileSync(path.join(fixtureDir, "data", `${status}--${name}--this_week.json`), "utf8"));
  // Resolve the fixture's three Query statements to recorded results for this render.
  const response = grid.replace(/^([\w]+) = Query\("(\w+)".*$/gm, (_, variable: string, tool: string) => {
    const result = data(tool);
    if (tool === "get_pnl") {
      result.realizedRupees = null;
      result.pnlLabel = "Unknown P&L";
      result.rangeNote = "Only available dates are shown.";
    }
    return `${variable} = ${JSON.stringify(result)}`;
  });
  host.innerHTML = renderToStaticMarkup(createElement(ThemeProvider, { mode: "light" },
    createElement(Renderer, { library: vayuDashboardLibrary, response })));
  expect(host.textContent).toContain("Only available dates are shown.");
  expect(host.querySelectorAll(".openui-dashboard-kpi-cell")).toHaveLength(3);
  expect(host.querySelector(".openui-dashboard-kpi-cell")?.textContent).toContain("Unknown P&L");
  expect(host.querySelectorAll(".openui-dashboard-row")).toHaveLength(2);
  expect(host.querySelectorAll(".openui-dashboard-row .openui-dashboard-card")).toHaveLength(4);
  const expand = host.querySelector('[aria-label="Expand Daily trade limit"]');
  if (status === "untracked") {
    expect(expand).toBeTruthy();
    const limitText = host.querySelector('.openui-dashboard-row [aria-label="Daily trade limit"]')?.textContent ?? "";
    expect(limitText).toContain("Not set");
    expect(limitText).toContain("Ask Vayu in chat to set a daily trade limit");
    expect(host.querySelector(".openui-dashboard-kpis")?.textContent).toContain("Not set");
    expect(host.querySelector(".openui-dashboard-kpis")?.textContent).toContain(data("get_trade_limit").shortResult);
  } else {
    expect(expand).toBeTruthy();
    expect(host.querySelector('[aria-label="Daily trade limit"] table')).toBeTruthy();
  }
});

it.each([
  { title: "Trade limit", content: "[]", subtitle: "Ask Vayu to set a daily trade limit.", controls: "[]", expand: false },
  { title: "Activity by symbol", content: "[]", subtitle: "", controls: "[]", expand: false },
  { title: "Activity by symbol", content: "[]", subtitle: "Choose a symbol", controls: '[ChipFilter($symbol, [{value: "all", label: "All"}])]', expand: true },
  { title: "Daily limit", content: '[KeyValues([KeyValue("Status", "Not set")])]', subtitle: "Ask Vayu to set a daily trade limit.", controls: "[]", expand: true },
])("handles $title with content $content and controls $controls", ({ title, content, subtitle, controls, expand }) => {
  const response = [
    'root = Dashboard([Section("", [Row([card])])])',
    '$symbol = "all"',
    `card = Card("${title}", ${content}, "half", "${subtitle}", ${controls})`,
  ].join("\n");
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(ThemeProvider, { mode: "light" },
    createElement(Renderer, { library: vayuDashboardLibrary, response })));
  const card = host.querySelector(".openui-dashboard-card")!;
  expect(card.querySelector("h3")?.textContent).toBe(title);
  expect(card.querySelector(".openui-dashboard-card-subtitle")?.textContent).toBe(subtitle || "Nothing to show for this period");
  expect(Boolean(host.querySelector(`[aria-label="Expand ${title}"]`))).toBe(expand);
  if (content !== "[]") expect(card.textContent).toContain("Not set");
  if (subtitle.includes("Ask Vayu")) expect(card.textContent?.split(subtitle)).toHaveLength(2);
});
