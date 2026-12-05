import { describe, expect, it, vi } from "vitest";
import { whenVisible, type VisibilityDoc } from "@/components/harness/whenVisible";

function stubDoc(hidden: boolean) {
  const listeners = new Set<() => void>();
  const doc = {
    hidden,
    addEventListener: (_: "visibilitychange", l: () => void) => listeners.add(l),
    removeEventListener: (_: "visibilitychange", l: () => void) =>
      listeners.delete(l),
  } satisfies VisibilityDoc;
  const fire = (nowHidden: boolean) => {
    doc.hidden = nowHidden;
    for (const l of [...listeners]) l();
  };
  return { doc, listeners, fire };
}

describe("whenVisible (markRead waits for a visible tab)", () => {
  it("runs at once when the tab is visible", () => {
    const { doc, listeners } = stubDoc(false);
    const fn = vi.fn();
    whenVisible(doc, fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it("waits while hidden, then runs once when the tab comes back", () => {
    const { doc, listeners, fire } = stubDoc(true);
    const fn = vi.fn();
    whenVisible(doc, fn);
    expect(fn).not.toHaveBeenCalled();
    fire(true); // still hidden: a change that isn't a return
    expect(fn).not.toHaveBeenCalled();
    fire(false);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
    fire(true);
    fire(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("cleanup cancels a call still waiting", () => {
    const { doc, listeners, fire } = stubDoc(true);
    const fn = vi.fn();
    const cancel = whenVisible(doc, fn);
    cancel();
    expect(listeners.size).toBe(0);
    fire(false);
    expect(fn).not.toHaveBeenCalled();
  });
});
