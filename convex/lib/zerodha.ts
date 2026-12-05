// Parser for Zerodha Console tradebook CSV exports.
// Columns (equity): symbol, isin, trade_date, exchange, segment, series,
// trade_type, auction, quantity, price, trade_id, order_id, order_execution_time
// F&O exports also carry expiry_date. Each row is one fill (execution); an
// order filled in parts appears as several rows sharing order_id.

import { parseIstDateTime, parseTradingDate } from "./ist";

export type ZerodhaFill = {
  rowNumber: number;
  symbol: string;
  isin?: string;
  tradingDate: string;
  exchange: string;
  segment?: string;
  series?: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  tradeId: string;
  orderId?: string;
  executedAt?: number;
  expiryDate?: string;
  auction?: boolean;
};

export type RowError = { rowNumber: number; message: string };

export type ParseResult = {
  fills: ZerodhaFill[];
  errors: RowError[];
  duplicateRowsInFile: number;
  totalRows: number;
};

const REQUIRED = ["symbol", "trade_date", "exchange", "trade_type", "quantity", "price", "trade_id"];

/** RFC 4180-ish CSV parser: quoted fields, escaped quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

function normHeader(h: string) {
  return h.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function parseNumber(s: string): number | null {
  const n = Number(s.trim().replace(/,/g, ""));
  return s.trim() !== "" && Number.isFinite(n) ? n : null;
}

export class TradebookFormatError extends Error {}

export function parseZerodhaTradebook(text: string): ParseResult {
  const table = parseCsv(text);
  if (table.length === 0) throw new TradebookFormatError("The file is empty.");
  const header = table[0].map(normHeader);
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    throw new TradebookFormatError(
      `This doesn't look like a Zerodha tradebook CSV. Missing columns: ${missing.join(", ")}.`,
    );
  }
  const col = (name: string) => header.indexOf(name);
  const get = (r: string[], name: string) => {
    const i = col(name);
    return i >= 0 ? (r[i] ?? "").trim() : "";
  };

  const fills: ZerodhaFill[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  let duplicateRowsInFile = 0;

  for (let i = 1; i < table.length; i++) {
    const r = table[i];
    const rowNumber = i + 1; // 1-based, header is row 1
    const problems: string[] = [];

    const symbol = get(r, "symbol").toUpperCase();
    if (!symbol) problems.push("symbol is empty");
    const tradingDate = parseTradingDate(get(r, "trade_date"));
    if (!tradingDate) problems.push(`trade_date "${get(r, "trade_date")}" is not a date`);
    const exchange = get(r, "exchange").toUpperCase();
    if (!exchange) problems.push("exchange is empty");
    const tt = get(r, "trade_type").toLowerCase();
    const side = tt === "buy" || tt === "b" ? "buy" : tt === "sell" || tt === "s" ? "sell" : null;
    if (!side) problems.push(`trade_type "${get(r, "trade_type")}" is not buy or sell`);
    const quantity = parseNumber(get(r, "quantity"));
    if (quantity === null || quantity <= 0) problems.push(`quantity "${get(r, "quantity")}" is not a positive number`);
    const price = parseNumber(get(r, "price"));
    if (price === null || price < 0) problems.push(`price "${get(r, "price")}" is not a valid price`);
    const tradeId = get(r, "trade_id");
    if (!tradeId) problems.push("trade_id is empty");

    const rawTime = get(r, "order_execution_time");
    let executedAt: number | undefined;
    if (rawTime) {
      const parsed = parseIstDateTime(rawTime);
      if (parsed === null) problems.push(`order_execution_time "${rawTime}" is not a timestamp`);
      else executedAt = parsed;
    }

    if (problems.length > 0) {
      errors.push({ rowNumber, message: problems.join("; ") });
      continue;
    }
    const key = `${exchange}:${tradeId}`;
    if (seen.has(key)) {
      duplicateRowsInFile++;
      continue;
    }
    seen.add(key);

    const expiryRaw = get(r, "expiry_date");
    const auction = get(r, "auction").toLowerCase();
    fills.push({
      rowNumber,
      symbol,
      isin: get(r, "isin") || undefined,
      tradingDate: tradingDate!,
      exchange,
      segment: get(r, "segment").toUpperCase() || undefined,
      series: get(r, "series") || undefined,
      side: side!,
      quantity: quantity!,
      price: price!,
      tradeId,
      orderId: get(r, "order_id") || undefined,
      executedAt,
      expiryDate: expiryRaw ? (parseTradingDate(expiryRaw) ?? undefined) : undefined,
      auction: auction ? auction === "true" || auction === "yes" : undefined,
    });
  }
  return { fills, errors, duplicateRowsInFile, totalRows: table.length - 1 };
}

export function zerodhaDedupeKey(exchange: string, tradeId: string) {
  return `zerodha:${exchange.toUpperCase()}:${tradeId}`;
}
