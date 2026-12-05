// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ThemeModeProvider,
  __resetThemeStoreForTests,
} from "@/components/ThemeMode";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { newOnboardingDraft, OnboardingFlow } from "./OnboardingFlow";
import { VayuAuthScreen } from "./VayuAuthScreen";

describe("ThemeToggleButton on auth and onboarding screens", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.localStorage.clear();
    document.documentElement.classList.add("dark");
    __resetThemeStoreForTests();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    window.localStorage.clear();
    document.documentElement.classList.remove("dark");
    __resetThemeStoreForTests();
    vi.unstubAllGlobals();
  });

  it("toggles between light and dark mode on VayuAuthScreen", async () => {
    await act(async () => {
      root.render(
        <ThemeModeProvider>
          <VayuAuthScreen>
            <div>Auth form slot</div>
          </VayuAuthScreen>
        </ThemeModeProvider>,
      );
    });

    const toggle = host.querySelector(
      'button[aria-label="Switch to light mode"]',
    ) as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await act(async () => {
      toggle!.click();
    });

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(toggle!.getAttribute("aria-label")).toBe("Switch to dark mode");

    await act(async () => {
      toggle!.click();
    });

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(toggle!.getAttribute("aria-label")).toBe("Switch to light mode");
  });

  it("toggles between light and dark mode in the OnboardingFlow header", async () => {
    await act(async () => {
      root.render(
        <ThemeModeProvider>
          <OnboardingFlow
            draft={{ ...newOnboardingDraft(), step: 2 }}
            onChange={vi.fn()}
            onSkipSetup={vi.fn()}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
          />
        </ThemeModeProvider>,
      );
    });

    const toggle = host.querySelector(
      'header button[aria-label="Switch to light mode"]',
    ) as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();

    await act(async () => {
      toggle!.click();
    });

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(toggle!.getAttribute("aria-label")).toBe("Switch to dark mode");
  });
});
