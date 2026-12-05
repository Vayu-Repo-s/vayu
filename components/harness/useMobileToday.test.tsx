// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMobileToday } from "./useMobileToday";

let host: HTMLDivElement;
let root: Root;
let phone: boolean;
const openToday = vi.fn<(options?: { shouldSelect(): boolean }) => Promise<void>>(async () => {});
function Probe({ query = "", ready = true }) {
  useMobileToday({ query, ready, openToday });
  return createElement("textarea", { "aria-label": "Draft" });
}
async function render(query = "", ready = true) {
  await act(async () => root.render(createElement(StrictMode, null, createElement(Probe, { query, ready }))));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  phone = true;
  vi.stubGlobal("matchMedia", () => ({ matches: phone }));
  openToday.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
describe("phone Today entry", () => {
  it("opens Today only once after loading, without focusing or changing the draft", async () => {
    await render("journal=mine", false);
    expect(openToday).not.toHaveBeenCalled();
    await render("journal=mine");
    await render("journal=mine");
    expect(openToday).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(document.body);
  });
  it.each(["session=past", "session=", "week=2026-11-23", "workbook=book", "view=automations", "date=2026-11-30"])("preserves explicit link %s", async (query) => {
    await render(query);
    expect(openToday).not.toHaveBeenCalled();
  });
  it("does not turn a desktop visit into Today when resized", async () => {
    phone = false;
    await render("", false);
    phone = true;
    await render();
    expect(openToday).not.toHaveBeenCalled();
  });
  it("preserves interaction while session data loads", async () => {
    await render("", false);
    host.querySelector("textarea")!.focus();
    document.dispatchEvent(new Event("keydown", { bubbles: true }));
    await render();
    expect(openToday).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(host.querySelector("textarea"));
  });
  it("cancels slow automatic navigation when the trader interacts", async () => {
    await render();
    const guard = openToday.mock.calls[0][0]!;
    expect(guard.shouldSelect()).toBe(true);
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(guard.shouldSelect()).toBe(false);
  });
  it("cancels slow automatic navigation for a later URL", async () => {
    await render();
    const guard = openToday.mock.calls[0][0]!;
    await render("session=review");
    expect(guard.shouldSelect()).toBe(false);
  });
  it("cancels slow automatic navigation on unmount", async () => {
    await render();
    const guard = openToday.mock.calls[0][0]!;
    await act(async () => root.render(null));
    expect(guard.shouldSelect()).toBe(false);
  });
  it("does not navigate over an open dialog", async () => {
    const dialog = document.createElement("dialog");
    dialog.open = true;
    document.body.append(dialog);
    await render();
    expect(openToday).not.toHaveBeenCalled();
    dialog.remove();
  });
});
