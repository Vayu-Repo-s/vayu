const SCREENS = new Set(["dashboard", "review", "log", "automations", "memory", "sheet"]);

/** Only fixed screen names leave the browser, never URL ids, query values or titles. */
export function analyticsScreen(pathname: string, view: string | null): string | null {
  if (pathname !== "/" && pathname !== "/harness") return null;
  return `harness:${view && SCREENS.has(view) ? view : "home"}`;
}

type AnalyticsClient = {
  currentUserId: () => unknown;
  identify: (id: string) => unknown;
  reset: (resetDeviceId?: boolean) => unknown;
  pageview: (screen: string) => unknown;
};

/** Kept outside React so Strict Mode and shell remounts don't duplicate visits. */
export function createVisitTracker(getClient: () => AnalyticsClient | null) {
  let identified: string | null = null;
  let lastScreen: string | null = null;
  return (loaded: boolean, userId: string | null, screen: string | null) => {
    if (!loaded) return;
    try {
      // Don't initialize or send anything for signed-out visitors.
      if (!userId && !identified) return;
      const client = getClient();
      if (!client) return;
      if (identified !== userId) {
        // Reset before an account switch as well as sign-out: never merge people.
        const previousUser = identified ?? client.currentUserId();
        if (previousUser && previousUser !== userId) client.reset(true);
        identified = null;
        lastScreen = null;
        if (userId) {
          client.identify(userId);
          identified = userId;
        }
      }
      if (userId && screen && screen !== lastScreen) {
        client.pageview(screen);
        lastScreen = screen;
      }
    } catch {
      // Analytics must never interrupt sign-in, navigation or the journal.
    }
  };
}
