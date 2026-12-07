import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FAVICON_ID,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  parseThemeMode,
  resolveThemeMode,
} from "@/lib/theme";
import {
  ThemeModeProvider,
  __resetThemeStoreForTests,
  useThemeMode,
} from "@/components/ThemeMode";

// The UI tests run in node: a tiny browser stand-in is enough for the theme store and script.
type Listener = () => void;
function fakeBrowser(opts: {
  stored?: string | null;
  storageThrows?: boolean;
  prefersDark?: boolean;
  matchMediaThrows?: boolean;
}) {
  const store = new Map<string, string>();
  if (opts.stored != null) store.set(THEME_STORAGE_KEY, opts.stored);
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const style: { colorScheme?: string } = {};
  let faviconHref = "/favicon.ico";
  const favicon = {
    getAttribute: () => faviconHref,
    setAttribute: (_: string, value: string) => { faviconHref = value; },
  };
  const mediaListeners = new Set<Listener>();
  const media = {
    matches: !!opts.prefersDark,
    addEventListener: (_: string, l: Listener) => mediaListeners.add(l),
    removeEventListener: (_: string, l: Listener) => mediaListeners.delete(l),
  };
  const windowListeners = new Map<string, Set<(e: unknown) => void>>();
  const localStorage = {
    getItem: (k: string) => {
      if (opts.storageThrows) throw new Error("blocked");
      return store.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (opts.storageThrows) throw new Error("blocked");
      store.set(k, v);
    },
  };
  const matchMedia = () => {
    if (opts.matchMediaThrows) throw new Error("no matchMedia");
    return media;
  };
  const documentElement = {
    classList: {
      toggle: (c: string, on: boolean) =>
        on ? classes.add(c) : classes.delete(c),
      contains: (c: string) => classes.has(c),
    },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    style,
  };
  const win = {
    localStorage,
    matchMedia,
    addEventListener: (type: string, l: (e: unknown) => void) => {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type)!.add(l);
    },
    removeEventListener: (type: string, l: (e: unknown) => void) =>
      windowListeners.get(type)?.delete(l),
  };
  return {
    win,
    document: {
      documentElement,
      getElementById: (id: string) => id === FAVICON_ID ? favicon : null,
    },
    faviconHref: () => faviconHref,
    store,
    html: () => ({
      dark: classes.has("dark"),
      openui: attrs.get("data-openui-theme"),
      scheme: style.colorScheme,
    }),
    setPrefersDark(dark: boolean) {
      media.matches = dark;
      mediaListeners.forEach((l) => l());
    },
    mediaListenerCount: () => mediaListeners.size,
    storageListenerCount: () => windowListeners.get("storage")?.size ?? 0,
    fireStorage(value: string | null) {
      windowListeners
        .get("storage")
        ?.forEach((l) => l({ key: THEME_STORAGE_KEY, newValue: value }));
    },
  };
}

function runInitScript(b: ReturnType<typeof fakeBrowser>) {
  // Same globals the inline <head> script sees.
  new Function("localStorage", "window", "document", THEME_INIT_SCRIPT)(
    b.win.localStorage,
    b.win,
    b.document,
  );
}

describe("theme preference", () => {
  it("accepts only light, dark and system and defaults to dark", () => {
    expect(parseThemeMode("dark")).toBe("dark");
    expect(parseThemeMode("system")).toBe("system");
    expect(parseThemeMode("light")).toBe("light");
    for (const bad of [null, undefined, "", "Dark", "auto", 1, {}])
      expect(parseThemeMode(bad)).toBe("dark");
  });

  it("resolves system from the OS preference", () => {
    expect(resolveThemeMode("system", true)).toBe("dark");
    expect(resolveThemeMode("system", false)).toBe("light");
    expect(resolveThemeMode("dark", false)).toBe("dark");
    expect(resolveThemeMode("light", true)).toBe("light");
  });
});

describe("no-flash init script", () => {
  const cases = [
    { name: "nothing stored", opts: {}, dark: true },
    { name: "invalid value", opts: { stored: "purple" }, dark: true },
    { name: "dark", opts: { stored: "dark" }, dark: true },
    {
      name: "light while OS is dark",
      opts: { stored: "light", prefersDark: true },
      dark: false,
    },
    {
      name: "system, OS dark",
      opts: { stored: "system", prefersDark: true },
      dark: true,
    },
    {
      name: "system, OS light",
      opts: { stored: "system", prefersDark: false },
      dark: false,
    },
    {
      name: "storage blocked",
      opts: { storageThrows: true, prefersDark: true },
      dark: true,
    },
    {
      name: "system without matchMedia",
      opts: { stored: "system", matchMediaThrows: true },
      dark: false,
    },
  ];
  it.each(cases)("$name", ({ opts, dark }) => {
    const b = fakeBrowser(opts);
    runInitScript(b);
    const want = dark ? "dark" : "light";
    expect(b.html()).toEqual({ dark, openui: want, scheme: want });
    expect(b.faviconHref()).toBe(dark ? "/favicon.ico" : "/favicon-light.ico");
  });
});

describe("theme store", () => {
  let b: ReturnType<typeof fakeBrowser>;
  const install = (opts: Parameters<typeof fakeBrowser>[0]) => {
    b = fakeBrowser(opts);
    vi.stubGlobal("window", b.win);
    vi.stubGlobal("document", b.document);
    __resetThemeStoreForTests();
  };
  beforeEach(() => install({}));
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetThemeStoreForTests();
  });

  // Drive the store through the provider's hook without a DOM renderer.
  function readHook() {
    let value: ReturnType<typeof useThemeMode> | null = null;
    function Probe() {
      value = useThemeMode();
      return null;
    }
    renderToStaticMarkup(
      createElement(ThemeModeProvider, null, createElement(Probe)),
    );
    return value!;
  }

  it("server-renders dark whatever is stored, so hydration matches the HTML", () => {
    install({ stored: "light" });
    expect(readHook()).toMatchObject({ mode: "dark", resolved: "dark" });
  });

  it("outside a provider the hook is dark with a no-op setter", () => {
    let value: ReturnType<typeof useThemeMode> | null = null;
    function Probe() {
      value = useThemeMode();
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    expect(value!).toMatchObject({ mode: "dark", resolved: "dark" });
    expect(() => value!.setMode("light")).not.toThrow();
  });

  it("setMode persists and applies class, OpenUI attribute and color-scheme", () => {
    readHook().setMode("dark");
    expect(b.store.get(THEME_STORAGE_KEY)).toBe("dark");
    expect(b.html()).toEqual({ dark: true, openui: "dark", scheme: "dark" });
    expect(b.faviconHref()).toBe("/favicon.ico");
    readHook().setMode("light");
    expect(b.store.get(THEME_STORAGE_KEY)).toBe("light");
    expect(b.html()).toEqual({ dark: false, openui: "light", scheme: "light" });
    expect(b.faviconHref()).toBe("/favicon-light.ico");
  });

  it("still applies the choice when storage is blocked", () => {
    install({ storageThrows: true });
    expect(() => readHook().setMode("light")).not.toThrow();
    expect(b.html().dark).toBe(false);
  });

  it("system mode follows OS changes and unsubscribes on cleanup", async () => {
    install({ stored: "system", prefersDark: false });
    // Subscribe the way React does, through the provider's store.
    const mod = await import("@/components/ThemeMode");
    const unsubscribe = mod.__subscribeThemeStoreForTests(() => {});
    expect(b.mediaListenerCount()).toBe(1);
    expect(b.storageListenerCount()).toBe(1);
    b.setPrefersDark(true);
    expect(b.html()).toEqual({ dark: true, openui: "dark", scheme: "dark" });
    expect(b.faviconHref()).toBe("/favicon.ico");
    expect(mod.__themeSnapshotForTests()).toBe("system:dark");
    b.setPrefersDark(false);
    expect(b.html().dark).toBe(false);
    expect(b.faviconHref()).toBe("/favicon-light.ico");
    unsubscribe();
    expect(b.mediaListenerCount()).toBe(0);
    expect(b.storageListenerCount()).toBe(0);
  });

  it("with storage blocked, an OS change keeps an explicit light choice", async () => {
    install({ storageThrows: true, prefersDark: false });
    const mod = await import("@/components/ThemeMode");
    const unsubscribe = mod.__subscribeThemeStoreForTests(() => {});
    readHook().setMode("light");
    b.setPrefersDark(true);
    b.setPrefersDark(false);
    expect(b.html()).toEqual({ dark: false, openui: "light", scheme: "light" });
    expect(mod.__themeSnapshotForTests()).toBe("light:light");
    unsubscribe();
  });

  it("with storage blocked, system mode keeps following the OS", async () => {
    install({ storageThrows: true, prefersDark: false });
    const mod = await import("@/components/ThemeMode");
    const unsubscribe = mod.__subscribeThemeStoreForTests(() => {});
    readHook().setMode("system");
    expect(mod.__themeSnapshotForTests()).toBe("system:light");
    b.setPrefersDark(true);
    expect(b.html().dark).toBe(true);
    expect(mod.__themeSnapshotForTests()).toBe("system:dark");
    b.setPrefersDark(false);
    expect(b.html().dark).toBe(false);
    expect(mod.__themeSnapshotForTests()).toBe("system:light");
    unsubscribe();
  });

  it("another tab's change is picked up", async () => {
    const mod = await import("@/components/ThemeMode");
    const unsubscribe = mod.__subscribeThemeStoreForTests(() => {});
    b.store.set(THEME_STORAGE_KEY, "light");
    b.fireStorage("light");
    expect(b.html().dark).toBe(false);
    expect(mod.__themeSnapshotForTests()).toBe("light:light");
    unsubscribe();
  });
});
