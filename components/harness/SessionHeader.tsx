"use client";

import type { RefObject } from "react";
import { PanelLeft, PanelLeftOpen, PanelRight, PanelRightClose } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  SIDEBAR_ID,
  type SidebarToggleState,
} from "@/components/SidebarToggle";
import { istDateTime } from "@/components/JournalUI";
import { UserMenu } from "@/components/UserMenu";
import type { Session } from "@/components/harness/useSessions";
import { addDays, formatDateRange, formatShortDate } from "@/lib/vayu";

export function SessionHeader({
  automationsOpen = false,
  session,
  activeThreadId,
  sidebarToggle,
  onOpenMobileDrawer,
  onUnarchive,
  pending = false,
  onPreferences,
  panelOpen = false,
  panelTab = "dashboard",
  onTogglePanel,
  panelId,
  panelToggleRef,
  mobileToggleRef,
}: {
  automationsOpen?: boolean;
  session: Session | null | undefined;
  activeThreadId: string | null;
  sidebarToggle: SidebarToggleState;
  onOpenMobileDrawer: () => void;
  onUnarchive?: (threadId: string) => Promise<void>;
  pending?: boolean;
  onPreferences?: () => void;
  panelOpen?: boolean;
  panelTab?: "dashboard" | "sheet" | "memory";
  onTogglePanel?: () => void;
  panelId?: string;
  panelToggleRef?: RefObject<HTMLButtonElement | null>;
  mobileToggleRef?: RefObject<HTMLButtonElement | null>;
}) {
  const isLoading = activeThreadId === null || session === undefined;
  const panelLabel =
    panelTab === "memory"
      ? "Memory"
      : panelTab === "sheet"
        ? "Sheet"
        : "Dashboard";
  const panelLabelLower = `${panelLabel.toLowerCase()} panel`;

  return (
    <header className="tw flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-background px-3 py-1 md:h-10 md:min-h-10 md:py-0 md:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* Mobile drawer toggle (<768px) */}
        <Button
          ref={mobileToggleRef}
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-11 shrink-0 text-muted-foreground hover:text-foreground md:hidden"
          aria-label="Open sessions sidebar"
          onClick={onOpenMobileDrawer}
        >
          <PanelLeft className="size-4" aria-hidden="true" />
        </Button>

        {/* Desktop/tablet reopen button when sidebar is collapsed */}
        {sidebarToggle.collapsed && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                data-sidebar-toggle="reopen"
                className="hidden size-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground md:inline-flex"
                aria-label="Open sidebar"
                aria-expanded={false}
                aria-controls={SIDEBAR_ID}
                aria-keyshortcuts="Meta+B Control+B"
                onClick={sidebarToggle.toggle}
              >
                <PanelLeftOpen className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Open sidebar{" "}
              <kbd className="ms-1 font-sans opacity-70">
                {sidebarToggle.shortcut}
              </kbd>
            </TooltipContent>
          </Tooltip>
        )}

        {/* Session title and IST / en-IN date metadata */}
        <div className="min-w-0 flex-1">
          {automationsOpen ? null : isLoading ? (
            <div
              role="status"
              aria-label="Loading session"
              className="flex flex-col gap-1 md:flex-row md:items-center md:gap-2"
            >
              <Skeleton className="h-3.5 w-28 bg-accent" />
              <Skeleton className="h-3 w-24 bg-accent/70" />
              <span className="sr-only">Loading session</span>
            </div>
          ) : session === null ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  tabIndex={0}
                  title="Session not found · This link isn't available in the open journal."
                  className="flex min-w-0 flex-col rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:flex-row md:items-center md:gap-2"
                >
                  <h1 className="m-0 shrink-0 truncate text-[13px] font-medium text-foreground">
                    Session not found
                  </h1>
                  <p className="m-0 min-w-0 truncate text-xs text-muted-foreground">
                    This link isn&apos;t available in the open journal.
                  </p>
                </div>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="start">
                This link isn&apos;t available in the open journal.
              </TooltipContent>
            </Tooltip>
          ) : (
            <SessionContextMetadata session={session} />
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {!automationsOpen && session && session.archived && onUnarchive && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => void onUnarchive(session.threadId)}
            className="h-7 px-2.5 text-xs max-md:h-11"
          >
            Unarchive
          </Button>
        )}
        {onTogglePanel && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                ref={panelToggleRef}
                type="button"
                variant={panelOpen ? "secondary" : "ghost"}
                size="sm"
                aria-expanded={panelOpen}
                aria-controls={panelOpen ? panelId : undefined}
                aria-label={
                  panelOpen
                    ? `Hide ${panelLabelLower}`
                    : `Show ${panelLabelLower}`
                }
                onClick={onTogglePanel}
                className="h-7 gap-1.5 px-2 text-xs font-medium text-foreground max-md:h-11 max-md:min-w-11"
              >
                {panelOpen ? (
                  <PanelRightClose className="size-3.5 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <PanelRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{panelLabel}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {panelOpen ? `Hide ${panelLabelLower}` : `Show ${panelLabelLower}`}
            </TooltipContent>
          </Tooltip>
        )}
        <UserMenu onPreferences={onPreferences} />
      </div>
    </header>
  );
}

function SessionContextMetadata({ session }: { session: Session }) {
  const fullSummary = sessionTooltipSummary(session);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          tabIndex={0}
          title={fullSummary}
          className="flex min-w-0 max-w-full flex-col rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:inline-flex md:flex-row md:items-center md:gap-1.5"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <h1 className="m-0 truncate text-[13px] font-medium tracking-[-0.008em] text-foreground">
              {session.title}
            </h1>
            {session.archived && (
              <Badge
                variant="secondary"
                className="h-[18px] shrink-0 px-1.5 text-[10.5px] font-medium"
              >
                Archived
              </Badge>
            )}
            {session.replyRunning && (
              <Badge
                variant="outline"
                className="h-[18px] shrink-0 border-link/25 bg-primary-soft px-1.5 text-[10.5px] font-medium text-link"
              >
                Replying…
              </Badge>
            )}
          </div>
          <SessionSubtitle session={session} />
        </div>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start">
        {fullSummary}
      </TooltipContent>
    </Tooltip>
  );
}

function sessionTooltipSummary(session: Session): string {
  const parts: string[] = [session.title];
  if (session.kind === "today" && session.date) {
    parts.push(
      `Daily session · ${formatShortDate(session.date)} ${session.date.slice(0, 4)} · IST (${session.date})`,
    );
  } else if (session.kind === "week_review" && session.date) {
    const sunday = addDays(session.date, 6);
    parts.push(
      `Weekly review · ${formatDateRange(session.date, sunday)} · IST (${session.date} to ${sunday})`,
    );
  } else {
    parts.push(
      `${session.kind === "general" ? "General" : "Topic"} · Active ${istDateTime(session.lastActivityAt)}`,
    );
  }
  if (session.archived) parts.push("Archived");
  if (session.replyRunning) parts.push("Replying");
  return parts.join(" · ");
}

function SessionSubtitle({ session }: { session: Session }) {
  if (session.kind === "today" && session.date) {
    return (
      <p className="m-0 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground tabular-nums">
        <span aria-hidden="true" className="hidden text-muted-foreground/70 md:inline">
          ·
        </span>
        <span>Daily session</span>
        <span aria-hidden="true">·</span>
        <time dateTime={session.date}>
          {formatShortDate(session.date)} {session.date.slice(0, 4)} · IST
        </time>
      </p>
    );
  }

  if (session.kind === "week_review" && session.date) {
    const sunday = addDays(session.date, 6);
    return (
      <p className="m-0 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground tabular-nums">
        <span aria-hidden="true" className="hidden text-muted-foreground/70 md:inline">
          ·
        </span>
        <span>Weekly review</span>
        <span aria-hidden="true">·</span>
        <time dateTime={session.date}>
          {formatDateRange(session.date, sunday)} · IST
        </time>
      </p>
    );
  }

  return (
    <p className="m-0 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground tabular-nums">
      <span aria-hidden="true" className="hidden text-muted-foreground/70 md:inline">
        ·
      </span>
      <span>{session.kind === "general" ? "General" : "Topic"}</span>
      <span aria-hidden="true">·</span>
      <span>Active {istDateTime(session.lastActivityAt)}</span>
    </p>
  );
}
