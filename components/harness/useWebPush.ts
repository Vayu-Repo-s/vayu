"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { plainError } from "@/components/harness/useSessions";
import { captureWebError } from "@/lib/browserAnalytics";

type PushState =
  | "loading"
  | "unsupported"
  | "ios-install"
  | "denied"
  | "unconfigured"
  | "off"
  | "on";

type BrowserPush = {
  registration: ServiceWorkerRegistration;
  permission: NotificationPermission;
  subscription: PushSubscription | null;
};

function browserSupport() {
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true);
  if (ios && !standalone) return "ios-install";
  if (!window.isSecureContext || !("serviceWorker" in navigator) ||
      !("PushManager" in window) || !("Notification" in window)) {
    return "unsupported";
  }
  return "supported";
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

export function useWebPush() {
  const [support, setSupport] = useState<ReturnType<typeof browserSupport>>();
  const [browser, setBrowser] = useState<BrowserPush>();
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const subscription = browser?.subscription;
  const status = useQuery(api.push.status, subscription ? { endpoint: subscription.endpoint } : {});
  const subscribe = useMutation(api.push.subscribe);
  const unsubscribe = useMutation(api.push.unsubscribe);
  const testPush = useMutation(api.push.sendTest);

  useEffect(() => {
    let mounted = true;
    async function inspect() {
      const support = browserSupport();
      setSupport(support);
      if (support !== "supported" || running.current) return;
      try {
        await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (mounted && !running.current) {
          setBrowser({ registration, subscription, permission: Notification.permission });
        }
      } catch (err) {
        captureWebError(err, "reminder");
        if (mounted) {
          setError("Couldn’t start browser reminders. Reload the page and try again.");
        }
      }
    }
    void inspect();
    window.addEventListener("focus", inspect);
    return () => {
      mounted = false;
      window.removeEventListener("focus", inspect);
    };
  }, []);

  let state: PushState = "loading";
  if (support === "unsupported" || support === "ios-install") state = support;
  else if (browser?.permission === "denied") state = "denied";
  else if (status && !status.publicKey) state = "unconfigured";
  else if (browser && status) {
    state = browser.permission === "granted" && status.thisDevice ? "on" : "off";
  }

  async function run(action: () => Promise<void>, fallback: string) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      captureWebError(err, "reminder");
      const message = plainError(err);
      setError(message === "Something went wrong. Please try again." ? fallback : message);
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  async function enable() {
    if (!browser || !status?.publicKey) return;
    const publicKey = status.publicKey;
    await run(async () => {
      // Request before awaiting registration or a network call to keep the user gesture.
      const permission = await Notification.requestPermission();
      setBrowser({ ...browser, permission });
      if (permission !== "granted") return;
      const { registration } = browser;
      const subscription = await registration.pushManager.getSubscription() ??
        await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeKey(publicKey),
        });
      const { endpoint, keys } = subscription.toJSON();
      if (!endpoint || !keys?.p256dh || !keys.auth) {
        throw new Error("Incomplete push subscription");
      }
      setBrowser({ registration, subscription, permission });
      await subscribe({ endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent: navigator.userAgent });
    }, "Couldn’t turn on reminders. Check your browser settings and try again.");
  }

  async function disable() {
    if (!browser || !subscription || !status?.thisDevice) return;
    await run(async () => {
      await unsubscribe({ endpoint: subscription.endpoint });
      await subscription.unsubscribe();
      setBrowser({ ...browser, subscription: null });
    }, "Couldn’t finish turning off reminders. Please try again.");
  }

  async function sendTest() {
    await run(async () => {
      const { devices } = await testPush({});
      setNotice(devices === 0
        ? "Turn on reminders on a device to send a test."
        : `Test requested for ${devices} subscribed ${devices === 1 ? "device" : "devices"}.`);
    }, "Couldn’t send a test reminder. Please try again.");
  }

  return { state, devices: status?.devices ?? 0, pending, error, notice, enable, disable, sendTest };
}
