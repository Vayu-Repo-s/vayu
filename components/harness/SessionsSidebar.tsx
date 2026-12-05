"use client";

import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import {
  Archive,
  ArchiveRestore,
  Bell,
  BookOpen,
  Brain,
  Calendar,
  CalendarRange,
  ChevronRight,
  ListChecks,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  SquarePen,
  Table2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { istDateTime } from "@/components/JournalUI";
import { JournalSwitcher } from "@/components/JournalSwitcher";
import { SidebarMarkets } from "@/components/SidebarMarkets";
import {
  SidebarToggleButton,
  type SidebarToggleState,
} from "@/components/SidebarToggle";
import type { MemoryCounts } from "@/components/harness/useMemory";
import type { Session, SessionsState } from "@/components/harness/useSessions";
import { cn } from "@/lib/utils";
import { addDays, defaultReviewWeek, formatDateRange, formatShortDate, todayIst } from "@/lib/vayu";

const MAX_SESSION_TITLE = 80;

const KIND_META: Record<
  Session["kind"],
  { label: string; Icon: typeof BookOpen }
> = {
  general: { label: "General", Icon: BookOpen },
  today: { label: "Today", Icon: Calendar },
  week_review: { label: "Week review", Icon: CalendarRange },
  topic: { label: "Topic", Icon: MessageCircle },
};

function normalizeTitle(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function SessionsSidebar({
  sessionsState,
  sidebarToggle,
  mode,
  onCloseMobile,
  memoryCounts = null,
  memoryOpen = false,
  onOpenMemory,
  sheetOpen = false,
  onOpenSheet,
  automationsHref,
  automationsOpen = false,
  workbookOpen = false,
  onGettingStarted,
}: {
  sessionsState: SessionsState;
  sidebarToggle: SidebarToggleState;
  mode: "desktop" | "mobile";
  onCloseMobile?: () => void;
  memoryCounts?: MemoryCounts | null;
  memoryOpen?: boolean;
  onOpenMemory?: () => void;
  sheetOpen?: boolean;
  onOpenSheet?: () => void;
  automationsHref?: string;
  automationsOpen?: boolean;
  workbookOpen?: boolean;
  onGettingStarted?: (trigger: HTMLButtonElement) => void;
}) {
  const {
    sessions,
    archived,
    hasArchived,
    showArchived,
    setShowArchived,
    activeThreadId,
    select,
    openToday,
    openWeekReview,
    create,
    rename,
    setArchived,
    pending,
    error,
    clearError,
  } = sessionsState;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusIdRef = useRef<string | null>(null);
  const renameId = useId();

  function startRename(session: Session) {
    pendingFocusIdRef.current = session.threadId;
    setEditingId(session.threadId);
    setDraftTitle(session.title);
  }

  function cancelRename() {
    pendingFocusIdRef.current = null;
    setEditingId(null);
    setDraftTitle("");
  }

  async function submitRename(event: FormEvent, session: Session) {
    event.preventDefault();
    if (pending) return;
    const normalized = normalizeTitle(draftTitle);
    if (!normalized || normalized.length > MAX_SESSION_TITLE) {
      renameInputRef.current?.focus();
      return;
    }
    if (normalized === session.title) {
      cancelRename();
      return;
    }
    await rename(session.threadId, normalized);
    cancelRename();
  }

  function handleSelectSession(threadId: string) {
    select(threadId);
    if (mode === "mobile") onCloseMobile?.();
  }

  function handleOpenToday() {
    const today = todayIst();
    const existing = sessions?.find(
      (s) => s.kind === "today" && s.date === today,
    );
    if (mode === "mobile" && existing && existing.threadId === activeThreadId) {
      onCloseMobile?.();
    }
    void openToday();
  }

  function handleOpenWeekReview() {
    const weekMonday = defaultReviewWeek(todayIst());
    const existing = sessions?.find(
      (s) => s.kind === "week_review" && s.date === weekMonday,
    );
    if (mode === "mobile" && existing && existing.threadId === activeThreadId) {
      onCloseMobile?.();
    }
    void openWeekReview();
  }

  const showArchivedToggle = showArchived || hasArchived === true;
  const navRowClass =
    "flex h-7 w-full items-center gap-2 rounded-md border-0 bg-transparent px-2 text-start text-[13px] font-normal text-sidebar-foreground no-underline shadow-none transition-colors duration-(--duration-instant) hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 max-md:h-11";

  return (
    <div className="tw flex min-h-0 flex-1 flex-col bg-sidebar text-sidebar-foreground [@media(max-height:620px)]:overflow-y-auto">
      {/* Top bar: journal switcher + New session icon + collapse (desktop) or close (mobile drawer) */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 px-2 max-md:h-12">
        <div className="vayu-harness-switcher min-w-0 flex-1">
          <JournalSwitcher />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={pending}
                onClick={() => void create()}
                aria-label="New session"
                className="size-7 shrink-0 rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-accent-foreground max-md:size-11"
              >
                <SquarePen className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">New session</TooltipContent>
          </Tooltip>
          {mode === "desktop" ? (
            <SidebarToggleButton {...sidebarToggle} variant="sidebar" />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-11 shrink-0 rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-accent-foreground"
              aria-label="Close sessions sidebar"
              onClick={onCloseMobile}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Scrollable navigation, sessions list, archived section, Memory & Sheet */}
      <div className="flex flex-col gap-3 px-2 pt-0.5 pb-2.5 [@media(min-height:621px)]:min-h-0 [@media(min-height:621px)]:flex-1 [@media(min-height:621px)]:overflow-y-auto">
        {/* Primary borderless nav rows */}
        <nav aria-label="Workspace navigation" className="grid shrink-0 gap-0.5">
          <button
            type="button"
            data-slot="button"
            disabled={pending}
            onClick={handleOpenToday}
            title="Open today's IST session"
            className={navRowClass}
          >
            <Calendar
              className="size-[15px] shrink-0 text-sidebar-muted"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="truncate">Today</span>
          </button>
          <button
            type="button"
            data-slot="button"
            disabled={pending}
            onClick={handleOpenWeekReview}
            title="Open this week's review session"
            className={navRowClass}
          >
            <CalendarRange
              className="size-[15px] shrink-0 text-sidebar-muted"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="truncate">Week review</span>
          </button>
          {automationsHref && (
            <Link
              href={automationsHref}
              aria-current={automationsOpen ? "page" : undefined}
              onNavigate={onCloseMobile}
              className={cn(
                navRowClass,
                automationsOpen &&
                  "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
              )}
            >
              <Bell
                className={cn(
                  "size-[15px] shrink-0",
                  automationsOpen
                    ? "text-sidebar-accent-foreground"
                    : "text-sidebar-muted",
                )}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="truncate">Automations</span>
            </Link>
          )}
          {onGettingStarted && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={(event) => onGettingStarted(event.currentTarget)}
              className={navRowClass}
            >
              <ListChecks className="size-[15px] shrink-0 text-sidebar-muted" strokeWidth={1.75} aria-hidden />
              <span className="truncate">Getting started</span>
            </button>
          )}
        </nav>

        {/* Inline action errors */}
        {error && (
          <div
            role="alert"
            className="flex shrink-0 items-start justify-between gap-2 rounded-lg border border-loss/25 bg-loss-soft px-2.5 py-2 text-xs leading-snug text-loss"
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

        <section aria-label="Sessions" className="grid gap-1">
          <div className="flex h-6 items-center justify-between px-2">
            <h2 className="m-0 text-xs font-medium text-sidebar-muted">
              Sessions
            </h2>
          </div>

          {sessions === undefined ? (
            <div
              role="status"
              aria-label="Loading sessions"
              className="grid gap-0.5"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="flex h-7 items-center px-2">
                  <Skeleton className="h-3.5 w-32 bg-accent/80" />
                </div>
              ))}
              <span className="sr-only">Loading sessions</span>
            </div>
          ) : sessions.length === 0 ? (
            <p className="m-0 px-2 py-1 text-xs text-sidebar-muted">
              No active sessions yet.
            </p>
          ) : (
            <ul className="m-0 grid list-none gap-0.5 p-0">
              {sessions.map((session) => (
                <li key={session.threadId}>
                  <SessionRow
                    session={session}
                    isActive={!automationsOpen && !workbookOpen && session.threadId === activeThreadId}
                    isEditing={editingId === session.threadId}
                    draftTitle={draftTitle}
                    renameInputId={`${renameId}-${session.threadId}`}
                    renameInputRef={renameInputRef}
                    pendingFocusIdRef={pendingFocusIdRef}
                    pending={pending}
                    onSelect={handleSelectSession}
                    onStartRename={startRename}
                    onCancelRename={cancelRename}
                    onDraftChange={setDraftTitle}
                    onSubmitRename={submitRename}
                    onSetArchived={(threadId, archived) => {
                      void setArchived(threadId, archived);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Archived sessions disclosure */}
        {showArchivedToggle && (
          <section aria-label="Archived sessions" className="grid gap-1">
            <button
              type="button"
              data-slot="button"
              aria-expanded={showArchived}
              onClick={() => setShowArchived(!showArchived)}
              className="flex h-7 w-full items-center gap-1.5 rounded-md border-0 bg-transparent px-2 text-left text-xs font-medium text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-11"
            >
              <ChevronRight
                className={cn(
                  "size-3.5 shrink-0 transition-transform",
                  showArchived && "rotate-90",
                )}
                aria-hidden="true"
              />
              <span>Archived</span>
              {showArchived && archived !== undefined && (
                <span className="text-[11px] font-normal tabular-nums">
                  ({archived.length})
                </span>
              )}
            </button>

            {showArchived && (
              <>
                {archived === undefined ? (
                  <div
                    role="status"
                    aria-label="Loading archived sessions"
                    className="grid gap-0.5"
                  >
                    {[0, 1].map((idx) => (
                      <div key={idx} className="flex h-7 items-center px-2">
                        <Skeleton className="h-3.5 w-28 bg-accent/80" />
                      </div>
                    ))}
                    <span className="sr-only">Loading archived sessions</span>
                  </div>
                ) : archived.length === 0 ? (
                  <p className="m-0 px-2 py-1 text-xs text-sidebar-muted">
                    No archived sessions.
                  </p>
                ) : (
                  <ul className="m-0 grid list-none gap-0.5 p-0">
                    {archived.map((session) => (
                      <li key={session.threadId}>
                        <SessionRow
                          session={session}
                          isActive={!automationsOpen && !workbookOpen && session.threadId === activeThreadId}
                          isEditing={editingId === session.threadId}
                          draftTitle={draftTitle}
                          renameInputId={`${renameId}-${session.threadId}`}
                          renameInputRef={renameInputRef}
                          pendingFocusIdRef={pendingFocusIdRef}
                          pending={pending}
                          onSelect={handleSelectSession}
                          onStartRename={startRename}
                          onCancelRename={cancelRename}
                          onDraftChange={setDraftTitle}
                          onSubmitRename={submitRename}
                          onSetArchived={(threadId, nextArchived) => {
                            void setArchived(threadId, nextArchived);
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        )}

        {(onOpenMemory || onOpenSheet) && (
          <section aria-label="Workspace" className="grid gap-0.5">
            <div className="flex h-6 items-center px-2">
              <h2 className="m-0 text-xs font-medium text-sidebar-muted">
                Workspace
              </h2>
            </div>
            {onOpenMemory && (
              <button
                type="button"
                data-slot="button"
                aria-current={memoryOpen ? "true" : undefined}
                onClick={onOpenMemory}
                title={
                  memoryCounts === null
                    ? "Memory"
                    : `Memory · Rules ${memoryCounts.rules} · Patterns ${memoryCounts.patterns}`
                }
                className={cn(
                  navRowClass,
                  "justify-between",
                  memoryOpen &&
                    "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Brain
                    className={cn(
                      "size-[15px] shrink-0",
                      memoryOpen
                        ? "text-sidebar-accent-foreground"
                        : "text-sidebar-muted",
                    )}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  {memoryCounts === null ? (
                    <>
                      <Skeleton className="h-3.5 w-24 bg-accent/80" />
                      <span className="sr-only">Loading memory</span>
                    </>
                  ) : (
                    <span className="truncate tabular-nums">
                      Rules · {memoryCounts.rules} · Patterns · {memoryCounts.patterns}
                    </span>
                  )}
                </span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-sidebar-muted"
                  aria-hidden="true"
                />
              </button>
            )}
            {onOpenSheet && (
              <button
                type="button"
                data-slot="button"
                aria-current={sheetOpen ? "true" : undefined}
                onClick={onOpenSheet}
                className={cn(
                  navRowClass,
                  "justify-between",
                  sheetOpen &&
                    "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Table2
                    className={cn(
                      "size-[15px] shrink-0",
                      sheetOpen
                        ? "text-sidebar-accent-foreground"
                        : "text-sidebar-muted",
                    )}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="truncate">Sheet</span>
                </span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-sidebar-muted"
                  aria-hidden="true"
                />
              </button>
            )}
          </section>
        )}
      </div>

      {/* Separated markets footer directly on sidebar surface */}
      <div className="shrink-0 border-t border-sidebar-border px-3 py-2.5 [@media(max-height:620px)]:mt-auto">
        <SidebarMarkets />
      </div>
    </div>
  );
}

function SessionRow({
  session,
  isActive,
  isEditing,
  draftTitle,
  renameInputId,
  renameInputRef,
  pendingFocusIdRef,
  pending,
  onSelect,
  onStartRename,
  onCancelRename,
  onDraftChange,
  onSubmitRename,
  onSetArchived,
}: {
  session: Session;
  isActive: boolean;
  isEditing: boolean;
  draftTitle: string;
  renameInputId: string;
  renameInputRef: React.RefObject<HTMLInputElement | null>;
  pendingFocusIdRef: React.MutableRefObject<string | null>;
  pending: boolean;
  onSelect: (threadId: string) => void;
  onStartRename: (session: Session) => void;
  onCancelRename: () => void;
  onDraftChange: (value: string) => void;
  onSubmitRename: (event: FormEvent, session: Session) => Promise<void>;
  onSetArchived: (threadId: string, archived: boolean) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { label: metaLabel, Icon: KindIcon } = KIND_META[session.kind];
  const today = todayIst();
  const isTodaySession = session.kind === "today" && session.date === today;
  // A day session is "Today" only on its own date; older ones are just days.
  const kindLabel =
    session.kind === "today" && session.date && !isTodaySession
      ? "Day"
      : metaLabel;
  // Keep meaningful dates visible on compact rows even if a date-bound session is renamed.
  const compactDateHint =
    session.kind === "today" && session.date
      ? isTodaySession
        ? "Today"
        : session.title.includes(formatShortDate(session.date).slice(4))
          ? null
          : formatShortDate(session.date).slice(4)
      : session.kind === "week_review" && session.date
        ? session.title.includes(formatShortDate(session.date).slice(4))
          ? null
          : formatShortDate(session.date).slice(4)
        : null;
  const accessibleDetails = [
    kindLabel,
    session.kind === "today" && session.date
      ? `${formatShortDate(session.date)} ${session.date.slice(0, 4)} IST`
      : session.kind === "week_review" && session.date
        ? `${formatDateRange(session.date, addDays(session.date, 6))} IST`
        : `Active ${istDateTime(session.lastActivityAt)}`,
    session.replyRunning ? "Replying" : null,
    session.unread ? "Unread" : null,
    session.archived ? "Archived" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  if (isEditing) {
    const normalizedLength = normalizeTitle(draftTitle).length;
    return (
      <form
        onSubmit={(e) => void onSubmitRename(e, session)}
        className="rounded-md border border-ring/40 bg-card-elevated p-2"
      >
        <label className="sr-only" htmlFor={renameInputId}>
          Rename {session.title}
        </label>
        <Input
          ref={renameInputRef}
          id={renameInputId}
          value={draftTitle}
          maxLength={MAX_SESSION_TITLE}
          disabled={pending}
          autoFocus
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onCancelRename();
            }
          }}
          className="h-8 text-[13px]"
        />
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {normalizedLength >= 65
              ? `${normalizedLength}/${MAX_SESSION_TITLE}`
              : ""}
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={pending}
              onClick={onCancelRename}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="xs"
              disabled={pending || !normalizeTitle(draftTitle)}
            >
              Save
            </Button>
          </div>
        </div>
      </form>
    );
  }

  return (
    <div
      className={cn(
        "group relative flex items-center rounded-md transition-colors duration-(--duration-instant)",
        isActive
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-hover hover:text-sidebar-accent-foreground",
      )}
    >
      <button
        type="button"
        data-slot="button"
        aria-current={isActive ? "page" : undefined}
        title={`${session.title} · ${accessibleDetails}`}
        onClick={() => onSelect(session.threadId)}
        className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border-0 bg-transparent pr-1 pl-2 text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-11"
      >
        <KindIcon
          className={cn(
            "size-[15px] shrink-0",
            isActive ? "text-sidebar-accent-foreground" : "text-sidebar-muted",
          )}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-[13px]",
            isActive || session.unread ? "font-medium" : "font-normal",
            session.archived && "text-sidebar-muted",
          )}
        >
          {session.title}
        </span>
        {(session.replyRunning || session.unread || compactDateHint) && (
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
            {session.replyRunning ? (
              <span className="inline-flex items-center gap-1 font-medium text-link">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
                />
                <span className="vayu-status-shimmer">Replying…</span>
              </span>
            ) : (
              <>
                {compactDateHint && (
                  <span className="text-sidebar-muted">{compactDateHint}</span>
                )}
                {session.unread && (
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-primary"
                  />
                )}
              </>
            )}
          </span>
        )}
        <span className="sr-only">, {accessibleDetails}</span>
      </button>

      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Session actions for ${session.title}`}
            className={cn(
              "mr-0.5 size-6 shrink-0 rounded-md text-sidebar-muted transition-opacity max-md:mr-0 max-md:size-11 hover:bg-sidebar-hover hover:text-sidebar-accent-foreground",
              isActive || menuOpen
                ? "opacity-100"
                : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100",
            )}
          >
            <MoreHorizontal className="size-3.5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="tw w-40"
          onCloseAutoFocus={(event) => {
            if (pendingFocusIdRef.current === session.threadId) {
              event.preventDefault();
              pendingFocusIdRef.current = null;
              renameInputRef.current?.focus();
              renameInputRef.current?.select();
            }
          }}
        >
          <DropdownMenuItem
            disabled={pending}
            onSelect={() => onStartRename(session)}
          >
            <Pencil />
            Rename
          </DropdownMenuItem>
          {session.kind !== "general" && (
            <DropdownMenuItem
              disabled={pending}
              onSelect={() =>
                onSetArchived(session.threadId, !session.archived)
              }
            >
              {session.archived ? <ArchiveRestore /> : <Archive />}
              {session.archived ? "Unarchive" : "Archive"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
