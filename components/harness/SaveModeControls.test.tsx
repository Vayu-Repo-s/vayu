// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposerState } from "@/components/harness/useComposer";
import type { SaveModeState } from "@/components/harness/useSaveMode";
import type { Session } from "@/components/harness/useSessions";
import { newOnboardingDraft } from "@/components/OnboardingReviewCard";

const mockUseSaveMode = vi.fn<() => SaveModeState>();
const mockUseComposer = vi.fn<() => ComposerState>();

vi.mock("@/components/harness/useSaveMode", () => ({
  SAVE_MODE_LABELS: {
    ask: "Ask before saving",
    auto: "Save automatically",
  },
  useSaveMode: () => mockUseSaveMode(),
}));

vi.mock("@/components/harness/useComposer", () => ({
  useComposer: () => mockUseComposer(),
}));

import { SessionComposer } from "@/components/harness/SessionComposer";
import { PreferencesDialog } from "@/components/PreferencesDialog";

function makeComposerState(): ComposerState {
  return {
    text: "",
    textareaRef: { current: null },
    onChange: vi.fn(),
    onSelect: vi.fn(),
    onKeyDown: vi.fn(),
    menu: null,
    menuId: "composer-menu",
    optionId: (idx: number) => `composer-option-${idx}`,
    choose: vi.fn(),
    highlight: vi.fn(),
    dismissMenu: vi.fn(),
    mentions: [],
    removeMention: vi.fn(),
    attachments: {
      items: [],
      add: vi.fn(),
      remove: vi.fn(),
      retry: vi.fn(),
      notice: null,
      clearNotice: vi.fn(),
      uploading: false,
      ready: [],
      hasFailed: false,
      clear: vi.fn(),
      remaining: 4,
    },
    submit: vi.fn(async () => {}),
    canSubmit: false,
    busy: false,
    importing: null,
    fileInputRef: { current: null },
    onFileChange: vi.fn(),
    error: null,
    clearError: vi.fn(),
  };
}

function makeSaveModeState(
  overrides: Partial<SaveModeState> = {},
): SaveModeState {
  return {
    saveMode: "ask",
    setSaveMode: vi.fn(async () => true),
    busy: false,
    error: null,
    clearError: vi.fn(),
    ...overrides,
  };
}

const dummySession: Session = {
  threadId: "thread_1",
  kind: "general",
  title: "Today",
  date: null,
  createdBy: "trader",
  createdAt: 1_764_500_000_000,
  lastActivityAt: 1_764_500_000_000,
  unread: false,
  archived: false,
  replyRunning: false,
};

let host: HTMLDivElement;
let root: Root;

async function renderComposer(state: SaveModeState) {
  mockUseComposer.mockReturnValue(makeComposerState());
  mockUseSaveMode.mockReturnValue(state);
  await act(async () => {
    root.render(
      createElement(SessionComposer, {
        session: dummySession,
        selectSession: vi.fn(),
        send: vi.fn(async () => true),
        onSent: vi.fn(),
        disabled: false,
      }),
    );
  });
}

async function renderPreferences(
  state: SaveModeState,
  onEdit = vi.fn(),
) {
  mockUseSaveMode.mockReturnValue(state);
  await act(async () => {
    root.render(
      createElement(PreferencesDialog, {
        open: true,
        onOpenChange: vi.fn(),
        plan: newOnboardingDraft(),
        onEdit,
      }),
    );
  });
}

describe("Ask before saving controls", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("SessionComposer shows loading skeleton, switches modes via menu with hints, respects busy, and displays errors", async () => {
    await renderComposer(makeSaveModeState({ saveMode: undefined }));
    expect(
      host.querySelector('[role="status"][aria-label="Loading save mode"]'),
    ).not.toBeNull();

    const setSaveMode = vi.fn(async () => true);
    await renderComposer(makeSaveModeState({ saveMode: "ask", setSaveMode }));

    const trigger = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Ask before saving"),
    )!;
    expect(trigger).toBeTruthy();

    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    const menuItems = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    );
    expect(menuItems).toHaveLength(2);
    expect(document.body.textContent).toContain(
      "Vayu shows what it will save and waits for your OK",
    );
    expect(document.body.textContent).toContain(
      "Vayu saves trades and notes as you tell it",
    );

    await act(async () => {
      menuItems[1]!.click();
    });
    expect(setSaveMode).toHaveBeenCalledWith("auto");

    const clearError = vi.fn();
    await renderComposer(
      makeSaveModeState({
        saveMode: "auto",
        busy: true,
        error: "Couldn't update save setting.",
        clearError,
      }),
    );
    const autoTrigger = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save automatically"),
    )!;
    expect(autoTrigger.getAttribute("aria-disabled")).toBe("true");
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain("Couldn't update save setting.");
    await act(async () => {
      alert.querySelector<HTMLButtonElement>("button")!.click();
    });
    expect(clearError).toHaveBeenCalledTimes(1);
  });

  it("PreferencesDialog renders immediate save-mode setting with scope note independent of Edit preferences", async () => {
    const onEdit = vi.fn();
    const setSaveMode = vi.fn(async () => true);

    await renderPreferences(makeSaveModeState({ saveMode: undefined }), onEdit);
    expect(
      document.body.querySelector(
        '[role="status"][aria-label="Loading chat saving setting"]',
      ),
    ).not.toBeNull();

    await renderPreferences(
      makeSaveModeState({ saveMode: "ask", setSaveMode }),
      onEdit,
    );
    expect(document.body.textContent).toContain(
      "Applies to everything Vayu saves from chat, in every journal. Your own entries and imports never ask.",
    );

    const radios = Array.from(
      document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(radios).toHaveLength(2);
    expect(radios[0]!.checked).toBe(true);
    expect(radios[1]!.checked).toBe(false);

    await act(async () => {
      radios[1]!.click();
    });
    expect(setSaveMode).toHaveBeenCalledWith("auto");
    expect(onEdit).not.toHaveBeenCalled();

    const setWhileBusy = vi.fn(async () => true);
    const clearError = vi.fn();
    await renderPreferences(
      makeSaveModeState({
        saveMode: "ask",
        setSaveMode: setWhileBusy,
        busy: true,
        error: "Update failed.",
        clearError,
      }),
      onEdit,
    );
    const busyRadios = Array.from(
      document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(busyRadios[1]!.getAttribute("aria-disabled")).toBe("true");
    const dialogAlert = document.body.querySelector('[role="alert"]')!;
    expect(dialogAlert.textContent).toContain("Update failed.");
    await act(async () => {
      dialogAlert.querySelector<HTMLButtonElement>("button")!.click();
    });
    expect(clearError).toHaveBeenCalledTimes(1);
  });
});
