"use client";

import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  DARK_QUERY,
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  applyResolvedTheme,
  parseThemeMode,
  readStoredThemeMode,
  resolveThemeMode,
  systemPrefersDark,
  type ResolvedTheme,
  type ThemeMode,
} from "@/lib/theme";

export type { ResolvedTheme, ThemeMode } from "@/lib/theme";

interface ThemeModeValue {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
}

/*
 * One store per page. The inline script already painted the right theme, so the store only
 * touches <html> when something changes (setMode, OS change in system mode, another tab).
 * React reads it through useSyncExternalStore with the default server snapshot, so hydration
 * matches the server HTML and then moves to the stored value without a mismatch error.
 */
type Snapshot = `${ThemeMode}:${ResolvedTheme}`;
const SERVER_SNAPSHOT: Snapshot = `${DEFAULT_THEME}:${DEFAULT_THEME}`;
const listeners = new Set<() => void>();
let current: Snapshot | null = null;

function computeSnapshot(): Snapshot {
  const mode = readStoredThemeMode();
  return `${mode}:${resolveThemeMode(mode, systemPrefersDark())}`;
}

function getSnapshot(): Snapshot {
  if (current === null) current = computeSnapshot();
  return current;
}

function refresh(next: Snapshot = computeSnapshot()) {
  const changed = next !== current;
  current = next;
  applyResolvedTheme(next.split(":")[1] as ResolvedTheme);
  if (changed) listeners.forEach((listener) => listener());
}

let media: MediaQueryList | null = null;
// OS appearance change: keep the mode already in memory (storage may be blocked, so
// re-reading it could drop an explicit or system choice) and only re-resolve it.
const onSystemChange = () => {
  const mode = current
    ? (current.split(":")[0] as ThemeMode)
    : readStoredThemeMode();
  refresh(`${mode}:${resolveThemeMode(mode, systemPrefersDark())}`);
};
// Another tab wrote the preference: reload it from storage.
const onStorage = (event: StorageEvent) => {
  if (event.key === null || event.key === THEME_STORAGE_KEY) refresh();
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    try {
      if (typeof window.matchMedia === "function") {
        media = window.matchMedia(DARK_QUERY);
        media.addEventListener("change", onSystemChange);
      }
    } catch {
      media = null;
    }
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      media?.removeEventListener("change", onSystemChange);
      media = null;
      window.removeEventListener("storage", onStorage);
    }
  };
}

function setStoredMode(next: ThemeMode) {
  const mode = parseThemeMode(next);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Storage blocked: the choice still applies to this page.
  }
  refresh(`${mode}:${resolveThemeMode(mode, systemPrefersDark())}`);
}

/** Test hook: forget the cached snapshot so the next read goes back to storage. */
export function __resetThemeStoreForTests() {
  current = null;
}
export const __subscribeThemeStoreForTests = subscribe;
export const __themeSnapshotForTests = getSnapshot;

function toValue(snapshot: Snapshot): ThemeModeValue {
  const [mode, resolved] = snapshot.split(":") as [ThemeMode, ResolvedTheme];
  return { mode, resolved, setMode: setStoredMode };
}

const ThemeModeContext = createContext<ThemeModeValue | null>(null);

/** Outside a provider (tests, isolated renders): the default theme and a no-op setter. */
const FALLBACK: ThemeModeValue = {
  mode: DEFAULT_THEME,
  resolved: DEFAULT_THEME,
  setMode: () => {},
};

export function useThemeMode(): ThemeModeValue {
  return useContext(ThemeModeContext) ?? FALLBACK;
}

export function ThemeModeProvider({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => SERVER_SNAPSHOT,
  );
  const value = useMemo(() => toValue(snapshot), [snapshot]);
  return (
    <ThemeModeContext.Provider value={value}>
      {children}
    </ThemeModeContext.Provider>
  );
}
