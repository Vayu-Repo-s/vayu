/**
 * Device-wide appearance (design skill: Light + Dark). Stored per browser, not per journal or
 * trader, under THEME_STORAGE_KEY. Default is dark until a preference is set. The resolved
 * mode is applied to <html> as the `.dark` class (Tailwind dark variant, CSS tokens, chart mode),
 * `data-openui-theme` (OpenUI CSS) and `color-scheme` (native date/time controls, scrollbars).
 * THEME_INIT_SCRIPT applies the same rules before first paint, so there is no flash.
 */
export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "vayu.theme.v1";
export const DEFAULT_THEME = "dark";
export const THEME_MODES: readonly ThemeMode[] = ["light", "dark", "system"];
export const DARK_QUERY = "(prefers-color-scheme: dark)";
export const FAVICON_ID = "vayu-favicon";
export const FAVICON_HREFS = { light: "/favicon-light.ico", dark: "/favicon.ico" } as const;

export function parseThemeMode(value: unknown): ThemeMode {
  return value === "dark" || value === "system" || value === "light"
    ? value
    : DEFAULT_THEME;
}

export function readStoredThemeMode(): ThemeMode {
  try {
    return parseThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function systemPrefersDark(): boolean {
  try {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia(DARK_QUERY).matches
    );
  } catch {
    return false;
  }
}

export function resolveThemeMode(
  mode: ThemeMode,
  prefersDark: boolean,
): ResolvedTheme {
  if (mode === "system") return prefersDark ? "dark" : "light";
  return mode;
}

export function applyResolvedTheme(resolved: ResolvedTheme) {
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.setAttribute("data-openui-theme", resolved);
  root.style.colorScheme = resolved;
  const favicon = document.getElementById(FAVICON_ID);
  const href = FAVICON_HREFS[resolved];
  if (favicon && favicon.getAttribute("href") !== href) favicon.setAttribute("href", href);
}

/**
 * Runs inline in <head> before paint. Must match readStoredThemeMode/resolveThemeMode/
 * applyResolvedTheme above (ThemeMode.test.tsx runs it against the same cases).
 */
export const THEME_INIT_SCRIPT = `(function(){var m=${JSON.stringify(DEFAULT_THEME)};try{var s=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(s==="dark"||s==="system"||s==="light")m=s}catch(e){}var d=m==="dark";if(m==="system"){try{d=window.matchMedia(${JSON.stringify(
  DARK_QUERY,
)}).matches}catch(e){d=false}}var t=d?"dark":"light",r=document.documentElement;r.classList.toggle("dark",d);r.setAttribute("data-openui-theme",t);r.style.colorScheme=t;var i=document.getElementById(${JSON.stringify(
  FAVICON_ID,
)}),h=${JSON.stringify(FAVICON_HREFS)}[t];if(i&&i.getAttribute("href")!==h)i.setAttribute("href",h)})();`;
