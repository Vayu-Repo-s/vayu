// Web push (feature 8, backend.md §7.20): VAPID keys come from the deployment's environment.

/** The VAPID public key the browser subscribes with; null = push isn't configured here. */
export function pushPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

/** Push services accept https endpoints only; cap sizes so a bad client can't store junk. */
export function checkSubscription(s: { endpoint: string; p256dh: string; auth: string; userAgent?: string }) {
  let url: URL;
  try {
    url = new URL(s.endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || s.endpoint.length > 1000) return null;
  if (!s.p256dh || s.p256dh.length > 200 || !s.auth || s.auth.length > 100) return null;
  return { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, userAgent: s.userAgent?.slice(0, 200) };
}

export type PushPayload = {
  title: string;
  body: string;
  /** Path in the web app to open on click, e.g. /harness?journal=…&session=… */
  url: string;
  /** Replaces an earlier notification with the same tag. */
  tag: string;
  journalId: string | null;
  threadId: string | null;
  kind: "daily_log" | "week_review" | "test";
};
