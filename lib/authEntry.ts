const APP_ORIGIN = "https://vayu.invalid";

export function authReturnPath(value: string | null) {
  if (!value?.startsWith("/") || /^[\/\\]{2}/.test(value)) return "/";
  try {
    const url = new URL(value, APP_ORIGIN);
    if (url.origin === APP_ORIGIN && url.pathname === "/") {
      return url.pathname + url.search + url.hash;
    }
  } catch {
    // Invalid or external destinations fall back to the workspace.
  }
  return "/";
}

export function authEntryHref(mode: "sign-in" | "sign-up", returnPath: string) {
  const path = `/${mode}`;
  return returnPath === "/" ? path : `${path}?${new URLSearchParams({ redirect_url: returnPath })}`;
}
