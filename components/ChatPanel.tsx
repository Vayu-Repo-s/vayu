"use client";

import { captureWebError } from "@/lib/browserAnalytics";

import "@/lib/disable-openui-devtools";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { MarkDownRenderer } from "@openuidev/react-ui";
import {
  ArrowRight,
  ArrowUp,
  BarChart3,
  CalendarRange,
  StickyNote,
  TrendingUp,
  Check,
  ChevronRight,
  Copy,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { VayuMascot } from "@/components/VayuMascot";
import { cn } from "@/lib/utils";
import { ChatPresentationContext } from "@/components/WorkspaceChat";
import { useMutation, useQuery } from "convex/react";
import { useUIMessages } from "@convex-dev/agent/react";
import { vayuDashboardLibrary as library } from "@/lib/vayuDashboardLibrary";
import {
  LiveArtifactRenderer,
  useArtifactRenderer,
} from "@openuidev/react-ui/cloud";
import { api } from "@/convex/_generated/api";
import { useJournalId } from "@/components/JournalContext";
import type { Id } from "@/convex/_generated/dataModel";
import { useBilling } from "@/components/BillingProvider";
import { useDashboardRuntime } from "@/components/DashboardCloudProvider";
import { JournalErrorBoundary } from "@/components/JournalErrorBoundary";
import { ProposalCard } from "@/components/harness/ProposalCard";
import { cardProposalIdOf } from "@/components/harness/useProposal";
import { ChartCard } from "@/components/harness/ChartCard";
import { WorkbookCard } from "@/components/harness/WorkbookCard";
import { workbookIdOf } from "@/components/harness/useWorkbook";
import { chartIdOf } from "@/components/harness/useChart";
import { whenVisible } from "@/components/harness/whenVisible";
import { plainError, type Session } from "@/components/harness/useSessions";
import type { Mention } from "@/components/harness/composerInput";
import { importRowFromNote } from "@/components/harness/composerInput";
import {
  useThreadAttachments,
  type SendableAttachment,
} from "@/components/harness/useAttachments";
import {
  isAutoAttachmentText,
  MessageAttachments,
} from "@/components/harness/MessageAttachments";
import { activityLine, rowsFor } from "@/components/harness/toolRowsView";
import { ToolActivity } from "@/components/harness/ToolActivity";
import { ImportNoteRow } from "@/components/harness/ImportNoteRow";
import { SessionComposer } from "@/components/harness/SessionComposer";
import type { ComposerRequest } from "@/components/harness/useComposer";
import { extractToolErrorOutput, formatConvexError } from "@/lib/vayu";

export interface ChatSendState {
  lastSend: { messageId: string; queued: boolean; label?: string } | null;
}

type ToolPartLike = {
  type: string;
  toolCallId?: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

const JOURNAL_DATA_MUTATION_TOOLS = new Set([
  "log_trade",
  "record_stayed_out",
  "add_note",
  "update_note",
  "correct_execution",
  "delete_execution",
  "resolve_question",
  "confirm_trade_limit",
  "stop_trade_limit",
]);

function toolNameOf(part: ToolPartLike): string {
  return part.type === "dynamic-tool"
    ? (part.toolName ?? "tool")
    : part.type.replace(/^tool-/, "");
}

function isToolFailed(part: ToolPartLike): boolean {
  return (
    part.state === "output-error" ||
    Boolean(extractToolErrorOutput(part.output))
  );
}

function isToolRunning(part: ToolPartLike): boolean {
  return part.state === "input-streaming" || part.state === "input-available";
}

function completedToolLabel(part: ToolPartLike): string {
  const rawName = toolNameOf(part);
  const inputObj =
    part.input && typeof part.input === "object"
      ? (part.input as Record<string, unknown>)
      : null;

  switch (rawName) {
    case "review_period":
      if (inputObj?.kind === "week") return "Reviewed the week";
      if (inputObj?.kind === "day") return "Reviewed the day";
      return "Reviewed period";
    case "save_review":
      return "Saved reflection";
    case "add_note":
      return "Added note";
    case "update_note":
      return "Updated note";
    case "log_trade":
      return "Logged trade";
    case "record_stayed_out":
      return "Recorded stayed-out decision";
    case "correct_execution":
      return "Corrected trade";
    case "delete_execution":
      return "Deleted trade";
    case "find_day":
      return "Checked day";
    case "list_open_questions":
      return "Listed open questions";
    case "resolve_question":
      return "Resolved question";
    case "set_trade_limit":
      return "Proposed trade limit";
    case "confirm_trade_limit":
      return "Confirmed trade limit";
    case "stop_trade_limit":
      return "Stopped trade limit";
    case "cancel_trade_limit_proposal":
      return "Cancelled limit change";
    case "trade_limit_status":
      return "Checked trade limit";
    case "create_dashboard":
      return "Created dashboard";
    case "edit_dashboard":
      return "Updated dashboard";
    case "reset_dashboard":
      return "Reset dashboard to default";
    case "get_dashboard":
      return "Read dashboard";
    case "search_past_sessions":
      return "Searched past sessions";
    case "show_chart":
      return "Made a chart";
    case "pin_chart":
      return "Pinned chart";
    case "unpin_chart":
      return "Unpinned chart";
    case "list_pinned_charts":
      return "Checked pinned charts";
    case "clear_pinned_charts":
      return "Cleared pinned charts";
    case "week_review":
      return "Read the week";
    case "save_why_answer":
      return "Saved your answer";
    case "set_week_focus":
      return "Set next week's focus";
    case "read_memory":
      return "Read memory";
    case "propose_pattern":
      return "Proposed a pattern";
    case "confirm_pattern":
      return "Saved pattern to memory";
    case "decline_pattern":
      return "Didn't save pattern";
    case "update_pattern":
      return "Updated pattern";
    case "delete_pattern":
      return "Deleted pattern";
    case "confirm_save":
      return "Saved to your journal";
    case "decline_save":
      return "Didn't save anything";
    case "propose_rule":
      return "Proposed a rule";
    case "confirm_rule":
      return "Started rule";
    case "decline_rule":
      return "Didn't start rule";
    case "stop_rule":
      return "Stopped rule";
    case "rules_status":
      return "Checked your rules";
    default:
      return rawName.replace(/_/g, " ");
  }
}

function friendlyToolLabel(part: ToolPartLike): string {
  const name = toolNameOf(part);
  if (isToolFailed(part))
    return name.includes("dashboard")
      ? "Dashboard couldn’t be completed"
      : "Action couldn’t be completed";
  if (isToolRunning(part)) {
    if (name === "create_dashboard") return "Creating dashboard…";
    if (name === "edit_dashboard") return "Updating dashboard…";
    if (name === "reset_dashboard") return "Resetting dashboard…";
    if (name === "log_trade") return "Logging trade…";
    if (name === "review_period") return "Reviewing journal…";
    if (name === "search_past_sessions") return "Searching past sessions…";
    if (name === "show_chart") return "Making a chart…";
    return "Working…";
  }
  return completedToolLabel(part);
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function copy() {
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable; ignore quietly.
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      className="size-6 rounded-md text-muted-foreground/75 hover:text-foreground max-md:-m-2.5 max-md:size-11"
      aria-label={copied ? "Copied message" : "Copy message"}
      title={copied ? "Copied" : "Copy"}
      onClick={copy}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </Button>
  );
}

function AssistantStatusLine({
  status,
  hasBody,
  toolParts,
}: {
  status: string;
  hasBody: boolean;
  toolParts: ToolPartLike[];
}) {
  const isStreaming = status === "streaming" || status === "pending";
  const isFailed = status === "failed";
  const runningTool = [...toolParts].reverse().find(isToolRunning);
  const anyToolFailed = toolParts.some(isToolFailed);

  if (isFailed) {
    return (
      <div className="flex items-center gap-2 text-[13px] font-medium text-loss">
        <VayuMascot className="size-4 shrink-0" />
        <span>Failed</span>
      </div>
    );
  }

  if (isStreaming) {
    const label = runningTool
      ? friendlyToolLabel(runningTool)
      : hasBody
        ? "Replying…"
        : "Thinking…";
    return (
      <div className="flex items-center gap-2 text-[13px] font-medium">
        <VayuMascot className="size-4 shrink-0 text-primary" />
        <span className="vayu-status-shimmer">{label}</span>
      </div>
    );
  }

  if (toolParts.length === 0) return null;

  const labels = toolParts.map(friendlyToolLabel);
  if (labels.length === 1) {
    return (
      <div
        className={cn(
          "flex items-center gap-2 text-[13px] font-medium",
          anyToolFailed ? "text-loss" : "text-muted-foreground",
        )}
      >
        <VayuMascot
          className={cn(
            "size-4 shrink-0",
            anyToolFailed ? "text-loss" : "text-muted-foreground",
          )}
        />
        <span>{labels[0]}</span>
      </div>
    );
  }

  const latestLabel = labels[labels.length - 1];
  return (
    <details className="group">
      <summary
        className={cn(
          "inline-flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-medium select-none [&::-webkit-details-marker]:hidden",
          anyToolFailed
            ? "text-loss"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <VayuMascot
          className={cn(
            "size-4 shrink-0",
            anyToolFailed ? "text-loss" : "text-muted-foreground",
          )}
        />
        <span>{latestLabel}</span>
        <ChevronRight
          className="size-3.5 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
      </summary>
      <ul className="mt-1.5 space-y-1 pl-6 text-xs text-muted-foreground">
        {toolParts.map((tp, idx) => (
          <li
            key={tp.toolCallId ?? idx}
            className={cn(isToolFailed(tp) && "text-loss")}
          >
            {friendlyToolLabel(tp)}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ChatDashboardPreviewSlot({
  toolCallId,
  shouldAutoOpen,
  activeDashboardId,
  onOpenDashboard,
  onMarkAutoOpened,
}: {
  toolCallId: string;
  toolName: string;
  shouldAutoOpen: boolean;
  activeDashboardId: string | null;
  onOpenDashboard: (id: string) => void;
  onMarkAutoOpened: (toolCallId: string) => void;
}) {
  const state = useArtifactRenderer();
  const { triggerListRefresh } = useDashboardRuntime();

  const wasStreamingRef = useRef(false);
  useEffect(() => {
    if (wasStreamingRef.current && !state.isStreaming) {
      triggerListRefresh();
    }
    wasStreamingRef.current = state.isStreaming;
  }, [state.isStreaming, triggerListRefresh]);

  useEffect(() => {
    if (shouldAutoOpen && state.id) onMarkAutoOpened(toolCallId);
  }, [shouldAutoOpen, state.id, toolCallId, onMarkAutoOpened]);

  const isSelected = Boolean(state.id && activeDashboardId === state.id);

  return (
    <Button
      variant="outline"
      type="button"
      aria-current={isSelected ? "true" : undefined}
      className={cn(
        "h-auto w-full items-center justify-between gap-3 rounded-lg border-border bg-card px-3.5 py-2.5 text-start whitespace-normal shadow-none transition-colors hover:bg-muted/50",
        isSelected && "border-primary/40",
      )}
      disabled={!state.id}
      onClick={() => {
        if (state.id) onOpenDashboard(state.id);
      }}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-start">
        <LiveArtifactRenderer.PreviewTitle className="truncate text-sm font-medium text-foreground" />
        {state.error && (
          <span className="truncate text-xs font-normal text-loss">
            {state.error.code === "not-found"
              ? `Dashboard not found (${state.error.message})`
              : state.error.message}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <LiveArtifactRenderer.PreviewLoader />
        <span>{state.id ? "Open dashboard" : "Dashboard"}</span>
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </span>
    </Button>
  );
}

function ChatDashboardArtifactCard({
  toolCallId,
  toolName,
  response,
  shouldAutoOpen,
  activeDashboardId,
  onOpenDashboard,
  onMarkAutoOpened,
}: {
  toolCallId: string;
  toolName: string;
  response: string;
  shouldAutoOpen: boolean;
  activeDashboardId: string | null;
  onOpenDashboard: (id: string) => void;
  onMarkAutoOpened: (toolCallId: string) => void;
}) {
  const { interpret } = useDashboardRuntime();

  return (
    <div className="mt-1 max-w-full">
      <LiveArtifactRenderer
        response={response}
        library={library}
        interpreter={interpret}
        isOpen={false}
        renderInHtmlElement={null}
      >
        <LiveArtifactRenderer.Preview>
          <ChatDashboardPreviewSlot
            toolCallId={toolCallId}
            toolName={toolName}
            shouldAutoOpen={shouldAutoOpen}
            activeDashboardId={activeDashboardId}
            onOpenDashboard={onOpenDashboard}
            onMarkAutoOpened={onMarkAutoOpened}
          />
        </LiveArtifactRenderer.Preview>
      </LiveArtifactRenderer>
    </div>
  );
}

export function ChatPanel({
  openContext,
  activeDashboardId,
  chatState,
  onChatSent,
  onOpenDashboard,
  draftRequest,
  selectedWeek,
  onClearContext,
  onOpenContext,
  sessionThreadId,
  harness,
}: {
  openContext: {
    executionId?: Id<"executions">;
    date?: string;
    dashboardId?: string;
  };
  activeDashboardId: string | null;
  chatState: ChatSendState;
  onChatSent: (
    res: { messageId: string; queued: boolean },
    label?: string,
  ) => void;
  onOpenDashboard: (id: string) => Promise<boolean>;
  draftRequest?: { text: string; nonce: number } | null;
  selectedWeek?: string;
  onClearContext?: (key: "date" | "executionId" | "dashboardId") => void;
  onOpenContext?: (
    key: "date" | "executionId" | "dashboardId",
  ) => Promise<boolean>;
  /**
   * Harness: the session (backend.md §7.12) to show and post in; `null` while
   * it loads. Omitted, the panel uses the journal's general session.
   */
  sessionThreadId?: string | null;
  /**
   * Harness feature 3 (backend.md §7.14): quiet tool rows, "[Import]" rows and
   * the `/` and `@` composer. Needs `sessionThreadId`.
   */
  harness?: {
    session: Session;
    selectSession(threadId: string): void;
    /** The dashboard panel's "Ask Vayu" / "Import" (see `ComposerRequest`). */
    request?: ComposerRequest | null;
    onRequestHandled?(): void;
  };
}) {
  const journalId = useJournalId();
  const { expanded, revealWorkspace } = useContext(ChatPresentationContext);
  const inSession = sessionThreadId !== undefined;
  const generalThreadId = useQuery(
    api.chat.getThread,
    inSession ? "skip" : { journalId },
  );
  const threadId = inSession ? (sessionThreadId ?? undefined) : generalThreadId;
  const { results, status, loadMore } = useUIMessages(
    api.chat.listMessages,
    threadId ? { journalId, threadId } : "skip",
    { initialNumItems: 30, stream: true },
  );
  const { byMessage } = useThreadAttachments(
    threadId ?? undefined,
    results.length,
  );
  const billing = useBilling();
  const sendMessage = useMutation(api.chat.sendMessage);

  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localDraftRequest, setLocalDraftRequest] =
    useState<ComposerRequest | null>(null);
  const localDraftNonce = useRef(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const scrollPosition = useRef(0);
  const previousResults = useRef<typeof results>(null);
  const [newReply, setNewReply] = useState(false);
  useEffect(() => {
    if (!draftRequest) return;
    queueMicrotask(() => {
      setPrompt(draftRequest.text);
      composerRef.current?.focus();
    });
  }, [draftRequest]);
  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "";
    if (expanded)
      el.style.height = `${Math.min(144, Math.max(40, el.scrollHeight))}px`;
  }, [expanded, prompt]);
  useLayoutEffect(() => {
    const el = historyRef.current;
    if (!expanded || !el) return;
    el.scrollTop = followRef.current ? el.scrollHeight : scrollPosition.current;
  }, [expanded]);
  useEffect(() => {
    const changed = previousResults.current !== results;
    previousResults.current = results;
    const el = historyRef.current;
    if (!changed) return;
    if (followRef.current) {
      if (expanded && el) el.scrollTop = el.scrollHeight;
    } else queueMicrotask(() => setNewReply(true));
  }, [expanded, results]);
  function prefill(text: string) {
    if (harness) {
      localDraftNonce.current += 1;
      setLocalDraftRequest({
        kind: "draft",
        text,
        nonce: localDraftNonce.current,
      });
      return;
    }
    setPrompt(text);
    composerRef.current?.focus();
  }

  const initialHistorySettledRef = useRef(false);
  const liveToolCallIdsRef = useRef<Set<string>>(new Set());
  const seenDataMutationsRef = useRef<Set<string>>(new Set());
  const { triggerDataRefresh } = useDashboardRuntime();
  const [liveToolCallIds, setLiveToolCallIds] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    if (threadId === undefined || status === "LoadingFirstPage") return;

    const currentDashboardCalls: { id: string; state?: string }[] = [];
    const currentCompletedMutations: string[] = [];
    for (const msg of results) {
      if (msg.role === "system") continue;
      for (const part of msg.parts ?? []) {
        if (
          typeof part.type === "string" &&
          (part.type.startsWith("tool-") || part.type === "dynamic-tool")
        ) {
          const tp = part as ToolPartLike;
          const name = toolNameOf(tp);
          if (
            (name === "create_dashboard" ||
              name === "edit_dashboard" ||
              name === "reset_dashboard") &&
            typeof tp.toolCallId === "string"
          ) {
            currentDashboardCalls.push({ id: tp.toolCallId, state: tp.state });
          } else if (
            JOURNAL_DATA_MUTATION_TOOLS.has(name) &&
            typeof tp.toolCallId === "string" &&
            tp.state === "output-available" &&
            !extractToolErrorOutput(tp.output)
          ) {
            currentCompletedMutations.push(tp.toolCallId);
          }
        }
      }
    }

    const newlyLive: string[] = [];
    let shouldRefreshData = false;
    if (!initialHistorySettledRef.current) {
      initialHistorySettledRef.current = true;
      for (const call of currentDashboardCalls) {
        liveToolCallIdsRef.current.add(call.id);
        if (
          call.state === "input-streaming" ||
          call.state === "input-available"
        ) {
          newlyLive.push(call.id);
        }
      }
      for (const id of currentCompletedMutations) {
        seenDataMutationsRef.current.add(id);
      }
    } else {
      for (const call of currentDashboardCalls) {
        if (!liveToolCallIdsRef.current.has(call.id)) {
          liveToolCallIdsRef.current.add(call.id);
          newlyLive.push(call.id);
        }
      }
      for (const id of currentCompletedMutations) {
        if (!seenDataMutationsRef.current.has(id)) {
          seenDataMutationsRef.current.add(id);
          shouldRefreshData = true;
        }
      }
    }

    if (shouldRefreshData) {
      triggerDataRefresh();
    }

    if (newlyLive.length > 0) {
      queueMicrotask(() => {
        setLiveToolCallIds((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const id of newlyLive) {
            if (!next[id]) {
              next[id] = true;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      });
    }
  }, [threadId, status, results, triggerDataRefresh]);

  function handleMarkAutoOpened(toolCallId: string) {
    setLiveToolCallIds((prev) => {
      if (!prev[toolCallId]) return prev;
      const next = { ...prev };
      delete next[toolCallId];
      return next;
    });
  }

  const visibleMessages = results.filter((m) => m.role !== "system");
  // The harness also shows "[Import]" notes as quiet rows; other system
  // messages ([Session], [Card], [Mentions], [App context]) stay hidden.
  const shownMessages = harness
    ? results.filter(
        (m) => m.role !== "system" || importRowFromNote(m.text ?? "") !== null,
      )
    : visibleMessages;
  const assistantMessages = visibleMessages.filter(
    (m) => m.role === "assistant",
  );
  const activeOrders = new Set(
    assistantMessages
      .filter((m) => m.status === "streaming" || m.status === "pending")
      .map((m) => m.order),
  );
  const latestAssistantOrder = assistantMessages.at(-1)?.order ?? -1;
  const lastSend = chatState.lastSend;
  const latestUser =
    lastSend && visibleMessages.find((m) => m.id === lastSend.messageId);
  const awaitingStart = Boolean(
    lastSend && (!latestUser || latestUser.order > latestAssistantOrder),
  );
  const queued = awaitingStart && lastSend?.queued === true;

  // Harness: the open session's latest finished reply has been seen, so clear
  // its unread marker. A hidden tab waits until the trader comes back.
  const markRead = useMutation(api.sessions.markRead);
  const latestFinishedReply = assistantMessages.findLast(
    (m) => m.status !== "streaming" && m.status !== "pending",
  )?.id;
  useEffect(() => {
    if (!inSession || !threadId) return;
    return whenVisible(document, () => {
      markRead({ journalId, threadId }).catch(() => {
        // Unread is a hint; a failed mark only leaves the dot on.
      });
    });
  }, [inSession, threadId, latestFinishedReply, journalId, markRead]);
  const isReplying =
    activeOrders.size > 0 || (awaitingStart && lastSend?.queued === false);
  const hasContext = Boolean(
    openContext.executionId || openContext.date || openContext.dashboardId,
  );

  /**
   * Sends one message the way every composer does: billing, open context,
   * session, mentions. Resolves true once sent (the composer then clears).
   */
  async function sendPrompt(
    text: string,
    mentions: Mention[] = [],
    attachments: SendableAttachment[] = [],
  ): Promise<boolean> {
    if ((!text && attachments.length === 0) || sending || !billing?.access)
      return false;
    if (inSession && !threadId) return false;
    setError(null);
    setSending(true);
    try {
      const contextPayload: {
        executionId?: Id<"executions">;
        date?: string;
        dashboardId?: string;
      } = {};
      if (openContext.executionId)
        contextPayload.executionId = openContext.executionId;
      if (openContext.date) contextPayload.date = openContext.date;
      if (openContext.dashboardId)
        contextPayload.dashboardId = openContext.dashboardId;

      const res = await sendMessage({
        journalId,
        prompt: text,
        ...(hasContext ? { context: contextPayload } : {}),
        ...(inSession && threadId ? { threadId } : {}),
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
      });
      onChatSent(res);
      return true;
    } catch (err) {
      captureWebError(err, "chat");
      // Attachment errors already name the file in plain words.
      setError(
        attachments.length > 0 ? plainError(err) : formatConvexError(err),
      );
      return false;
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (await sendPrompt(prompt.trim())) setPrompt("");
  }

  const isHistoryLoading =
    threadId === undefined ||
    (Boolean(threadId) &&
      status === "LoadingFirstPage" &&
      shownMessages.length === 0);
  const isEmptyConversation =
    expanded && !isHistoryLoading && shownMessages.length === 0;
  const activeComposerRequest = harness?.request ?? localDraftRequest;

  return (
    <section
      data-chat-empty={isEmptyConversation ? "true" : undefined}
      className={cn(
        "tw flex min-h-0 min-w-0 flex-1 flex-col",
        isEmptyConversation && "overflow-y-auto overscroll-contain",
      )}
      aria-label="Journal conversation"
    >
      <div
        className={cn(
          "flex flex-wrap items-center gap-2 px-3 pt-1 text-xs text-muted-foreground empty:hidden",
          expanded && "sr-only",
        )}
        role="status"
      >
        {!expanded && hasContext && (
          <span className="truncate">
            {[
              openContext.date && `Day ${openContext.date}`,
              openContext.executionId &&
                `Trade ${openContext.executionId.slice(0, 8)}…`,
              openContext.dashboardId && "Dashboard",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {isReplying && <span>Vayu is replying…</span>}
        {queued && <span>Message queued</span>}
      </div>
      <div
        id="vayu-chat-conversation"
        className={cn(
          "relative flex flex-col [&[hidden]]:hidden",
          isEmptyConversation ? "mt-auto shrink-0" : "min-h-0 flex-1",
        )}
        hidden={!expanded}
      >
        {hasContext ? (
          <div className="flex max-h-24 shrink-0 flex-wrap items-center gap-1.5 overflow-auto border-b border-border/70 px-4 py-2 text-xs text-muted-foreground">
            {(
              [
                ["date", openContext.date],
                ["executionId", openContext.executionId],
                ["dashboardId", openContext.dashboardId],
              ] as const
            ).map(([key, value]) =>
              value ? (
                <span
                  className="inline-flex items-center rounded-full border border-border/80 bg-secondary/75 pl-2.5 pr-1 text-xs text-foreground"
                  key={key}
                  title={value}
                >
                  <button
                    type="button"
                    data-slot="button"
                    className="rounded-full py-1 pr-1 text-xs font-medium text-foreground transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={async () => {
                      if (await onOpenContext?.(key)) revealWorkspace();
                    }}
                  >
                    {key === "date"
                      ? `Day · ${value}`
                      : key === "executionId"
                        ? `Trade · ${value.slice(0, 8)}…`
                        : `Dashboard · ${value.slice(0, 10)}…`}
                  </button>
                  {onClearContext && (
                    <Button
                      variant="ghost"
                      type="button"
                      size="icon-xs"
                      className="size-5 rounded-full text-muted-foreground hover:text-foreground"
                      aria-label={`Remove ${key === "date" ? "day" : key === "executionId" ? "trade" : "dashboard"} context`}
                      onClick={() => onClearContext(key)}
                    >
                      <X className="size-3" />
                    </Button>
                  )}
                </span>
              ) : null,
            )}
            <details className="group open:w-full">
              <summary className="cursor-pointer list-none text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                Details
              </summary>
              <div className="mt-1.5 flex flex-col gap-1 text-[11px] text-muted-foreground">
                {Object.entries(openContext).map(([key, value]) =>
                  value ? (
                    <span key={key} className="font-mono break-all">
                      {key}: {value}
                    </span>
                  ) : null,
                )}
                <span>
                  Sent with your next message, including selections retained
                  from other tabs.
                </span>
              </div>
            </details>
          </div>
        ) : null}
        {status === "CanLoadMore" && !isEmptyConversation ? (
          <div className="flex justify-center pt-2">
            <Button
              variant="ghost"
              type="button"
              size="xs"
              className="rounded-full text-muted-foreground hover:text-foreground"
              onClick={() => loadMore(30)}
            >
              Load older messages
            </Button>
          </div>
        ) : null}

        <div
          data-chat-history
          className={cn(
            "flex flex-col overscroll-contain px-4 md:px-5",
            isEmptyConversation
              ? "items-center pt-6 pb-4 text-center"
              : "min-h-0 flex-1 gap-5 overflow-x-hidden overflow-y-auto py-5",
          )}
          ref={historyRef}
          onScroll={() => {
            const el = historyRef.current;
            if (!expanded || !el || isEmptyConversation) return;
            scrollPosition.current = el.scrollTop;
            followRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            if (followRef.current) setNewReply(false);
          }}
        >
          {isHistoryLoading ? (
            <div className="text-sm text-muted-foreground">
              Loading conversation…
            </div>
          ) : shownMessages.length === 0 ? (
            <div className="mx-auto flex w-full max-w-[46rem] flex-col items-center text-center">
              <VayuMascot className="mb-3 size-7 text-primary" />
              <h3 className="m-0 text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-foreground">
                Ask about your journal
              </h3>
              <p className="mt-1.5 mb-0 text-[13px] leading-relaxed text-muted-foreground">
                Review a week, log a trade, or reshape your live dashboard.
              </p>

            </div>
          ) : (
            shownMessages.map((m) => {
              const toolParts = (m.parts ?? []).filter(
                (p): p is typeof p & ToolPartLike =>
                  typeof p.type === "string" &&
                  (p.type.startsWith("tool-") || p.type === "dynamic-tool"),
              );
              const dashboardParts = toolParts.filter((tp) => {
                const name = toolNameOf(tp);
                return (
                  name === "create_dashboard" ||
                  name === "edit_dashboard" ||
                  name === "reset_dashboard"
                );
              });
              const isQueued = queued && m.id === lastSend?.messageId;
              const bodyText =
                m.text ||
                (m.parts ?? [])
                  .filter(
                    (p): p is { type: "text"; text: string } =>
                      p.type === "text" && typeof p.text === "string",
                  )
                  .map((p) => p.text)
                  .join("");

              if (m.role === "system") {
                const row = importRowFromNote(m.text ?? "");
                return row ? <ImportNoteRow key={m.key} row={row} /> : null;
              }

              if (m.role === "user") {
                const msgAttachments = byMessage.get(m.id) ?? [];
                const showBody =
                  Boolean(bodyText) &&
                  !isAutoAttachmentText(bodyText, msgAttachments);
                return (
                  <div
                    key={m.key}
                    className="flex max-w-[85%] shrink-0 flex-col items-end gap-1.5 self-end"
                  >
                    {msgAttachments.length > 0 && (
                      <MessageAttachments attachments={msgAttachments} />
                    )}
                    {showBody && (
                      <div className="rounded-[10px] bg-secondary px-3.5 py-2 text-[14px] leading-[1.5] whitespace-pre-wrap text-foreground wrap-anywhere">
                        {bodyText}
                      </div>
                    )}
                    {(isQueued || showBody) && (
                      <div className="flex items-center gap-2 px-0.5">
                        {isQueued && (
                          <span className="text-xs text-muted-foreground">
                            Queued — waiting for the current reply
                          </span>
                        )}
                        {showBody && <CopyButton text={bodyText} />}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={m.key}
                  className="flex min-w-0 max-w-full shrink-0 flex-col gap-2"
                >
                  {harness ? (
                    <HarnessActivity
                      messageKey={m.key}
                      status={m.status}
                      hasBody={Boolean(bodyText)}
                      toolParts={toolParts}
                    />
                  ) : (
                    <AssistantStatusLine
                      status={m.status}
                      hasBody={Boolean(bodyText)}
                      toolParts={toolParts}
                    />
                  )}
                  {bodyText && (
                    <div className="vayu-chat-markdown min-w-0 overflow-x-auto text-[15px] leading-[1.55] text-foreground wrap-anywhere">
                      <MarkDownRenderer
                        textMarkdown={bodyText}
                        variant="clear"
                      />
                    </div>
                  )}

                  {dashboardParts.map((tp, idx) => {
                    const name = toolNameOf(tp);
                    const callId = tp.toolCallId ?? `${m.key}-${idx}`;
                    if (
                      tp.state === "input-streaming" ||
                      tp.state === "input-available"
                    ) {
                      return (
                        <div
                          key={callId}
                          className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground"
                        >
                          {name === "create_dashboard"
                            ? "Creating live dashboard…"
                            : name === "reset_dashboard"
                              ? "Resetting dashboard…"
                              : "Updating dashboard…"}
                        </div>
                      );
                    }
                    if (tp.state === "output-error") {
                      return (
                        <div
                          key={callId}
                          className="rounded-lg border border-loss/25 bg-loss-soft px-3.5 py-2.5 text-xs text-loss"
                        >
                          {tp.errorText || "Dashboard tool call failed."}
                        </div>
                      );
                    }
                    if (tp.state === "output-available") {
                      const toolErr = extractToolErrorOutput(tp.output);
                      if (toolErr) {
                        return (
                          <div
                            key={callId}
                            className="rounded-lg border border-loss/25 bg-loss-soft px-3.5 py-2.5 text-xs text-loss"
                          >
                            {toolErr}
                          </div>
                        );
                      }
                      if (typeof tp.output === "string" && billing?.access) {
                        const canAutoOpen = Boolean(liveToolCallIds[callId]);
                        return (
                          <ChatDashboardArtifactCard
                            key={callId}
                            toolCallId={callId}
                            toolName={name}
                            response={tp.output}
                            shouldAutoOpen={canAutoOpen}
                            activeDashboardId={activeDashboardId}
                            onOpenDashboard={async (id) => {
                              if (await onOpenDashboard(id)) revealWorkspace();
                            }}
                            onMarkAutoOpened={handleMarkAutoOpened}
                          />
                        );
                      }
                    }
                    return null;
                  })}

                  {/* Approval cards (backend.md §7.13, §7.18): one per
                      set_trade_limit or propose_pattern call that created a
                      proposal, and one per save card at its first staged
                      write. ProposalCard branches on proposal.kind. */}
                  {toolParts.map((tp, idx) => {
                    const proposalId = cardProposalIdOf(toolNameOf(tp), tp);
                    if (!proposalId) return null;
                    return (
                      <JournalErrorBoundary
                        key={tp.toolCallId ?? `${m.key}-proposal-${idx}`}
                        label="Approval card"
                      >
                        <ProposalCard proposalId={proposalId} />
                      </JournalErrorBoundary>
                    );
                  })}

                  {toolParts.map((tp, idx) => {
                    if (toolNameOf(tp) !== "create_workbook") return null;
                    const workbookId = workbookIdOf(tp);
                    if (!workbookId) return null;
                    return (
                      <JournalErrorBoundary
                        key={tp.toolCallId ?? `${m.key}-workbook-${idx}`}
                        label="Workbook"
                      >
                        <WorkbookCard workbookId={workbookId} />
                      </JournalErrorBoundary>
                    );
                  })}

                  {/* Inline charts (backend.md §7.15): one card per
                      show_chart call that started a chart. */}
                  {toolParts.map((tp, idx) => {
                    if (toolNameOf(tp) !== "show_chart") return null;
                    const chartId = chartIdOf(tp);
                    if (!chartId) return null;
                    return (
                      <JournalErrorBoundary
                        key={tp.toolCallId ?? `${m.key}-chart-${idx}`}
                        label="Chart"
                      >
                        <ChartCard chartId={chartId} />
                      </JournalErrorBoundary>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {newReply && !isEmptyConversation ? (
          <div className="flex shrink-0 justify-center border-t border-border/60 bg-background px-4 py-2">
            <Button
              variant="secondary"
              size="sm"
              className="rounded-full shadow-xs"
              type="button"
              onClick={() => {
                const el = historyRef.current;
                if (el) el.scrollTop = el.scrollHeight;
                followRef.current = true;
                setNewReply(false);
              }}
            >
              New reply ↓
            </Button>
          </div>
        ) : null}
      </div>
      {error ? (
        <div
          className="mx-4 my-1 rounded-lg bg-loss-soft px-3 py-2 text-xs text-loss"
          role="alert"
        >
          {error}
        </div>
      ) : null}
      {harness ? (
        <SessionComposer
          session={harness.session}
          selectSession={harness.selectSession}
          request={activeComposerRequest}
          onRequestHandled={() => {
            if (harness.request) harness.onRequestHandled?.();
            else setLocalDraftRequest(null);
          }}
          send={sendPrompt}
          onSent={onChatSent}
          disabled={!billing?.access || (inSession && !threadId)}
        />
      ) : (
        <form
          onSubmit={handleSubmit}
          className={cn(
            "shrink-0 p-1.5",
            expanded &&
              "px-4 pt-1 pb-[max(0.875rem,env(safe-area-inset-bottom))]",
          )}
        >
          <label className="sr-only" htmlFor="chat-prompt">
            Message Vayu
          </label>
          <div
            className={cn(
              "rounded-[10px] transition-colors focus-within:ring-2 focus-within:ring-ring/20",
              expanded &&
                "border border-border bg-card-elevated px-3.5 pt-3 pb-2.5 dark:bg-card focus-within:border-ring/40",
            )}
          >
            <Textarea
              className="max-h-36 min-h-10 w-full resize-none border-0 bg-transparent p-0 text-[15px] leading-relaxed shadow-none focus-visible:ring-0"
              id="chat-prompt"
              ref={composerRef}
              rows={1}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  window.matchMedia("(min-width: 768px)").matches
                ) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={
                openContext.executionId
                  ? "Add context to this trade…"
                  : openContext.dashboardId
                    ? "Ask about this dashboard…"
                    : "Ask about your journal…"
              }
            />
            <div className="mt-2 flex items-center justify-end gap-2">
              <Button
                size="icon"
                type="submit"
                className="size-8 rounded-full bg-primary text-primary-foreground hover:bg-primary-hover disabled:bg-primary/35 disabled:text-primary-foreground/75 disabled:opacity-100 max-md:size-11"
                aria-label={sending ? "Sending message" : "Send message"}
                disabled={sending || !billing?.access || !prompt.trim()}
              >
                <ArrowUp className="size-4" />
              </Button>
            </div>
          </div>
        </form>
      )}
      {isEmptyConversation ? (
        <div data-chat-empty-footer className="mb-auto shrink-0 px-4 pt-2 pb-6 md:px-5">
          <div className="mx-auto w-full max-w-[46rem]">
              <div data-chat-suggestions className="mt-1 flex w-full flex-col items-start gap-1">
                {[
                  {
                    label: "Review this week",
                    icon: CalendarRange,
                    text: `Review my trading week starting ${selectedWeek ?? "this Monday"}.`,
                  },
                  {
                    label: "Show monthly P&L",
                    icon: TrendingUp,
                    text: "Switch my dashboard to monthly P&L",
                  },
                  {
                    label: "Plot my daily trade count",
                    icon: BarChart3,
                    text: "Remove P&L and plot how many trades I took each day as a line graph",
                  },
                  {
                    label: "Add a trade note",
                    icon: StickyNote,
                    text: "Add a note to this trade: ",
                    disabled: !openContext.executionId,
                  },
                ].map(({ label, text, disabled, icon: SuggestionIcon }) => (
                  <button
                    key={label}
                    data-slot="button"
                    type="button"
                    className="flex min-h-8 max-w-full items-center gap-2.5 rounded-md border-0 bg-transparent px-0 py-1.5 text-left text-[13px] leading-relaxed font-normal text-muted-foreground shadow-none transition-colors duration-(--duration-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11"
                    disabled={disabled}
                    title={disabled ? "Open a trade first to add a note" : undefined}
                    onClick={() => prefill(text)}
                  >
                    <SuggestionIcon className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    <span className="min-w-0 wrap-anywhere">{label}</span>
                  </button>
                ))}
              </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Harness tool rows for one assistant message (backend.md §7.14). */
function HarnessActivity({
  messageKey,
  status,
  hasBody,
  toolParts,
}: {
  messageKey: string;
  status: string;
  hasBody: boolean;
  toolParts: ToolPartLike[];
}) {
  const rows = rowsFor(toolParts, messageKey);
  const line = activityLine(status, hasBody, rows);
  if (rows.length === 0 && !line) return null;
  return <ToolActivity rows={rows} line={line} />;
}
