"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useJournalId } from "@/components/JournalContext";
import { captureWebError } from "@/lib/browserAnalytics";
import { plainError } from "@/components/harness/useSessions";

/**
 * Chat attachments (backend.md §7.23). Images, PDFs and CSVs: at most 4 a
 * message, 5 MB each. Images and PDFs go to the agent; a CSV is imported as a
 * Zerodha tradebook just before the reply. The server's checks are the ones
 * that count; these mirror them so the trader hears about a problem early.
 */
export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** `accept` for the hidden file input behind the paperclip. */
export const ATTACHMENT_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,application/pdf,.csv,text/csv";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export type AttachmentKind = "image" | "pdf" | "csv";

/** What the file is and the MIME type to upload and send it with (a CSV with a Windows or empty type becomes `text/csv`). */
export function classifyFile(
  file: Pick<File, "name" | "type">,
): { kind: AttachmentKind; mimeType: string } | null {
  const type = file.type.toLowerCase();
  if (IMAGE_TYPES.includes(type)) return { kind: "image", mimeType: type };
  if (type === "application/pdf") return { kind: "pdf", mimeType: type };
  if (type === "text/csv" || /\.csv$/i.test(file.name))
    return { kind: "csv", mimeType: "text/csv" };
  return null;
}

/** "1.2 MB", "340 KB": for the chips. */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The files in a drop or paste, without folders (a dropped folder has no usable type or size). */
export function filesFromTransfer(
  data: Pick<DataTransfer, "files" | "items"> | null | undefined,
): File[] {
  if (!data) return [];
  const out: File[] = [];
  const items = data.items ? Array.from(data.items) : [];
  if (items.length > 0) {
    for (const item of items) {
      if (item.kind !== "file") continue;
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) continue;
      const file = item.getAsFile();
      if (file) out.push(file);
    }
    return out;
  }
  return Array.from(data.files ?? []);
}

export interface PendingAttachment {
  /** Local id for keys and `remove`. */
  id: string;
  name: string;
  size: number;
  kind: AttachmentKind;
  mimeType: string;
  /** `uploading` → `ready` (can be sent) or `failed` (see `error`; remove it, or `retry`). */
  status: "uploading" | "ready" | "failed";
  /** Plain-words reason when `failed`. */
  error: string | null;
  /** Local thumbnail for images (an object URL, revoked on remove); null otherwise. */
  previewUrl: string | null;
}

/** One file ready to send: the shape `api.chat.sendMessage` takes. */
export interface SendableAttachment {
  storageId: Id<"_storage">;
  name: string;
  mimeType: string;
}

export interface AttachmentsState {
  /** Files picked for the next message, in order. */
  items: PendingAttachment[];
  /**
   * Adds files (picker, drop or paste). Each is checked (type, 5 MB, 4 in
   * all) and uploaded at once; refused files set `notice` and are not added.
   */
  add(files: File[]): void;
  remove(id: string): void;
  /** Uploads a failed file again. */
  retry(id: string): void;
  /** Plain-words problem with the last files offered (wrong type, too big, too many). */
  notice: string | null;
  clearNotice(): void;
  /** Some file is still uploading: hold the send. */
  uploading: boolean;
  /** Files that uploaded, to pass to `sendMessage`. */
  ready: SendableAttachment[];
  /** At least one picked file failed: the send is blocked until it is removed or retried. */
  hasFailed: boolean;
  /** Forget everything after a successful send. */
  clear(): void;
  /** Room left for more files. */
  remaining: number;
}

interface Entry extends PendingAttachment {
  file: File;
  storageId: Id<"_storage"> | null;
}

let counter = 0;
const nextId = () => `attachment-${Date.now()}-${(counter += 1)}`;

/** Files picked for the next message, uploaded as they're picked. */
export function useAttachments(): AttachmentsState {
  const journalId = useJournalId();
  const generateUploadUrl = useMutation(api.chat.generateUploadUrl);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const live = useRef<Entry[]>([]);
  const mounted = useRef(true);
  const journalRef = useRef(journalId);

  const commit = useCallback((next: Entry[]) => {
    live.current = next;
    setEntries(next);
  }, []);
  const patch = useCallback(
    (id: string, change: Partial<Entry>) => {
      if (!mounted.current) return;
      commit(live.current.map((e) => (e.id === id ? { ...e, ...change } : e)));
    },
    [commit],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const e of live.current)
        if (e.previewUrl) URL.revokeObjectURL(e.previewUrl);
    };
  }, []);

  const upload = useCallback(
    async (entry: Entry) => {
      patch(entry.id, { status: "uploading", error: null });
      try {
        const url = await generateUploadUrl({ journalId });
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": entry.mimeType },
          body: entry.file,
        });
        if (!res.ok) throw new Error("upload failed");
        const { storageId } = (await res.json()) as { storageId: string };
        patch(entry.id, {
          status: "ready",
          storageId: storageId as Id<"_storage">,
        });
      } catch (err) {
        captureWebError(err, "chat");
        patch(entry.id, {
          status: "failed",
          error:
            err instanceof Error && err.message === "upload failed"
              ? `${entry.name} didn't upload. Try again.`
              : plainError(err),
        });
      }
    },
    [generateUploadUrl, journalId, patch],
  );

  const add = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      setNotice(null);
      const accepted: Entry[] = [];
      let problem: string | null = null;
      let room = MAX_ATTACHMENTS - live.current.length;
      for (const file of files) {
        const known = classifyFile(file);
        if (!known) {
          problem ??= `${file.name || "That file"} can't be attached. Use an image, PDF or CSV.`;
        } else if (file.size === 0) {
          problem ??= `${file.name} is empty.`;
        } else if (file.size > MAX_ATTACHMENT_BYTES) {
          problem ??= `${file.name} is larger than 5 MB.`;
        } else if (room <= 0) {
          problem ??= `You can attach up to ${MAX_ATTACHMENTS} files to one message.`;
        } else {
          room -= 1;
          accepted.push({
            id: nextId(),
            name: file.name,
            size: file.size,
            kind: known.kind,
            mimeType: known.mimeType,
            status: "uploading",
            error: null,
            previewUrl:
              known.kind === "image" ? URL.createObjectURL(file) : null,
            file,
            storageId: null,
          });
        }
      }
      if (problem) setNotice(problem);
      if (accepted.length === 0) return;
      commit([...live.current, ...accepted]);
      for (const entry of accepted) void upload(entry);
    },
    [commit, upload],
  );

  const remove = useCallback(
    (id: string) => {
      const gone = live.current.find((e) => e.id === id);
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
      commit(live.current.filter((e) => e.id !== id));
    },
    [commit],
  );

  const retry = useCallback(
    (id: string) => {
      const entry = live.current.find((e) => e.id === id);
      if (entry && entry.status === "failed") void upload(entry);
    },
    [upload],
  );

  const clear = useCallback(() => {
    for (const e of live.current)
      if (e.previewUrl) URL.revokeObjectURL(e.previewUrl);
    commit([]);
    setNotice(null);
  }, [commit]);

  // Another journal: an upload is bound to the trader, not the journal, but the
  // chips belong to the composer they were picked in. Start clean.
  useEffect(() => {
    if (journalRef.current === journalId) return;
    journalRef.current = journalId;
    queueMicrotask(clear);
  }, [clear, journalId]);

  const items = useMemo<PendingAttachment[]>(
    () =>
      entries.map((e) => ({
        id: e.id,
        name: e.name,
        size: e.size,
        kind: e.kind,
        mimeType: e.mimeType,
        status: e.status,
        error: e.error,
        previewUrl: e.previewUrl,
      })),
    [entries],
  );
  const ready = useMemo(
    () =>
      entries.flatMap((e) =>
        e.status === "ready" && e.storageId
          ? [{ storageId: e.storageId, name: e.name, mimeType: e.mimeType }]
          : [],
      ),
    [entries],
  );

  return {
    items,
    add,
    remove,
    retry,
    notice,
    clearNotice: () => setNotice(null),
    uploading: entries.some((e) => e.status === "uploading"),
    ready,
    hasFailed: entries.some((e) => e.status === "failed"),
    clear,
    remaining: Math.max(0, MAX_ATTACHMENTS - entries.length),
  };
}

// ---- Reading attachments back --------------------------------------------------

type ListMessagesResult = FunctionReturnType<typeof api.chat.listMessages>;
/**
 * One sent file: `{ id, messageId, kind, name, mimeType, size, url, importStatus,
 * importId }`. Match `messageId` to the UI message `id`; `url` is the file's
 * storage URL (null if the file is gone).
 */
export type AttachmentView = ListMessagesResult["attachments"][number];

/** Messages asked for per page; the attachments read covers at least what the chat has loaded. */
const PAGE = 30;

/**
 * The attachments of a session's messages, by message id. The chat's own
 * `useUIMessages` doesn't carry them, so this reads the same query for the
 * loaded range (reactive: a CSV's `importStatus` moves as it imports).
 * `loadedMessages` is how many UI messages the chat has loaded.
 */
export function useThreadAttachments(
  threadId: string | undefined,
  loadedMessages: number,
): { byMessage: ReadonlyMap<string, AttachmentView[]> } {
  const journalId = useJournalId();
  const numItems = (Math.floor(loadedMessages / PAGE) + 2) * PAGE;
  const page = useQuery(
    api.chat.listMessages,
    threadId
      ? {
          journalId,
          threadId,
          paginationOpts: { numItems, cursor: null },
        }
      : "skip",
  );
  return useMemo(() => {
    const byMessage = new Map<string, AttachmentView[]>();
    for (const a of page?.attachments ?? []) {
      const list = byMessage.get(a.messageId);
      if (list) list.push(a);
      else byMessage.set(a.messageId, [a]);
    }
    return { byMessage };
  }, [page]);
}

/** `api.imports.getImport`'s result: status `completed` or `failed`, counts, error. */
export type AttachmentImport = NonNullable<
  FunctionReturnType<typeof api.imports.getImport>
>;

/**
 * The result of a CSV attachment's import, once `importStatus` is `done`.
 * `undefined` while loading or not yet imported; null if it can't be read.
 */
export function useAttachmentImport(
  attachment: Pick<AttachmentView, "importStatus" | "importId">,
): AttachmentImport | null | undefined {
  const journalId = useJournalId();
  const importId =
    attachment.importStatus === "done" ? attachment.importId : null;
  return useQuery(
    api.imports.getImport,
    importId ? { journalId, importId } : "skip",
  );
}

/** The one line for a CSV chip: "Importing…", "Imported 6 fills", or why it failed. */
export function importLine(
  attachment: Pick<AttachmentView, "importStatus">,
  result: AttachmentImport | null | undefined,
): string | null {
  if (attachment.importStatus === "pending") return "Waiting to import";
  if (attachment.importStatus === "importing") return "Importing…";
  if (attachment.importStatus !== "done") return null;
  if (!result) return result === null ? "Imported" : null;
  if (result.status === "failed")
    return result.error ?? "Not a Zerodha tradebook";
  const { inserted, unchanged } = result.counts;
  if (inserted > 0) return `Imported ${inserted} ${inserted === 1 ? "fill" : "fills"}`;
  return unchanged > 0 ? "Already imported" : "No new fills";
}
