import type { Doc, Id } from "../_generated/dataModel";
import { istTimeOf, istToEpoch, parseTimeOfDay, parseTradingDate } from "./ist";

export type Side = "buy" | "sell";
export type ExecutionValues = {
  symbol: string;
  exchange?: string;
  side: Side;
  quantity: number;
  price: number;
  tradingDate: string;
  executedAt?: number;
};
export type Corrections = Partial<ExecutionValues>;

export function normalizeSymbol(symbol: string) {
  return symbol.trim().toUpperCase().replace(/\s+/g, " ");
}

/** Matching key: ignores spacing/punctuation and the -EQ/-BE series suffix. */
export function symbolKey(symbol: string) {
  return normalizeSymbol(symbol)
    .replace(/-(EQ|BE|BZ|SM)$/, "")
    .replace(/[^A-Z0-9]/g, "");
}

export function applyCorrections(original: ExecutionValues, corrections: Corrections): ExecutionValues {
  const out: ExecutionValues = { ...original };
  for (const [k, val] of Object.entries(corrections)) {
    if (val !== undefined) (out as Record<string, unknown>)[k] = val;
  }
  return out;
}

export function sameValues(a: ExecutionValues, b: ExecutionValues) {
  return (
    a.symbol === b.symbol &&
    a.exchange === b.exchange &&
    a.side === b.side &&
    a.quantity === b.quantity &&
    a.price === b.price &&
    a.tradingDate === b.tradingDate &&
    a.executedAt === b.executedAt
  );
}

// ---- Validating loosely-structured entries (chat and form) -----------------

export type EntryInput = {
  symbol?: string;
  side?: string;
  quantity?: number;
  price?: number;
  /** "YYYY-MM-DD" (or DD-MM-YYYY) in IST. Defaults to today in IST. */
  date?: string;
  /** "HH:mm" or "HH:mm:ss" IST wall-clock time. Optional. */
  time?: string;
  exchange?: string;
};

export type RequiredField = "symbol" | "side" | "quantity" | "price";
export type EntryProblem = { index: number; missing: RequiredField[]; invalid: { field: string; message: string }[] };

export function validateEntry(
  input: EntryInput,
  index: number,
  todayIst: string,
): { ok: true; value: ExecutionValues } | { ok: false; problem: EntryProblem } {
  const missing: RequiredField[] = [];
  const invalid: { field: string; message: string }[] = [];

  const symbol = input.symbol ? normalizeSymbol(input.symbol) : "";
  if (!symbol) missing.push("symbol");

  const sideRaw = input.side?.trim().toLowerCase();
  let side: Side | undefined;
  if (!sideRaw) missing.push("side");
  else if (["buy", "b", "bought", "long"].includes(sideRaw)) side = "buy";
  else if (["sell", "s", "sold", "short"].includes(sideRaw)) side = "sell";
  else invalid.push({ field: "side", message: `"${input.side}" is not buy or sell` });

  if (input.quantity === undefined || input.quantity === null) missing.push("quantity");
  else if (!Number.isFinite(input.quantity) || input.quantity <= 0)
    invalid.push({ field: "quantity", message: "quantity must be a positive number" });

  if (input.price === undefined || input.price === null) missing.push("price");
  else if (!Number.isFinite(input.price) || input.price < 0)
    invalid.push({ field: "price", message: "price must be zero or more" });

  let tradingDate = todayIst;
  if (input.date) {
    const parsed = parseTradingDate(input.date);
    if (!parsed) invalid.push({ field: "date", message: `"${input.date}" is not a date (use YYYY-MM-DD)` });
    else if (parsed > todayIst) invalid.push({ field: "date", message: "date is in the future" });
    else tradingDate = parsed;
  }

  let executedAt: number | undefined;
  if (input.time) {
    const secs = parseTimeOfDay(input.time);
    if (secs === null) invalid.push({ field: "time", message: `"${input.time}" is not a time (use HH:mm, IST)` });
    else executedAt = istToEpoch(tradingDate, secs);
  }

  if (missing.length || invalid.length) return { ok: false, problem: { index, missing, invalid } };
  return {
    ok: true,
    value: {
      symbol,
      exchange: input.exchange ? input.exchange.trim().toUpperCase() : undefined,
      side: side!,
      quantity: input.quantity!,
      price: input.price!,
      tradingDate,
      executedAt,
    },
  };
}

// ---- Matching entries to broker fills --------------------------------------

export const PRICE_TOLERANCE_PCT = 0.005;
export const TIME_WINDOW_MS = 20 * 60 * 1000;

export function pricesClose(a: number, b: number) {
  return Math.abs(a - b) <= Math.max(0.05, PRICE_TOLERANCE_PCT * Math.max(a, b));
}

/** Broker fills grouped by order: one order filled in parts is one candidate. */
export type FillGroup = {
  key: string;
  executions: Doc<"executions">[];
  quantity: number;
  avgPrice: number;
  firstAt?: number;
  lastAt?: number;
};

export function groupFillsByOrder(fills: Doc<"executions">[]): FillGroup[] {
  const groups = new Map<string, Doc<"executions">[]>();
  for (const f of fills) {
    const key = `${f.tradingDate}|${f.broker?.orderId ?? `trade:${f._id}`}|${f.side}|${f.symbolKey}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.entries()].map(([key, executions]) => {
    const quantity = executions.reduce((s, e) => s + e.quantity, 0);
    const avgPrice = executions.reduce((s, e) => s + e.quantity * e.price, 0) / quantity;
    const times = executions.map((e) => e.executedAt).filter((t): t is number => t !== undefined);
    return {
      key,
      executions,
      quantity,
      avgPrice,
      firstAt: times.length ? Math.min(...times) : undefined,
      lastAt: times.length ? Math.max(...times) : undefined,
    };
  });
}

/** Does a chat/manual entry plausibly describe this broker order? */
export function entryMatchesGroup(entry: ExecutionValues, group: FillGroup) {
  const g = group.executions[0];
  if (g.tradingDate !== entry.tradingDate) return false;
  if (g.side !== entry.side) return false;
  if (g.symbolKey !== symbolKey(entry.symbol)) return false;
  if (group.quantity !== entry.quantity) return false;
  if (!pricesClose(group.avgPrice, entry.price)) return false;
  if (entry.executedAt !== undefined && group.firstAt !== undefined && group.lastAt !== undefined) {
    if (entry.executedAt < group.firstAt - TIME_WINDOW_MS) return false;
    if (entry.executedAt > group.lastAt + TIME_WINDOW_MS) return false;
  }
  return true;
}

export function describeGroup(group: FillGroup) {
  const g = group.executions[0];
  const fills = group.executions.length;
  const time = group.firstAt !== undefined ? ` at ${istTimeOf(group.firstAt).slice(0, 5)} IST` : "";
  const avg = Math.round(group.avgPrice * 100) / 100;
  return `${g.side === "buy" ? "Bought" : "Sold"} ${group.quantity} ${g.symbol} @ ₹${avg}${time}` +
    (fills > 1 ? ` (${fills} fills)` : "") +
    (g.broker?.orderId ? `, order ${g.broker.orderId}` : "");
}

// ---- Client-facing shapes ---------------------------------------------------

export function executionView(e: Doc<"executions">) {
  const correctedFields = Object.entries(e.corrections)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
  return {
    id: e._id as Id<"executions">,
    symbol: e.symbol,
    exchange: e.exchange ?? null,
    side: e.side,
    quantity: e.quantity,
    price: e.price,
    tradingDate: e.tradingDate,
    executedAt: e.executedAt ?? null,
    timeIst: e.executedAt !== undefined ? istTimeOf(e.executedAt) : null,
    source: e.source,
    status: e.status,
    broker: e.broker ? { tradeId: e.broker.tradeId, orderId: e.broker.orderId ?? null } : null,
    correctedFields,
    original: e.original,
    mergedInto: e.mergedInto ?? null,
    warnings: e.warnings,
  };
}
export type ExecutionView = ReturnType<typeof executionView>;

export function noteView(n: Doc<"notes">) {
  return {
    id: n._id as Id<"notes">,
    kind: n.kind,
    tradingDate: n.tradingDate,
    text: n.text,
    feeling: n.feeling ?? null,
    executionIds: n.executionIds,
    source: n.source,
    createdAt: n._creationTime,
    updatedAt: n.updatedAt,
    /** The weekly-review "why" question this note answers, in the trader's words (feature 5); null otherwise. */
    reviewQuestion: n.reviewQuestion ?? null,
  };
}
export type NoteView = ReturnType<typeof noteView>;
