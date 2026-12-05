// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import { JournalProvider, useJournalId } from "@/components/JournalContext";
import { useSessions } from "./useSessions";

const { push, replace, params } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  params: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push, replace }),
  useSearchParams: () => params,
}));

vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { id: "trader" } }) }));
vi.mock("@/components/JournalUI", () => ({ useConfirm: () => vi.fn(), Skeleton: () => null }));

vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useQuery: (fn: FunctionReference<"query">, args: { journalId?: string; archived?: boolean }) => {
    switch (getFunctionName(fn)) {
      case "journals:list":
        return [{ id: "primary", isDefault: true }, { id: "second", isDefault: false }];
      case "chat:getThread":
        return `general-${args.journalId}`;
      case "sessions:list":
        return args.archived ? [] : [
          { threadId: `general-${args.journalId}`, title: "Journal" },
          { threadId: `daily-${args.journalId}`, title: "Daily session" },
        ];
    }
  },
}));

function SelectedSession() {
  const journalId = useJournalId();
  const { active } = useSessions();
  return <p>{journalId} / {active?.threadId ?? "missing"}</p>;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("vayu.journal.v1:trader", "primary");
  params.delete("journal");
  params.delete("session");
  replace.mockClear();
});

it("opens the linked journal before the session and preserves browser navigation", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  async function render() {
    await act(async () => root.render(
      <JournalProvider requestedJournal={params.get("journal")} landingQuery="">
        {(journalId) => <SelectedSession key={journalId} />}
      </JournalProvider>,
    ));
  }

  try {
    params.set("journal", "second");
    params.set("session", "daily-second");
    await render();
    expect(host.textContent).toBe("second / daily-second");

    params.delete("journal");
    params.set("session", "daily-primary");
    await render();
    expect(host.textContent).toBe("primary / daily-primary");

    params.set("journal", "second");
    params.set("session", "daily-second");
    await render();
    expect(host.textContent).toBe("second / daily-second");
    expect(replace).not.toHaveBeenCalled();

    params.set("journal", "unavailable");
    params.set("session", "daily-primary");
    await render();
    expect(host.textContent).toBe("primary / missing");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
