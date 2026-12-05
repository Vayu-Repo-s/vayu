// @vitest-environment jsdom
import { StrictMode, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBilling } from "@/components/BillingProvider";
import { HarnessApp } from "./HarnessApp";
import { VayuAuthEntry } from "@/components/VayuAuthEntry";

const test = vi.hoisted(() => ({
  signedIn: false,
  clerkLoaded: true,
  journalReady: false,
  onboarding: true,
  router: { replace: vi.fn() },
}));

vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    user: test.signedIn ? { id: "trader" } : null,
    isSignedIn: test.signedIn,
    isLoaded: test.clerkLoaded,
  }),
  SignIn: ({ signUpUrl, forceRedirectUrl }: { signUpUrl: string; forceRedirectUrl: string }) => (
    <a href={signUpUrl} data-return={forceRedirectUrl}>Sign up</a>
  ),
  SignUp: ({ signInUrl, forceRedirectUrl }: { signInUrl: string; forceRedirectUrl: string }) => (
    <a href={signInUrl} data-return={forceRedirectUrl}>Sign in</a>
  ),
}));
vi.mock("@/components/VayuAuthScreen", () => ({ VayuAuthScreen: ({ children }: { children: ReactNode }) => children }));
vi.mock("convex/react", () => ({
  AuthLoading: () => null,
  Authenticated: ({ children }: { children: ReactNode }) =>
    test.signedIn ? children : null,
  Unauthenticated: ({ children }: { children: ReactNode }) =>
    test.signedIn ? null : children,

}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => "/",
  useRouter: () => test.router,
}));
vi.mock("@/components/JournalContext", () => ({
  JournalProvider: ({ children }: { children: (id: string) => ReactNode }) =>
    test.journalReady ? children("journal") : null,
}));
vi.mock("@/components/OnboardingGate", () => ({
  OnboardingGate: ({ children }: { children: ReactNode }) =>
    test.onboarding ? "Set up your journal" : children,
}));
vi.mock("@/components/JournalUI", () => ({
  ConfirmProvider: ({ children }: { children: ReactNode }) => children,
  Skeleton: () => null,
}));
vi.mock("@/components/DashboardCloudProvider", () => ({
  DashboardCloudProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/harness/HarnessShell", () => ({
  HarnessShell: () => <span data-ai-access={useBilling()?.access}>Your journal</span>,
}));


describe("workspace auth entry", () => {
  let container: HTMLDivElement;
  let root: Root;

  async function render() {
    await act(async () => root.render(<StrictMode><HarnessApp /></StrictMode>));
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    test.signedIn = false;
    test.clerkLoaded = true;
    test.journalReady = false;
    test.onboarding = true;
    test.router.replace.mockReset().mockImplementation((url: string) => {
      window.history.replaceState(null, "", url);
    });
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });


  it("opens sign-in for signed-out visitors", async () => {
    await render();
    expect(window.location.pathname).toBe("/sign-in");
    window.history.replaceState(null, "", "/?journal=j&session=s#recent");
    await render();
    const redirect = new URLSearchParams(window.location.search).get("redirect_url");
    expect(redirect).toBe("/?journal=j&session=s#recent");
  });

  it("keeps the journal link when switching auth forms", async () => {
    const returnPath = "/?journal=j&session=s#recent";
    const query = new URLSearchParams({ redirect_url: returnPath });
    window.history.replaceState(null, "", `/sign-up?${query}`);
    await act(async () => root.render(<VayuAuthEntry mode="sign-up" />));
    const signIn = container.querySelector("a");
    expect(signIn?.getAttribute("href")).toBe(`/sign-in?${query}`);
    expect(signIn?.dataset.return).toBe(returnPath);

    window.history.replaceState(null, "", `/sign-in?${query}`);
    await act(async () => root.render(<VayuAuthEntry mode="sign-in" />));
    const signUp = container.querySelector("a");
    expect(signUp?.getAttribute("href")).toBe(`/sign-up?${query}`);
    expect(signUp?.dataset.return).toBe(returnPath);
  });

  it.each(["https://external.example/", "//external.example/", "\\\\external.example/", "/sign-in"])(
    "returns to the workspace for an invalid auth destination %s",
    async (destination) => {
      const query = new URLSearchParams({ redirect_url: destination });
      window.history.replaceState(null, "", `/sign-up?${query}`);
      await act(async () => root.render(<VayuAuthEntry mode="sign-up" />));
      const link = container.querySelector("a");
      expect(link?.getAttribute("href")).toBe("/sign-in");
      expect(link?.dataset.return).toBe("/");
    },
  );

  it("opens the journal with AI available after setup", async () => {
    test.signedIn = true;
    test.journalReady = true;
    test.onboarding = false;
    const access = "unrestricted";

    await render();

    expect(container.textContent).toBe("Your journal");
    expect(container.querySelector("[data-ai-access]")?.getAttribute("data-ai-access")).toBe(access);
  });


});
