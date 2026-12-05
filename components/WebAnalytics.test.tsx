import { describe, expect, it, vi } from "vitest";
import { analyticsScreen, createVisitTracker } from "@/lib/webAnalytics";

describe("web product analytics privacy", () => {
  it("only exposes fixed screens, ignoring content and unknown paths", () => {
    expect(analyticsScreen("/harness", "automations")).toBe("harness:automations");
    expect(analyticsScreen("/", "log")).toBe("harness:log");
    expect(analyticsScreen("/harness", "private note")).toBe("harness:home");
    expect(analyticsScreen("/upload/private-token", null)).toBeNull();
  });
});

describe("Clerk visit identity lifecycle", () => {
  function setup() {
    const client = { identify: vi.fn(), reset: vi.fn(), currentUserId: () => null, pageview: vi.fn() };
    const getClient = vi.fn(() => client);
    return { client, getClient, visit: createVisitTracker(getClient) };
  }

  it("waits for auth, identifies before capture and deduplicates remounts", () => {
    const { client, getClient, visit } = setup();
    visit(false, null, "harness:home");
    visit(true, null, "harness:home");
    expect(getClient).not.toHaveBeenCalled();
    visit(true, "user_1", "harness:home");
    visit(true, "user_1", "harness:home");
    expect(client.identify).toHaveBeenCalledExactlyOnceWith("user_1");
    expect(client.pageview).toHaveBeenCalledExactlyOnceWith("harness:home");
    expect(client.identify.mock.invocationCallOrder[0]).toBeLessThan(client.pageview.mock.invocationCallOrder[0]);
    visit(true, "user_1", "harness:automations");
    expect(client.pageview).toHaveBeenCalledTimes(2);
  });

  it("resets on account switching and sign-out without sending signed-out views", () => {
    const { client, visit } = setup();
    visit(true, "user_1", "harness:home");
    client.reset.mockClear();
    visit(true, "user_2", "harness:home");
    expect(client.reset).toHaveBeenCalledExactlyOnceWith(true);
    expect(client.identify).toHaveBeenLastCalledWith("user_2");
    visit(true, null, "harness:home");
    expect(client.reset).toHaveBeenCalledTimes(2);
    expect(client.pageview).toHaveBeenCalledTimes(2);
  });

  it("preserves a returning person's device but resets a different persisted account", () => {
    const client = { currentUserId: () => "user_1", identify: vi.fn(), reset: vi.fn(), pageview: vi.fn() };
    createVisitTracker(() => client)(true, "user_1", "harness:home");
    expect(client.reset).not.toHaveBeenCalled();
    createVisitTracker(() => client)(true, "user_2", "harness:home");
    expect(client.reset).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("missing config and SDK failures do not break the app and can retry", () => {
    expect(() => createVisitTracker(() => null)(true, "user_1", "harness:home")).not.toThrow();
    const { client, visit } = setup();
    client.identify.mockImplementationOnce(() => { throw new Error("blocked"); });
    expect(() => visit(true, "user_1", "harness:home")).not.toThrow();
    expect(client.pageview).not.toHaveBeenCalled();
    visit(true, "user_1", "harness:home");
    expect(client.pageview).toHaveBeenCalledOnce();
  });
});
