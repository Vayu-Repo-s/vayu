"use client";

import { Button } from "@/components/ui/button";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type IconName =
  | "overview"
  | "review"
  | "log"
  | "dashboard"
  | "chat"
  | "close"
  | "arrow"
  | "upload"
  | "chevron-left"
  | "chevron-right"
  | "plus"
  | "search"
  | "minus"
  | "move"
  | "expand"
  | "restore"
  | "chevron-up";
const paths: Record<IconName, ReactNode> = {
  overview: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  review: (
    <>
      <path d="M8 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3" />
      <rect x="8" y="2" width="8" height="5" rx="1.5" />
      <path d="m8 13 2 2 5-5M8 18h8" />
    </>
  ),
  log: (
    <>
      <path d="M12 3v18M3 12h18" />
    </>
  ),
  dashboard: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M3 9h18M9 9v12M13 17l2-3 3 2" />
    </>
  ),
  chat: (
    <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" />
  ),
  close: <path d="m6 6 12 12M6 18 18 6" />,
  arrow: (
    <>
      <path d="M12 19V5m-6 6 6-6 6 6" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
    </>
  ),
  "chevron-left": <path d="m14 6-6 6 6 6" />,
  "chevron-right": <path d="m10 6 6 6-6 6" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  minus: <path d="M6 12h12" />,
  move: (
    <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3" />
  ),
  expand: <path d="M14 4h6v6m0-6-6 6M10 20H4v-6m0 6 6-6" />,
  restore: <path d="M20 4l-6 6m0-6v6h6M4 20l6-6m-6 0h6v6" />,
  "chevron-up": <path d="m6 15 6-6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
};
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
export function Skeleton({
  label = "Loading your journal",
  tall = false,
}: {
  label?: string;
  tall?: boolean;
}) {
  return (
    <div
      className={`vayu-skeleton ${tall ? "tall" : ""}`}
      role="status"
      aria-label={label}
    >
      <span />
      <span />
      <span />
      <span className="sr-only">{label}</span>
    </div>
  );
}
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="vayu-empty">
      <span className="vayu-empty-mark">
        <Icon name="review" size={24} />
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action && <div className="row">{action}</div>}
    </div>
  );
}
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="vayu-modal"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="row spread">
        <h2 id={id}>{title}</h2>
        <Button
          variant="ghost"
          size="icon"
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
        >
          <Icon name="close" />
        </Button>
      </div>
      {children}
    </dialog>
  );
}
interface Confirmation {
  title: string;
  description: string;
  action: string;
}
const ConfirmContext = createContext<
  (options: Confirmation) => Promise<boolean>
>(async () => false);
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<
    (Confirmation & { resolve: (confirmed: boolean) => void }) | null
  >(null);
  function finish(confirmed: boolean) {
    pending?.resolve(confirmed);
    setPending(null);
  }
  return (
    <ConfirmContext.Provider
      value={(options) =>
        new Promise<boolean>((resolve) => setPending({ ...options, resolve }))
      }
    >
      {children}
      {pending && (
        <Modal title={pending.title} onClose={() => finish(false)}>
          <p>{pending.description}</p>
          <div className="row end">
            <Button
              variant="outline"
              type="button"
              autoFocus
              onClick={() => finish(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              type="button"
              onClick={() => finish(true)}
            >
              {pending.action}
            </Button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmContext);
export interface LogDraftSeed {
  symbol?: string;
  side?: "buy" | "sell";
  quantity?: number;
  date?: string;
}
export interface JournalActions {
  askVayu: (draft: string) => void;
  openLog: (
    mode?: "import" | "manual" | "stayed-out",
    seed?: LogDraftSeed,
  ) => void;
}
export const JournalActionsContext = createContext<JournalActions>({
  askVayu: () => {},
  openLog: () => {},
});
export const useJournalActions = () => useContext(JournalActionsContext);
export function istDateTime(epoch: number): string {
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(epoch) + " IST"
  );
}
export function matchesWorkspaceFilter(filter: string, ...fields: string[]) {
  return filter
    .split(/\s+/)
    .every((term) =>
      fields.some((field) => field.toLocaleLowerCase("en-IN").includes(term)),
    );
}
export function dateTitle(date: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${date}T00:00:00Z`));
}
export function signedMoney(paise: number): string {
  return `${paise > 0 ? "+" : paise < 0 ? "−" : ""}${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(paise) / 100)}`;
}
export function warningText(code: string): string {
  const labels: Record<string, string> = {
    weekend_date: "Date falls on a weekend",
    outside_market_hours: "Time is outside expected market hours",
    time_not_on_trading_date: "Time does not match the trading date",
    missing_cost_basis: "Missing cost basis",
    contract_multiplier_unknown: "Contract multiplier unknown",
    opening_short: "Assumed opening short",
  };
  return labels[code] ?? code.replaceAll("_", " ");
}

export function recordFieldLabel(field: string): string {
  const labels: Record<string, string> = {
    tradingDate: "Trading date · IST",
    executedAt: "Execution time · IST",
    quantity: "Quantity",
    price: "Price · INR",
    symbol: "Symbol",
    exchange: "Exchange",
    side: "Side",
    timeIst: "Time · IST",
  };
  return (
    labels[field] ??
    field.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")
  );
}
export function recordFieldValue(field: string, value: unknown): string {
  if (value === undefined || value === null || value === "")
    return "Not recorded";
  if (field === "price" && typeof value === "number")
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 8,
    }).format(value);
  if (
    (field === "executedAt" || field === "createdAt") &&
    typeof value === "number"
  )
    return istDateTime(value);
  if (typeof value === "object")
    return Object.entries(value)
      .map(
        ([key, v]) => `${recordFieldLabel(key)}: ${recordFieldValue(key, v)}`,
      )
      .join(" · ");
  return String(value);
}
