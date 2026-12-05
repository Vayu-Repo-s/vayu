// Shared MCP Apps host plumbing for the in-chat views (dashboard.html, import.html): one App per page, a tiny store
// for what the host sends before React mounts, display modes, app-only tool calls and the header actions.
// Each view is its own single-file build, so this module's App instance is per page.
import { App, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import { useSyncExternalStore } from "react";

export const app = new App({ name: "vayu", version: "0.2.0" }, {}, { autoResize: true });

export type CallToolResult = Awaited<ReturnType<App["callServerTool"]>>;
export type DisplayMode = "inline" | "fullscreen" | "pip";

// The host may deliver the tool result as soon as we connect, before React mounts: keep it in a tiny store.
export type HostState = {
  /** The structuredContent of the tool result this view was opened for (each view narrows it). */
  data: unknown;
  error: string | null;
  displayMode: DisplayMode;
  availableModes: DisplayMode[];
  theme?: "light" | "dark";
};
let hostState: HostState = { data: null, error: null, displayMode: "inline", availableModes: [] };
const listeners = new Set<() => void>();
export function setHostState(patch: Partial<HostState>) {
  hostState = { ...hostState, ...patch };
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useHostState(): HostState {
  return useSyncExternalStore(subscribe, () => hostState);
}

export function resultText(result: CallToolResult): string {
  const text = result.content?.find((c) => c.type === "text");
  return text && "text" in text ? String(text.text) : "Vayu couldn't load this.";
}

/** Calls an app-only tool; an isError result throws with the tool's own message. */
export async function callApp<T>(name: string, args: Record<string, unknown>): Promise<T> {
  return (await callAppResult(name, args)).structuredContent as T;
}

/** Like callApp, but keeps the whole result (for views that also need its text). */
export async function callAppResult(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError) throw new Error(resultText(result));
  return result;
}

function syncDisplayMode() {
  const ctx = app.getHostContext();
  // Host palette (--color-background-primary, ...): the views paint their page with it so they match the chat.
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  setHostState({
    theme: ctx?.theme,
    displayMode: (ctx?.displayMode as DisplayMode | undefined) ?? hostState.displayMode,
    availableModes: (ctx?.availableDisplayModes as DisplayMode[] | undefined) ?? hostState.availableModes,
  });
}

function toggleFullscreen() {
  const next: DisplayMode = hostState.displayMode === "fullscreen" ? "inline" : "fullscreen";
  if (!hostState.availableModes.includes(next)) return;
  void app
    .requestDisplayMode({ mode: next })
    .then((result) => setHostState({ displayMode: result.mode }))
    .catch(() => undefined);
}

/**
 * Wires the host: `accept` turns a tool result's structuredContent into this view's data (or null to ignore it).
 * Call once per page, before rendering.
 */
export function connectHost(accept: (structured: unknown) => unknown) {
  app.ontoolresult = (params) => {
    if (params.isError) {
      setHostState({ data: null, error: resultText(params as CallToolResult) });
      return;
    }
    const data = accept(params.structuredContent);
    if (data) setHostState({ data, error: null });
  };
  app.onhostcontextchanged = () => syncDisplayMode();
  app.connect().then(syncDisplayMode, () => {
    setHostState({ data: null, error: "This view needs an MCP Apps host, such as Claude or ChatGPT." });
  });
}

export function openInVayu(url: string) {
  void app.openLink({ url }).catch(() => {
    window.open(url, "_blank", "noopener,noreferrer");
  });
}

const svg = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export const icons = {
  refresh: (
    <svg {...svg}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  ),
  open: (
    <svg {...svg}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  ),
  expand: (
    <svg {...svg}>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  ),
  collapse: (
    <svg {...svg}>
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </svg>
  ),
};

/** Refresh / Open in Vayu / fullscreen (only when the host offers it). */
export function Actions({ webUrl, onRefresh, busy }: { webUrl?: string; onRefresh?: () => void; busy?: boolean }) {
  const { displayMode, availableModes } = useHostState();
  const fullscreen = displayMode === "fullscreen";
  const canToggle = availableModes.includes(fullscreen ? "inline" : "fullscreen");
  return (
    <div className="mcp-actions">
      {onRefresh && (
        <button
          type="button"
          className={`mcp-button${busy ? " mcp-spin" : ""}`}
          data-icon=""
          disabled={busy}
          onClick={onRefresh}
          aria-label={busy ? "Refreshing data" : "Refresh data"}
          title="Refresh data"
        >
          {icons.refresh}
        </button>
      )}
      {webUrl && (
        <button type="button" className="mcp-button" onClick={() => openInVayu(webUrl)} title="Open in Vayu">
          {icons.open}
          <span className="mcp-open-label">Open in Vayu</span>
        </button>
      )}
      {canToggle && (
        <button
          type="button"
          className="mcp-button"
          data-icon=""
          onClick={toggleFullscreen}
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
          title={fullscreen ? "Exit full screen" : "Full screen"}
        >
          {fullscreen ? icons.collapse : icons.expand}
        </button>
      )}
    </div>
  );
}
