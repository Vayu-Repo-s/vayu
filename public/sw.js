self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  if (typeof payload?.title !== "string") return;
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openVayu(event.notification.data?.url));
});

async function openVayu(path) {
  const fallback = new URL("/", self.location.origin);
  let target = fallback;
  try {
    const url = new URL(path, fallback);
    if (url.origin === fallback.origin && (url.pathname === "/" || url.pathname === "/harness")) {
      target = new URL(url.search, fallback);
    }
  } catch {
    // Use the landing page for a malformed notification URL.
  }
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  // Focus before starting a navigation so focus can use the click's activation.
  for (const client of windows) {
    const current = new URL(client.url);
    if (
      current.origin !== target.origin ||
      (current.pathname !== "/" && current.pathname !== "/harness")
    ) continue;

    try {
      await client.focus();
      if (current.href !== target.href) {
        const navigated = await client.navigate(target.href);
        if (!navigated) continue;
      }
      return;
    } catch {
      // A tab may close while the click is being handled.
    }
  }
  await self.clients.openWindow(target.href);
}
