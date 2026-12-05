// Realized P&L by FIFO lot matching, computed from the journal's executions.
// Pure functions: the same input always gives the same result, so a review of
// a day and a review of the week that contains it always agree.
//
// Method (decided with the user, 2026-11-25):
// - FIFO per instrument (symbolKey). Each closing fill closes the oldest open
//   quantity first. Realized P&L belongs to the IST trading date of the
//   closing fill. History before the period is included, so a position opened
//   last week and closed this week is realized this week at last week's price.
// - Fills are ordered by trading date, then time (IST), then creation order.
//   Fills without a time are ordered by creation order, after the timed fills of
//   the same day.
// - A sell with no open long:
//   - bought back later the same day (any segment): an intraday short.
//   - otherwise, derivatives (NFO, BFO, MCX, CDS, BCD, or an option/future
//     symbol): an opening short, labelled as an assumption.
//   - otherwise, a stock: the shares were bought before the record starts, so
//     the cost basis is missing and this quantity's P&L is unknown (not zero).
// - MCX and currency (CDS/BCD) tradebooks report quantity in lots, and the
//   contract multiplier isn't on record, so their P&L is unknown.
// - Amounts are integer paise, rounded once per matched quantity. Charges
//   (brokerage, STT, GST, stamp duty, exchange fees) aren't recorded, so every
//   amount is before charges.

export type LedgerFill = {
  id: string;
  symbol: string;
  symbolKey: string;
  exchange?: string;
  segment?: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  tradingDate: string;
  executedAt?: number;
  creationTime: number;
};

export type Direction = "long" | "short";
export type UnknownReason = "missing_cost_basis" | "contract_multiplier_unknown";

export type Match = {
  instrumentKey: string;
  symbol: string;
  direction: Direction;
  quantity: number;
  openExecutionId: string | null;
  openPrice: number | null;
  openDate: string | null;
  closeExecutionId: string;
  closePrice: number;
  closeDate: string;
  /** null when this quantity's P&L is unknown. */
  pnlPaise: number | null;
  /** The fill that opened the position this lot belongs to (a PositionOpen's executionId); null without a basis. */
  positionId: string | null;
  unknownReason?: UnknownReason;
  /** The short was assumed to be an opening sale (derivatives with no earlier buy on record). */
  assumedOpeningShort?: boolean;
};

export type Issue = {
  kind: UnknownReason;
  executionId: string;
  symbol: string;
  tradingDate: string;
  quantity: number;
  message: string;
  /** What would resolve it: the earlier trade that's missing from the record. */
  missingHistory: { symbol: string; side: "buy"; quantity: number; before: string } | null;
};

export type Assumption = {
  kind: "opening_short";
  executionId: string;
  symbol: string;
  tradingDate: string;
  quantity: number;
  message: string;
};

export type OpenLot = { executionId: string; quantity: number; price: number; tradingDate: string };
export type OpenPosition = {
  instrumentKey: string;
  symbol: string;
  direction: Direction;
  quantity: number;
  avgPrice: number;
  lots: OpenLot[];
  /** The fill that opened this position. */
  positionId: string;
};

/** A fill that took an instrument from no position in `direction` to one (a new position, or a reversal). */
export type PositionOpen = {
  executionId: string;
  instrumentKey: string;
  symbol: string;
  tradingDate: string;
  direction: Direction;
  /** The same fill closed an opposite position first (e.g. long 10, sell 20). */
  reversal: boolean;
  assumedOpeningShort: boolean;
};

export type Ledger = {
  matches: Match[];
  issues: Issue[];
  assumptions: Assumption[];
  openPositions: OpenPosition[];
  opens: PositionOpen[];
};

const DERIVATIVE_EXCHANGES = new Set(["NFO", "BFO", "MCX", "CDS", "BCD"]);
const LOT_QUANTITY_EXCHANGES = new Set(["MCX", "CDS", "BCD"]);

export function isDerivative(f: Pick<LedgerFill, "symbol" | "exchange" | "segment">) {
  if (f.exchange && DERIVATIVE_EXCHANGES.has(f.exchange.toUpperCase())) return true;
  if (f.segment && /^(FO|F&O|FUT|OPT|COM|CDS|CUR)/i.test(f.segment)) return true;
  // Options end in strike + CE/PE (NIFTY26DEC24500CE, NIFTY2612324500PE). Futures end in expiry + FUT, where the
  // expiry is YYMMM (BANKNIFTY26DECFUT, CRUDEOIL26DECFUT) or YYMDD/YYMMDD. A plain stock like RELIANCE doesn't match.
  const sym = f.symbol.replace(/[\s-]+/g, "").toUpperCase();
  return /\d(CE|PE)$/.test(sym) || /\d{2}(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)FUT$/.test(sym) || /\dFUT$/.test(sym);
}

function multiplierUnknown(f: LedgerFill) {
  return f.exchange !== undefined && LOT_QUANTITY_EXCHANGES.has(f.exchange.toUpperCase());
}

export function compareFills(a: LedgerFill, b: LedgerFill) {
  if (a.tradingDate !== b.tradingDate) return a.tradingDate < b.tradingDate ? -1 : 1;
  const ta = a.executedAt ?? Infinity;
  const tb = b.executedAt ?? Infinity;
  if (ta !== tb) return ta - tb;
  return a.creationTime - b.creationTime;
}

/** P&L in paise for `quantity` units closed at `close` that opened at `open`. */
export function pnlPaise(direction: Direction, quantity: number, open: number, close: number) {
  const perUnit = direction === "long" ? close - open : open - close;
  return Math.round(perUnit * quantity * 100);
}

type Lot = OpenLot & { assumed: boolean; positionId: string };

export function computeLedger(fills: LedgerFill[]): Ledger {
  const byInstrument = new Map<string, LedgerFill[]>();
  for (const f of fills) byInstrument.set(f.symbolKey, [...(byInstrument.get(f.symbolKey) ?? []), f]);

  const ledger: Ledger = { matches: [], issues: [], assumptions: [], openPositions: [], opens: [] };
  for (const [key, list] of byInstrument) {
    list.sort(compareFills);
    const longs: Lot[] = [];
    const shorts: Lot[] = [];
    // Later-same-day buys already counted as covering an intraday short.
    let reservedDate = "";
    let reserved = 0;

    const step = (f: LedgerFill, i: number) => {
      const unknown = multiplierUnknown(f);
      const close = (lots: Lot[], direction: Direction, qty: number) => {
        let left = qty;
        while (left > 0 && lots.length) {
          const lot = lots[0];
          const q = Math.min(left, lot.quantity);
          ledger.matches.push({
            instrumentKey: key,
            symbol: f.symbol,
            direction,
            quantity: q,
            openExecutionId: lot.executionId,
            openPrice: lot.price,
            openDate: lot.tradingDate,
            closeExecutionId: f.id,
            closePrice: f.price,
            closeDate: f.tradingDate,
            pnlPaise: unknown ? null : pnlPaise(direction, q, lot.price, f.price),
            positionId: lot.positionId,
            ...(unknown ? { unknownReason: "contract_multiplier_unknown" as const } : {}),
            ...(lot.assumed ? { assumedOpeningShort: true } : {}),
          });
          lot.quantity -= q;
          left -= q;
          if (lot.quantity === 0) lots.shift();
        }
        return left;
      };
      // A lot joins the open position in its direction, or starts a new one (this fill is then its PositionOpen).
      const open = (lots: Lot[], qty: number, assumed = false) =>
        lots.push({ executionId: f.id, quantity: qty, price: f.price, tradingDate: f.tradingDate, assumed, positionId: lots[0]?.positionId ?? f.id });

      if (f.side === "buy") {
        const rest = close(shorts, "short", f.quantity);
        if (rest > 0) open(longs, rest);
        return;
      }

      const excess = close(longs, "long", f.quantity);
      if (excess === 0) return;
      if (reservedDate !== f.tradingDate) {
        reservedDate = f.tradingDate;
        reserved = 0;
      }
      const laterBuysToday = list
        .slice(i + 1)
        .filter((g) => g.tradingDate === f.tradingDate && g.side === "buy")
        .reduce((s, g) => s + g.quantity, 0);
      const intraday = Math.max(0, Math.min(excess, laterBuysToday - reserved));
      reserved += intraday;
      if (intraday > 0) open(shorts, intraday);
      const carried = excess - intraday;
      if (carried === 0) return;

      if (isDerivative(f)) {
        open(shorts, carried, true);
        ledger.assumptions.push({
          kind: "opening_short",
          executionId: f.id,
          symbol: f.symbol,
          tradingDate: f.tradingDate,
          quantity: carried,
          message: `Sold ${carried} ${f.symbol} on ${f.tradingDate} with no earlier buy on record; treated as opening a short position.`,
        });
        return;
      }
      ledger.matches.push({
        instrumentKey: key,
        symbol: f.symbol,
        direction: "long",
        quantity: carried,
        openExecutionId: null,
        openPrice: null,
        openDate: null,
        closeExecutionId: f.id,
        closePrice: f.price,
        closeDate: f.tradingDate,
        pnlPaise: null,
        positionId: null,
        unknownReason: "missing_cost_basis",
      });
      ledger.issues.push({
        kind: "missing_cost_basis",
        executionId: f.id,
        symbol: f.symbol,
        tradingDate: f.tradingDate,
        quantity: carried,
        message: `Sold ${carried} ${f.symbol} on ${f.tradingDate}, but there's no earlier buy on record, so the cost basis and P&L are unknown.`,
        missingHistory: { symbol: f.symbol, side: "buy", quantity: carried, before: f.tradingDate },
      });
    };
    list.forEach((f, i) => {
      const before = { long: longs.length > 0, short: shorts.length > 0 };
      step(f, i);
      for (const direction of ["long", "short"] as const) {
        const now = direction === "long" ? longs : shorts;
        if (before[direction] || !now.length) continue;
        ledger.opens.push({
          executionId: f.id,
          instrumentKey: key,
          symbol: f.symbol,
          tradingDate: f.tradingDate,
          direction,
          reversal: before[direction === "long" ? "short" : "long"],
          assumedOpeningShort: now.some((l) => l.executionId === f.id && l.assumed),
        });
      }
    });

    for (const [direction, lots] of [["long", longs], ["short", shorts]] as const) {
      if (!lots.length) continue;
      const quantity = lots.reduce((s, l) => s + l.quantity, 0);
      ledger.openPositions.push({
        instrumentKey: key,
        symbol: list.at(-1)!.symbol,
        direction,
        quantity,
        avgPrice: Math.round((lots.reduce((s, l) => s + l.quantity * l.price, 0) / quantity) * 100) / 100,
        lots: lots.map(({ executionId, quantity, price, tradingDate }) => ({ executionId, quantity, price, tradingDate })),
        positionId: lots[0].positionId,
      });
    }
  }

  // Multiplier-unknown closes are issues too (one per closing execution).
  const seen = new Set<string>();
  for (const m of ledger.matches) {
    if (m.unknownReason !== "contract_multiplier_unknown" || seen.has(m.closeExecutionId)) continue;
    seen.add(m.closeExecutionId);
    const qty = ledger.matches
      .filter((x) => x.closeExecutionId === m.closeExecutionId)
      .reduce((s, x) => s + x.quantity, 0);
    ledger.issues.push({
      kind: "contract_multiplier_unknown",
      executionId: m.closeExecutionId,
      symbol: m.symbol,
      tradingDate: m.closeDate,
      quantity: qty,
      message: `${m.symbol} quantities are in lots and the contract multiplier isn't on record, so this P&L is unknown.`,
      missingHistory: null,
    });
  }
  return ledger;
}

export type PnlStatus = "none" | "complete" | "partial" | "unknown";
export type PnlSummary = {
  /** none: nothing was closed. complete: every closed quantity has a P&L. partial: some is unknown. unknown: all is. */
  status: PnlStatus;
  /** Sum of the known part, in paise, before charges. null when status is none or unknown. */
  realizedPaise: number | null;
  closedQuantity: number;
  unknownQuantity: number;
  winningCloses: number;
  losingCloses: number;
  /** Charges aren't recorded: amounts are before charges. */
  beforeCharges: true;
};

export function summarize(matches: Match[]): PnlSummary {
  let known = 0;
  let knownQty = 0;
  let unknownQty = 0;
  const perClose = new Map<string, number>();
  for (const m of matches) {
    if (m.pnlPaise === null) {
      unknownQty += m.quantity;
      continue;
    }
    known += m.pnlPaise;
    knownQty += m.quantity;
    perClose.set(m.closeExecutionId, (perClose.get(m.closeExecutionId) ?? 0) + m.pnlPaise);
  }
  const closedQuantity = knownQty + unknownQty;
  const status: PnlStatus =
    closedQuantity === 0 ? "none" : unknownQty === 0 ? "complete" : knownQty === 0 ? "unknown" : "partial";
  const values = [...perClose.values()];
  return {
    status,
    realizedPaise: status === "none" || status === "unknown" ? null : known,
    closedQuantity,
    unknownQuantity: unknownQty,
    winningCloses: values.filter((v) => v > 0).length,
    losingCloses: values.filter((v) => v < 0).length,
    beforeCharges: true,
  };
}

/** "₹1,234.50" / "−₹80.00", Indian digit grouping. */
export function formatRupees(paise: number) {
  const sign = paise < 0 ? "−" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const p = String(abs % 100).padStart(2, "0");
  const s = String(rupees);
  const grouped = s.length <= 3 ? s : `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${s.slice(-3)}`;
  return `${sign}₹${grouped}.${p}`;
}

export function describePnl(s: PnlSummary) {
  switch (s.status) {
    case "none":
      return "No realized P&L (no positions closed)";
    case "unknown":
      return "P&L unknown (missing cost basis or contract size)";
    case "partial":
      return `${formatRupees(s.realizedPaise!)} before charges (partial: P&L of ${s.unknownQuantity} units unknown)`;
    case "complete":
      return `${formatRupees(s.realizedPaise!)} before charges`;
  }
}
