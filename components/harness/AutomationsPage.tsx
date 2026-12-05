"use client";

import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowUpRight,
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  Clock,
  Loader2,
  Pause,
  Play,
  Send,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useJournal } from "@/components/JournalContext";
import { plainError } from "@/components/harness/useSessions";
import { useWebPush } from "@/components/harness/useWebPush";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { addDays, formatShortDate, pluralize, todayIst } from "@/lib/vayu";

export type AutomationsListData = FunctionReturnType<
  typeof api.automations.list
>;
export type AutomationView = NonNullable<AutomationsListData["dailyLog"]>;
export type AutomationKind = AutomationView["kind"];
export type AutomationRunView = FunctionReturnType<
  typeof api.automations.runs
>[number];

type PushHookState = ReturnType<typeof useWebPush>;
type PushAction = "enable" | "disable" | "test";
type RunFilter = "all" | AutomationKind;

const IST_OFFSET_MS = 330 * 60 * 1000;
const INITIAL_VISIBLE_RUNS = 6;

const WEEKDAYS_MON_FIRST: ReadonlyArray<{
  value: number;
  short: string;
  long: string;
}> = [
  { value: 1, short: "Mon", long: "Monday" },
  { value: 2, short: "Tue", long: "Tuesday" },
  { value: 3, short: "Wed", long: "Wednesday" },
  { value: 4, short: "Thu", long: "Thursday" },
  { value: 5, short: "Fri", long: "Friday" },
  { value: 6, short: "Sat", long: "Saturday" },
  { value: 0, short: "Sun", long: "Sunday" },
];

const AUTOMATION_COPY: Record<
  AutomationKind,
  {
    title: string;
    shortTitle: string;
    description: string;
    weekdaysLabel: string;
    multiDay: boolean;
  }
> = {
  daily_log: {
    title: "Daily log",
    shortTitle: "Daily log",
    description:
      "Opens today’s session on selected days so you can record fills and notes.",
    weekdaysLabel: "Days (IST)",
    multiDay: true,
  },
  week_review: {
    title: "Weekly review",
    shortTitle: "Weekly review",
    description:
      "Opens your weekly review session once a week to check rules and patterns.",
    weekdaysLabel: "Day (IST)",
    multiDay: false,
  },
};

function istParts(epochMs: number): { ymd: string; hhmm: string } {
  const iso = new Date(epochMs + IST_OFFSET_MS).toISOString();
  return { ymd: iso.slice(0, 10), hhmm: iso.slice(11, 16) };
}

/** Format epoch ms as ISO 8601 in fixed IST (`+05:30`) for `<time dateTime>`. */
function formatIstIso(epochMs: number): string {
  return `${new Date(epochMs + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30`;
}

/** Validate IST 24-hour `HH:mm`. */
export function isValidIstTime24(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Format `HH:mm` IST as `3:45 pm IST` / `10:00 am IST`. */
export function formatIstTimeHm(hhmm: string): string {
  if (!isValidIstTime24(hhmm)) return `${hhmm} IST`;
  const [hourRaw, minute] = hhmm.split(":");
  const hour = Number(hourRaw);
  const period = hour < 12 ? "am" : "pm";
  const h12 = hour % 12 || 12;
  return `${h12}:${minute} ${period} IST`;
}

function normalizeWeekdays(weekdays: readonly number[]): number[] {
  return [...new Set(weekdays)].sort((a, b) => a - b);
}

function sameWeekdays(a: readonly number[], b: readonly number[]): boolean {
  const left = normalizeWeekdays(a);
  const right = normalizeWeekdays(b);
  return (
    left.length === right.length && left.every((val, idx) => val === right[idx])
  );
}

/** Human summary for selected weekdays (`0 = Sun … 6 = Sat`). */
export function formatWeekdaysSummary(
  kind: AutomationKind,
  weekdays: readonly number[],
): string {
  const matched = WEEKDAYS_MON_FIRST.filter((day) =>
    weekdays.includes(day.value),
  );
  if (matched.length === 0) return "No days picked";
  if (kind === "week_review" && matched.length === 1) {
    return `Every ${matched[0].long}`;
  }
  if (matched.length === 7) return "Every day";
  const valuesKey = matched.map((day) => day.value).join(",");
  if (valuesKey === "1,2,3,4,5") return "Mon–Fri";
  if (valuesKey === "6,0") return "Sat, Sun";
  return matched.map((day) => day.short).join(", ");
}

export function formatScheduleSummary(
  kind: AutomationKind,
  weekdays: readonly number[],
  time: string,
): string {
  return `${formatWeekdaysSummary(kind, weekdays)} · ${formatIstTimeHm(time)}`;
}

/** Format epoch ms in IST with weekday-first date, e.g. `Today, Wed 2 Dec · 3:45 pm IST`. */
export function formatIstTimestampLabel(
  epochMs: number,
  todayYmd = todayIst(),
): string {
  const { ymd, hhmm } = istParts(epochMs);
  const year = ymd.slice(0, 4);
  const baseDate = formatShortDate(ymd);
  const dateWithYear =
    year === todayYmd.slice(0, 4) ? baseDate : `${baseDate} ${year}`;
  const datePart =
    ymd === todayYmd
      ? `Today, ${dateWithYear}`
      : ymd === addDays(todayYmd, 1)
        ? `Tomorrow, ${dateWithYear}`
        : dateWithYear;
  return `${datePart} · ${formatIstTimeHm(hhmm)}`;
}

export function automationSessionPath(
  journalId: Id<"journals">,
  threadId: string,
): string {
  return `/?journal=${encodeURIComponent(journalId)}&session=${encodeURIComponent(threadId)}`;
}

function describePushError(error: string | null): string {
  if (error === "push_not_configured") {
    return "Browser reminders aren’t set up on this server.";
  }
  if (error === "subscription_expired") {
    return "Browser permission expired — turn reminders on again.";
  }
  if (!error) return "Couldn’t deliver the browser reminder.";
  return `Couldn’t send reminder (${error}).`;
}

export function describeRunStatus(run: AutomationRunView): {
  badgeLabel: string;
  toneClass: string;
  detail: string;
} {
  const sessionAction = run.sessionCreated
    ? "Opened new session"
    : "Reopened session";

  switch (run.status) {
    case "sending":
      return {
        badgeLabel: "Sending",
        toneClass: "border-primary/25 bg-primary-soft text-link",
        detail: `${run.sessionCreated ? "Opening session" : "Updating session"} · Sending browser alert…`,
      };
    case "sent":
      return {
        badgeLabel: "Sent",
        toneClass: "border-gain/25 bg-gain-soft text-gain",
        detail: `${sessionAction} · Sent to ${
          run.delivered === run.devices
            ? pluralize(run.delivered, "browser")
            : `${run.delivered} of ${pluralize(run.devices, "browser")}`
        }`,
      };
    case "no_devices":
      return {
        badgeLabel: "No browser on",
        toneClass: "border-warning/30 bg-warning-soft text-warning",
        detail: `${sessionAction} · No browser had reminders turned on`,
      };
    case "failed":
      return {
        badgeLabel: "Failed",
        toneClass: "border-loss/25 bg-loss-soft text-loss",
        detail: `${sessionAction} · ${describePushError(run.error)}`,
      };
    case "skipped_paused":
      return {
        badgeLabel: "Skipped · paused",
        toneClass: "border-border bg-muted/70 text-muted-foreground",
        detail: "Paused when due — no session opened",
      };
    case "skipped_archived":
      return {
        badgeLabel: "Skipped · archived",
        toneClass: "border-border bg-muted/70 text-muted-foreground",
        detail: "Journal was archived — no session opened",
      };
    default:
      return {
        badgeLabel: run.status,
        toneClass: "border-border bg-muted/70 text-muted-foreground",
        detail: sessionAction,
      };
  }
}

/**
 * Automations settings & run history for the open journal (backend.md §7.20):
 * - Browser reminder permissions & test notification via `useWebPush()` (user-wide)
 * - Fixed `daily_log` and `week_review` schedules with IST next run, edit, and pause/resume
 * - Short run history with user-readable delivery statuses and session deep links
 */
export function AutomationsPage() {
  const { journalId, journal } = useJournal();
  const push = useWebPush();
  const listData = useQuery(api.automations.list, { journalId });
  const runsData = useQuery(api.automations.runs, { journalId });
  const saveAutomation = useMutation(api.automations.save);
  const setPausedMutation = useMutation(api.automations.setPaused);

  return (
    <div className="tw flex min-h-0 flex-1 flex-col overflow-y-auto bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-[46rem] flex-col gap-7 px-4 pt-5 pb-12 sm:px-6 md:pt-7">
        <header className="grid gap-1.5">
          <h1 className="m-0 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Automations
          </h1>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            Open sessions automatically for{" "}
            <span className="font-medium text-foreground wrap-anywhere">
              {journal.name}
            </span>
            . All schedules and run times follow IST (UTC+05:30).
          </p>
        </header>

        <RemindersCard push={push} listDevices={listData?.devices} />

        <section aria-label="Scheduled sessions" className="grid gap-3">
          <div className="grid gap-0.5">
            <h2 className="m-0 text-xs font-medium text-muted-foreground">
              Schedules · {journal.name}
            </h2>
            <p className="m-0 text-xs text-muted-foreground">
              Each run opens the session and marks it waiting. Paused schedules
              keep their slot and record skipped runs.
            </p>
          </div>

          {listData === undefined ? (
            <SchedulesSkeleton />
          ) : (
            <div className="grid gap-3">
              <AutomationScheduleCard
                kind="daily_log"
                automation={listData.dailyLog}
                defaultSchedule={listData.defaults.daily_log}
                pushState={push.state}
                connectedDevices={
                  push.state === "loading" ? listData.devices : push.devices
                }
                onSave={async (weekdays, time) => {
                  await saveAutomation({
                    journalId,
                    kind: "daily_log",
                    weekdays,
                    time,
                  });
                }}
                onSetPaused={async (paused) => {
                  await setPausedMutation({
                    journalId,
                    kind: "daily_log",
                    paused,
                  });
                }}
              />

              <AutomationScheduleCard
                kind="week_review"
                automation={listData.weekReview}
                defaultSchedule={listData.defaults.week_review}
                pushState={push.state}
                connectedDevices={
                  push.state === "loading" ? listData.devices : push.devices
                }
                onSave={async (weekdays, time) => {
                  await saveAutomation({
                    journalId,
                    kind: "week_review",
                    weekdays,
                    time,
                  });
                }}
                onSetPaused={async (paused) => {
                  await setPausedMutation({
                    journalId,
                    kind: "week_review",
                    paused,
                  });
                }}
              />
            </div>
          )}
        </section>

        <RunHistorySection journalId={journalId} runs={runsData} />
      </div>
    </div>
  );
}

function InlineAlert({
  variant,
  message,
  onDismiss,
}: {
  variant: "error" | "notice";
  message: string;
  onDismiss?: () => void;
}) {
  const isError = variant === "error";
  return (
    <div
      role={isError ? "alert" : "status"}
      className={cn(
        "flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs leading-snug",
        isError
          ? "border-loss/25 bg-loss-soft text-loss"
          : "border-primary/20 bg-primary/5 text-foreground",
      )}
    >
      <span className="min-w-0 wrap-anywhere">{message}</span>
      {onDismiss && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className={cn(
            "size-5 shrink-0 rounded max-md:-m-3 max-md:size-11",
            isError
              ? "text-loss hover:bg-loss/10 hover:text-loss"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
          aria-label={isError ? "Dismiss error" : "Dismiss notice"}
          onClick={onDismiss}
        >
          <X className="size-3" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

function RemindersCard({
  push,
  listDevices,
}: {
  push: PushHookState;
  listDevices?: number;
}) {
  const [busyAction, setBusyAction] = useState<PushAction | null>(null);
  const enableBtnRef = useRef<HTMLButtonElement>(null);
  const testBtnRef = useRef<HTMLButtonElement>(null);
  const disableBtnRef = useRef<HTMLButtonElement>(null);

  const devices = push.state === "loading" ? (listDevices ?? 0) : push.devices;
  const isPending = push.pending || busyAction !== null;

  async function runAction(action: PushAction, fn: () => Promise<void>) {
    if (isPending) return;
    setBusyAction(action);
    try {
      await fn();
    } finally {
      setBusyAction(null);
      requestAnimationFrame(() => {
        if (action === "test") {
          testBtnRef.current?.focus({ preventScroll: true });
        } else if (action === "enable") {
          (disableBtnRef.current ?? enableBtnRef.current)?.focus({
            preventScroll: true,
          });
        } else {
          (enableBtnRef.current ?? disableBtnRef.current)?.focus({
            preventScroll: true,
          });
        }
      });
    }
  }

  let badgeLabel = "Checking…";
  let badgeClass = "border-border bg-muted/70 text-muted-foreground";
  let icon: ReactNode = (
    <Bell className="size-4 text-muted-foreground" aria-hidden="true" />
  );
  let headline = "";

  switch (push.state) {
    case "loading":
      break;
    case "on":
      badgeLabel = "On in this browser";
      badgeClass = "border-gain/25 bg-gain-soft text-gain";
      icon = <BellRing className="size-4 text-primary" aria-hidden="true" />;
      headline =
        devices <= 1
          ? "Reminders arrive here whenever a scheduled session opens. Clicking one takes you straight into it."
          : `Connected on this browser (${pluralize(devices, "browser")} subscribed across your account).`;
      break;
    case "off":
      badgeLabel = "Off in this browser";
      badgeClass = "border-border bg-muted/70 text-muted-foreground";
      icon = (
        <Bell className="size-4 text-muted-foreground" aria-hidden="true" />
      );
      headline =
        devices === 0
          ? "Turn on browser notifications to get a reminder when a session opens, even when this tab isn’t open."
          : `Off on this browser. ${pluralize(devices, "other browser")} currently subscribed for your account.`;
      break;
    case "denied":
      badgeLabel = "Blocked";
      badgeClass = "border-loss/25 bg-loss-soft text-loss";
      icon = <BellOff className="size-4 text-loss" aria-hidden="true" />;
      headline =
        "Notifications are blocked for Vayu in your browser’s site settings. Allow notifications there, then return to this tab or reload." +
        (devices > 0
          ? ` ${pluralize(devices, "other browser")} still connected.`
          : "");
      break;
    case "ios-install":
      badgeLabel = "Add to Home Screen";
      badgeClass = "border-warning/30 bg-warning-soft text-warning";
      icon = <Bell className="size-4 text-warning" aria-hidden="true" />;
      headline =
        "On iPhone and iPad, Safari delivers web notifications only from an installed app: tap Share, choose Add to Home Screen, then reopen Vayu from the icon." +
        (devices > 0
          ? ` ${pluralize(devices, "other browser")} connected.`
          : "");
      break;
    case "unsupported":
      badgeLabel = "Unsupported browser";
      badgeClass = "border-border bg-muted/70 text-muted-foreground";
      icon = (
        <BellOff className="size-4 text-muted-foreground" aria-hidden="true" />
      );
      headline =
        "This browser doesn’t support web notifications. Scheduled sessions still open automatically; open Vayu in Chrome, Edge, Firefox, or an installed Home Screen app for alerts." +
        (devices > 0
          ? ` ${pluralize(devices, "other browser")} connected.`
          : "");
      break;
    case "unconfigured":
      badgeLabel = "Server not configured";
      badgeClass = "border-warning/30 bg-warning-soft text-warning";
      icon = <BellOff className="size-4 text-warning" aria-hidden="true" />;
      headline =
        "Web push keys aren’t configured on this server yet. Scheduled runs will still open your sessions automatically.";
      break;
  }

  return (
    <section
      aria-label="Browser reminders"
      className="grid gap-3 rounded-lg border border-border bg-card-elevated p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-secondary">
            {icon}
          </span>
          <div className="grid min-w-0 gap-0.5">
            <h2 className="m-0 text-[15px] font-semibold tracking-tight text-foreground">
              Browser reminders
            </h2>
            <p className="m-0 text-xs text-muted-foreground">
              User-wide · alerts every browser you turn on across all journals
            </p>
          </div>
        </div>

        {push.state === "loading" ? (
          <Skeleton className="h-5 w-28 rounded-full bg-accent" />
        ) : (
          <Badge
            variant="outline"
            className={cn(
              "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium",
              badgeClass,
            )}
          >
            {badgeLabel}
          </Badge>
        )}
      </div>

      {push.state === "loading" ? (
        <div
          role="status"
          aria-label="Checking browser reminders"
          className="grid gap-2"
        >
          <Skeleton className="h-4 w-3/4 bg-accent/70" />
          <Skeleton className="h-8 w-36 rounded-lg bg-accent/60" />
          <span className="sr-only">Checking browser reminders</span>
        </div>
      ) : (
        <p className="m-0 text-[13px] leading-relaxed text-foreground/85">
          {headline}
        </p>
      )}

      {push.error && <InlineAlert variant="error" message={push.error} />}
      {push.notice && <InlineAlert variant="notice" message={push.notice} />}

      {push.state !== "loading" && push.state !== "unconfigured" && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {push.state === "off" && (
            <Button
              ref={enableBtnRef}
              type="button"
              size="sm"
              aria-disabled={isPending ? "true" : undefined}
              aria-busy={busyAction === "enable" ? "true" : undefined}
              onClick={() => void runAction("enable", push.enable)}
              className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
            >
              {busyAction === "enable" ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Turning on…</span>
                </>
              ) : (
                <>
                  <Bell className="size-3.5" aria-hidden="true" />
                  <span>Turn on reminders</span>
                </>
              )}
            </Button>
          )}

          {devices > 0 && (
            <Button
              ref={testBtnRef}
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={isPending ? "true" : undefined}
              aria-busy={busyAction === "test" ? "true" : undefined}
              onClick={() => void runAction("test", push.sendTest)}
              className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
            >
              {busyAction === "test" ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Sending test…</span>
                </>
              ) : (
                <>
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>Send test</span>
                </>
              )}
            </Button>
          )}

          {push.state === "on" && (
            <Button
              ref={disableBtnRef}
              type="button"
              variant="ghost"
              size="sm"
              aria-disabled={isPending ? "true" : undefined}
              aria-busy={busyAction === "disable" ? "true" : undefined}
              onClick={() => void runAction("disable", push.disable)}
              className="text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
            >
              {busyAction === "disable" ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Turning off…</span>
                </>
              ) : (
                "Turn off on this browser"
              )}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function SchedulesSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading automation schedules"
      className="grid gap-3"
    >
      {[0, 1].map((idx) => (
        <div
          key={idx}
          className="grid gap-3 rounded-lg border border-border bg-card-elevated p-4 sm:p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-32 bg-accent" />
            <Skeleton className="h-5 w-16 rounded-full bg-accent/80" />
          </div>
          <Skeleton className="h-3.5 w-72 max-w-full bg-accent/65" />
          <Skeleton className="h-14 w-full rounded-lg bg-accent/45" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-28 rounded-lg bg-accent/70" />
            <Skeleton className="h-8 w-20 rounded-lg bg-accent/50" />
          </div>
        </div>
      ))}
      <span className="sr-only">Loading automation schedules</span>
    </div>
  );
}

function AutomationScheduleCard({
  kind,
  automation,
  defaultSchedule,
  pushState,
  connectedDevices,
  onSave,
  onSetPaused,
}: {
  kind: AutomationKind;
  automation: AutomationView | null;
  defaultSchedule: { weekdays: number[]; time: string };
  pushState: PushHookState["state"];
  connectedDevices: number;
  onSave: (weekdays: number[], time: string) => Promise<void>;
  onSetPaused: (paused: boolean) => Promise<void>;
}) {
  const copy = AUTOMATION_COPY[kind];
  const ids = useId();
  const radioName = `${ids}-review-day`;
  const timeInputId = `${ids}-time`;
  const daysErrorId = `${ids}-days-error`;
  const timeErrorId = `${ids}-time-error`;

  const [editing, setEditing] = useState(false);
  const [weekdaysDraft, setWeekdaysDraft] = useState<number[]>(() =>
    normalizeWeekdays(automation?.weekdays ?? defaultSchedule.weekdays),
  );
  const [timeDraft, setTimeDraft] = useState(
    () => automation?.time ?? defaultSchedule.time,
  );
  const [daysError, setDaysError] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "turn_on" | "pause" | "resume" | null>(
    null,
  );

  const editButtonRef = useRef<HTMLButtonElement>(null);
  const pauseToggleRef = useRef<HTMLButtonElement>(null);
  const firstDayInputRef = useRef<HTMLInputElement>(null);
  const timeInputRef = useRef<HTMLInputElement>(null);

  const initialWeekdays = normalizeWeekdays(
    automation?.weekdays ?? defaultSchedule.weekdays,
  );
  const initialTime = automation?.time ?? defaultSchedule.time;
  const isDirty =
    editing &&
    (!sameWeekdays(weekdaysDraft, initialWeekdays) || timeDraft !== initialTime);
  const isBusy = busy !== null;

  function openEdit() {
    if (isBusy) return;
    setActionError(null);
    setDaysError(null);
    setTimeError(null);
    setWeekdaysDraft(
      normalizeWeekdays(automation?.weekdays ?? defaultSchedule.weekdays),
    );
    setTimeDraft(automation?.time ?? defaultSchedule.time);
    setEditing(true);
    requestAnimationFrame(() => {
      firstDayInputRef.current?.focus({ preventScroll: true });
    });
  }

  function cancelEdit() {
    if (isBusy) return;
    setActionError(null);
    setDaysError(null);
    setTimeError(null);
    setEditing(false);
    requestAnimationFrame(() => {
      editButtonRef.current?.focus({ preventScroll: true });
    });
  }

  async function handleTurnOnDefaults() {
    if (isBusy) return;
    setActionError(null);
    setBusy("turn_on");
    try {
      await onSave(
        normalizeWeekdays(defaultSchedule.weekdays),
        defaultSchedule.time,
      );
      requestAnimationFrame(() => {
        editButtonRef.current?.focus({ preventScroll: true });
      });
    } catch (err) {
      setActionError(plainError(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleTogglePause() {
    if (!automation || isBusy) return;
    const nextPaused = automation.status !== "paused";
    setActionError(null);
    setBusy(nextPaused ? "pause" : "resume");
    try {
      await onSetPaused(nextPaused);
      requestAnimationFrame(() => {
        pauseToggleRef.current?.focus({ preventScroll: true });
      });
    } catch (err) {
      setActionError(plainError(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;

    const normalized = normalizeWeekdays(weekdaysDraft);
    let firstInvalid: HTMLElement | null = null;

    if (copy.multiDay) {
      if (normalized.length === 0) {
        setDaysError("Pick at least one day.");
        firstInvalid = firstDayInputRef.current;
      } else {
        setDaysError(null);
      }
    } else if (normalized.length !== 1) {
      setDaysError("Pick exactly one day for the weekly review.");
      firstInvalid = firstDayInputRef.current;
    } else {
      setDaysError(null);
    }

    if (!isValidIstTime24(timeDraft)) {
      setTimeError("Enter a valid time in HH:mm (IST).");
      firstInvalid = firstInvalid ?? timeInputRef.current;
    } else {
      setTimeError(null);
    }

    if (firstInvalid || normalized.length === 0 || !isValidIstTime24(timeDraft)) {
      firstInvalid?.focus();
      return;
    }

    if (
      automation &&
      sameWeekdays(normalized, automation.weekdays) &&
      timeDraft === automation.time
    ) {
      cancelEdit();
      return;
    }

    setActionError(null);
    setBusy("save");
    try {
      await onSave(normalized, timeDraft);
      setEditing(false);
      requestAnimationFrame(() => {
        editButtonRef.current?.focus({ preventScroll: true });
      });
    } catch (err) {
      setActionError(plainError(err));
    } finally {
      setBusy(null);
    }
  }

  function handleFormKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Escape" && !isBusy) {
      event.preventDefault();
      cancelEdit();
    }
  }

  function toggleDay(dayValue: number) {
    setDaysError(null);
    setActionError(null);
    if (!copy.multiDay) {
      setWeekdaysDraft([dayValue]);
      return;
    }
    setWeekdaysDraft((prev) =>
      prev.includes(dayValue)
        ? prev.filter((item) => item !== dayValue)
        : normalizeWeekdays([...prev, dayValue]),
    );
  }

  const displayedWeekdays = automation?.weekdays ?? defaultSchedule.weekdays;
  const displayedTime = automation?.time ?? defaultSchedule.time;

  let statusLabel = "Not scheduled";
  let statusBadgeClass = "border-border bg-muted/70 text-muted-foreground";
  if (automation?.status === "active") {
    statusLabel = "Active";
    statusBadgeClass = "border-gain/25 bg-gain-soft text-gain";
  } else if (automation?.status === "paused") {
    statusLabel = "Paused";
    statusBadgeClass = "border-warning/30 bg-warning-soft text-warning";
  }

  return (
    <article
      aria-label={copy.title}
      className="grid gap-3.5 rounded-lg border border-border bg-card-elevated p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h3 className="m-0 text-[15px] font-semibold tracking-tight text-foreground">
            {copy.title}
          </h3>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {copy.description}
          </p>
        </div>

        <Badge
          variant="outline"
          className={cn(
            "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium",
            statusBadgeClass,
          )}
        >
          {statusLabel}
        </Badge>
      </div>

      {editing ? (
        <form
          noValidate
          data-vayu-dirty={isDirty ? "true" : undefined}
          onSubmit={(e) => void handleSaveSubmit(e)}
          onKeyDown={handleFormKeyDown}
          className="grid gap-4 rounded-lg border border-border bg-muted/20 p-3.5 sm:p-4"
        >
          <fieldset
            aria-invalid={daysError ? "true" : undefined}
            aria-describedby={daysError ? daysErrorId : undefined}
            className="grid gap-2"
          >
            <legend className="text-xs font-medium text-foreground">
              {copy.weekdaysLabel}
            </legend>
            <div
              role={copy.multiDay ? undefined : "radiogroup"}
              aria-label={copy.weekdaysLabel}
              className="flex flex-wrap gap-1.5"
            >
              {WEEKDAYS_MON_FIRST.map((day, idx) => {
                const checked = weekdaysDraft.includes(day.value);
                return (
                  <label
                    key={day.value}
                    className={cn(
                      "inline-flex h-9 min-w-[2.75rem] cursor-pointer items-center justify-center rounded-full border px-3 text-xs font-medium transition-colors select-none max-sm:h-11",
                      "has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-1",
                      checked
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-input bg-background text-foreground hover:bg-accent",
                    )}
                  >
                    <input
                      ref={idx === 0 ? firstDayInputRef : undefined}
                      type={copy.multiDay ? "checkbox" : "radio"}
                      name={copy.multiDay ? undefined : radioName}
                      checked={checked}
                      aria-label={day.long}
                      onChange={() => toggleDay(day.value)}
                      className="sr-only"
                    />
                    <span>{day.short}</span>
                  </label>
                );
              })}
            </div>
            {daysError && (
              <p id={daysErrorId} role="alert" className="m-0 text-xs text-loss">
                {daysError}
              </p>
            )}
          </fieldset>

          <div className="grid gap-1.5">
            <label
              htmlFor={timeInputId}
              className="text-xs font-medium text-foreground"
            >
              Time (IST)
            </label>
            <div className="flex flex-wrap items-center gap-2.5">
              <Input
                ref={timeInputRef}
                id={timeInputId}
                type="time"
                value={timeDraft}
                aria-invalid={timeError ? "true" : undefined}
                aria-describedby={timeError ? timeErrorId : undefined}
                onChange={(e) => {
                  setTimeDraft(e.target.value);
                  setTimeError(null);
                  setActionError(null);
                }}
                className="h-9 w-36 bg-background text-base tabular-nums max-sm:h-11 md:text-sm"
              />
              <span className="text-xs text-muted-foreground tabular-nums">
                {isValidIstTime24(timeDraft)
                  ? `${formatIstTimeHm(timeDraft)} · Asia/Kolkata`
                  : "Asia/Kolkata"}
              </span>
            </div>
            {timeError && (
              <p id={timeErrorId} role="alert" className="m-0 text-xs text-loss">
                {timeError}
              </p>
            )}
          </div>

          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {automation?.status === "paused"
              ? "Saving updates the next slot, while keeping this automation paused until you resume it."
              : "Saving updates the schedule in IST and replaces any pending run."}
          </p>

          {actionError && (
            <InlineAlert
              variant="error"
              message={actionError}
              onDismiss={() => setActionError(null)}
            />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              aria-disabled={isBusy ? "true" : undefined}
              aria-busy={busy === "save" ? "true" : undefined}
              className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
            >
              {busy === "save" ? (
                <>
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>Saving…</span>
                </>
              ) : automation ? (
                "Save schedule"
              ) : (
                "Save & turn on"
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={isBusy ? "true" : undefined}
              onClick={cancelEdit}
              className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="m-0 grid gap-3 rounded-lg border border-border/80 bg-muted/25 px-3.5 py-3 sm:grid-cols-2">
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">
                {automation ? "Schedule" : "Default schedule"}
              </dt>
              <dd className="m-0 flex items-center gap-1.5 text-[13px] font-medium text-foreground tabular-nums">
                <Clock
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="wrap-anywhere">
                  {formatScheduleSummary(
                    kind,
                    displayedWeekdays,
                    displayedTime,
                  )}
                </span>
              </dd>
            </div>

            <div className="grid min-w-0 gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">
                Next run (IST)
              </dt>
              <dd className="m-0 flex items-center gap-1.5 text-[13px] text-foreground tabular-nums">
                <CalendarClock
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                {!automation ? (
                  <span className="text-muted-foreground">
                    Not turned on yet
                  </span>
                ) : automation.status === "paused" ? (
                  <span className="text-muted-foreground wrap-anywhere">
                    Paused · skips{" "}
                    <time
                      dateTime={formatIstIso(automation.nextRunAt)}
                      title={`${automation.nextRunDate} · ${automation.time} IST`}
                    >
                      {formatIstTimestampLabel(automation.nextRunAt)}
                    </time>
                  </span>
                ) : (
                  <time
                    dateTime={formatIstIso(automation.nextRunAt)}
                    title={`${automation.nextRunDate} · ${automation.time} IST`}
                    className="font-medium wrap-anywhere"
                  >
                    {formatIstTimestampLabel(automation.nextRunAt)}
                  </time>
                )}
              </dd>
            </div>
          </dl>

          {automation?.status === "active" &&
            connectedDevices === 0 &&
            pushState !== "loading" &&
            pushState !== "unconfigured" && (
              <p className="m-0 text-xs text-muted-foreground">
                Sessions will still open on schedule; turn on browser reminders
                above to receive alerts.
              </p>
            )}

          {actionError && (
            <InlineAlert
              variant="error"
              message={actionError}
              onDismiss={() => setActionError(null)}
            />
          )}

          <div className="flex flex-wrap items-center gap-2">
            {!automation ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  aria-disabled={isBusy ? "true" : undefined}
                  aria-busy={busy === "turn_on" ? "true" : undefined}
                  onClick={() => void handleTurnOnDefaults()}
                  className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
                >
                  {busy === "turn_on" ? (
                    <>
                      <Loader2
                        className="size-3.5 animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                      <span>Turning on…</span>
                    </>
                  ) : (
                    "Turn on"
                  )}
                </Button>
                <Button
                  ref={editButtonRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-disabled={isBusy ? "true" : undefined}
                  onClick={openEdit}
                  className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
                >
                  Edit schedule
                </Button>
              </>
            ) : (
              <>
                <Button
                  ref={editButtonRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-disabled={isBusy ? "true" : undefined}
                  onClick={openEdit}
                  className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
                >
                  Edit schedule
                </Button>

                {automation.status === "paused" ? (
                  <Button
                    ref={pauseToggleRef}
                    type="button"
                    size="sm"
                    aria-disabled={isBusy ? "true" : undefined}
                    aria-busy={busy === "resume" ? "true" : undefined}
                    onClick={() => void handleTogglePause()}
                    className="aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
                  >
                    {busy === "resume" ? (
                      <>
                        <Loader2
                          className="size-3.5 animate-spin motion-reduce:animate-none"
                          aria-hidden="true"
                        />
                        <span>Resuming…</span>
                      </>
                    ) : (
                      <>
                        <Play className="size-3.5" aria-hidden="true" />
                        <span>Resume</span>
                      </>
                    )}
                  </Button>
                ) : (
                  <Button
                    ref={pauseToggleRef}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-disabled={isBusy ? "true" : undefined}
                    aria-busy={busy === "pause" ? "true" : undefined}
                    onClick={() => void handleTogglePause()}
                    className="text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 max-sm:h-11"
                  >
                    {busy === "pause" ? (
                      <>
                        <Loader2
                          className="size-3.5 animate-spin motion-reduce:animate-none"
                          aria-hidden="true"
                        />
                        <span>Pausing…</span>
                      </>
                    ) : (
                      <>
                        <Pause className="size-3.5" aria-hidden="true" />
                        <span>Pause</span>
                      </>
                    )}
                  </Button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </article>
  );
}

function RunHistorySection({
  journalId,
  runs,
}: {
  journalId: Id<"journals">;
  runs: AutomationRunView[] | undefined;
}) {
  const [filter, setFilter] = useState<RunFilter>("all");
  const [expanded, setExpanded] = useState(false);

  const filteredRuns =
    runs === undefined
      ? undefined
      : filter === "all"
        ? runs
        : runs.filter((run) => run.kind === filter);
  const visibleRuns =
    filteredRuns === undefined
      ? undefined
      : expanded
        ? filteredRuns
        : filteredRuns.slice(0, INITIAL_VISIBLE_RUNS);
  const hiddenCount =
    filteredRuns && filteredRuns.length > INITIAL_VISIBLE_RUNS
      ? filteredRuns.length - INITIAL_VISIBLE_RUNS
      : 0;

  return (
    <section aria-label="Recent runs" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 className="m-0 text-xs font-medium text-muted-foreground">
            Recent runs
          </h2>
          <p className="m-0 text-xs text-muted-foreground">
            Latest scheduled runs for this journal in IST.
          </p>
        </div>

        {runs && runs.length > 0 && (
          <div
            role="group"
            aria-label="Filter runs by automation"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5"
          >
            {(
              [
                ["all", "All"],
                ["daily_log", "Daily log"],
                ["week_review", "Weekly review"],
              ] as const
            ).map(([key, label]) => {
              const selected = filter === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-slot="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setFilter(key);
                    setExpanded(false);
                  }}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    selected
                      ? "bg-background text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {visibleRuns === undefined ? (
        <div
          role="status"
          aria-label="Loading recent runs"
          className="grid gap-2 rounded-lg border border-border bg-card-elevated p-4"
        >
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="grid gap-1.5 py-1">
              <Skeleton className="h-4 w-44 bg-accent" />
              <Skeleton className="h-3 w-64 max-w-full bg-accent/65" />
            </div>
          ))}
          <span className="sr-only">Loading recent runs</span>
        </div>
      ) : visibleRuns.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/25 p-5">
          <p className="m-0 text-[13px] font-medium text-foreground">
            {filter === "all"
              ? "No runs yet"
              : `No ${AUTOMATION_COPY[filter].shortTitle.toLowerCase()} runs yet`}
          </p>
          <p className="mt-1 mb-0 text-xs leading-relaxed text-muted-foreground">
            {filter === "all"
              ? "Runs appear here once a scheduled Daily log or Weekly review time arrives."
              : "Scheduled runs for this automation will appear here once due."}
          </p>
        </div>
      ) : (
        <div className="grid gap-2.5">
          <ul className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-card-elevated p-0">
            {visibleRuns.map((run) => {
              const kindTitle = AUTOMATION_COPY[run.kind].shortTitle;
              const statusMeta = describeRunStatus(run);
              const timeLabel = formatIstTimestampLabel(run.scheduledFor);

              return (
                <li
                  key={run.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="grid min-w-0 flex-1 gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-foreground">
                        {kindTitle}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          "rounded-full px-2 py-0 text-[11px] font-medium",
                          statusMeta.toneClass,
                        )}
                      >
                        {statusMeta.badgeLabel}
                      </Badge>
                    </div>
                    <p className="m-0 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                      <time
                        dateTime={formatIstIso(run.scheduledFor)}
                        title={`${run.date} · IST`}
                        className="tabular-nums"
                      >
                        {timeLabel}
                      </time>
                      <span aria-hidden="true"> · </span>
                      <span>{statusMeta.detail}</span>
                    </p>
                  </div>

                  {run.threadId && (
                    <Link
                      href={automationSessionPath(journalId, run.threadId)}
                      aria-label={`Open ${kindTitle} session from ${timeLabel}`}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg max-md:h-11 border border-border bg-background px-2.5 text-xs font-medium text-link no-underline transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:h-11"
                    >
                      <span>Open session</span>
                      <ArrowUpRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>

          {hiddenCount > 0 && (
            <div className="flex justify-start">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
                className="text-xs"
              >
                {expanded
                  ? `Show recent ${INITIAL_VISIBLE_RUNS}`
                  : `Show earlier runs (${hiddenCount})`}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
