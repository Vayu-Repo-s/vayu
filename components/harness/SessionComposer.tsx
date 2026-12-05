"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ArrowUp,
  Calendar,
  CalendarRange,
  CandlestickChart,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  Loader2,
  Paperclip,
  RotateCw,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  Mention,
  SlashCommandName,
} from "@/components/harness/composerInput";
import {
  SaveModeErrorBanner,
  SaveModeMenu,
} from "@/components/harness/SaveModeMenu";
import {
  ATTACHMENT_ACCEPT,
  filesFromTransfer,
  formatFileSize,
  type PendingAttachment,
} from "@/components/harness/useAttachments";
import {
  useComposer,
  type ComposerOptions,
} from "@/components/harness/useComposer";
import { useSaveMode } from "@/components/harness/useSaveMode";
import { cn } from "@/lib/utils";

/** True when a drag or clipboard transfer carries file entries. */
export function transferHasFiles(
  data: Pick<DataTransfer, "types" | "items" | "files"> | null | undefined,
): boolean {
  if (!data) return false;
  if (Array.from(data.types ?? []).includes("Files")) return true;
  if ((data.files?.length ?? 0) > 0) return true;
  return Array.from(data.items ?? []).some((item) => item.kind === "file");
}

/** Concise polite live-region copy while pending attachments upload. */
export function uploadingAnnouncement(
  items: readonly Pick<PendingAttachment, "name" | "status">[],
): string {
  const uploading = items.filter((item) => item.status === "uploading");
  if (uploading.length === 0) return "";
  if (uploading.length === 1) return `Uploading ${uploading[0].name}…`;
  return `Uploading ${uploading.length} files…`;
}

const COMMAND_ICONS: Record<SlashCommandName, typeof CalendarRange> = {
  review: CalendarRange,
  import: Upload,
  note: FileText,
  rule: ShieldCheck,
};

const MENTION_ICONS: Record<Mention["kind"], typeof Calendar> = {
  day: Calendar,
  week: CalendarRange,
  symbol: CandlestickChart,
  trade: ArrowLeftRight,
  rule: ShieldCheck,
};

/**
 * Harness session composer with `/` commands, `@` mention combobox,
 * file/image attachments (paperclip, drop, paste), hidden CSV input for
 * `/import`, and safe-area mobile layout.
 */
export function SessionComposer({
  placeholder = "Ask Vayu — / commands, @ mention",
  ...options
}: ComposerOptions & { placeholder?: string }) {
  const {
    text,
    textareaRef,
    onChange,
    onSelect,
    onKeyDown,
    menu,
    menuId,
    optionId,
    choose,
    highlight,
    mentions,
    removeMention,
    attachments,
    submit,
    canSubmit,
    busy,
    importing,
    fileInputRef,
    onFileChange,
    error,
    clearError,
  } = useComposer(options);
  const saveMode = useSaveMode();
  const promptId = useId();
  const errorId = `${promptId}-error`;
  const noticeId = `${promptId}-attach-notice`;
  const attachLimitId = `${promptId}-attach-limit`;
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);

  const atLimit = attachments.remaining === 0;
  const uploadingStatus = uploadingAnnouncement(attachments.items);

  useLayoutEffect(() => {
    const el = document.getElementById(promptId);
    if (!(el instanceof HTMLTextAreaElement)) return;
    el.style.height = "";
    el.style.height = `${Math.min(144, Math.max(40, el.scrollHeight))}px`;
  }, [promptId, text]);

  const activeOptionIdx = menu?.active ?? -1;
  const activeMenuKind = menu?.kind ?? null;
  const optionCount =
    menu?.kind === "command"
      ? menu.options.length
      : (menu?.options?.length ?? 0);

  const activeDescendant =
    menu && optionCount > 0 ? optionId(menu.active) : undefined;

  useEffect(() => {
    if (!activeMenuKind || !activeDescendant) return;
    document.getElementById(activeDescendant)?.scrollIntoView({
      block: "nearest",
    });
  }, [activeMenuKind, activeDescendant]);

  return (
    <>
      <input
        type="file"
        accept=".csv,text/csv"
        hidden
        ref={fileInputRef}
        onChange={onFileChange}
      />
      <input
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        hidden
        ref={attachInputRef}
        aria-label="Choose files to attach"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (picked.length > 0) attachments.add(picked);
        }}
      />
      <input
        type="file"
        multiple
        hidden
        ref={folderInputRef}
        aria-label="Choose a folder to attach"
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (picked.length > 0) attachments.add(picked);
        }}
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="tw shrink-0 px-4 pt-1 pb-[max(0.875rem,env(safe-area-inset-bottom))]"
      >
        <div className="sr-only" role="status" aria-live="polite">
          {uploadingStatus}
        </div>

        {importing && (
          <div
            role="status"
            className="mb-2 flex items-center gap-2 px-1 text-xs font-medium"
          >
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
            />
            <span className="vayu-status-shimmer truncate">{importing}</span>
          </div>
        )}

        {attachments.notice && (
          <div
            id={noticeId}
            role="alert"
            className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss"
          >
            <span className="min-w-0 wrap-anywhere">{attachments.notice}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss max-md:-m-3 max-md:size-11"
              aria-label="Dismiss attachment notice"
              onClick={attachments.clearNotice}
            >
              <X className="size-3" aria-hidden="true" />
            </Button>
          </div>
        )}

        {error && (
          <div
            id={errorId}
            role="alert"
            className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs leading-snug text-loss"
          >
            <span className="min-w-0 wrap-anywhere">{error}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5 shrink-0 rounded text-loss hover:bg-loss/10 hover:text-loss max-md:-m-3 max-md:size-11"
              aria-label="Dismiss error"
              onClick={clearError}
            >
              <X className="size-3" aria-hidden="true" />
            </Button>
          </div>
        )}

        {saveMode.error && (
          <SaveModeErrorBanner
            error={saveMode.error}
            onDismiss={saveMode.clearError}
            className="mb-2"
          />
        )}

        <div className="relative">
          <div
            id={menuId}
            role="listbox"
            aria-label={
              menu?.kind === "command" ? "Slash commands" : "Journal mentions"
            }
            hidden={!menu}
            className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-popover"
          >
            {menu?.kind === "command" ? (
              menu.options.map((cmd, idx) => {
                const CmdIcon = COMMAND_ICONS[cmd.name];
                const selected = idx === activeOptionIdx;
                return (
                  <button
                    key={cmd.name}
                    type="button"
                    data-slot="button"
                    role="option"
                    id={optionId(idx)}
                    aria-selected={selected}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => highlight(idx)}
                    onClick={() => choose(idx)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                      selected ? "bg-accent text-foreground" : "hover:bg-accent/60",
                    )}
                  >
                    <CmdIcon
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-foreground">
                        {cmd.label}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {cmd.detail}
                      </span>
                    </span>
                  </button>
                );
              })
            ) : menu?.kind === "mention" ? (
              menu.options === undefined ? (
                <div
                  role="status"
                  aria-label="Searching mentions"
                  className="grid gap-1 p-1"
                >
                  {[0, 1].map((idx) => (
                    <div key={idx} className="rounded-lg px-2 py-1.5">
                      <Skeleton className="h-3.5 w-28 bg-accent/80" />
                      <Skeleton className="mt-1 h-3 w-40 bg-accent/60" />
                    </div>
                  ))}
                  <span className="sr-only">Searching mentions</span>
                </div>
              ) : menu.options.length === 0 ? (
                <div className="px-3 py-2.5 text-xs text-muted-foreground">
                  No matches for @{menu.query}
                </div>
              ) : (
                menu.options.map((opt, idx) => {
                  const KindIcon = MENTION_ICONS[opt.kind];
                  const selected = idx === activeOptionIdx;
                  return (
                    <button
                      key={`${opt.kind}-${opt.label}-${idx}`}
                      type="button"
                      data-slot="button"
                      role="option"
                      id={optionId(idx)}
                      aria-selected={selected}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => highlight(idx)}
                      onClick={() => choose(idx)}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                        selected
                          ? "bg-accent text-foreground"
                          : "hover:bg-accent/60",
                      )}
                    >
                      <KindIcon
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-foreground">
                          {opt.label}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {opt.detail}
                        </span>
                      </span>
                    </button>
                  );
                })
              )
            ) : null}
          </div>

          <div
            data-composer-dropzone
            data-dragging={dragging ? "true" : undefined}
            onDragEnter={(e) => {
              if (!transferHasFiles(e.dataTransfer)) return;
              e.preventDefault();
              dragDepthRef.current += 1;
              setDragging(true);
            }}
            onDragOver={(e) => {
              if (!transferHasFiles(e.dataTransfer)) return;
              e.preventDefault();
              if (e.dataTransfer) {
                try {
                  e.dataTransfer.dropEffect = atLimit ? "none" : "copy";
                } catch {
                  // Synthetic DataTransfer objects in tests may make dropEffect readonly.
                }
              }
            }}
            onDragLeave={(e) => {
              if (!dragging) return;
              if (
                e.relatedTarget instanceof Node &&
                !e.currentTarget.contains(e.relatedTarget)
              ) {
                dragDepthRef.current = 0;
                setDragging(false);
                return;
              }
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setDragging(false);
            }}
            onDrop={(e) => {
              dragDepthRef.current = 0;
              setDragging(false);
              const dropped = filesFromTransfer(e.dataTransfer);
              if (dropped.length === 0) {
                if (transferHasFiles(e.dataTransfer)) e.preventDefault();
                return;
              }
              e.preventDefault();
              attachments.add(dropped);
            }}
            className={cn(
              "relative rounded-[10px] border border-border bg-card-elevated px-3.5 pt-3 pb-2.5 transition-colors duration-[120ms] dark:bg-card focus-within:border-ring/40 focus-within:ring-2 focus-within:ring-ring/20",
              dragging && "border-primary bg-primary-soft/45 ring-2 ring-primary/25",
              error &&
                !dragging &&
                "border-loss/40 focus-within:border-loss/60 focus-within:ring-loss/20",
            )}
          >
            {dragging && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[10px] bg-background/90 px-4 text-center"
              >
                <span className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-card-elevated px-3 py-1 text-xs font-medium text-foreground">
                  <Paperclip
                    className="size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span>
                    {atLimit
                      ? "Up to 4 files per message"
                      : "Drop image, PDF or CSV to attach"}
                  </span>
                </span>
              </div>
            )}

            {attachments.items.length > 0 && (
              <div
                className="mb-2.5 flex flex-wrap items-start gap-2"
                aria-label="Pending attachments"
              >
                {attachments.items.map((item) => {
                  const isImage = item.kind === "image";
                  if (isImage && item.status !== "failed") {
                    return (
                      <div
                        key={item.id}
                        data-attachment-chip={item.id}
                        data-attachment-status={item.status}
                        title={item.name}
                        className="group relative size-16 shrink-0 overflow-hidden rounded-lg border border-border bg-card-elevated"
                      >
                        {item.previewUrl ? (
                          // Blob object URL created locally for pending upload preview.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.previewUrl}
                            alt={item.name}
                            className={cn(
                              "block size-full object-cover",
                              item.status === "uploading" && "opacity-50",
                            )}
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center bg-muted">
                            <File
                              className="size-5 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </div>
                        )}
                        {item.status === "uploading" && (
                          <Loader2
                            className="pointer-events-none absolute inset-0 m-auto size-4 text-foreground animate-spin motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="absolute top-1 right-1 z-10 size-5 rounded-full border border-border/70 bg-background/85 text-foreground shadow-xs hover:bg-background max-md:size-11"
                          aria-label={`Remove ${item.name}`}
                          title={`Remove ${item.name}`}
                          onClick={() => attachments.remove(item.id)}
                        >
                          <X className="size-3" aria-hidden="true" />
                        </Button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={item.id}
                      data-attachment-chip={item.id}
                      data-attachment-status={item.status}
                      className={cn(
                        "flex min-w-0 max-w-full flex-col rounded-lg border px-2 py-1.5 transition-colors duration-[120ms]",
                        item.status === "failed"
                          ? "w-full border-loss/35 bg-loss-soft/60 sm:w-auto sm:max-w-[320px]"
                          : "border-border bg-card-elevated sm:max-w-[232px]",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <div
                          className={cn(
                            "relative flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border-subtle bg-muted",
                            isImage ? "size-12" : "size-8",
                          )}
                        >
                          {isImage && item.previewUrl ? (
                            // Blob object URL created locally for pending upload preview.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.previewUrl}
                              alt={item.name}
                              className="block size-full object-cover opacity-55"
                            />
                          ) : item.kind === "csv" ? (
                            <FileSpreadsheet
                              className="size-4 text-muted-foreground"
                              aria-hidden="true"
                            />
                          ) : (
                            <FileText
                              className="size-4 text-muted-foreground"
                              aria-hidden="true"
                            />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <span
                            className="block truncate text-[12.5px] font-medium leading-tight text-foreground"
                            title={item.name}
                          >
                            {item.name}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] leading-tight text-muted-foreground tabular-nums">
                            {item.status === "uploading" ? (
                              <>
                                <Loader2
                                  className="size-3 shrink-0 text-primary animate-spin motion-reduce:animate-none"
                                  aria-hidden="true"
                                />
                                <span>
                                  Uploading… · {formatFileSize(item.size)}
                                </span>
                              </>
                            ) : item.status === "failed" ? (
                              <span className="font-medium text-loss">
                                Upload failed
                              </span>
                            ) : (
                              <span>{formatFileSize(item.size)}</span>
                            )}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {item.status === "failed" && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="h-6 gap-1 rounded px-1.5 text-[11.5px] text-foreground hover:bg-loss/10 max-md:min-h-11 max-md:px-2"
                              aria-label={`Retry ${item.name}`}
                              onClick={() => attachments.retry(item.id)}
                            >
                              <RotateCw className="size-3" aria-hidden="true" />
                              <span>Retry</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="size-6 shrink-0 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground max-md:size-11"
                            aria-label={`Remove ${item.name}`}
                            onClick={() => attachments.remove(item.id)}
                          >
                            <X className="size-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>

                      {item.status === "failed" && item.error && (
                        <p className="mt-1 mb-0 px-0.5 text-[11.5px] leading-snug text-loss wrap-anywhere">
                          {item.error}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {mentions.length > 0 && (
              <div
                className="mb-2 flex flex-wrap items-center gap-1.5"
                aria-label="Mentioned journal items"
              >
                {mentions.map((mention, idx) => {
                  const ChipIcon = MENTION_ICONS[mention.kind];
                  return (
                    <span
                      key={`${mention.kind}-${mention.label}-${idx}`}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-border/80 bg-background py-0.5 pr-1 pl-2 text-xs text-foreground"
                    >
                      <ChipIcon
                        className="size-3 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="truncate">@{mention.label}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="size-4 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                        aria-label={`Remove @${mention.label}`}
                        onClick={() => removeMention(mention)}
                      >
                        <X className="size-2.5" aria-hidden="true" />
                      </Button>
                    </span>
                  );
                })}
              </div>
            )}

            <label className="sr-only" htmlFor={promptId}>
              Message Vayu
            </label>
            <Textarea
              id={promptId}
              data-session-composer
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={onChange}
              onSelect={onSelect}
              onKeyDown={onKeyDown}
              onPaste={(e) => {
                const pasted = filesFromTransfer(e.clipboardData);
                if (pasted.length === 0) return;
                e.preventDefault();
                attachments.add(pasted);
              }}
              role="combobox"
              aria-expanded={Boolean(menu)}
              aria-controls={menuId}
              aria-activedescendant={activeDescendant}
              aria-autocomplete="list"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              placeholder={placeholder}
              className="max-h-36 min-h-10 w-full resize-none border-0 bg-transparent p-0 text-[15px] leading-relaxed shadow-none max-md:text-base dark:bg-transparent focus-visible:ring-0 aria-invalid:ring-0"
            />

            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1">
                <DropdownMenu
                  open={attachMenuOpen && !atLimit}
                  onOpenChange={(next) => {
                    if (atLimit && next) return;
                    setAttachMenuOpen(next);
                  }}
                >
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-background/80 hover:text-foreground disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-45 max-md:size-11"
                      aria-label="Attach files"
                      aria-describedby={atLimit ? attachLimitId : undefined}
                      title={atLimit ? "Up to 4 files" : "Attach files"}
                      disabled={atLimit}
                    >
                      <Paperclip className="size-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="top"
                    align="start"
                    collisionPadding={8}
                    className="tw w-60 p-1"
                  >
                    <DropdownMenuItem
                      onSelect={() => {
                        attachInputRef.current?.click();
                      }}
                    >
                      <File aria-hidden="true" />
                      <span>Files…</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        folderInputRef.current?.click();
                      }}
                    >
                      <Folder aria-hidden="true" />
                      <span>Folder…</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {atLimit && (
                  <span id={attachLimitId} className="sr-only">
                    Up to 4 files
                  </span>
                )}
                <SaveModeMenu state={saveMode} />
              </div>
              <Button
                variant="default"
                size="icon"
                type="submit"
                className="size-8 rounded-full bg-primary text-primary-foreground hover:bg-primary-hover focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:bg-primary/35 disabled:text-primary-foreground/75 disabled:opacity-100 max-md:size-11"
                aria-label={busy ? "Sending message" : "Send message"}
                disabled={!canSubmit}
              >
                <ArrowUp className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      </form>
    </>
  );
}
