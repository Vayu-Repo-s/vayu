"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useMutation, useQuery } from "convex/react";
import { ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Modal } from "@/components/JournalUI";
import { useJournal, type JournalView } from "@/components/JournalContext";
import { api } from "@/convex/_generated/api";
import { formatConvexError } from "@/lib/vayu";
import { cn } from "@/lib/utils";

type JournalPanel =
  "menu" | "create" | "rename" | "manage" | "archive" | "delete";

export function JournalSwitcher({ mobile = false }: { mobile?: boolean }) {
  const { journal, journals, switchJournal } = useJournal();
  const [panel, setPanel] = useState<JournalPanel | null>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<JournalView>(journal);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [discardsDraft, setDiscardsDraft] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const all = useQuery(
    api.journals.list,
    panel ? { includeArchived: true } : "skip",
  );
  const create = useMutation(api.journals.create);
  const rename = useMutation(api.journals.rename);
  const archive = useMutation(api.journals.archive);
  const restore = useMutation(api.journals.unarchive);
  const remove = useMutation(api.journals.remove);
  const atLimit = (all ?? journals).length >= 3;
  const typeahead = useRef({ value: "", time: 0 });

  function open(next: JournalPanel, item = journal) {
    setDiscardsDraft(
      (next === "archive" || next === "delete") &&
        item.id === journal.id &&
        Boolean(document.querySelector('[data-vayu-dirty="true"]')),
    );
    setTarget(item);
    setName(next === "rename" ? item.name : "");
    setError("");
    setNotice("");
    setPanel(next);
  }

  function close() {
    setPanel(null);
    requestAnimationFrame(() => {
      trigger.current?.focus();
    });
  }

  useEffect(() => {
    if (!panel) return;
    const viewport = window.matchMedia("(max-width: 767px)");
    const resized = () => setPanel(null);
    viewport.addEventListener("change", resized);
    if (pending) return () => viewport.removeEventListener("change", resized);
    if (panel === "menu") {
      menu.current
        ?.querySelector<HTMLElement>('[aria-checked="true"]')
        ?.focus();
    } else if (input.current) {
      input.current.focus();
      input.current.select();
    }
    return () => viewport.removeEventListener("change", resized);
  }, [panel, pending]);

  useEffect(() => {
    if (mobile || panel !== "menu" || pending) return;
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !menu.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setPanel(null);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [mobile, panel, pending]);

  async function run(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(formatConvexError(err));
    } finally {
      setPending(false);
    }
  }

  function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        "button:not(:disabled)",
      ),
    );
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        if (!pending) close();
        return;
      case "Home":
        next = items[0];
        break;
      case "End":
        next = items.at(-1);
        break;
      case "ArrowDown":
        next = items[(index + 1) % items.length];
        break;
      case "ArrowUp":
        next = items[(index - 1 + items.length) % items.length];
        break;
      default: {
        if (
          event.key.length !== 1 ||
          !event.key.trim() ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey
        )
          return;
        const now = event.timeStamp;
        const prefix =
          now - typeahead.current.time < 600 ? typeahead.current.value : "";
        const value = prefix + event.key.toLocaleLowerCase();
        typeahead.current = { value, time: now };
        next = items.find((item) =>
          item.textContent?.trim().toLocaleLowerCase().startsWith(value),
        );
      }
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  const menuContent = (
    <div
      ref={menu}
      id={id}
      role="menu"
      aria-label="Journals"
      className={cn(
        "tw grid gap-1 [&_small]:px-2 [&_small]:text-muted-foreground",
        !mobile &&
          "absolute start-0 top-full z-30 mt-1.5 max-h-[calc(100dvh-85px)] w-64 overflow-y-auto rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-popover",
      )}
      onKeyDown={menuKeys}
      onBlur={(event) => {
        if (
          !mobile &&
          !pending &&
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget) &&
          (event.relatedTarget !== trigger.current ||
            (event.relatedTarget instanceof Element &&
              event.relatedTarget.matches(":focus-visible")))
        )
          setPanel(null);
      }}
    >
      {journals.map((item) => (
        <Button
          variant="ghost"
          key={item.id}
          className="h-auto w-full justify-between whitespace-normal wrap-anywhere text-start aria-checked:bg-accent"
          role="menuitemradio"
          aria-checked={item.id === journal.id}
          tabIndex={mobile ? 0 : -1}
          disabled={pending}
          onClick={() =>
            void run(async () => {
              if (await switchJournal(item.id)) close();
            })
          }
        >
          <span>{item.name}</span>
          {item.id === journal.id && <span aria-hidden="true">✓</span>}
        </Button>
      ))}
      <Separator />
      <Button
        variant="ghost"
        className="w-full justify-start"
        role="menuitem"
        tabIndex={mobile ? 0 : -1}
        disabled={atLimit || pending}
        onClick={() => open("create")}
      >
        New journal
      </Button>
      {atLimit && (
        <small>3-journal limit reached. Archived journals count.</small>
      )}
      <Button
        variant="ghost"
        className="w-full justify-start"
        role="menuitem"
        tabIndex={mobile ? 0 : -1}
        disabled={pending}
        onClick={() => open("rename")}
      >
        Rename
      </Button>
      <Button
        variant="ghost"
        className="w-full justify-start"
        role="menuitem"
        tabIndex={mobile ? 0 : -1}
        disabled={pending}
        onClick={() => open("manage")}
      >
        Manage journals
      </Button>
      {notice && <p role="status">{notice}</p>}
      {pending && <p role="status">Opening journal…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  const titles = {
    menu: "Journals",
    create: "New journal",
    rename: "Rename journal",
    manage: "Manage journals",
    archive: "Archive journal?",
    delete: "Delete journal?",
  };
  const managing = panel === "manage";
  const deleting = panel === "delete";
  const archiving = panel === "archive";
  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      if (panel === "create") {
        const result = await create({ name: name.trim() });
        open("menu");
        if (await switchJournal(result.journalId)) close();
        else setNotice("Journal created. Your previous journal is still open.");
      } else if (panel === "rename") {
        await rename({ journalId: target.id, name: name.trim() });
        close();
      } else if (deleting || archiving) {
        if (deleting) await remove({ journalId: target.id, confirmName: name });
        else await archive({ journalId: target.id });
        open("manage");
      }
    });
  }
  return (
    <div
      className={cn(
        "relative min-w-0 [&_[role=alert]]:text-destructive",
        mobile
          ? "journal-switcher-mobile max-w-[54vw] md:hidden [&_dialog]:inset-x-0 [&_dialog]:top-auto [&_dialog]:bottom-0 [&_dialog]:m-0 [&_dialog]:max-h-[85dvh] [&_dialog]:w-full [&_dialog]:max-w-none [&_dialog]:rounded-b-none [&_dialog]:pb-[max(20px,env(safe-area-inset-bottom))]"
          : "journal-switcher-desktop",
      )}
    >
      <Button
        variant="ghost"
        type="button"
        ref={trigger}
        className={cn(
          "journal-trigger min-w-0 font-medium",
          mobile
            ? "h-11 max-w-full justify-start gap-1.5 rounded-md px-2 text-[13px] text-foreground hover:bg-accent"
            : "h-7 w-full justify-start gap-2 rounded-md px-1.5 text-[13px] text-sidebar-foreground hover:bg-sidebar-hover hover:text-sidebar-accent-foreground md:max-lg:justify-center",
        )}
        aria-label={`Switch journal, ${journal.name}`}
        title={journal.name}
        aria-haspopup={mobile ? "dialog" : "menu"}
        aria-expanded={panel !== null}
        aria-controls={panel === "menu" ? id : undefined}
        onClick={() => (panel ? close() : open("menu"))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            open("menu");
          }
        }}
      >
        {!mobile && (
          <span
            aria-hidden="true"
            className="hidden size-5 shrink-0 place-items-center rounded-[5px] bg-primary-soft text-[11px] font-medium text-link md:grid"
          >
            {Array.from(journal.name)[0]}
          </span>
        )}
        <span className={cn("truncate", !mobile && "md:max-lg:hidden")}>
          {journal.name}
        </span>
        <ChevronsUpDown
          aria-hidden="true"
          className={cn(
            "ms-auto size-3.5 shrink-0 text-sidebar-muted",
            !mobile && "md:max-lg:hidden",
          )}
        />
      </Button>
      {panel === "menu" && !mobile && menuContent}
      {panel && (panel !== "menu" || mobile) && (
        <Modal
          title={titles[panel]}
          onClose={() => {
            if (!pending) close();
          }}
        >
          {panel === "menu" ? (
            menuContent
          ) : managing ? (
            <div className="mt-4 grid gap-2 wrap-anywhere">
              {!all && <p role="status">Loading journals…</p>}
              {all?.map((item) => {
                const active = item.status === "active";
                const last = active && journals.length === 1;
                return (
                  <div
                    className="grid gap-2 border-b border-border py-3"
                    key={item.id}
                  >
                    <strong>{item.name}</strong>
                    <small>
                      {active
                        ? item.id === journal.id
                          ? "Current journal"
                          : "Active"
                        : "Archived"}
                    </small>
                    <div className="row">
                      {active ? (
                        <Button
                          variant="ghost"
                          disabled={pending || last}
                          onClick={() => open("archive", item)}
                        >
                          Archive
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          disabled={pending}
                          onClick={() =>
                            void run(async () => {
                              await restore({ journalId: item.id });
                            })
                          }
                        >
                          Restore
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        disabled={pending || last}
                        onClick={() => open("delete", item)}
                      >
                        Delete
                      </Button>
                    </div>
                    {last && <small>Keep at least one active journal.</small>}
                  </div>
                );
              })}
              {error && <p role="alert">{error}</p>}
            </div>
          ) : (
            <form
              className="mt-4 grid gap-3 wrap-anywhere [&_label]:grid [&_label]:gap-2"
              onSubmit={submit}
            >
              {(archiving || deleting) && (
                <p>
                  {archiving
                    ? `“${target.name}” will move to Archived. You can restore it here.`
                    : `Permanently delete “${target.name}” and its trades, reviews, chat and dashboard?`}
                </p>
              )}
              {discardsDraft && (
                <p>Continuing will discard unsaved changes in this journal.</p>
              )}
              {!archiving && (
                <label>
                  {deleting
                    ? "Type the exact journal name to confirm"
                    : "Journal name"}
                  <Input
                    ref={input}
                    required
                    maxLength={40}
                    value={name}
                    disabled={pending}
                    aria-describedby={error ? id + "-error" : undefined}
                    aria-invalid={error ? true : undefined}
                    onChange={(e) => {
                      setName(e.target.value);
                      setError("");
                    }}
                  />
                </label>
              )}
              {error && (
                <p id={id + "-error"} role="alert">
                  {error}
                </p>
              )}
              <div className="row">
                <Button
                  variant="ghost"
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    archiving || deleting ? open("manage") : close()
                  }
                >
                  Cancel
                </Button>
                <Button
                  variant={deleting ? "destructive" : "default"}
                  type="submit"
                  disabled={
                    pending ||
                    (!archiving && !name.trim()) ||
                    (panel === "rename" && name.trim() === target.name) ||
                    (deleting && name !== target.name)
                  }
                >
                  {pending
                    ? "Saving…"
                    : archiving
                      ? "Archive journal"
                      : deleting
                        ? "Delete permanently"
                        : panel === "create"
                          ? "Create journal"
                          : "Save name"}
                </Button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
