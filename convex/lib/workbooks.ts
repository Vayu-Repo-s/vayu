// Workbooks (feature 9, backend.md §7.21, decided with the user 2026-12-02): custom reports the trader asks for in
// chat. A workbook is saved as a spec (title, IST date range, explicit filters, tabs with their columns and
// grouping); its rows are rebuilt from the journal's current data every time it's read or downloaded, so a
// correction shows up on the next read. The in-app preview and the .xlsx come from the same `buildReport` result.
//
// Strategy = a tag on fills (decided 2026-12-02). A fill carries its own tags plus the tags of the fill that opened
// the position it adds to or closes, so tagging the entry puts the whole position (adds and exits) in the report.
// P&L is the journal's FIFO ledger, run on every fill of the instruments involved (cost basis needs them all), then
// a closed lot is in the report when its closing fill passes the filters. Unknown P&L stays null, never 0.

import type { Doc } from "../_generated/dataModel";
import { badRequest } from "./auth";
import { istTimeOf, parseTradingDate } from "./ist";
import { describePnl, summarize, type Match, type PnlSummary } from "./pnl";
import { PNL_LABEL, addDays, weekOf, withTruncation, type PeriodData } from "./review";
import { normalizeTag, tagKey } from "./tags";

export const MAX_WORKBOOK_DAYS = 366;
export const MAX_SHEETS = 6;
export const MAX_ROWS_PER_SHEET = 5000;
export const MAX_FILTER_VALUES = 20;

export const SHEET_KINDS = ["pnl", "trades", "notes"] as const;
export type SheetKind = (typeof SHEET_KINDS)[number];
export const GROUP_BYS = ["day", "week", "month", "instrument", "tag"] as const;
export type GroupBy = (typeof GROUP_BYS)[number];

export type ColumnType = "date" | "time" | "text" | "number" | "rupees";
type ColumnDef = { header: string; type: ColumnType };

export const TRADE_COLUMNS = {
  date: { header: "Date", type: "date" },
  time: { header: "Time (IST)", type: "time" },
  symbol: { header: "Symbol", type: "text" },
  exchange: { header: "Exchange", type: "text" },
  side: { header: "Side", type: "text" },
  quantity: { header: "Quantity", type: "number" },
  price: { header: "Price (₹)", type: "rupees" },
  value: { header: "Value (₹)", type: "rupees" },
  tags: { header: "Tags", type: "text" },
  opens: { header: "Opens a trade", type: "text" },
  realized: { header: "Realized P&L (₹, before charges)", type: "rupees" },
  pnl_status: { header: "P&L status", type: "text" },
  source: { header: "Source", type: "text" },
  order_id: { header: "Order", type: "text" },
  corrected: { header: "Corrected", type: "text" },
  note: { header: "Notes", type: "text" },
} as const satisfies Record<string, ColumnDef>;
export type TradeColumn = keyof typeof TRADE_COLUMNS;
export const DEFAULT_TRADE_COLUMNS: TradeColumn[] = ["date", "time", "symbol", "side", "quantity", "price", "tags", "realized", "pnl_status"];

export const NOTE_COLUMNS = {
  date: { header: "Date", type: "date" },
  kind: { header: "Kind", type: "text" },
  text: { header: "Note", type: "text" },
  feeling: { header: "Feeling", type: "text" },
  trades: { header: "Trades", type: "text" },
} as const satisfies Record<string, ColumnDef>;
export type NoteColumn = keyof typeof NOTE_COLUMNS;
export const DEFAULT_NOTE_COLUMNS: NoteColumn[] = ["date", "kind", "text", "feeling", "trades"];

export const PNL_COLUMNS = {
  period: { header: "Period", type: "text" },
  trades: { header: "Trades opened", type: "number" },
  fills: { header: "Fills", type: "number" },
  closed_quantity: { header: "Closed quantity", type: "number" },
  wins: { header: "Winning exits", type: "number" },
  losses: { header: "Losing exits", type: "number" },
  realized: { header: "Realized P&L (₹, before charges)", type: "rupees" },
  pnl_status: { header: "P&L status", type: "text" },
} as const satisfies Record<string, ColumnDef>;
export type PnlColumn = keyof typeof PNL_COLUMNS;
export const DEFAULT_PNL_COLUMNS: PnlColumn[] = ["period", "trades", "closed_quantity", "wins", "losses", "realized", "pnl_status"];

export type SheetSpec = { kind: SheetKind; name: string; columns: string[]; groupBy?: GroupBy };
export type WorkbookFilters = { tags: string[]; symbols: string[]; sides: ("buy" | "sell")[]; exchanges: string[] };
export type WorkbookSpec = { title: string; fromDate: string; toDate: string; filters: WorkbookFilters; sheets: SheetSpec[] };

/** What the agent or a client sends; checkSpec fills in defaults and refuses what can't be built. */
export type WorkbookSpecInput = {
  title: string;
  fromDate: string;
  toDate: string;
  filters?: { tags?: string[]; symbols?: string[]; sides?: ("buy" | "sell")[]; exchanges?: string[] };
  sheets: { kind: SheetKind; name?: string; columns?: string[]; groupBy?: GroupBy }[];
};

const DEFAULT_NAMES: Record<SheetKind, string> = { pnl: "P&L", trades: "Trades", notes: "Notes" };
const BAD_SHEET_CHARS = /[\\/?*[\]:]/;

function columnsFor(kind: SheetKind): Record<string, ColumnDef> {
  return kind === "trades" ? TRADE_COLUMNS : kind === "notes" ? NOTE_COLUMNS : PNL_COLUMNS;
}
function defaultColumns(kind: SheetKind): string[] {
  return kind === "trades" ? DEFAULT_TRADE_COLUMNS : kind === "notes" ? DEFAULT_NOTE_COLUMNS : DEFAULT_PNL_COLUMNS;
}

function uniqueList(xs: string[] | undefined, what: string, norm: (s: string) => string) {
  const out = [...new Set((xs ?? []).map(norm).filter(Boolean))];
  if (out.length > MAX_FILTER_VALUES) badRequest(`At most ${MAX_FILTER_VALUES} ${what} in one filter.`);
  return out;
}

/** Validate a workbook spec. Errors name the field so the agent can fix it and the trader can read it. */
export function checkSpec(input: WorkbookSpecInput, today: string): WorkbookSpec {
  const title = input.title.trim().replace(/\s+/g, " ");
  if (!title) badRequest("The workbook needs a title.");
  if (title.length > 80) badRequest("Keep the title under 80 characters.");
  const from = parseTradingDate(input.fromDate);
  const to = parseTradingDate(input.toDate);
  if (!from) badRequest(`fromDate "${input.fromDate}" is not a date (use YYYY-MM-DD, IST).`);
  if (!to) badRequest(`toDate "${input.toDate}" is not a date (use YYYY-MM-DD, IST).`);
  if (from > to) badRequest("fromDate is after toDate.");
  if (from > today) badRequest("The range starts in the future.");
  if (addDays(from, MAX_WORKBOOK_DAYS - 1) < to) badRequest(`A workbook covers at most ${MAX_WORKBOOK_DAYS} days.`);

  const f = input.filters ?? {};
  const filters: WorkbookFilters = {
    tags: uniqueList(f.tags, "tags", normalizeTag),
    symbols: uniqueList(f.symbols, "symbols", (s) => s.trim().toUpperCase()),
    sides: [...new Set(f.sides ?? [])].filter((s): s is "buy" | "sell" => s === "buy" || s === "sell"),
    exchanges: uniqueList(f.exchanges, "exchanges", (s) => s.trim().toUpperCase()),
  };

  if (!input.sheets.length) badRequest("Add at least one tab (pnl, trades or notes).");
  if (input.sheets.length > MAX_SHEETS) badRequest(`At most ${MAX_SHEETS} tabs.`);
  const names = new Set<string>();
  const sheets = input.sheets.map((s, i): SheetSpec => {
    if (!SHEET_KINDS.includes(s.kind)) badRequest(`Tab ${i + 1}: kind must be pnl, trades or notes.`);
    const name = (s.name?.trim() || DEFAULT_NAMES[s.kind]).replace(/\s+/g, " ");
    if (name.length > 31) badRequest(`Tab ${i + 1}: keep the name under 31 characters (Excel's limit).`);
    if (BAD_SHEET_CHARS.test(name)) badRequest(`Tab ${i + 1}: a tab name can't contain \\ / ? * [ ] or :`);
    if (names.has(name.toLowerCase())) badRequest(`Two tabs are named "${name}".`);
    names.add(name.toLowerCase());
    const allowed = columnsFor(s.kind);
    const columns = s.columns?.length ? [...new Set(s.columns)] : defaultColumns(s.kind);
    const unknown = columns.filter((c) => !(c in allowed));
    if (unknown.length) badRequest(`Tab "${name}": unknown column ${unknown.join(", ")}. Columns for ${s.kind}: ${Object.keys(allowed).join(", ")}.`);
    if (s.kind === "pnl") {
      const groupBy = s.groupBy ?? "week";
      if (!GROUP_BYS.includes(groupBy)) badRequest(`Tab "${name}": groupBy must be ${GROUP_BYS.join(", ")}.`);
      return { kind: s.kind, name, columns, groupBy };
    }
    if (s.groupBy) badRequest(`Tab "${name}": only a pnl tab is grouped.`);
    return { kind: s.kind, name, columns };
  });
  return { title, fromDate: from, toDate: to, filters, sheets };
}

/** "ORB" fills · "NIFTY, BANKNIFTY" · sells: the filters in words, for the card and the file's header. */
export function describeFilters(f: WorkbookFilters) {
  const parts: string[] = [];
  if (f.tags.length) parts.push(`tagged ${f.tags.join(" or ")}`);
  if (f.symbols.length) parts.push(f.symbols.join(", "));
  if (f.exchanges.length) parts.push(`on ${f.exchanges.join(", ")}`);
  if (f.sides.length === 1) parts.push(`${f.sides[0]}s only`);
  return parts.length ? parts.join(" · ") : "All trades";
}

// ---- Building ----

export type Cell = string | number | null;
export type ReportColumn = { key: string; header: string; type: ColumnType };
export type ReportSheet = {
  name: string;
  kind: SheetKind;
  groupBy: GroupBy | null;
  columns: ReportColumn[];
  rows: Cell[][];
  /** The pnl tab's total row (same columns), null for other tabs. */
  totals: Cell[] | null;
  /** More rows than a tab holds: the rest were left out. */
  truncated: boolean;
};
export type Report = ReturnType<typeof buildReport>;

/** Tags of a fill, by key; the fill that opened each position a fill touches lends its tags too. */
export function positionTags(p: PeriodData) {
  const all = [...p.history, ...p.executions];
  const byId = new Map(all.map((e) => [e._id as string, e]));
  const positions = new Map<string, Set<string>>();
  const touch = (fill: string | null, position: string | null) => {
    if (!fill || !position) return;
    positions.set(fill, (positions.get(fill) ?? new Set()).add(position));
  };
  for (const m of p.matches) {
    touch(m.openExecutionId, m.positionId);
    touch(m.closeExecutionId, m.positionId);
  }
  for (const o of p.openPositions) for (const l of o.lots) touch(l.executionId, o.positionId);
  return (e: Doc<"executions">): string[] => {
    const tags = new Map((e.tags ?? []).map((t) => [tagKey(t), t]));
    for (const pos of positions.get(e._id) ?? []) for (const t of byId.get(pos)?.tags ?? []) if (!tags.has(tagKey(t))) tags.set(tagKey(t), t);
    return [...tags.values()];
  };
}

const monthOf = (date: string) => date.slice(0, 7);
const pnlCell = (s: PnlSummary): Cell => (s.realizedPaise === null ? null : s.realizedPaise / 100);
const statusWord = (s: PnlSummary) => (s.status === "none" ? "nothing closed" : s.status);

/**
 * The report for a spec from the journal's period data (loaded with cost-basis history). Pure: the preview query and
 * the .xlsx action call it on the same data, so the two always agree.
 */
export function buildReport(spec: WorkbookSpec, p: PeriodData, journalName: string, generatedAt: number) {
  const tagsOf = positionTags(p);
  const f = spec.filters;
  const wantTags = new Set(f.tags.map(tagKey));
  const passes = (e: Doc<"executions">) =>
    (!f.symbols.length || f.symbols.includes(e.symbol.toUpperCase()) || f.symbols.includes(e.symbolKey.toUpperCase())) &&
    (!f.exchanges.length || f.exchanges.includes((e.exchange ?? "").toUpperCase())) &&
    (!f.sides.length || f.sides.includes(e.side)) &&
    (!wantTags.size || tagsOf(e).some((t) => wantTags.has(tagKey(t))));

  const fills = p.executions
    .filter(passes)
    .sort((a, b) => (a.tradingDate < b.tradingDate ? -1 : a.tradingDate > b.tradingDate ? 1 : (a.executedAt ?? Infinity) - (b.executedAt ?? Infinity) || a._creationTime - b._creationTime));
  const included = new Set(fills.map((e) => e._id as string));
  const byId = new Map(p.executions.map((e) => [e._id as string, e]));
  const matches = p.matches.filter((m) => included.has(m.closeExecutionId));
  const opens = new Set(p.opens.filter((o) => included.has(o.executionId)).map((o) => o.executionId));
  // Same-order fills that open together count as one trade (the counting rule, backend-feature-3).
  const tradeKey = (e: Doc<"executions">) => (e.broker?.orderId ? `order:${e.broker.orderId}` : `exec:${e._id}`);
  const tradeCountOf = (list: Doc<"executions">[]) => new Set(list.filter((e) => opens.has(e._id)).map(tradeKey)).size;

  const truncated = p.truncated.executions || p.truncated.history.length > 0;
  const realized = withTruncation(summarize(matches), truncated);
  const perClose = new Map<string, Match[]>();
  for (const m of matches) perClose.set(m.closeExecutionId, [...(perClose.get(m.closeExecutionId) ?? []), m]);

  // Notes: trade notes on a fill in the report; day notes and stayed-out days when there are no filters, or on a day
  // the report has fills.
  const unfiltered = !f.tags.length && !f.symbols.length && !f.sides.length && !f.exchanges.length;
  const fillDays = new Set(fills.map((e) => e.tradingDate));
  const notes = p.notes
    .filter((n) => (n.executionIds.length ? n.executionIds.some((id) => included.has(id)) : unfiltered || fillDays.has(n.tradingDate)))
    .sort((a, b) => (a.tradingDate < b.tradingDate ? -1 : a.tradingDate > b.tradingDate ? 1 : a._creationTime - b._creationTime));
  const notesOn = new Map<string, Doc<"notes">[]>();
  for (const n of notes) for (const id of n.executionIds) notesOn.set(id, [...(notesOn.get(id) ?? []), n]);

  const tradeCell = (e: Doc<"executions">, col: TradeColumn): Cell => {
    const ms = perClose.get(e._id) ?? [];
    const s = summarize(ms);
    switch (col) {
      case "date":
        return e.tradingDate;
      case "time":
        return e.executedAt !== undefined ? istTimeOf(e.executedAt).slice(0, 5) : null;
      case "symbol":
        return e.symbol;
      case "exchange":
        return e.exchange ?? null;
      case "side":
        return e.side === "buy" ? "Buy" : "Sell";
      case "quantity":
        return e.quantity;
      case "price":
        return e.price;
      case "value":
        return Math.round(e.quantity * e.price * 100) / 100;
      case "tags":
        return tagsOf(e).join(", ") || null;
      case "opens":
        return opens.has(e._id) ? "Yes" : "No";
      case "realized":
        return ms.length ? pnlCell(s) : null;
      case "pnl_status":
        return ms.length ? statusWord(s) : "no exit";
      case "source":
        return e.source === "zerodha_csv" ? "Zerodha" : e.source;
      case "order_id":
        return e.broker?.orderId ?? null;
      case "corrected": {
        const changed = Object.entries(e.corrections).filter(([, v]) => v !== undefined).map(([k]) => k);
        return changed.length ? changed.join(", ") : null;
      }
      case "note":
        return (notesOn.get(e._id) ?? []).map((n) => n.text).join(" / ") || null;
    }
  };

  const fillLabel = (id: string) => {
    const e = byId.get(id);
    return e ? `${e.side === "buy" ? "Bought" : "Sold"} ${e.quantity} ${e.symbol}${e.executedAt !== undefined ? ` ${istTimeOf(e.executedAt).slice(0, 5)}` : ""}` : null;
  };
  const noteCell = (n: Doc<"notes">, col: NoteColumn): Cell => {
    switch (col) {
      case "date":
        return n.tradingDate;
      case "kind":
        return n.kind === "trade_note" ? "Trade note" : n.kind === "stayed_out" ? "Stayed out" : "Day note";
      case "text":
        return n.text;
      case "feeling":
        return n.feeling ?? null;
      case "trades":
        return n.executionIds.map((id) => fillLabel(id)).filter(Boolean).join("; ") || null;
    }
  };

  const groupKeys = (e: Doc<"executions">, g: GroupBy, date: string): string[] => {
    switch (g) {
      case "day":
        return [date];
      case "week":
        return [weekOf(date).fromDate];
      case "month":
        return [monthOf(date)];
      case "instrument":
        return [e.symbol];
      case "tag": {
        const t = tagsOf(e);
        return t.length ? t : ["(untagged)"];
      }
    }
  };
  const groupLabel = (g: GroupBy, key: string) => (g === "week" ? `Week of ${key}` : key);

  const pnlSheet = (spec_: SheetSpec): Omit<ReportSheet, "name" | "kind" | "columns" | "truncated"> & { rows: Cell[][] } => {
    const g = spec_.groupBy ?? "week";
    const groups = new Map<string, { fills: Doc<"executions">[]; matches: Match[] }>();
    const at = (k: string) => groups.get(k) ?? groups.set(k, { fills: [], matches: [] }).get(k)!;
    // Every week, day or month in the range gets a row, even an empty one; instruments and tags only when present.
    if (g === "day") for (let d = spec.fromDate; d <= spec.toDate; d = addDays(d, 1)) at(d);
    if (g === "week") for (let d = weekOf(spec.fromDate).fromDate; d <= spec.toDate; d = addDays(d, 7)) at(d);
    if (g === "month") for (let d = spec.fromDate; d <= spec.toDate; d = addDays(`${monthOf(d)}-01`, 32).slice(0, 7) + "-01") at(monthOf(d));
    for (const e of fills) for (const k of groupKeys(e, g, e.tradingDate)) at(k).fills.push(e);
    for (const m of matches) {
      const close = byId.get(m.closeExecutionId)!;
      for (const k of groupKeys(close, g, m.closeDate)) at(k).matches.push(m);
    }
    const keys = [...groups.keys()];
    if (g === "instrument" || g === "tag") keys.sort((a, b) => (a === "(untagged)" ? 1 : b === "(untagged)" ? -1 : a.localeCompare(b)));
    const row = (label: string, gf: Doc<"executions">[], gm: Match[]): Cell[] => {
      const s = withTruncation(summarize(gm), truncated);
      return spec_.columns.map((c) => {
        switch (c as PnlColumn) {
          case "period":
            return label;
          case "trades":
            return tradeCountOf(gf);
          case "fills":
            return gf.length;
          case "closed_quantity":
            return s.closedQuantity;
          case "wins":
            return s.winningCloses;
          case "losses":
            return s.losingCloses;
          case "realized":
            return pnlCell(s);
          case "pnl_status":
            return statusWord(s);
        }
      });
    };
    return {
      groupBy: g,
      rows: keys.map((k) => row(groupLabel(g, k), groups.get(k)!.fills, groups.get(k)!.matches)),
      // Totals are over the whole report, not the sum of rows: a fill with two tags sits in two tag rows.
      totals: row("Total", fills, matches),
    };
  };

  const sheets: ReportSheet[] = spec.sheets.map((s) => {
    const defs = columnsFor(s.kind);
    const columns = s.columns.map((key) => ({ key, header: defs[key].header, type: defs[key].type }));
    if (s.kind === "pnl") return { name: s.name, kind: s.kind, columns, ...pnlSheet(s), truncated: false };
    const rows =
      s.kind === "trades"
        ? fills.map((e) => s.columns.map((c) => tradeCell(e, c as TradeColumn)))
        : notes.map((n) => s.columns.map((c) => noteCell(n, c as NoteColumn)));
    return {
      name: s.name,
      kind: s.kind,
      groupBy: null,
      columns,
      rows: rows.slice(0, MAX_ROWS_PER_SHEET),
      totals: null,
      truncated: rows.length > MAX_ROWS_PER_SHEET,
    };
  });

  const issues = [...p.issues, ...p.assumptions].filter((i) => included.has(i.executionId));
  return {
    title: spec.title,
    journalName,
    fromDate: spec.fromDate,
    toDate: spec.toDate,
    filters: spec.filters,
    filtersLabel: describeFilters(spec.filters),
    /** Trades opened (position openings; same-order fills count once), the journal's counting rule. */
    tradeCount: tradeCountOf(fills),
    fillCount: fills.length,
    noteCount: notes.length,
    realized,
    realizedLabel: describePnl(realized),
    pnlLabel: PNL_LABEL,
    /** Unknown or assumed P&L behind the numbers, in words (missing cost basis, contract size, opening shorts). */
    caveats: issues.map((i) => i.message),
    /** The period hit a load limit, so P&L is partial. */
    truncated,
    generatedAt,
    sheets,
  };
}
