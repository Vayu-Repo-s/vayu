"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const storageKey = "vayu.sidebar-collapsed.v1";
export const SIDEBAR_ID = "workspace-sidebar";

function subscribeNothing() {
  return () => {};
}
function readApplePlatform() {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

/** ⌘B on Apple platforms, Ctrl+B elsewhere; no Shift/Alt; not mid-IME. */
export function isSidebarShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}) {
  return (
    event.key.toLowerCase() === "b" &&
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    !event.isComposing
  );
}

export type SidebarToggleState = {
  collapsed: boolean;
  toggle: () => void;
  shortcut: string;
};

/**
 * Desktop/tablet sidebar collapse (phones use the bottom nav instead).
 * Saved per device; ⌘B / Ctrl+B toggles it unless a dialog is open.
 */
export function useSidebarToggle(): SidebarToggleState {
  const apple = useSyncExternalStore(
    subscribeNothing,
    readApplePlatform,
    () => true,
  );
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        if (localStorage.getItem(storageKey) === "1") setCollapsed(true);
      } catch {
        // Stay expanded.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const toggle = useCallback(() => {
    const next = !collapsed;
    try {
      localStorage.setItem(storageKey, next ? "1" : "0");
    } catch {
      // Choice still applies for this visit.
    }
    const active = document.activeElement;
    const fromSidebar =
      next && Boolean(document.getElementById(SIDEBAR_ID)?.contains(active));
    const fromReopen =
      !next &&
      active instanceof Element &&
      active.matches('[data-sidebar-toggle="reopen"]');
    setCollapsed(next);
    // Transfer focus after React reveals the counterpart toggle button.
    if (fromSidebar || fromReopen) {
      requestAnimationFrame(() => {
        const selector = fromSidebar
          ? '[data-sidebar-toggle="reopen"]'
          : '[data-sidebar-toggle="collapse"]';
        document.querySelector<HTMLElement>(selector)?.focus();
      });
    }
  }, [collapsed]);

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!isSidebarShortcut(event)) return;
    if (!window.matchMedia("(min-width: 768px)").matches) return;
    if (
      document.querySelector(
        'dialog[open], [role="dialog"][data-state="open"], [role="alertdialog"]',
      )
    )
      return;
    event.preventDefault();
    toggle();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  return { collapsed, toggle, shortcut: apple ? "⌘B" : "Ctrl+B" };
}

export function SidebarToggleButton({
  collapsed,
  toggle,
  shortcut,
  variant = "sidebar",
}: SidebarToggleState & { variant?: "sidebar" | "reopen" }) {
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const floating = variant === "reopen";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-sidebar-toggle={floating ? "reopen" : "collapse"}
          className={cn(
            "hidden size-7 shrink-0 rounded-md md:inline-flex",
            floating
              ? "-ms-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              : "text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-accent-foreground",
          )}
          aria-label={floating ? "Open sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          aria-controls={SIDEBAR_ID}
          aria-keyshortcuts="Meta+B Control+B"
          onClick={toggle}
        >
          <Icon className="size-4" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {floating ? "Open sidebar" : "Collapse sidebar"}{" "}
        <kbd className="ms-1 font-sans opacity-70">{shortcut}</kbd>
      </TooltipContent>
    </Tooltip>
  );
}
