// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const script = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const origin = "http://localhost:3000";

function clickWorker(windows: Array<{
  url: string;
  focus: () => Promise<unknown>;
  navigate: (url: string) => Promise<unknown>;
}>, openWindow: (url: string) => Promise<unknown>, path: string) {
  const handlers = new Map<string, (event: unknown) => void>();
  const clients = {
    matchAll: vi.fn(async () => windows),
    openWindow: vi.fn(openWindow),
    claim: vi.fn(async () => {}),
  };
  const self = {
    location: { origin },
    clients,
    skipWaiting: vi.fn(async () => {}),
    addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
  };
  runInNewContext(script, { self, URL });
  let work: Promise<unknown> | undefined;
  const close = vi.fn();
  handlers.get("notificationclick")!({
    notification: { data: { url: path }, close },
    waitUntil: (promise: Promise<unknown>) => { work = promise; },
  });
  return { clients, close, work: work! };
}

describe("notification click", () => {
  const session = "/?journal=k123&session=m456";

  it("opens the requested session when the Vayu tab is closed", async () => {
    const openWindow = vi.fn(async () => ({}));
    const { clients, close, work } = clickWorker([], openWindow, session);
    await work;
    expect(close).toHaveBeenCalledOnce();
    expect(clients.openWindow).toHaveBeenCalledWith(`${origin}${session}`);
  });

  it("focuses an existing tab before navigating to the requested session", async () => {
    const order: string[] = [];
    const tab = {
      url: `${origin}/harness?journal=other`,
      focus: vi.fn(async () => { order.push("focus"); }),
      navigate: vi.fn(async (url: string) => { order.push(`navigate:${url}`); return {}; }),
    };
    const { clients, work } = clickWorker([tab], async () => ({}), session);
    await work;
    expect(order).toEqual(["focus", `navigate:${origin}${session}`]);
    expect(clients.openWindow).not.toHaveBeenCalled();
  });

  it("opens a new tab if the existing tab cannot be focused", async () => {
    const tab = {
      url: `${origin}/harness`,
      focus: vi.fn(async () => { throw new Error("closed"); }),
      navigate: vi.fn(async () => ({})),
    };
    const { clients, work } = clickWorker([tab], async () => ({}), session);
    await work;
    expect(tab.navigate).not.toHaveBeenCalled();
    expect(clients.openWindow).toHaveBeenCalledWith(`${origin}${session}`);
  });

  it("opens a new tab if navigation returns no client", async () => {
    const tab = {
      url: `${origin}/harness`,
      focus: vi.fn(async () => ({})),
      navigate: vi.fn(async () => null),
    };
    const { clients, work } = clickWorker([tab], async () => ({}), session);
    await work;
    expect(clients.openWindow).toHaveBeenCalledWith(`${origin}${session}`);
  });

  it("canonicalizes an old harness notification to root without losing journal/session", async () => {
    const { clients, work } = clickWorker([], async () => ({}), "/harness?journal=k123&session=m456");
    await work;
    expect(clients.openWindow).toHaveBeenCalledWith(`${origin}${session}`);
  });

  it("does not open a cross-origin URL from notification data", async () => {
    const { clients, work } = clickWorker([], async () => ({}), "https://outside.example/harness");
    await work;
    expect(clients.openWindow).toHaveBeenCalledWith(`${origin}/`);
  });
});
