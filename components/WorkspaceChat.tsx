"use client";

import {
  createContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VayuMascot } from "@/components/VayuMascot";

const preferenceKey = "vayu.workspace-chat.v2";
const mobilePreferenceKey = "vayu.workspace-sheet.v1";
type Presentation = { open: boolean; large: boolean };
const defaults: Presentation = { open: false, large: false };
const mobileQuery = "(max-width: 767px)";

export const ChatPresentationContext = createContext({
  expanded: false,
  revealWorkspace: () => {},
});

function subscribeMobile(callback: () => void) {
  const media = window.matchMedia(mobileQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function readMobile() {
  return window.matchMedia(mobileQuery).matches;
}

function subscribeNothing() {
  return () => {};
}

function readApplePlatform() {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

function readStored(key: string): Presentation {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null");
    return raw
      ? { open: raw.open === true, large: raw.large === true }
      : defaults;
  } catch {
    return defaults;
  }
}

function store(key: string, value: Presentation) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Presentation still works when storage is unavailable.
  }
}

function focusableIn(panel: HTMLElement) {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button, a[href], input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]',
    ),
  ).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      el.getClientRects().length,
  );
}

/** True while another modal (native <dialog> or a Radix dialog) owns the screen. */
function otherModalOpen(panel: HTMLElement | null) {
  return Array.from(
    document.querySelectorAll(
      'dialog[open], [role="dialog"][data-state="open"], [role="alertdialog"]',
    ),
  ).some((el) => !panel?.contains(el));
}

/**
 * Vayu AI floats over the workspace: a pill at the bottom centre while closed,
 * a card in the bottom-right corner (a bottom sheet on phones) while open.
 * ⌘K / Ctrl+K toggles it. The conversation stays mounted, so closing keeps it.
 */
export function WorkspaceChat({
  background,
  openRequest,
  children,
}: {
  background: ReactNode;
  openRequest: number;
  children: ReactNode;
}) {
  const mobile = useSyncExternalStore(subscribeMobile, readMobile, () => false);
  const apple = useSyncExternalStore(
    subscribeNothing,
    readApplePlatform,
    () => true,
  );
  const [desktop, setDesktop] = useState(defaults);
  const [sheet, setSheet] = useState(defaults);
  const [viewport, setViewport] = useState<{
    height: number;
    bottom: number;
  } | null>(null);
  const surface = useRef<HTMLElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const returnFocus = useRef(false);
  const focusComposer = useRef(false);
  const lastRequest = useRef(0);
  const current = mobile ? sheet : desktop;
  const expanded = current.open;
  const large = expanded && current.large;
  const modal = mobile && expanded;

  function update(changes: Partial<Presentation>) {
    if (mobile) {
      const next = { ...sheet, ...changes };
      setSheet(next);
      store(mobilePreferenceKey, next);
    } else {
      const next = { ...desktop, ...changes };
      setDesktop(next);
      store(preferenceKey, next);
    }
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setDesktop(readStored(preferenceKey));
      setSheet(readStored(mobilePreferenceKey));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!modal) return;
    function syncViewport() {
      const visible = window.visualViewport;
      if (!visible) return;
      setViewport({
        height: visible.height,
        bottom: Math.max(
          0,
          window.innerHeight - visible.height - visible.offsetTop,
        ),
      });
    }
    const frame = requestAnimationFrame(syncViewport);
    window.visualViewport?.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("scroll", syncViewport);
    return () => {
      cancelAnimationFrame(frame);
      window.visualViewport?.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("scroll", syncViewport);
    };
  }, [modal]);

  function composer() {
    return surface.current?.querySelector("textarea") ?? null;
  }

  function open(focusInput = false) {
    if (!expanded) {
      const active = document.activeElement;
      opener.current =
        active instanceof HTMLElement &&
        active !== document.body &&
        !surface.current?.contains(active)
          ? active
          : null;
    }
    if (focusInput) {
      if (expanded) composer()?.focus({ preventScroll: true });
      else focusComposer.current = true;
    }
    update({ open: true });
  }

  function collapse() {
    returnFocus.current = true;
    update(mobile ? { open: false, large: false } : { open: false });
  }

  const openRequestedChat = useEffectEvent(() => open(true));
  useEffect(() => {
    if (lastRequest.current === openRequest) return;
    const frame = requestAnimationFrame(() => {
      lastRequest.current = openRequest;
      openRequestedChat();
    });
    return () => cancelAnimationFrame(frame);
  }, [openRequest]);

  useLayoutEffect(() => {
    if (expanded && focusComposer.current) {
      focusComposer.current = false;
      composer()?.focus({ preventScroll: true });
    } else if (modal && !surface.current?.contains(document.activeElement)) {
      composer()?.focus({ preventScroll: true });
    } else if (!expanded && returnFocus.current) {
      returnFocus.current = false;
      const previous = opener.current;
      (previous?.isConnected && previous.getClientRects().length
        ? previous
        : pill.current
      )?.focus({ preventScroll: true });
    }
  }, [expanded, modal]);

  // ⌘K / Ctrl+K works from anywhere, including other text fields.
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key.toLowerCase() !== "k" ||
      !(event.metaKey || event.ctrlKey) ||
      event.shiftKey ||
      event.altKey ||
      event.isComposing ||
      otherModalOpen(surface.current)
    )
      return;
    event.preventDefault();
    if (expanded) collapse();
    else open(true);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onShortcut(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    function handleKey(event: KeyboardEvent) {
      const panel = surface.current;
      const active = document.activeElement;
      if (
        !panel ||
        (active?.closest("dialog[open]") && !panel.contains(active))
      )
        return;
      if (event.key === "Escape" && (modal || panel.contains(active))) {
        event.preventDefault();
        collapse();
      }
      if (event.key !== "Tab" || !modal) return;
      const elements = focusableIn(panel);
      const first = elements[0];
      const last = elements.at(-1);
      if (
        !panel.contains(active) ||
        (event.shiftKey ? active === first : active === last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  });

  const style = {
    "--chat-viewport": modal && viewport ? `${viewport.height}px` : undefined,
    "--chat-offset": modal && viewport ? `${viewport.bottom}px` : undefined,
  } as CSSProperties;
  const shortcut = apple ? "⌘K" : "Ctrl+K";

  return (
    <div className="vayu-shell">
      <div className="vayu-shell-background" inert={modal}>
        {background}
      </div>
      {modal && (
        <div
          className="fixed inset-0 z-50 bg-foreground/30"
          onClick={collapse}
          aria-hidden="true"
        />
      )}
      {!expanded && (
        <Button
          ref={pill}
          type="button"
          className="assistant-pill h-11 gap-2.5 rounded-full pr-2 pl-4 shadow-toast hover:shadow-popover"
          aria-expanded={false}
          aria-controls="vayu-chat-window"
          aria-keyshortcuts="Meta+K Control+K"
          title={`Ask Vayu (${shortcut})`}
          onClick={() => open(true)}
        >
          <VayuMascot className="size-5" />
          <span>Ask Vayu</span>
          <span className="assistant-pill-keys" aria-hidden="true">
            {apple ? (
              <>
                <kbd>⌘</kbd>
                <kbd>K</kbd>
              </>
            ) : (
              <>
                <kbd>Ctrl</kbd>
                <kbd>K</kbd>
              </>
            )}
          </span>
        </Button>
      )}
      <aside
        ref={surface}
        id="vayu-chat-window"
        style={style}
        className="assistant-window"
        hidden={!expanded}
        data-large={large}
        data-sheet={modal}
        role={modal ? "dialog" : "complementary"}
        aria-modal={modal || undefined}
        aria-label="Vayu AI"
      >
        <header className="tw flex shrink-0 items-center justify-between gap-2 border-b border-border/70 py-2 pr-2 pl-4">
          <h2 className="m-0 flex items-center gap-2 text-sm font-semibold text-foreground">
            <VayuMascot className="size-4.5 text-primary" />
            Vayu AI
          </h2>
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              type="button"
              size="icon-sm"
              className="rounded-full text-muted-foreground hover:text-foreground"
              aria-label={large ? "Restore chat size" : "Expand chat"}
              title={large ? "Restore chat size" : "Expand chat"}
              onClick={() => update({ large: !large })}
            >
              {large ? <Minimize2 /> : <Maximize2 />}
            </Button>
            <Button
              variant="ghost"
              type="button"
              size="icon-sm"
              className="rounded-full text-muted-foreground hover:text-foreground"
              aria-label="Close Vayu AI"
              title={`Close (Esc or ${shortcut})`}
              onClick={collapse}
            >
              <X />
            </Button>
          </div>
        </header>
        <ChatPresentationContext.Provider
          value={{
            expanded,
            revealWorkspace: () => {
              if (!modal) return;
              opener.current = document.getElementById("journal-main");
              collapse();
            },
          }}
        >
          {children}
        </ChatPresentationContext.Provider>
      </aside>
    </div>
  );
}
