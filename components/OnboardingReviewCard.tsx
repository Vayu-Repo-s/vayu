import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const styles = {
  day: ["Day trading", "Close positions within the day"],
  scalping: ["Scalping", "Take very short intraday trades"],
  swing: ["Swing trading", "Hold positions for days or weeks"],
  position: ["Position trading", "Hold positions for longer periods"],
  mixed: ["Mixed or still exploring", "Start with a general journal"],
} as const;
export const instruments = {
  equity: ["Stocks", "Cash equity"],
  options: ["Options", "Strike, expiry, and option type"],
  futures: ["Futures", "Contract and expiry"],
  exploring: ["Still exploring", "Keep the default instrument order"],
} as const;
export const focuses = {
  fewer_unplanned: [
    "Take fewer unplanned trades",
    "Pause before adding another trade",
  ],
  log_consistently: [
    "Log trades consistently",
    "Build an end-of-session routine",
  ],
  review_setups: ["Review my setups", "Compare what worked and why"],
  follow_exits: [
    "Follow my exit rules",
    "Review whether each exit matched my plan",
  ],
} as const;
export const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type Instrument = keyof typeof instruments;
export type SetupStep = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export interface OnboardingDraft {
  step: SetupStep;
  style: keyof typeof styles | null;
  instruments: Instrument[];
  focus: keyof typeof focuses | null;
  tradeLimit: string;
  /** Stop the journal's active trade limit on confirm (only offered when one is active). */
  stopTradeLimit: boolean;
  lossLimit: string;
  weekdays: number[]; // ISO weekday, Monday = 1
  time: string;
  reminder: "off" | "requested";
}
export function newOnboardingDraft(): OnboardingDraft {
  return {
    step: 0,
    style: null,
    instruments: [],
    focus: null,
    tradeLimit: "",
    stopTradeLimit: false,
    lossLimit: "",
    weekdays: [1, 2, 3, 4, 5],
    time: "16:30",
    reminder: "off",
  };
}

function reminderLabel(draft: OnboardingDraft) {
  if (draft.reminder === "off") return "Off";
  const selected = days.filter((_, index) =>
    draft.weekdays.includes(index + 1),
  );
  const schedule =
    selected.length === 7
      ? "Every day"
      : selected.join() === "Mon,Tue,Wed,Thu,Fri"
        ? "Mon–Fri"
        : selected.join(", ");
  const [hour, minute] = draft.time.split(":");
  return `${schedule} · ${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "am" : "pm"} IST · Requested`;
}

const muted = "text-sm font-normal text-muted-foreground";
const perDay = (n: number | string) =>
  `${n} ${Number(n) === 1 ? "trade" : "trades"} per day`;

/** The trade-limit lines: keep, change, stop, or a new limit (backend.md §7.9 "Complete"). */
function tradeLimitLines(
  draft: OnboardingDraft,
  saved: boolean,
  activeLimit: number | null,
  ruleText: string | undefined,
) {
  if (saved) return draft.tradeLimit ? <p>{perDay(draft.tradeLimit)}</p> : null;
  if (activeLimit != null && draft.stopTradeLimit)
    return (
      <>
        <p>Stop tracking your {activeLimit}-trade limit from today</p>
        <p className={muted}>
          Days already tracked keep their results in your reviews.
        </p>
      </>
    );
  if (
    activeLimit != null &&
    (!draft.tradeLimit || Number(draft.tradeLimit) === activeLimit)
  )
    return <p>{perDay(activeLimit)} · Already tracking</p>;
  if (!draft.tradeLimit) return null;
  return (
    <>
      <p>{perDay(draft.tradeLimit)} · Confirming starts tracking</p>
      {activeLimit != null && (
        <p className={muted}>
          Replaces your current {activeLimit}-trade limit from today. Days
          already tracked keep their results.
        </p>
      )}
      {ruleText && <p className={muted}>{ruleText}</p>}
    </>
  );
}

export function OnboardingReviewCard({
  draft,
  saved = false,
  ruleText,
  activeLimit,
  onEdit,
}: {
  draft: OnboardingDraft;
  saved?: boolean;
  /** The backend's counting rule (journalSetup.tradeLimit.ruleText), shown before the trader confirms a limit. */
  ruleText?: string;
  /** The journal's current active trade limit (journalSetup.tradeLimit.active), if any. */
  activeLimit?: number | null;
  /** Optional header action to jump back and edit answers on the review step. */
  onEdit?: () => void;
}) {
  const profile = [
    draft.style && styles[draft.style][0],
    ...draft.instruments.map((key) => instruments[key][0]),
  ]
    .filter(Boolean)
    .join(" · ");
  const rows = [
    ["Trading profile", profile || "General journal"],
    [
      "Daily focus",
      draft.focus ? focuses[draft.focus][0] : "General reflection",
    ],
    [
      "Personal limits",
      <div key="limits" className="space-y-1.5">
        {tradeLimitLines(draft, saved, activeLimit ?? null, ruleText)}
        {draft.lossLimit && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums">
              {Number(draft.lossLimit.replaceAll(",", "")).toLocaleString(
                "en-IN",
                { style: "currency", currency: "INR" },
              )}{" "}
              daily loss limit
            </span>
            <Badge variant="secondary">Saved · tracking unavailable</Badge>
          </div>
        )}
        {!draft.tradeLimit &&
          !draft.lossLimit &&
          (saved || activeLimit == null) &&
          "No limits set"}
      </div>,
    ],
    ["Journal reminder", reminderLabel(draft)],
  ] as const;
  return (
    <div className="tw overflow-hidden rounded-lg border border-border bg-card-elevated">
      {onEdit && (
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <span className="text-sm font-semibold text-foreground">
            Setup summary
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onEdit}
            className="h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <Pencil className="size-3" />
            Edit answers
          </Button>
        </div>
      )}
      <dl className="divide-y divide-border px-5">
        {rows.map(([label, value]) => (
          <div key={label} className="py-3.5">
            <dt className="mb-1 text-xs font-medium text-muted-foreground">
              {label}
            </dt>
            <dd className="text-sm leading-5 font-medium text-foreground">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
