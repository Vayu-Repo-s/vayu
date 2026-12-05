import { describe, expect, it } from "vitest";
import { isSidebarShortcut } from "@/components/SidebarToggle";

const key = (over: Partial<Parameters<typeof isSidebarShortcut>[0]>) => ({
  key: "b",
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...over,
});

describe("sidebar shortcut", () => {
  it("accepts ⌘B and Ctrl+B, including caps lock", () => {
    expect(isSidebarShortcut(key({ metaKey: true }))).toBe(true);
    expect(isSidebarShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isSidebarShortcut(key({ metaKey: true, key: "B" }))).toBe(true);
  });

  it("ignores plain B, Shift/Alt combos and IME composition", () => {
    expect(isSidebarShortcut(key({}))).toBe(false);
    expect(isSidebarShortcut(key({ metaKey: true, shiftKey: true }))).toBe(
      false,
    );
    expect(isSidebarShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isSidebarShortcut(key({ metaKey: true, isComposing: true }))).toBe(
      false,
    );
    expect(isSidebarShortcut(key({ metaKey: true, key: "k" }))).toBe(false);
  });
});
