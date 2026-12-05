"use client";

import "./harness.css";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from "react";
import Link from "next/link";
import { FileSpreadsheet, MessageSquareOff, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardPanel } from "@/components/DashboardPanel";
import { useBilling } from "@/components/BillingProvider";
import {
  JournalActionsContext,
  type JournalActions,
} from "@/components/JournalUI";
import { JournalErrorBoundary } from "@/components/JournalErrorBoundary";
import { useJournal } from "@/components/JournalContext";
import { useOnboarding } from "@/components/OnboardingGate";
import { PanelHeaderProvider, ViewBody } from "@/components/PageHeader";
import { AutomationsPage } from "@/components/harness/AutomationsPage";
import { PinnedChartsList } from "@/components/harness/PinnedChartsList";
import { SheetPanel } from "@/components/harness/SheetPanel";
import { WorkbookViewer } from "@/components/harness/WorkbookViewer";
import { GettingStartedChecklistDialog } from "@/components/harness/GettingStartedChecklistDialog";
import { useGettingStartedChecklist } from "@/components/harness/useGettingStartedChecklist";
import type { Id } from "@/convex/_generated/dataModel";
import { usePinnedCharts } from "@/components/harness/useChart";
import { memoryCounts, useMemory } from "@/components/harness/useMemory";
import { MemoryPanel } from "@/components/harness/MemoryPanel";
import {
  useRuleDays,
  useRules,
  useRuleWeek,
} from "@/components/harness/useRules";
import { PreferencesDialog } from "@/components/PreferencesDialog";
import { SIDEBAR_ID, useSidebarToggle } from "@/components/SidebarToggle";
import { useMobileToday } from "@/components/harness/useMobileToday";
import { SessionChat } from "@/components/harness/SessionChat";
import { SessionHeader } from "@/components/harness/SessionHeader";
import { SessionsSidebar } from "@/components/harness/SessionsSidebar";
import type { ComposerRequest } from "@/components/harness/useComposer";
import { useSessions, type Session } from "@/components/harness/useSessions";
import { cn } from "@/lib/utils";
import { formatConvexError, mondayOf, todayIst } from "@/lib/vayu";

const PANEL_ID = "vayu-harness-right-panel";
const PANEL_OPEN_KEY = "vayu.harness-panel-open.v1";
const PANEL_WIDTH_KEY = "vayu.harness-panel-width.v1";
const DEFAULT_PANEL_WIDTH = 460;
const MIN_PANEL_WIDTH = 340;
const MAX_PANEL_WIDTH = 720;

const DESKTOP_MEDIA = "(min-width: 1024px)";
const TABLET_MEDIA = "(min-width: 768px)";

type RightPanelTab = "dashboard" | "sheet" | "memory";

function subscribeMedia(query: string, callback: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function useMediaQuery(query: string, serverSnapshot: boolean): boolean {
  return useSyncExternalStore(
    useCallback((cb) => subscribeMedia(query, cb), [query]),
    () => window.matchMedia(query).matches,
    () => serverSnapshot,
  );
}

function clampPanelWidth(width: number, maxWidth = MAX_PANEL_WIDTH): number {
  if (!Number.isFinite(width)) return DEFAULT_PANEL_WIDTH;
  const ceiling = Math.max(MIN_PANEL_WIDTH, maxWidth);
  return Math.min(ceiling, Math.max(MIN_PANEL_WIDTH, Math.round(width)));
}

function computeEffectiveMax(containerEl: HTMLElement | null): number {
  if (containerEl && containerEl.clientWidth > 0) {
    return Math.min(
      MAX_PANEL_WIDTH,
      Math.max(MIN_PANEL_WIDTH, Math.floor(containerEl.clientWidth - 340)),
    );
  }
  if (typeof window !== "undefined") {
    return Math.min(
      MAX_PANEL_WIDTH,
      Math.max(MIN_PANEL_WIDTH, window.innerWidth - 520),
    );
  }
  return MAX_PANEL_WIDTH;
}

function savePanelWidth(width: number) {
  try {
    localStorage.setItem(PANEL_WIDTH_KEY, String(width));
  } catch {
    // Preference still applies for this visit.
  }
}

function savePanelOpen(open: boolean) {
  try {
    localStorage.setItem(PANEL_OPEN_KEY, open ? "1" : "0");
  } catch {
    // Preference still applies for this visit.
  }
}

/**
 * Harness shell (design.md §0.1, §0.7): left sessions sidebar (drawer below 768px),
 * centre active session chat, and collapsible/resizable right panel (docked on
 * >=1024px, overlay drawer on 768-1023px, swipe-up sheet below 768px).
 */
export function HarnessShell() {
  const { journalId, journal } = useJournal();
  const params = useSearchParams();
  const requestedJournal = params.get("journal");
  const rawWorkbookParam = params.get("workbook");
  const workbookOpen = rawWorkbookParam !== null;
  const workbookId = rawWorkbookParam?.trim() || null;
  const automationsOpen = !workbookOpen && params.get("view") === "automations";
  const fullPageOpen = workbookOpen || automationsOpen;
  const unavailableWorkbookJournal =
    workbookOpen && requestedJournal !== null && requestedJournal !== journalId;
  const automationsHref = `/?${new URLSearchParams({ view: "automations", journal: journalId })}`;
  const sessionsState = useSessions();
  const sidebarToggle = useSidebarToggle();
  const onboarding = useOnboarding();
  const billing = useBilling();
  const memoryState = useMemory();
  const rulesState = useRules();
  const today = todayIst();
  const ruleWeek = useRuleWeek(today);
  const [inspectedWeekRange, setInspectedWeekRange] = useState<{
    fromDate: string;
    toDate: string;
  } | null>(null);
  const inspectedRuleWeek = useRuleDays(
    inspectedWeekRange &&
      (!ruleWeek ||
        inspectedWeekRange.fromDate !== ruleWeek.fromDate ||
        inspectedWeekRange.toDate !== ruleWeek.toDate)
      ? inspectedWeekRange
      : null,
  );
  const sidebarMemoryCounts = memoryCounts(memoryState.memory);

  const isDesktop = useMediaQuery(DESKTOP_MEDIA, true);
  const isTabletOrDesktop = useMediaQuery(TABLET_MEDIA, true);
  const panelMode = isDesktop
    ? "inline"
    : isTabletOrDesktop
      ? "drawer"
      : "sheet";

  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopPanelOpen, setDesktopPanelOpen] = useState(true);
  const [overlayPanelOpen, setOverlayPanelOpen] = useState(false);
  const [rightPanelTab, setRightPanelTab] =
    useState<RightPanelTab>("dashboard");
  const [panelWidth, setPanelWidth] = useState(DEFAULT_PANEL_WIDTH);
  const [effectiveMaxWidth, setEffectiveMaxWidth] = useState(MAX_PANEL_WIDTH);
  const [renderedPanelWidth, setRenderedPanelWidth] = useState<number | null>(
    null,
  );
  const [resizing, setResizing] = useState(false);
  const [week, setWeek] = useState(() => mondayOf(todayIst()));
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);
  // "Ask Vayu" / "Import" from the dashboard panel go to the session composer.
  const [composerRequest, setComposerRequest] =
    useState<ComposerRequest | null>(null);
  const requestNonce = useRef(0);
  const shellRootRef = useRef<HTMLDivElement>(null);
  const centreAndPanelRef = useRef<HTMLDivElement>(null);
  const panelAsideRef = useRef<HTMLElement>(null);
  const mobileToggleRef = useRef<HTMLButtonElement | null>(null);
  const panelToggleRef = useRef<HTMLButtonElement | null>(null);
  const panelReturnFocusRef = useRef<HTMLElement | null>(null);
  const suppressPanelReturnFocusRef = useRef(false);
  const suppressMobileReturnFocusRef = useRef(false);
  const todayFocusRef = useRef(false);
  const checklistFromMobileRef = useRef(false);
  const checklistTriggerRef = useRef<HTMLButtonElement | null>(null);
  const afterChecklistCloseRef = useRef<(() => void) | null>(null);

  const {
    sessions,
    activeThreadId,
    active,
    select,
    openToday,
    openDay,
    setArchived,
    pending,
  } = sessionsState;

  useMobileToday({
    query: params.toString(),
    ready: sessions !== undefined && !pending &&
      (requestedJournal === null || requestedJournal === journalId),
    openToday,
  });

  // Keep the composer above the phone keyboard as the visual viewport shrinks.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const sync = () => {
      const root = shellRootRef.current;
      if (!root) return;
      if (window.matchMedia("(max-width: 767px)").matches && viewport.scale === 1) {
        root.style.height = `${viewport.height}px`;
      } else root.style.removeProperty("height");
    };
    sync();
    viewport.addEventListener("resize", sync);
    window.addEventListener("resize", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);

  // Hydrate persisted desktop panel open/width preferences after mount.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const storedOpen = localStorage.getItem(PANEL_OPEN_KEY);
        if (storedOpen === "0") setDesktopPanelOpen(false);
        const storedWidth = localStorage.getItem(PANEL_WIDTH_KEY);
        if (storedWidth) {
          setPanelWidth(clampPanelWidth(Number(storedWidth)));
        }
      } catch {
        // Ignore storage errors.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // Close mobile sidebar drawer automatically when crossing into tablet/desktop.
  useEffect(() => {
    const mq = window.matchMedia(TABLET_MEDIA);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Close overlay right panel when crossing into desktop inline mode.
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_MEDIA);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setOverlayPanelOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Close mobile drawer and overlay panel when a session switch completes.
  const prevThreadId = useRef<string | null>(activeThreadId);
  useEffect(() => {
    const previous = prevThreadId.current;
    prevThreadId.current = activeThreadId;
    if (!previous || !activeThreadId || previous === activeThreadId) return;
    const frame = requestAnimationFrame(() => {
      setMobileOpen(false);
      setOverlayPanelOpen(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [activeThreadId]);

  const panelOpen = !fullPageOpen && (isDesktop ? desktopPanelOpen : overlayPanelOpen);
  const modalOverlayOpen =
    mobileOpen || (panelMode !== "inline" && panelOpen);

  // Measure the centre+panel row and docked aside so aria-valuemax and
  // aria-valuenow match the CSS `max-w-[calc(100%-340px)]` cap at all widths.
  useEffect(() => {
    const container = centreAndPanelRef.current;
    const aside = panelAsideRef.current;

    function measure() {
      setEffectiveMaxWidth(computeEffectiveMax(centreAndPanelRef.current));
      const asideEl = panelAsideRef.current;
      if (asideEl) {
        const w = Math.round(asideEl.getBoundingClientRect().width);
        if (w > 0) setRenderedPanelWidth(w);
      } else {
        setRenderedPanelWidth(null);
      }
    }

    const frame = requestAnimationFrame(measure);
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    if (container) observer?.observe(container);
    if (aside) observer?.observe(aside);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [panelMode, desktopPanelOpen, sidebarToggle.collapsed]);

  const blurActiveInShell = useCallback(() => {
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLElement &&
      shellRootRef.current?.contains(activeEl)
    ) {
      activeEl.blur();
    }
  }, []);

  function openMobileDrawer() {
    todayFocusRef.current = false;
    suppressMobileReturnFocusRef.current = false;
    blurActiveInShell();
    setMobileOpen(true);
  }

  function togglePanel() {
    if (isDesktop) {
      const next = !desktopPanelOpen;
      setDesktopPanelOpen(next);
      savePanelOpen(next);
    } else if (overlayPanelOpen) {
      setOverlayPanelOpen(false);
    } else {
      suppressPanelReturnFocusRef.current = false;
      panelReturnFocusRef.current = panelToggleRef.current;
      blurActiveInShell();
      setOverlayPanelOpen(true);
    }
  }

  function closePanel() {
    if (isDesktop) {
      setDesktopPanelOpen(false);
      savePanelOpen(false);
      // The close button goes away with the panel: hand focus to the toggle.
      requestAnimationFrame(() =>
        panelToggleRef.current?.focus({ preventScroll: true }),
      );
    } else {
      setOverlayPanelOpen(false);
    }
  }

  const handleOpenDashboard = useCallback(async () => {
    setRightPanelTab("dashboard");
    if (window.matchMedia(DESKTOP_MEDIA).matches) {
      setDesktopPanelOpen(true);
      savePanelOpen(true);
    } else {
      suppressPanelReturnFocusRef.current = false;
      const activeEl = document.activeElement;
      panelReturnFocusRef.current =
        activeEl instanceof HTMLElement &&
        activeEl !== document.body &&
        !activeEl.matches("textarea, input")
          ? activeEl
          : panelToggleRef.current;
      blurActiveInShell();
      setOverlayPanelOpen(true);
    }
    return true;
  }, [blurActiveInShell]);

  const openSidebarPanelTab = useCallback(
    (tab: "sheet" | "memory") => {
      setRightPanelTab(tab);
      if (window.matchMedia(DESKTOP_MEDIA).matches) {
        setDesktopPanelOpen(true);
        savePanelOpen(true);
      } else {
        suppressMobileReturnFocusRef.current = true;
        setMobileOpen(false);
        suppressPanelReturnFocusRef.current = false;
        const toggleEl = panelToggleRef.current;
        panelReturnFocusRef.current =
          toggleEl && toggleEl.isConnected && toggleEl.offsetParent !== null
            ? toggleEl
            : null;
        blurActiveInShell();
        setOverlayPanelOpen(true);
      }
    },
    [blurActiveInShell],
  );

  const handleOpenMemory = useCallback(
    () => openSidebarPanelTab("memory"),
    [openSidebarPanelTab],
  );

  const handleOpenSheet = useCallback(
    () => openSidebarPanelTab("sheet"),
    [openSidebarPanelTab],
  );

  // In the harness, the panel's actions use the open session's composer:
  // "Ask Vayu" puts a draft in it, "Import" opens `/import`'s file picker,
  // and manual logging is a chat message. The overlay panel closes so the
  // composer is in view (the docked panel stays).
  const journalActions: JournalActions = {
    askVayu: (draft) => {
      if (!isDesktop && overlayPanelOpen) {
        suppressPanelReturnFocusRef.current = true;
        setOverlayPanelOpen(false);
      }
      requestNonce.current += 1;
      setComposerRequest({
        kind: "draft",
        text: draft,
        nonce: requestNonce.current,
      });
    },
    openLog: (mode = "manual") => {
      if (!isDesktop && overlayPanelOpen) {
        suppressPanelReturnFocusRef.current = true;
        setOverlayPanelOpen(false);
      }
      requestNonce.current += 1;
      setComposerRequest(
        mode === "import"
          ? { kind: "import", nonce: requestNonce.current }
          : mode === "stayed-out"
            ? {
                kind: "draft",
                text: "I stayed out of the market today.",
                nonce: requestNonce.current,
              }
            : {
                kind: "draft",
                text: "Log a trade: ",
                nonce: requestNonce.current,
              },
      );
    },
  };

  const checklist = useGettingStartedChecklist({
    journalId,
    available: !!onboarding && !onboarding.state.shouldOnboard && onboarding.state.status !== "in_progress",
    canAutoOpen:
      (onboarding?.state.status === "completed" || onboarding?.state.status === "skipped") &&
      !!active && !fullPageOpen && !modalOverlayOpen && !preferencesOpen,
    onStep: (id) => {
      switch (id) {
        case "trades":
          journalActions.openLog("import");
          break;
        case "chat":
          afterChecklistCloseRef.current = () =>
            shellRootRef.current?.querySelector<HTMLTextAreaElement>("[data-session-composer]")?.focus({ preventScroll: true });
          break;
        case "rule":
          afterChecklistCloseRef.current = () => {
            setPreferencesError(null);
            setPreferencesOpen(true);
          };
          break;
        case "review":
          void sessionsState.openWeekReview();
          break;
      }
    },
  });
  const checklistEntryVisible = checklist.visible && !!active && !fullPageOpen;

  function handleOpenDay(date: string) {
    const existing = sessions?.find(
      (s) => s.kind === "today" && s.date === date,
    );
    if (!isDesktop && existing && existing.threadId === activeThreadId) {
      setOverlayPanelOpen(false);
    }
    void openDay(date);
  }

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelAsideRef.current
      ? Math.round(panelAsideRef.current.getBoundingClientRect().width)
      : Math.min(panelWidth, effectiveMaxWidth);
    let latestWidth = startWidth;
    setResizing(true);

    function onMove(moveEvent: PointerEvent) {
      const maxForViewport = computeEffectiveMax(centreAndPanelRef.current);
      setEffectiveMaxWidth(maxForViewport);
      const next = clampPanelWidth(
        startWidth + (startX - moveEvent.clientX),
        maxForViewport,
      );
      latestWidth = next;
      setPanelWidth(next);
      setRenderedPanelWidth(next);
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setResizing(false);
      savePanelWidth(latestWidth);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function handleResizeKey(event: KeyboardEvent<HTMLDivElement>) {
    const maxForViewport = computeEffectiveMax(centreAndPanelRef.current);
    setEffectiveMaxWidth(maxForViewport);
    const current =
      renderedPanelWidth ?? clampPanelWidth(panelWidth, maxForViewport);
    const step = event.shiftKey ? 48 : 24;
    let next: number | null = null;
    if (event.key === "ArrowLeft")
      next = clampPanelWidth(current + step, maxForViewport);
    else if (event.key === "ArrowRight")
      next = clampPanelWidth(current - step, maxForViewport);
    else if (event.key === "Home") next = MIN_PANEL_WIDTH;
    else if (event.key === "End") next = maxForViewport;

    if (next !== null) {
      event.preventDefault();
      setPanelWidth(next);
      setRenderedPanelWidth(next);
      savePanelWidth(next);
    }
  }

  const isLoadingSession = activeThreadId === null || active === undefined;
  const generalSession = sessions?.find((s) => s.kind === "general");
  const separatorValueNow = Math.min(
    effectiveMaxWidth,
    Math.max(
      MIN_PANEL_WIDTH,
      renderedPanelWidth ?? clampPanelWidth(panelWidth, effectiveMaxWidth),
    ),
  );

  const dashboardBody = (
    <RightPanelDashboardBody
      week={week}
      onSelectWeek={(date) => setWeek(mondayOf(date))}
      onOpenDay={handleOpenDay}
    />
  );

  const sheetBody = (
    <JournalErrorBoundary label="Sheet">
      <SheetPanel />
    </JournalErrorBoundary>
  );

  const memoryBody = (
    <JournalErrorBoundary label="Memory">
      <MemoryPanel
        memoryState={memoryState}
        rulesState={rulesState}
        ruleWeek={ruleWeek}
        inspectedRuleWeek={inspectedRuleWeek}
        onInspectWeekRange={setInspectedWeekRange}
        onOpenDay={handleOpenDay}
      />
    </JournalErrorBoundary>
  );

  return (
    <JournalActionsContext.Provider value={journalActions}>
      <div
        ref={shellRootRef}
        inert={modalOverlayOpen || undefined}
        className={cn(
          "tw flex h-dvh w-full overflow-hidden bg-background text-foreground md:bg-app-frame",
          resizing && "select-none",
        )}
      >
        {/* Desktop and tablet sidebar (>=768px) */}
        <aside
          id={SIDEBAR_ID}
          aria-label="Sessions sidebar"
          data-collapsed={sidebarToggle.collapsed || undefined}
          inert={sidebarToggle.collapsed || undefined}
          className={cn(
            "vayu-harness-sidebar hidden w-[248px] shrink-0 flex-col bg-sidebar md:flex lg:w-[256px]",
            sidebarToggle.collapsed && "md:hidden",
          )}
        >
          <SessionsSidebar
            sessionsState={sessionsState}
            sidebarToggle={sidebarToggle}
            mode="desktop"
            memoryCounts={sidebarMemoryCounts}
            memoryOpen={panelOpen && rightPanelTab === "memory"}
            onOpenMemory={fullPageOpen ? undefined : handleOpenMemory}
            sheetOpen={panelOpen && rightPanelTab === "sheet"}
            onOpenSheet={fullPageOpen ? undefined : handleOpenSheet}
            automationsHref={automationsHref}
            automationsOpen={automationsOpen}
            workbookOpen={workbookOpen}
            onGettingStarted={checklistEntryVisible ? (trigger) => {
              checklistTriggerRef.current = trigger;
              checklist.onOpenChange(true);
            } : undefined}
          />
        </aside>

        {/* Mobile left drawer (<768px) */}
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent
            side="left"
            showCloseButton={false}
            tabIndex={-1}
            className="tw vayu-harness-sidebar flex w-[288px] max-w-[85vw] flex-col gap-0 border-r border-sidebar-border bg-sidebar p-0 text-sidebar-foreground md:hidden"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (checklistFromMobileRef.current) {
                checklistFromMobileRef.current = false;
                checklistTriggerRef.current = mobileToggleRef.current;
                checklist.onOpenChange(true);
                return;
              }
              if (suppressMobileReturnFocusRef.current) {
                suppressMobileReturnFocusRef.current = false;
                return;
              }
              if (todayFocusRef.current) {
                todayFocusRef.current = false;
                const composer = shellRootRef.current?.querySelector<HTMLTextAreaElement>("[data-session-composer]");
                if (active?.kind === "today" && active.date === today &&
                    !fullPageOpen && !modalOverlayOpen && !preferencesOpen && !document.querySelector('dialog[open]') && composer) {
                  composer.focus({ preventScroll: true });
                  return;
                }
              }
              const toggle = mobileToggleRef.current;
              if (toggle && toggle.isConnected && toggle.offsetParent !== null) {
                toggle.focus({ preventScroll: true });
              }
            }}
            onEscapeKeyDown={(event) => {
              if (document.querySelector("dialog[open]"))
                event.preventDefault();
            }}
            onPointerDownOutside={(event) => {
              if (document.querySelector("dialog[open]"))
                event.preventDefault();
            }}
          >
            <SheetTitle className="sr-only">Sessions</SheetTitle>
            <SheetDescription className="sr-only">
              Switch journals and trading sessions
            </SheetDescription>
            <SessionsSidebar
              sessionsState={{
                ...sessionsState,
                openToday: async () => {
                  todayFocusRef.current = true;
                  await openToday();
                },
              }}
              sidebarToggle={sidebarToggle}
              mode="mobile"
              onCloseMobile={() => setMobileOpen(false)}
              memoryCounts={sidebarMemoryCounts}
              memoryOpen={panelOpen && rightPanelTab === "memory"}
              onOpenMemory={fullPageOpen ? undefined : handleOpenMemory}
              sheetOpen={panelOpen && rightPanelTab === "sheet"}
              onOpenSheet={fullPageOpen ? undefined : handleOpenSheet}
              automationsHref={automationsHref}
              automationsOpen={automationsOpen}
              workbookOpen={workbookOpen}
              onGettingStarted={checklistEntryVisible ? () => {
                checklistFromMobileRef.current = true;
                setMobileOpen(false);
              } : undefined}
            />
          </SheetContent>
        </Sheet>

        {/* Centre conversation + right panel */}
        {/* Linear inset canvas: the conversation and panel sit on one bordered surface above the frame. */}
        <div
          ref={centreAndPanelRef}
          className={cn(
            "flex min-h-0 min-w-0 flex-1 bg-background md:my-2 md:mr-2 md:overflow-hidden md:rounded-[10px] md:border md:border-border md:shadow-canvas",
            sidebarToggle.collapsed && "md:ml-2",
          )}
        >
          <main
            id="journal-main"
            tabIndex={-1}
            className="flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none"
          >
            <SessionHeader
              automationsOpen={fullPageOpen}
              session={active}
              activeThreadId={activeThreadId}
              sidebarToggle={sidebarToggle}
              onOpenMobileDrawer={openMobileDrawer}
              onUnarchive={async (threadId) => {
                await setArchived(threadId, false);
              }}
              pending={pending}
              onPreferences={
                onboarding
                  ? () => {
                      setPreferencesError(null);
                      setPreferencesOpen(true);
                    }
                  : undefined
              }
              panelOpen={panelOpen}
              panelTab={rightPanelTab}
              onTogglePanel={fullPageOpen ? undefined : togglePanel}
              panelId={PANEL_ID}
              panelToggleRef={panelToggleRef}
              mobileToggleRef={mobileToggleRef}
            />

            {preferencesError && (
              <div
                role="alert"
                className="mx-auto mt-3 flex w-full max-w-[46rem] items-center justify-between gap-2 px-4 text-xs text-loss md:px-6"
              >
                <span>Couldn&apos;t open preferences: {preferencesError}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setPreferencesError(null)}
                >
                  Dismiss
                </Button>
              </div>
            )}

            {workbookOpen ? (
              unavailableWorkbookJournal || !workbookId ? (
                <WorkbookUnavailableState
                  journalId={journalId}
                  journalName={journal.name}
                />
              ) : (
                <JournalErrorBoundary label="Workbook">
                  <WorkbookViewer
                    workbookId={workbookId as Id<"workbooks">}
                  />
                </JournalErrorBoundary>
              )
            ) : automationsOpen ? (
              <JournalErrorBoundary label="Automations">
                <AutomationsPage />
              </JournalErrorBoundary>
            ) : isLoadingSession ? (
              <SessionLoadingState />
            ) : active === null ? (
              <SessionNotFoundState
                generalSession={generalSession}
                onSelectGeneral={select}
                onOpenToday={openToday}
                pending={pending}
                error={sessionsState.error}
              />
            ) : (
              <div className="vayu-harness-chat flex min-h-0 flex-1 flex-col">
                <JournalErrorBoundary label="Conversation">
                  <SessionChat
                    session={active}
                    selectSession={select}
                    onOpenDashboard={handleOpenDashboard}
                    dashboardOpen={panelOpen && rightPanelTab === "dashboard"}
                    composerRequest={composerRequest}
                    onComposerRequestHandled={() => setComposerRequest(null)}
                  />
                </JournalErrorBoundary>
              </div>
            )}
          </main>

          {/* Desktop docked resizable right panel (>=1024px) */}
          {panelMode === "inline" && panelOpen && (
            <aside
              ref={panelAsideRef}
              id={PANEL_ID}
              aria-label="Workspace panel"
              style={{ width: `${panelWidth}px` }}
              className="vayu-harness-panel relative hidden min-h-0 max-w-[calc(100%-340px)] shrink-0 flex-col border-l border-border-subtle bg-background lg:flex"
            >
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize workspace panel"
                aria-valuemin={MIN_PANEL_WIDTH}
                aria-valuemax={effectiveMaxWidth}
                aria-valuenow={separatorValueNow}
                tabIndex={0}
                onPointerDown={startResize}
                onKeyDown={handleResizeKey}
                className={cn(
                  "absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize transition-colors duration-(--duration-fast) hover:bg-primary/25 focus-visible:bg-primary/35 focus-visible:outline-none",
                  resizing && "bg-primary/35",
                )}
              />
              <RightPanelChrome
                activeTab={rightPanelTab}
                onSelectTab={setRightPanelTab}
                onClose={closePanel}
                dashboard={dashboardBody}
                sheet={sheetBody}
                memory={memoryBody}
              />
            </aside>
          )}
        </div>

        {/* Tablet overlay drawer (768-1023px) & Mobile swipe-up sheet (<768px) */}
        {panelMode !== "inline" && (
          <Sheet open={panelOpen} onOpenChange={setOverlayPanelOpen}>
            <SheetContent
              side={panelMode === "drawer" ? "right" : "bottom"}
              showCloseButton={false}
              tabIndex={-1}
              className={cn(
                "tw vayu-harness-panel flex flex-col gap-0 bg-background p-0 text-foreground",
                panelMode === "drawer"
                  ? "h-full w-[min(480px,88vw)] max-w-none border-l border-border sm:max-w-none"
                  : "h-[86dvh] max-h-[92dvh] rounded-t-[12px] border-t border-border pb-[env(safe-area-inset-bottom)]",
              )}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (suppressPanelReturnFocusRef.current) {
                  suppressPanelReturnFocusRef.current = false;
                  return;
                }
                const preferred = panelReturnFocusRef.current;
                const fallback = panelToggleRef.current;
                const target =
                  preferred &&
                  preferred.isConnected &&
                  preferred.offsetParent !== null
                    ? preferred
                    : fallback &&
                        fallback.isConnected &&
                        fallback.offsetParent !== null
                      ? fallback
                      : null;
                target?.focus({ preventScroll: true });
              }}
              onEscapeKeyDown={(event) => {
                if (document.querySelector("dialog[open]"))
                  event.preventDefault();
              }}
              onPointerDownOutside={(event) => {
                if (document.querySelector("dialog[open]"))
                  event.preventDefault();
              }}
            >
              <SheetTitle className="sr-only">
                {rightPanelTab === "memory"
                  ? "Memory"
                  : rightPanelTab === "sheet"
                    ? "Sheet"
                    : "Dashboard"}
              </SheetTitle>
              <SheetDescription className="sr-only">
                Live trading dashboard, sheet, and memory
              </SheetDescription>
              <RightPanelChrome
                swipeHandle={panelMode === "sheet"}
                activeTab={rightPanelTab}
                onSelectTab={setRightPanelTab}
                onClose={closePanel}
                dashboard={dashboardBody}
                sheet={sheetBody}
                memory={memoryBody}
              />
            </SheetContent>
          </Sheet>
        )}

        {onboarding && (
          <PreferencesDialog
            open={preferencesOpen}
            onOpenChange={setPreferencesOpen}
            plan={onboarding.plan}
            onEdit={() => {
              setPreferencesError(null);
              onboarding
                .edit()
                .catch((err: unknown) =>
                  setPreferencesError(formatConvexError(err)),
                );
            }}
          />
        )}
        {checklist.checklist && (
          <GettingStartedChecklistDialog
            open={checklist.open}
            onOpenChange={checklist.onOpenChange}
            steps={checklist.checklist.steps}
            doneCount={checklist.checklist.doneCount}
            onStep={checklist.selectStep}
            onDismiss={() => void checklist.dismiss()}
            dismissing={checklist.dismissing}
            error={checklist.error}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const afterClose = afterChecklistCloseRef.current;
              afterChecklistCloseRef.current = null;
              const trigger = checklistTriggerRef.current;
              checklistTriggerRef.current = null;
              if (afterClose) afterClose();
              else if (!billing?.planOpen)
                (trigger?.isConnected ? trigger : shellRootRef.current?.querySelector<HTMLElement>("#journal-main"))?.focus({ preventScroll: true });
            }}
          />
        )}
      </div>
    </JournalActionsContext.Provider>
  );
}

const RIGHT_PANEL_TABS: ReadonlyArray<{ id: RightPanelTab; label: string }> = [
  { id: "dashboard", label: "Dashboard" },
  { id: "sheet", label: "Sheet" },
  { id: "memory", label: "Memory" },
];

function RightPanelChrome({
  swipeHandle = false,
  activeTab,
  onSelectTab,
  onClose,
  dashboard,
  sheet,
  memory,
}: {
  swipeHandle?: boolean;
  activeTab: RightPanelTab;
  onSelectTab: (tab: RightPanelTab) => void;
  onClose: () => void;
  dashboard: React.ReactNode;
  sheet: React.ReactNode;
  memory: React.ReactNode;
}) {
  const swipeStartY = useRef<number | null>(null);
  const tabRefs = useRef<Record<RightPanelTab, HTMLButtonElement | null>>({
    dashboard: null,
    sheet: null,
    memory: null,
  });
  const idsBase = useId();
  const contentByTab: Record<RightPanelTab, React.ReactNode> = {
    dashboard,
    sheet,
    memory,
  };

  function onTouchStart(event: ReactTouchEvent<HTMLDivElement>) {
    if (!swipeHandle) return;
    swipeStartY.current = event.touches[0]?.clientY ?? null;
  }

  function onTouchEnd(event: ReactTouchEvent<HTMLDivElement>) {
    if (!swipeHandle || swipeStartY.current === null) return;
    const endY = event.changedTouches[0]?.clientY ?? swipeStartY.current;
    const delta = endY - swipeStartY.current;
    swipeStartY.current = null;
    if (delta > 72) onClose();
  }

  function focusTab(next: RightPanelTab) {
    onSelectTab(next);
    requestAnimationFrame(() => {
      tabRefs.current[next]?.focus({ preventScroll: true });
    });
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const idx = RIGHT_PANEL_TABS.findIndex((t) => t.id === activeTab);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusTab(RIGHT_PANEL_TABS[(idx + 1) % RIGHT_PANEL_TABS.length].id);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusTab(
        RIGHT_PANEL_TABS[
          (idx - 1 + RIGHT_PANEL_TABS.length) % RIGHT_PANEL_TABS.length
        ].id,
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      focusTab("dashboard");
    } else if (event.key === "End") {
      event.preventDefault();
      focusTab("memory");
    }
  }

  const activeLabelLower =
    RIGHT_PANEL_TABS.find((t) => t.id === activeTab)?.label.toLowerCase() ??
    "dashboard";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className="shrink-0 border-b border-border-subtle bg-background"
      >
        {swipeHandle && (
          <div className="flex justify-center pt-2.5 pb-1">
            <span
              className="h-1 w-10 rounded-full bg-border"
              aria-hidden="true"
            />
          </div>
        )}
        <div className="flex h-10 items-center justify-between gap-2 px-3">
          <div
            role="tablist"
            aria-label="Workspace panel"
            onKeyDown={handleTabKeyDown}
            className="flex items-center gap-1"
          >
            {RIGHT_PANEL_TABS.map(({ id, label }) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    tabRefs.current[id] = el;
                  }}
                  id={`${idsBase}-tab-${id}`}
                  type="button"
                  data-slot="button"
                  role="tab"
                  tabIndex={selected ? 0 : -1}
                  aria-selected={selected}
                  aria-controls={`${idsBase}-panel-${id}`}
                  onClick={() => onSelectTab(id)}
                  className={cn(
                    "inline-flex h-[26px] items-center rounded-md px-2.5 text-[13px] font-medium transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-9",
                    selected
                      ? "bg-accent-active text-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-7 rounded-md text-muted-foreground hover:text-foreground max-md:size-11"
            aria-label={`Close ${activeLabelLower} panel`}
            onClick={onClose}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {RIGHT_PANEL_TABS.map(({ id }) => {
        const selected = activeTab === id;
        return (
          <div
            key={id}
            id={`${idsBase}-panel-${id}`}
            role="tabpanel"
            aria-labelledby={`${idsBase}-tab-${id}`}
            tabIndex={selected ? 0 : undefined}
            hidden={!selected}
            className={cn(
              "min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none",
              !selected && "hidden",
            )}
          >
            {contentByTab[id]}
          </div>
        );
      })}
    </div>
  );
}

function RightPanelDashboardBody({
  week,
  onSelectWeek,
  onOpenDay,
}: {
  week: string;
  onSelectWeek: (date: string) => void;
  onOpenDay: (date: string) => void;
}) {
  return (
    <PanelHeaderProvider>
      <JournalErrorBoundary label="Live dashboard">
        <DashboardPanel
          week={week}
          onSelectWeek={onSelectWeek}
          onOpenDay={onOpenDay}
        />
      </JournalErrorBoundary>
      <JournalErrorBoundary label="Pinned charts">
        <PinnedCharts />
      </JournalErrorBoundary>
    </PanelHeaderProvider>
  );
}

/** Charts pinned to the dashboard, with Unpin and Clear all (backend.md §7.15). Hidden when none. */
function PinnedCharts() {
  const { charts, unpin, clearAll, busyChartId, clearing, error, clearError } =
    usePinnedCharts();
  if (!charts || charts.length === 0) return null;
  return (
    <ViewBody className="pb-6">
      <PinnedChartsList
        charts={charts}
        onUnpin={unpin}
        onClearAll={clearAll}
        busyChartId={busyChartId}
        clearing={clearing}
        error={error}
        onDismissError={clearError}
      />
    </ViewBody>
  );
}

function SessionLoadingState() {
  return (
    <div
      role="status"
      aria-label="Loading session"
      className="mx-auto flex min-h-0 w-full max-w-[46rem] flex-1 flex-col justify-between px-4 py-6 md:px-6"
    >
      <div className="grid gap-5">
        <div className="flex flex-col items-end gap-2">
          <Skeleton className="h-9 w-48 rounded-[10px] bg-secondary" />
        </div>
        <div className="grid gap-2">
          <Skeleton className="h-4 w-3/4 bg-accent/70" />
          <Skeleton className="h-4 w-1/2 bg-accent/60" />
        </div>
      </div>
      <div className="rounded-[10px] border border-border bg-muted p-3.5">
        <Skeleton className="h-5 w-44 bg-accent/70" />
        <div className="mt-3 flex justify-end">
          <Skeleton className="size-8 rounded-full bg-accent" />
        </div>
      </div>
      <span className="sr-only">Loading session</span>
    </div>
  );
}

function SessionNotFoundState({
  generalSession,
  onSelectGeneral,
  onOpenToday,
  pending,
  error,
}: {
  generalSession: Session | undefined;
  onSelectGeneral: (threadId: string) => void;
  onOpenToday: () => Promise<void>;
  pending: boolean;
  error: string | null;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col items-center rounded-lg border border-border bg-card-elevated p-6 text-center">
        <span className="mb-3 grid size-10 place-items-center rounded-lg border border-border text-subtle-foreground">
          <MessageSquareOff className="size-5" aria-hidden="true" />
        </span>
        <h2 className="m-0 text-[15px] font-semibold tracking-[-0.01em] text-foreground">
          Session not found
        </h2>
        <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
          This session may have been deleted, or the link belongs to another
          journal.
        </p>
        {error && (
          <p role="alert" className="mt-3 mb-0 text-xs text-loss">
            {error}
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {generalSession ? (
            <Button
              type="button"
              onClick={() => onSelectGeneral(generalSession.threadId)}
            >
              Back to Journal
            </Button>
          ) : (
            <Button
              type="button"
              disabled={pending}
              onClick={() => void onOpenToday()}
            >
              Open today&apos;s session
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function WorkbookUnavailableState({
  journalId,
  journalName,
}: {
  journalId: Id<"journals">;
  journalName: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div
        role="alert"
        className="flex w-full max-w-md flex-col items-center rounded-lg border border-border bg-card-elevated p-6 text-center"
      >
        <span className="mb-3 grid size-10 place-items-center rounded-lg border border-border text-subtle-foreground">
          <FileSpreadsheet className="size-5" aria-hidden="true" />
        </span>
        <h1 className="m-0 text-[15px] font-semibold tracking-[-0.01em] text-foreground">
          Workbook unavailable
        </h1>
        <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
          This link belongs to another journal or one that isn&apos;t available
          in your account.
        </p>
        <div className="mt-5">
          <Link
            href={`/?${new URLSearchParams({ journal: journalId })}`}
            className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground no-underline transition-colors duration-(--duration-fast) hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-11"
          >
            Open {journalName}
          </Link>
        </div>
      </div>
    </div>
  );
}
