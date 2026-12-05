/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import equityCsv from "../fixtures/zerodha_equity.csv?raw";
import fnoCsv from "../fixtures/zerodha_fno.csv?raw";
import { pricesClose, symbolKey, validateEntry } from "./executions";
import { istDateOf, istTimeOf, marketWarnings, parseIstDateTime, parseTradingDate } from "./ist";
import { parseCsv, parseZerodhaTradebook, TradebookFormatError } from "./zerodha";

describe("IST handling", () => {
  test("broker timestamps without offset are IST wall-clock", () => {
    const ms = parseIstDateTime("2026-11-23T09:20:13")!;
    expect(ms).toBe(Date.UTC(2026, 10, 23, 3, 50, 13));
    expect(istTimeOf(ms)).toBe("09:20:13");
    expect(parseIstDateTime("23-11-2026 09:20:13")).toBe(ms);
    expect(parseIstDateTime("2026-11-23 09:20:13")).toBe(ms);
    expect(parseIstDateTime("2026-11-23T03:50:13Z")).toBe(ms);
  });

  test("a trade just after midnight IST belongs to that IST date, not the UTC date", () => {
    const ms = parseIstDateTime("2026-11-24T00:30:00")!; // 2026-11-23T19:00Z
    expect(new Date(ms).toISOString().slice(0, 10)).toBe("2026-11-23");
    expect(istDateOf(ms)).toBe("2026-11-24");
  });

  test("dates in Indian and ISO formats; invalid dates rejected", () => {
    expect(parseTradingDate("24-11-2026")).toBe("2026-11-24");
    expect(parseTradingDate("24/11/2026")).toBe("2026-11-24");
    expect(parseTradingDate("2026-11-24")).toBe("2026-11-24");
    expect(parseTradingDate("31-02-2026")).toBeNull();
    expect(parseTradingDate("11/24/2026")).toBeNull();
  });

  test("market-hour warnings", () => {
    expect(marketWarnings("2026-11-23", parseIstDateTime("2026-11-23T09:20:00")!, "NSE")).toEqual([]);
    expect(marketWarnings("2026-11-23", parseIstDateTime("2026-11-23T16:10:00")!, "NSE")).toEqual(["outside_market_hours"]);
    expect(marketWarnings("2026-11-23", parseIstDateTime("2026-11-23T21:00:00")!, "MCX")).toEqual([]);
    expect(marketWarnings("2026-11-22", undefined, "NSE")).toEqual(["weekend_date"]);
  });
});

describe("Zerodha tradebook parser", () => {
  test("parses fills, keeps partial fills distinct, reports bad and duplicate rows", () => {
    const r = parseZerodhaTradebook(equityCsv);
    expect(r.totalRows).toBe(8);
    expect(r.fills).toHaveLength(6);
    expect(r.duplicateRowsInFile).toBe(1);
    expect(r.errors).toEqual([{ rowNumber: 8, message: expect.stringContaining("quantity") }]);
    const infy = r.fills.filter((f) => f.symbol === "INFY");
    expect(infy.map((f) => [f.tradeId, f.orderId, f.quantity])).toEqual([
      ["2001", "1300000000000003", 60],
      ["2002", "1300000000000003", 40],
    ]);
    expect(r.fills[0]).toMatchObject({
      symbol: "RELIANCE",
      tradingDate: "2026-11-23",
      exchange: "NSE",
      side: "buy",
      quantity: 10,
      price: 2950.5,
      executedAt: Date.UTC(2026, 10, 23, 3, 50, 13),
    });
  });

  test("F&O export with BOM, CRLF, quotes, DD-MM-YYYY dates and expiry", () => {
    const r = parseZerodhaTradebook(fnoCsv);
    expect(r.errors).toEqual([]);
    expect(r.fills).toEqual([
      expect.objectContaining({
        symbol: "NIFTY26DEC24500CE",
        exchange: "NFO",
        tradingDate: "2026-11-24",
        side: "sell",
        quantity: 75,
        price: 120.5,
        tradeId: "5001",
        expiryDate: "2026-12-29",
        executedAt: Date.UTC(2026, 10, 24, 8, 40, 0),
      }),
    ]);
  });

  test("rejects files that aren't tradebooks", () => {
    expect(() => parseZerodhaTradebook("Date,Amount\n2026-11-23,5\n")).toThrow(TradebookFormatError);
  });

  test("CSV quoting", () => {
    expect(parseCsv('a,"b,c","d ""e"""\n1,2,3')).toEqual([
      ["a", "b,c", 'd "e"'],
      ["1", "2", "3"],
    ]);
  });
});

describe("entry validation", () => {
  test("reports only the missing required facts", () => {
    const r = validateEntry({ symbol: "reliance", side: "bought", quantity: 10 }, 0, "2026-11-25");
    expect(r).toEqual({ ok: false, problem: { index: 0, missing: ["price"], invalid: [] } });
  });

  test("defaults date to today IST and converts IST time", () => {
    const r = validateEntry({ symbol: "infy", side: "sell", quantity: 5, price: 1800, time: "14:05" }, 0, "2026-11-25");
    expect(r).toEqual({
      ok: true,
      value: expect.objectContaining({
        symbol: "INFY",
        side: "sell",
        tradingDate: "2026-11-25",
        executedAt: Date.UTC(2026, 10, 25, 8, 35, 0),
      }),
    });
  });

  test("rejects future dates and bad times", () => {
    const r = validateEntry({ symbol: "x", side: "buy", quantity: 1, price: 1, date: "2026-12-01", time: "25:00" }, 2, "2026-11-25");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem.invalid.map((i) => i.field)).toEqual(["date", "time"]);
  });

  test("matching helpers", () => {
    expect(symbolKey("Reliance-EQ")).toBe("RELIANCE");
    expect(pricesClose(2950, 2950.5)).toBe(true);
    expect(pricesClose(2900, 2950.5)).toBe(false);
  });
});

describe("prompt cache options per model", async () => {
  const { chatProviderOptions, usesPromptCacheOptions } = await import("../journalAgent");
  test("gpt-5.4 uses 24h retention; GPT-5.6+ uses cache options", () => {
    expect(usesPromptCacheOptions("gpt-5.4")).toBe(false);
    expect(usesPromptCacheOptions("gpt-5.6-terra")).toBe(true);
    expect(usesPromptCacheOptions("gpt-6.1-terra")).toBe(true);
    expect(usesPromptCacheOptions("gpt-6-luna")).toBe(true);
    expect(chatProviderOptions("t1", "gpt-5.4")).toEqual({
      openai: { promptCacheKey: "vayu-journal:t1", promptCacheRetention: "24h", reasoningEffort: "high" },
    });
    expect(chatProviderOptions("t1", "gpt-6-luna")).toEqual({
      openai: { promptCacheKey: "vayu-journal:t1", promptCacheOptions: { mode: "implicit", ttl: "30m" }, reasoningEffort: "high" },
    });
  });
});

describe("FIFO ledger", async () => {
  const { computeLedger, summarize, formatRupees } = await import("./pnl");
  let n = 0;
  const f = (side: "buy" | "sell", quantity: number, price: number, date: string, time?: string, extra: object = {}) => ({
    id: `e${++n}`,
    symbol: "ABC",
    symbolKey: "ABC",
    exchange: "NSE",
    side,
    quantity,
    price,
    tradingDate: date,
    executedAt: time ? parseIstDateTime(`${date}T${time}`)! : undefined,
    creationTime: n,
    ...extra,
  });

  test("partial exits close the oldest lots first", () => {
    const l = computeLedger([f("buy", 10, 100, "2026-11-02", "10:00"), f("buy", 10, 110, "2026-11-03", "10:00"), f("sell", 15, 120, "2026-11-04", "10:00")]);
    expect(l.matches.map((m) => [m.quantity, m.openPrice, m.pnlPaise])).toEqual([[10, 100, 20000], [5, 110, 5000]]);
    expect(l.openPositions).toEqual([expect.objectContaining({ direction: "long", quantity: 5, avgPrice: 110 })]);
  });

  test("order within a day follows time, regardless of input order", () => {
    const a = computeLedger([f("sell", 10, 105, "2026-11-02", "11:00"), f("buy", 10, 100, "2026-11-02", "10:00")]);
    expect(a.matches).toEqual([expect.objectContaining({ direction: "long", pnlPaise: 5000 })]);
  });

  test("a stock sell not bought back is a missing basis; an F&O sell is an assumed short", () => {
    const stock = computeLedger([f("sell", 10, 100, "2026-11-02", "10:00")]);
    expect(stock.issues).toEqual([expect.objectContaining({ kind: "missing_cost_basis", quantity: 10 })]);
    expect(stock.openPositions).toEqual([]);
    const fo = computeLedger([f("sell", 75, 100, "2026-11-02", "10:00", { exchange: "NFO", symbol: "NIFTY26DEC24500CE" })]);
    expect(fo.issues).toEqual([]);
    expect(fo.assumptions).toEqual([expect.objectContaining({ kind: "opening_short", quantity: 75 })]);
    expect(fo.openPositions).toEqual([expect.objectContaining({ direction: "short", quantity: 75 })]);
  });

  test("derivative symbols are recognised without an exchange; stocks ending in CE are not", async () => {
    const { isDerivative } = await import("./pnl");
    const sym = (symbol: string) => isDerivative({ symbol });
    expect(["BANKNIFTY26DECFUT", "CRUDEOIL26DECFUT", "NIFTY26DEC24500CE", "NIFTY2612324500PE", "nifty 26dec fut".replace(/ /g, "")].map(sym)).toEqual([true, true, true, true, true]);
    expect(["RELIANCE", "BALRAMCHIN", "TCS", "SBIN-EQ", "INDIACEMENT"].map(sym)).toEqual([false, false, false, false, false]);
    // A futures sell typed in chat with no exchange is an assumed short, not a missing cost basis.
    const l = computeLedger([f("sell", 30, 52000, "2026-11-02", "10:00", { exchange: undefined, symbol: "BANKNIFTY26DECFUT", symbolKey: "BANKNIFTY26DECFUT" })]);
    expect(l.issues).toEqual([]);
    expect(l.assumptions).toEqual([expect.objectContaining({ kind: "opening_short", quantity: 30 })]);
  });

  test("summary statuses distinguish none, complete, partial and unknown", () => {
    expect(summarize([]).status).toBe("none");
    const known = { pnlPaise: 100, quantity: 1, closeExecutionId: "a" } as Parameters<typeof summarize>[0][number];
    const unknown = { pnlPaise: null, quantity: 1, closeExecutionId: "b" } as Parameters<typeof summarize>[0][number];
    expect(summarize([known])).toMatchObject({ status: "complete", realizedPaise: 100 });
    expect(summarize([known, unknown])).toMatchObject({ status: "partial", realizedPaise: 100, unknownQuantity: 1 });
    expect(summarize([unknown])).toMatchObject({ status: "unknown", realizedPaise: null });
  });

  test("rupees in Indian grouping", () => {
    expect(formatRupees(12345678)).toBe("₹1,23,456.78");
    expect(formatRupees(-50500)).toBe("−₹505.00");
    expect(formatRupees(5)).toBe("₹0.05");
  });
});
