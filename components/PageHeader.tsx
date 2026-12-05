"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { JournalSwitcher } from "@/components/JournalSwitcher";
import {
  SidebarToggleButton,
  type SidebarToggleState,
} from "@/components/SidebarToggle";
import { UserMenu } from "@/components/UserMenu";
import { cn } from "@/lib/utils";

export interface WorkspaceHeaderContextValue {
  sidebar: SidebarToggleState;
  onLogTrade: () => void;
  onPreferences?: () => void;
  /** Shell-level banners (invalid week, preferences error) shown calmly below the header. */
  alerts?: ReactNode;
}

const WorkspaceHeaderContext =
  createContext<WorkspaceHeaderContextValue | null>(null);

export function WorkspaceHeaderProvider({
  value,
  children,
}: {
  value: WorkspaceHeaderContextValue;
  children: ReactNode;
}) {
  return (
    <WorkspaceHeaderContext.Provider value={value}>
      {children}
    </WorkspaceHeaderContext.Provider>
  );
}

export function useWorkspaceHeader() {
  return useContext(WorkspaceHeaderContext);
}

/** Tracks whether a kept-mounted view is visible so hidden views don't mount duplicate corner controls. */
const ViewActiveContext = createContext(true);

export function ViewActiveProvider({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <ViewActiveContext.Provider value={active}>
      {children}
    </ViewActiveContext.Provider>
  );
}

/** Tracks when PageHeader is embedded inside a secondary workspace panel (renders h2 + compact crest). */
const PanelHeaderContext = createContext(false);

export function PanelHeaderProvider({ children }: { children: ReactNode }) {
  return (
    <PanelHeaderContext.Provider value={true}>
      {children}
    </PanelHeaderContext.Provider>
  );
}

export function ViewBody({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "vayu-view-body mx-auto w-full max-w-[1440px] px-[var(--shell-inset)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  /** hero = taller Dashboard header with actions/chips; compact = thinner Review & Log header. */
  variant?: "hero" | "compact";
  /** Actions / prompt chips shown under the title. */
  children?: ReactNode;
}

/**
 * Linear-style page header (vayu_design_skill): a 40px utility bar (sidebar reopen, mobile
 * journal switcher, Log trade, account menu) above a quiet 22px title. Inside a secondary
 * panel it is a single 40px bar with an h2, and any children sit in a sub-toolbar below.
 */
export function PageHeader({
  title,
  subtitle,
  variant = "compact",
  children,
}: PageHeaderProps) {
  const header = useWorkspaceHeader();
  const active = useContext(ViewActiveContext);
  const inPanel = useContext(PanelHeaderContext);
  const isHero = variant === "hero";
  const showControls = Boolean(header) && active;

  return (
    <>
      {inPanel ? (
        <header className="tw vayu-page-banner vayu-panel-page-banner relative w-full">
          <div className="flex h-10 min-w-0 items-center gap-2 border-b border-border-subtle px-4">
            <h2 className="m-0 min-w-0 truncate text-[13px] leading-5 font-medium text-foreground">
              {title}
            </h2>
          </div>
          {children && <div className="px-4 pt-3 pb-4">{children}</div>}
        </header>
      ) : (
        <header className="tw vayu-page-banner relative w-full">
          {showControls && header && (
            <div className="mx-auto flex h-10 w-full max-w-[1440px] min-w-0 items-center gap-2 px-[var(--shell-inset)] max-md:h-12">
              {header.sidebar.collapsed && (
                <SidebarToggleButton {...header.sidebar} variant="reopen" />
              )}
              {/* Phones (<768px): the journal switcher stays reachable at top-left. */}
              <div className="flex min-w-0 items-center md:hidden">
                <JournalSwitcher mobile />
              </div>
              <div className="ms-auto flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  aria-label="Log trade"
                  className="h-7 gap-1.5 rounded-md px-2.5 text-[13px] font-medium max-md:size-11 max-md:p-0"
                  onClick={header.onLogTrade}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span className="hidden md:inline">Log trade</span>
                </Button>
                <UserMenu onPreferences={header.onPreferences} />
              </div>
            </div>
          )}
          <div
            className={cn(
              "mx-auto grid w-full max-w-[1440px] gap-3 px-[var(--shell-inset)]",
              isHero ? "pt-5 pb-6" : "pt-5 pb-5",
              !showControls && "pt-6",
            )}
          >
            <h1 className="m-0 min-w-0 text-[22px] leading-[1.25] font-semibold tracking-[-0.02em] text-foreground">
              {title}
            </h1>
            {children && <div className="min-w-0">{children}</div>}
          </div>
        </header>
      )}

      {(subtitle || header?.alerts) && (
        <ViewBody className="mb-4 space-y-3">
          {subtitle && (
            <p className="tw m-0 text-[13px] text-muted-foreground">
              {subtitle}
            </p>
          )}
          {header?.alerts}
        </ViewBody>
      )}
    </>
  );
}
