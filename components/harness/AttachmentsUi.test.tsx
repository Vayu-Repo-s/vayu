// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import type {
  AttachmentImport,
  AttachmentsState,
  AttachmentView,
} from "@/components/harness/useAttachments";
import type { ComposerState } from "@/components/harness/useComposer";
import type { SaveModeState } from "@/components/harness/useSaveMode";
import type { Session } from "@/components/harness/useSessions";

const mockUseComposer = vi.fn<() => ComposerState>();
const mockUseSaveMode = vi.fn<() => SaveModeState>();
const mockUseAttachmentImport = vi.fn<
  (attachment: Pick<AttachmentView, "importStatus" | "importId">) =>
    AttachmentImport | null | undefined
>();

vi.mock("@/components/harness/useComposer", () => ({
  useComposer: () => mockUseComposer(),
}));

vi.mock("@/components/harness/useSaveMode", () => ({
  SAVE_MODE_LABELS: {
    ask: "Ask before saving",
    auto: "Save automatically",
  },
  SaveModeErrorBanner: ({
    error,
    onDismiss,
  }: {
    error: string;
    onDismiss: () => void;
  }) =>
    createElement(
      "div",
      { role: "alert" },
      error,
      createElement("button", { type: "button", onClick: onDismiss }, "Dismiss"),
    ),
  SaveModeMenu: () =>
    createElement("button", { type: "button" }, "Ask before saving"),
  useSaveMode: () => mockUseSaveMode(),
}));

vi.mock("@/components/harness/useAttachments", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/harness/useAttachments")
  >("@/components/harness/useAttachments");
  return {
    ...actual,
    useAttachmentImport: (
      attachment: Pick<AttachmentView, "importStatus" | "importId">,
    ) => mockUseAttachmentImport(attachment),
  };
});

import {
  SessionComposer,
  transferHasFiles,
  uploadingAnnouncement,
} from "@/components/harness/SessionComposer";
import {
  csvImportState,
  isAutoAttachmentText,
  MessageAttachments,
} from "@/components/harness/MessageAttachments";

function makeAttachmentsState(
  overrides: Partial<AttachmentsState> = {},
): AttachmentsState {
  return {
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
    ...overrides,
  };
}

function makeComposerState(
  attachments: AttachmentsState = makeAttachmentsState(),
): ComposerState {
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
    attachments,
    submit: vi.fn(async () => {}),
    canSubmit: attachments.ready.length > 0 && !attachments.uploading && !attachments.hasFailed,
    busy: false,
    importing: null,
    fileInputRef: { current: null },
    onFileChange: vi.fn(),
    error: null,
    clearError: vi.fn(),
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

function makeView(overrides: Partial<AttachmentView> = {}): AttachmentView {
  return {
    id: "att_1" as Id<"chatAttachments">,
    messageId: "msg_1",
    kind: "image",
    name: "chart.png",
    mimeType: "image/png",
    size: 340 * 1024,
    url: "https://storage.example/chart.png",
    importStatus: null,
    importId: null,
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mockUseSaveMode.mockReturnValue({
    saveMode: "ask",
    setSaveMode: vi.fn(async () => true),
    busy: false,
    error: null,
    clearError: vi.fn(),
  });
  mockUseAttachmentImport.mockReturnValue(undefined);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function renderComposer(attachments?: AttachmentsState) {
  mockUseComposer.mockReturnValue(makeComposerState(attachments));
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

describe("attachment UI helpers", () => {
  it("detects file transfers and ignores text-only transfers", () => {
    expect(transferHasFiles(null)).toBe(false);
    expect(
      transferHasFiles({
        types: ["text/plain"],
        items: [{ kind: "string" }] as unknown as DataTransferItemList,
        files: [] as unknown as FileList,
      }),
    ).toBe(false);
    expect(
      transferHasFiles({
        types: ["Files"],
        items: [] as unknown as DataTransferItemList,
        files: [] as unknown as FileList,
      }),
    ).toBe(true);
  });

  it("formats live-region upload announcements concisely", () => {
    expect(uploadingAnnouncement([])).toBe("");
    expect(
      uploadingAnnouncement([{ name: "chart.png", status: "ready" }]),
    ).toBe("");
    expect(
      uploadingAnnouncement([{ name: "chart.png", status: "uploading" }]),
    ).toBe("Uploading chart.png…");
    expect(
      uploadingAnnouncement([
        { name: "chart.png", status: "uploading" },
        { name: "tradebook.csv", status: "uploading" },
      ]),
    ).toBe("Uploading 2 files…");
  });

  it("matches backend auto-generated empty-prompt text without hiding typed notes", () => {
    const attachments = [
      makeView({ name: "shot.png" }),
      makeView({ id: "att_2" as Id<"chatAttachments">, name: "fills.csv" }),
    ];
    expect(isAutoAttachmentText("Attached shot.png, fills.csv", attachments)).toBe(
      true,
    );
    expect(isAutoAttachmentText("Attached shot.png", attachments)).toBe(false);
    expect(isAutoAttachmentText("See my setup", attachments)).toBe(false);
    expect(isAutoAttachmentText("Attached shot.png", [])).toBe(false);
  });

  it("maps CSV import states to semantic tones", () => {
    expect(csvImportState({ importStatus: "pending" }, undefined)).toEqual({
      label: "Waiting to import",
      tone: "pending",
    });
    expect(csvImportState({ importStatus: "importing" }, undefined)).toEqual({
      label: "Importing…",
      tone: "running",
    });
    const base = {
      status: "completed",
      error: null,
      counts: { inserted: 4, unchanged: 0 },
    };
    expect(
      csvImportState({ importStatus: "done" }, base as AttachmentImport),
    ).toEqual({
      label: "Imported 4 fills",
      tone: "gain",
    });
    expect(
      csvImportState(
        { importStatus: "done" },
        { ...base, counts: { inserted: 0, unchanged: 2 } } as AttachmentImport,
      ),
    ).toEqual({
      label: "Already imported",
      tone: "muted",
    });
    expect(
      csvImportState(
        { importStatus: "done" },
        {
          ...base,
          status: "failed",
          error: "Not a Zerodha tradebook",
        } as AttachmentImport,
      ),
    ).toEqual({
      label: "Not a Zerodha tradebook",
      tone: "loss",
    });
  });
});

describe("SessionComposer attachments UI", () => {
  it("opens the paperclip Files/Folder menu, passes picked files/folders to attachments.add, resets inputs, and enforces the 4-file limit hint", async () => {
    const add = vi.fn();
    await renderComposer(makeAttachmentsState({ add, remaining: 4 }));

    const attachBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Attach files"]',
    )!;
    expect(attachBtn).not.toBeNull();
    expect(attachBtn.disabled).toBe(false);
    expect(
      host
        .querySelector<HTMLTextAreaElement>("textarea[data-session-composer]")
        ?.getAttribute("placeholder"),
    ).toBe("Ask Vayu — / commands, @ mention");

    const sendBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Send message"]',
    )!;
    expect(sendBtn.disabled).toBe(true);
    expect(sendBtn.className).toContain("bg-primary");
    expect(sendBtn.className).toContain("text-primary-foreground");
    expect(sendBtn.className).toContain("hover:bg-primary-hover");
    expect(sendBtn.className).toContain("max-md:size-11");
    expect(sendBtn.className).not.toContain("bg-foreground");

    const attachInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="Choose files to attach"]',
    )!;
    const folderInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="Choose a folder to attach"]',
    )!;
    expect(attachInput).not.toBeNull();
    expect(folderInput).not.toBeNull();
    expect(folderInput.hasAttribute("webkitdirectory")).toBe(true);

    const filesClickSpy = vi.spyOn(attachInput, "click");
    const folderClickSpy = vi.spyOn(folderInput, "click");

    await act(async () => {
      attachBtn.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    const menuItems = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    expect(menuItems.map((el) => el.textContent?.trim())).toEqual([
      "Files…",
      "Folder…",
    ]);
    expect(document.body.textContent).not.toContain(
      "Images, PDFs and CSVs · Up to 4 files, 5 MB each",
    );

    await act(async () => {
      menuItems[0]!.click();
    });
    expect(filesClickSpy).toHaveBeenCalledTimes(1);

    const file = new File(["png"], "shot.png", { type: "image/png" });
    Object.defineProperty(attachInput, "files", {
      value: [file],
      configurable: true,
    });
    let clearedFileVal = "dirty";
    Object.defineProperty(attachInput, "value", {
      get: () => clearedFileVal,
      set: (v: string) => {
        clearedFileVal = v;
      },
      configurable: true,
    });
    await act(async () => {
      attachInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(add).toHaveBeenCalledWith([file]);
    expect(clearedFileVal).toBe("");

    await act(async () => {
      attachBtn.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    const folderMenuItem = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    )[1]!;
    await act(async () => {
      folderMenuItem.click();
    });
    expect(folderClickSpy).toHaveBeenCalledTimes(1);

    const dirImg = new File(["img"], "chart.png", { type: "image/png" });
    const dirNote = new File(["txt"], "readme.txt", { type: "text/plain" });
    Object.defineProperty(folderInput, "files", {
      value: [dirImg, dirNote],
      configurable: true,
    });
    let clearedFolderVal = "folder";
    Object.defineProperty(folderInput, "value", {
      get: () => clearedFolderVal,
      set: (v: string) => {
        clearedFolderVal = v;
      },
      configurable: true,
    });
    await act(async () => {
      folderInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(add).toHaveBeenLastCalledWith([dirImg, dirNote]);
    expect(clearedFolderVal).toBe("");

    await renderComposer(makeAttachmentsState({ remaining: 0 }));
    const disabledBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Attach files"]',
    )!;
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.title).toBe("Up to 4 files");
    const describedById = disabledBtn.getAttribute("aria-describedby")!;
    expect(document.getElementById(describedById)?.textContent).toBe(
      "Up to 4 files",
    );
  });

  it("renders 64px square image tiles (no size/name card when ready) plus uploading/failed/PDF/CSV states", async () => {
    const retry = vi.fn();
    const remove = vi.fn();
    const clearNotice = vi.fn();
    await renderComposer(
      makeAttachmentsState({
        uploading: true,
        hasFailed: true,
        notice: "x.svg can't be attached. Use an image, PDF or CSV.",
        clearNotice,
        retry,
        remove,
        items: [
          {
            id: "1",
            name: "shot.png",
            size: 340 * 1024,
            kind: "image",
            mimeType: "image/png",
            status: "ready",
            error: null,
            previewUrl: "blob:shot",
          },
          {
            id: "2",
            name: "trades.csv",
            size: 12 * 1024,
            kind: "csv",
            mimeType: "text/csv",
            status: "uploading",
            error: null,
            previewUrl: null,
          },
          {
            id: "3",
            name: "notes.pdf",
            size: 1024 * 1024,
            kind: "pdf",
            mimeType: "application/pdf",
            status: "failed",
            error: "notes.pdf didn't upload. Try again.",
            previewUrl: null,
          },
        ],
      }),
    );

    const tile = host.querySelector<HTMLElement>('[data-attachment-chip="1"]')!;
    expect(tile.className).toContain("size-16");
    expect(tile.getAttribute("title")).toBe("shot.png");
    expect(tile.textContent).not.toContain("340 KB");
    const img = tile.querySelector<HTMLImageElement>('img[src="blob:shot"]');
    expect(img).not.toBeNull();
    expect(img?.getAttribute("alt")).toBe("shot.png");

    const liveRegion = host.querySelector('[role="status"][aria-live="polite"]');
    expect(liveRegion?.textContent).toBe("Uploading trades.csv…");

    const noticeAlert = host.querySelector('[role="alert"]');
    expect(noticeAlert?.textContent).toContain("x.svg can't be attached");
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Dismiss attachment notice"]',
        )!
        .click();
    });
    expect(clearNotice).toHaveBeenCalledTimes(1);

    expect(host.textContent).toContain("notes.pdf didn't upload. Try again.");
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Retry notes.pdf"]')!
        .click();
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Remove shot.png"]',
        )!
        .click();
    });
    expect(retry).toHaveBeenCalledWith("3");
    expect(remove).toHaveBeenCalledWith("1");

    const focusables = Array.from(
      host.querySelectorAll<HTMLElement>("textarea, button"),
    ).filter((el) => !el.hasAttribute("disabled"));
    expect(
      focusables.map(
        (el) =>
          el.getAttribute("aria-label") ||
          (el.id
            ? host.querySelector(`label[for="${el.id}"]`)?.textContent?.trim()
            : "") ||
          el.textContent?.trim(),
      ),
    ).toEqual([
      "Dismiss attachment notice",
      "Remove shot.png",
      "Remove trades.csv",
      "Retry notes.pdf",
      "Remove notes.pdf",
      "Message Vayu",
      "Attach files",
      "Ask before saving",
    ]);
    expect(host.innerHTML).toContain("motion-reduce:animate-none");
  });

  it("handles file drop (ignoring empty folder drops) and image paste without blocking text paste", async () => {
    const add = vi.fn();
    await renderComposer(makeAttachmentsState({ add }));

    const dropzone = host.querySelector<HTMLElement>("[data-composer-dropzone]")!;
    const enterEvent = new Event("dragenter", { bubbles: true, cancelable: true });
    Object.defineProperty(enterEvent, "dataTransfer", {
      value: { types: ["Files"], items: [], files: [] },
    });
    await act(async () => {
      dropzone.dispatchEvent(enterEvent);
    });
    expect(dropzone.getAttribute("data-dragging")).toBe("true");

    const dirDrop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dirDrop, "dataTransfer", {
      value: {
        types: ["Files"],
        items: [
          {
            kind: "file",
            webkitGetAsEntry: () => ({ isDirectory: true }),
            getAsFile: () => new File([""], "folder"),
          },
        ],
        files: [],
      },
    });
    await act(async () => {
      dropzone.dispatchEvent(dirDrop);
    });
    expect(dropzone.getAttribute("data-dragging")).toBeNull();
    expect(add).not.toHaveBeenCalled();

    const csvFile = new File(["a,b"], "fills.csv", { type: "text/csv" });
    const fileDrop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(fileDrop, "dataTransfer", {
      value: {
        types: ["Files"],
        items: [
          {
            kind: "file",
            webkitGetAsEntry: () => ({ isDirectory: false }),
            getAsFile: () => csvFile,
          },
        ],
        files: [csvFile],
      },
    });
    await act(async () => {
      dropzone.dispatchEvent(fileDrop);
    });
    expect(add).toHaveBeenCalledWith([csvFile]);

    const textarea = host.querySelector<HTMLTextAreaElement>(
      "textarea[data-session-composer]",
    )!;
    const textPaste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(textPaste, "clipboardData", {
      value: {
        types: ["text/plain"],
        items: [{ kind: "string", getAsFile: () => null }],
        files: [],
      },
    });
    await act(async () => {
      textarea.dispatchEvent(textPaste);
    });
    expect(textPaste.defaultPrevented).toBe(false);
    expect(add).toHaveBeenCalledTimes(1);

    const imgFile = new File(["img"], "paste.png", { type: "image/png" });
    const imgPaste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(imgPaste, "clipboardData", {
      value: {
        types: ["Files"],
        items: [{ kind: "file", getAsFile: () => imgFile }],
        files: [imgFile],
      },
    });
    await act(async () => {
      textarea.dispatchEvent(imgPaste);
    });
    expect(imgPaste.defaultPrevented).toBe(true);
    expect(add).toHaveBeenLastCalledWith([imgFile]);
  });
});

describe("MessageAttachments", () => {
  it("renders image thumbnails with lightbox preview, PDF open links, live CSV import lines, and unavailable state", async () => {
    mockUseAttachmentImport.mockReturnValue({
      status: "completed",
      error: null,
      counts: { inserted: 6, unchanged: 0 },
    } as AttachmentImport);

    const attachments: AttachmentView[] = [
      makeView({
        id: "img1" as Id<"chatAttachments">,
        kind: "image",
        name: "setup.png",
        url: "https://storage.example/setup.png",
      }),
      makeView({
        id: "pdf1" as Id<"chatAttachments">,
        kind: "pdf",
        name: "contract-note.pdf",
        mimeType: "application/pdf",
        size: 1.5 * 1024 * 1024,
        url: "https://storage.example/contract-note.pdf",
      }),
      makeView({
        id: "csv1" as Id<"chatAttachments">,
        kind: "csv",
        name: "tradebook.csv",
        mimeType: "text/csv",
        size: 18 * 1024,
        url: "https://storage.example/tradebook.csv",
        importStatus: "done",
        importId: "imp_1" as Id<"imports">,
      }),
      makeView({
        id: "pdf_missing" as Id<"chatAttachments">,
        kind: "pdf",
        name: "expired.pdf",
        mimeType: "application/pdf",
        size: 40 * 1024,
        url: null,
      }),
    ];

    await act(async () => {
      root.render(createElement(MessageAttachments, { attachments }));
    });

    const pdfLink = host.querySelector<HTMLAnchorElement>(
      'a[aria-label="Open contract-note.pdf"]',
    )!;
    expect(pdfLink.getAttribute("href")).toBe(
      "https://storage.example/contract-note.pdf",
    );
    expect(pdfLink.getAttribute("target")).toBe("_blank");

    const csvLink = host.querySelector<HTMLAnchorElement>(
      'a[aria-label="Download tradebook.csv"]',
    )!;
    expect(csvLink.getAttribute("href")).toBe(
      "https://storage.example/tradebook.csv",
    );
    expect(host.textContent).toContain("Imported 6 fills");
    expect(host.textContent).toContain("File unavailable");
    expect(
      host.querySelector('a[aria-label="Open expired.pdf"]'),
    ).toBeNull();

    const previewBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Preview setup.png"]',
    )!;
    await act(async () => {
      previewBtn.click();
    });
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(
      document.body.querySelector<HTMLAnchorElement>(
        '[role="dialog"] a[href="https://storage.example/setup.png"]',
      ),
    ).not.toBeNull();
  });

  it("keeps lightbox header shrinkable and close button intact on 151-char filenames", async () => {
    const longName = `${"verylongtradechart".repeat(8)}1234567.png`;
    expect(longName.length).toBe(155);
    await act(async () => {
      root.render(
        createElement(MessageAttachments, {
          attachments: [
            makeView({
              id: "img_long" as Id<"chatAttachments">,
              kind: "image",
              name: longName,
              url: "https://storage.example/long.png",
            }),
          ],
        }),
      );
    });

    const previewBtn = host.querySelector<HTMLButtonElement>(
      `button[aria-label="Preview ${longName}"]`,
    )!;
    await act(async () => {
      previewBtn.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.className).toContain("overflow-hidden");
    const headerRow = dialog.firstElementChild as HTMLElement;
    expect(headerRow.className).toContain("min-w-0");
    const title = dialog.querySelector('[data-slot="dialog-title"]')!;
    expect(title.className).toContain("truncate");
    expect(
      dialog.querySelector('button[aria-label="Close preview"]'),
    ).not.toBeNull();
  });
});
