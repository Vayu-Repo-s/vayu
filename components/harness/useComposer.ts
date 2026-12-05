"use client";

import { captureWebError } from "@/lib/browserAnalytics";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useJournalId } from "@/components/JournalContext";
import { useBilling } from "@/components/BillingProvider";
import { plainError, type Session } from "@/components/harness/useSessions";
import {
  useAttachments,
  type AttachmentsState,
  type SendableAttachment,
} from "@/components/harness/useAttachments";
import {
  insertMention,
  MAX_MENTIONS,
  matchingCommands,
  mentionLimitReached,
  mentionQueryAt,
  mentionsInText,
  parseSlash,
  slashMenuQuery,
  type Mention,
  type MentionOption,
  type SlashCommand,
} from "@/components/harness/composerInput";

export type { Mention, MentionOption, SlashCommand };

/** The open `/` or `@` menu. `active` is the highlighted option. */
export type ComposerMenu =
  | { kind: "command"; options: SlashCommand[]; active: number }
  | {
      kind: "mention";
      /** `undefined` while the first results load; `[]` = no matches. */
      options: MentionOption[] | undefined;
      active: number;
      /** What follows "@". */
      query: string;
    };

export interface ComposerState {
  /** Controlled textarea value and ref (for the caret after picking). */
  text: string;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  onChange(e: ChangeEvent<HTMLTextAreaElement>): void;
  /** Wire to the textarea's `onSelect` (caret moves) and `onKeyDown`. */
  onSelect(e: React.SyntheticEvent<HTMLTextAreaElement>): void;
  onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void;

  /** The menu to draw above the composer, or null. */
  menu: ComposerMenu | null;
  /** ids for `aria-controls` / `aria-activedescendant` on the textarea. */
  menuId: string;
  optionId(index: number): string;
  /** Pick a menu option (click or Enter/Tab). */
  choose(index: number): void;
  /** Hover moves the highlight. */
  highlight(index: number): void;
  /** Escape: close the menu until the text changes. */
  dismissMenu(): void;

  /** Chips that will go with the message (still present in the text). */
  mentions: Mention[];
  /** Removes the chip and its "@label" from the text. */
  removeMention(mention: Mention): void;

  /**
   * Files picked for the message (paperclip, drop, paste), uploaded as they're
   * picked. Sent with the message; cleared once it is sent (kept if the send
   * is refused). Image, PDF or CSV (a CSV is imported as a tradebook).
   */
  attachments: AttachmentsState;
  /** Send, or run the `/` command. Wire to the form's `onSubmit`. */
  submit(): Promise<void>;
  canSubmit: boolean;
  /** A message is sending, or a command is running. */
  busy: boolean;
  /** "Importing equity.csv…" while `/import` uploads; show it as a quiet row. */
  importing: string | null;
  /** Hidden `<input type="file" accept=".csv,text/csv">` for `/import`. */
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onFileChange(e: ChangeEvent<HTMLInputElement>): void;
  /** Plain-words problem with a command (sending errors stay in ChatPanel). */
  error: string | null;
  clearError(): void;
}

export interface ComposerOptions {
  /** The open session. */
  session: Session;
  /** Opens another session (`/review` from outside the week's review). */
  selectSession(threadId: string): void;
  /**
   * Sends an ordinary message (and `/note`, `/rule`) the way ChatPanel does:
   * billing, context, reply queue, errors. Resolves true once sent.
   */
  send(
    prompt: string,
    mentions: Mention[],
    attachments?: SendableAttachment[],
  ): Promise<boolean>;
  /** A review was requested in this session (feeds the reply indicator). */
  onSent(res: { messageId: string; queued: boolean }, label: string): void;
  /** Sending is blocked (billing still loading, the panel says why). */
  disabled: boolean;
  /**
   * A request from outside the composer (the dashboard panel's "Ask Vayu" and
   * "Import" buttons): put a draft in the box, or open the `/import` picker.
   * A new `nonce` runs it again.
   */
  request?: ComposerRequest | null;
  /** The request ran: clear it, so a remount (another session) can't replay it. */
  onRequestHandled?(): void;
}

export type ComposerRequest = { nonce: number } & (
  { kind: "draft"; text: string } | { kind: "import" }
);

/**
 * The harness composer's behaviour (design.md §0.2, backend.md §7.14): text,
 * the `/` and `@` menus with keyboard control, mention chips, and running
 * `/review`, `/import`, `/note` and `/rule`. The component only draws it.
 */
export function useComposer({
  session,
  selectSession,
  send,
  onSent,
  disabled,
  request,
  onRequestHandled,
}: ComposerOptions): ComposerState {
  const journalId = useJournalId();
  const billing = useBilling();
  const attachments = useAttachments();
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [chips, setChips] = useState<Mention[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const running = useRef(false);
  const menuId = useId();

  // Put the caret after an inserted chip once React has rendered the text.
  useLayoutEffect(() => {
    const at = pendingCaret.current;
    const el = textareaRef.current;
    if (at === null || !el) return;
    pendingCaret.current = null;
    el.focus();
    el.setSelectionRange(at, at);
  }, [text]);

  // Run an outside request once per nonce: a draft fills the box with the
  // caret at its end; an import opens the file picker (still inside the
  // click's user activation, so the browser allows it).
  const handledRef = useRef(onRequestHandled);
  useLayoutEffect(() => {
    handledRef.current = onRequestHandled;
  });
  useEffect(() => {
    if (!request) return;
    handledRef.current?.();
    if (request.kind === "import") {
      fileRef.current?.click();
      return;
    }
    const draft = request.text;
    queueMicrotask(() => {
      setText(draft);
      setCaret(draft.length);
      setChips([]);
      setError(null);
      // The layout effect above places the caret once the text renders.
      pendingCaret.current = draft.length;
    });
    // Same text as before: that effect won't rerun, so focus here as well.
    const el = textareaRef.current;
    if (el && el.value === draft) {
      el.focus();
      el.setSelectionRange(draft.length, draft.length);
    }
  }, [request]);

  // ---- menus ----
  const menuKey = `${text}|${caret}`;
  const dismissed = dismissedFor === menuKey;
  const slashQuery = slashMenuQuery(text);
  const commandOptions =
    slashQuery === null ? [] : matchingCommands(slashQuery);
  const mentionQuery =
    slashQuery === null && !dismissed ? mentionQueryAt(text, caret) : null;

  const found = useQuery(
    api.harness.searchMentions,
    mentionQuery ? { journalId, text: mentionQuery.text } : "skip",
  );
  // Keep the last results while the next query loads, so the list doesn't
  // blink on every keystroke.
  const [kept, setKept] = useState<MentionOption[] | undefined>(undefined);
  if (found !== undefined && found !== kept) setKept(found);
  if (!mentionQuery && kept !== undefined) setKept(undefined);
  const mentionOptions = found ?? (mentionQuery ? kept : undefined);

  let menu: ComposerMenu | null = null;
  if (!dismissed && commandOptions.length > 0) {
    menu = {
      kind: "command",
      options: commandOptions,
      active: Math.min(activeIndex, commandOptions.length - 1),
    };
  } else if (mentionQuery) {
    menu = {
      kind: "mention",
      options: mentionOptions,
      active: Math.min(
        activeIndex,
        Math.max(0, (mentionOptions?.length ?? 1) - 1),
      ),
      query: mentionQuery.text,
    };
  }
  const optionCount =
    menu?.kind === "command"
      ? menu.options.length
      : (menu?.options?.length ?? 0);

  const update = useCallback((value: string, at: number) => {
    setText(value);
    setCaret(at);
    setActiveIndex(0);
    setError(null);
  }, []);

  // ---- commands ----
  const openWeekReview = useMutation(api.sessions.openWeekReview);
  const requestReview = useMutation(api.chat.requestReview);
  const generateUploadUrl = useMutation(api.imports.generateUploadUrl);
  const importZerodhaFile = useAction(api.imports.importZerodhaFile);

  const runOnce = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(plainError(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  const review = useCallback(
    () =>
      runOnce(async () => {
        if (!billing?.access) return;
        const target =
          session.kind === "week_review"
            ? session
            : (await openWeekReview({ journalId })).session;
        if (!target.date) throw new Error("Week review has no date.");
        const res = await requestReview({
          journalId,
          kind: "week",
          date: target.date,
          threadId: target.threadId,
        });
        if (target.threadId === session.threadId) onSent(res, "Week review");
        else selectSession(target.threadId);
      }),
    [
      billing,
      journalId,
      onSent,
      openWeekReview,
      requestReview,
      runOnce,
      selectSession,
      session,
    ],
  );

  const importFile = useCallback(
    (file: File) =>
      runOnce(async () => {
        setImporting(`Importing ${file.name}…`);
        try {
          const uploadUrl = await generateUploadUrl({});
          const upload = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": file.type || "text/csv" },
            body: file,
          });
          if (!upload.ok) {
            captureWebError(new Error("Upload failed"), "import");
            setError("The file didn't upload. Please try again.");
            return;
          }
          const { storageId } = (await upload.json()) as { storageId: string };
          // The session gets an "[Import]" note, drawn as a quiet row; a
          // failed import is reported there too.
          await importZerodhaFile({
            journalId,
            storageId: storageId as Id<"_storage">,
            fileName: file.name,
            threadId: session.threadId,
          });
        } catch (err) {
          captureWebError(err, "import");
          throw err;
        } finally {
          setImporting(null);
        }
      }),
    [
      generateUploadUrl,
      importZerodhaFile,
      journalId,
      runOnce,
      session.threadId,
    ],
  );

  const runCommand = useCallback(
    (cmd: SlashCommand) => {
      if (cmd.takesText) {
        const value = `/${cmd.name} `;
        pendingCaret.current = value.length;
        update(value, value.length);
        return;
      }
      update("", 0);
      if (cmd.name === "review") void review();
      else fileRef.current?.click();
    },
    [review, update],
  );

  const choose = useCallback(
    (index: number) => {
      if (!menu) return;
      if (menu.kind === "command") {
        const cmd = menu.options[index];
        if (cmd) runCommand(cmd);
        return;
      }
      const option = menu.options?.[index];
      const query = mentionQueryAt(text, caret);
      if (!option || !query) return;
      if (mentionLimitReached(text, chips, option)) {
        // Leave the typed "@…" as it is and close the picker.
        setDismissedFor(menuKey);
        setError(`Up to ${MAX_MENTIONS} mentions in one message.`);
        return;
      }
      const next = insertMention(text, query, option, chips);
      pendingCaret.current = next.caret;
      setChips(next.mentions);
      // "@TCS " still reads as an open query, so close the picker for it.
      setDismissedFor(`${next.text}|${next.caret}`);
      update(next.text, next.caret);
    },
    [caret, chips, menu, menuKey, runCommand, text, update],
  );

  const mentions = mentionsInText(text, chips);

  const submit = useCallback(async () => {
    const raw = text.trim();
    const files = attachments.ready;
    if ((!raw && files.length === 0) || disabled || running.current) return;
    if (attachments.uploading) {
      setError("Wait for the files to finish uploading.");
      return;
    }
    if (attachments.hasFailed) {
      setError("Remove or retry the file that didn't upload.");
      return;
    }
    // With files, the text is an ordinary message (the commands take no files).
    const parsed = files.length > 0 ? { command: null, text: raw } : parseSlash(raw);
    if (parsed.command === "review" || parsed.command === "import") {
      const cmd = matchingCommands(parsed.command)[0];
      runCommand(cmd);
      return;
    }
    if (parsed.command && !parsed.text) {
      setError(
        parsed.command === "note"
          ? "Write the note after /note."
          : "Write the rule after /rule, like “max 3 trades a day”.",
      );
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      if (await send(raw, mentionsInText(raw, chips), files)) {
        update("", 0);
        setChips([]);
        attachments.clear();
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [attachments, chips, disabled, runCommand, send, text, update]);

  return {
    text,
    textareaRef,
    onChange: (e) =>
      update(e.target.value, e.target.selectionStart ?? e.target.value.length),
    onSelect: (e) => {
      const at = e.currentTarget.selectionStart ?? 0;
      if (at !== caret) {
        setCaret(at);
        setActiveIndex(0);
      }
    },
    onKeyDown: (e) => {
      if (e.nativeEvent.isComposing) return;
      if (menu) {
        if (e.key === "Escape") {
          e.preventDefault();
          setDismissedFor(menuKey);
          return;
        }
        if (optionCount > 0) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActiveIndex((menu.active + step + optionCount) % optionCount);
            return;
          }
          if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
            e.preventDefault();
            choose(menu.active);
            return;
          }
        }
      }
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        window.matchMedia("(min-width: 768px)").matches
      ) {
        e.preventDefault();
        void submit();
      }
    },
    menu,
    menuId,
    optionId: (index) => `${menuId}-option-${index}`,
    choose,
    highlight: setActiveIndex,
    dismissMenu: () => setDismissedFor(menuKey),
    mentions,
    removeMention: (mention) => {
      const token = `@${mention.label}`;
      const at = text.indexOf(token);
      const next =
        at < 0
          ? text
          : text.slice(0, at) + text.slice(at + token.length).replace(/^ /, "");
      setChips((list) => list.filter((m) => m !== mention));
      update(next, Math.min(caret, next.length));
    },
    attachments,
    submit,
    canSubmit:
      !disabled &&
      !busy &&
      !attachments.uploading &&
      !attachments.hasFailed &&
      (text.trim().length > 0 || attachments.ready.length > 0),
    busy,
    importing,
    fileInputRef: fileRef,
    onFileChange: (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) void importFile(file);
    },
    error,
    clearError: () => setError(null),
  };
}
