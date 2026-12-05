// Live dashboards (OpenUI Cloud). The agent's create/edit/get tools call OpenUI Cloud to build a dashboard
// layout once; every time it opens, its data tools run here, in Convex, as the signed-in trader. Layouts are
// stored at OpenUI Cloud under the trader's id; journal data never is, it's loaded fresh on each view.

import type { LibrarySpec } from "@openuidev/lang-core";
import { OpenUIClient, type Dashboard, type DataTool, type ExecutionContext } from "@openuidev/server";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { env, type ActionCtx } from "../_generated/server";
import type { JournalRef } from "./journals";
import spec from "../openui/dashboardSpec.json";
import dashboardPromptOptions from "../openui/promptOptions.json";

export const DEFAULT_DASHBOARD_MODEL = "openai/gpt-5.4";

/**
 * Who a dashboard call is for. `ctx` and `journalId` stay on our server; OpenUI Cloud sees only `userId` (the
 * trader), so data tools read exactly the one journal the call was made for.
 */
export type DashboardContext = ExecutionContext & { journalId: Id<"journals">; ctx: Pick<ActionCtx, "runQuery"> };

/**
 * The trader's id at OpenUI Cloud (1–64 characters): the Clerk user id (the token identifier's subject), or
 * `dev-smoke-<name>` for the admin smoke-test owners. Per trader, not per journal.
 */
export function openuiUserId(ownerId: string) {
  const [issuer, subject] = ownerId.split("|");
  const id = issuer === "dev-smoke" ? `dev-smoke-${subject}` : (subject ?? ownerId);
  if (!id || id.length > 64) throw new ConvexError({ code: "bad_request", message: "Unsupported user id for dashboards." });
  return id;
}

export function dashboardContext(ctx: Pick<ActionCtx, "runQuery">, j: JournalRef): DashboardContext {
  return { userId: openuiUserId(j.ownerId), journalId: j.journalId, ctx };
}

/** Dashboard filters arrive loosely ("" or null when unset); anything that isn't a string means "current". */
const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);

const dateParam = {
  type: "object",
  properties: {
    date: {
      type: "string",
      description: "Any IST date (YYYY-MM-DD) in the Monday–Sunday week to show. Empty means the current week.",
    },
  },
};

const rangeParam = {
  type: "object",
  properties: {
    period: {
      type: "string",
      description:
        'The period to show: "this_week" (default; Monday–Sunday IST), "last_week", "this_month", "last_month", "7d", "30d", "90d", "YYYY-MM", ' +
        'or a custom range "YYYY-MM-DD..YYYY-MM-DD" (what DateRangeFilter sends). Pass the PeriodPicker or DateRangeFilter $variable here. At most 92 days.',
    },
    fromDate: { type: "string", description: "Optional explicit start (YYYY-MM-DD, IST). Overrides period." },
    toDate: { type: "string", description: "Optional explicit end (YYYY-MM-DD, IST). Overrides period." },
  },
};
const rangeArgs = (args: Record<string, unknown>) => ({ period: str(args.period), fromDate: str(args.fromDate), toDate: str(args.toDate) });
const rangeOutput = { fromDate: "2026-11-23", toDate: "2026-11-29", period: "this_week", today: "2026-11-25", clamped: false, rangeNote: null };

/** Whether a Query name is one of Vayu's data tools (not a script OpenUI Cloud generated for one artifact). */
export const isDataTool = (name: string) => Object.hasOwn(dataTools, name);

export const dataTools: Record<string, DataTool<DashboardContext>> = {
  get_pnl: {
    description:
      "The trader's realized P&L for any period (week, month, last N days or a custom range): the total, one row per day, and per instrument. " +
      "Prefer this over get_weekly_pnl and get_pnl_calendar. Amounts are rupees, before charges (brokerage, STT, GST, stamp duty and exchange fees aren't recorded). " +
      "realizedRupees is null when the P&L is unknown or nothing was closed; pnlStatus says which: none (no positions closed), complete, partial (some P&L unknown) or unknown. " +
      "Show pnlLabel for these, never 0. unknownPnl lists the trades whose P&L is unknown and why. rangeNote is set when a long range was shortened to 92 days.",
    parameters: rangeParam,
    output: {
      ...rangeOutput,
      realizedRupees: 1337.5,
      pnlStatus: "partial",
      pnlLabel: "₹1,337.50 before charges (partial: P&L of 16 units unknown)",
      unknownQuantity: 16,
      winningCloses: 3,
      losingCloses: 2,
      chargesIncluded: false,
      days: [
        { date: "2026-11-23", weekday: "Mon", realizedRupees: 205, pnlStatus: "complete", pnlLabel: "₹205.00 before charges", unknownQuantity: 0, executions: 6, stayedOut: false, isToday: false },
        { date: "2026-11-26", weekday: "Thu", realizedRupees: null, pnlStatus: "none", pnlLabel: "No realized P&L (no positions closed)", unknownQuantity: 0, executions: 0, stayedOut: true, isToday: false },
      ],
      byInstrument: [{ symbol: "INFY", realizedRupees: -505, pnlStatus: "complete", pnlLabel: "−₹505.00 before charges", unknownQuantity: 0 }],
      unknownPnl: [{ symbol: "HDFCBANK", date: "2026-11-24", quantity: 15, reason: "Sold 15 HDFCBANK on 2026-11-24, but there's no earlier buy on record, so the cost basis and P&L are unknown." }],
      assumptions: [{ symbol: "NIFTY26DEC24500CE", date: "2026-11-24", note: "Sold 75 NIFTY26DEC24500CE with no earlier buy on record; treated as opening a short position." }],
    },
    execute: (args, c) => c.ctx.runQuery(internal.dashboardData.pnlRange, { journalId: c.journalId, ...rangeArgs(args) }),
  },

  get_activity: {
    description:
      "How the trader traded in any period, whether or not a trade limit is set: per day, per symbol and in total. " +
      "tradesOpened counts trades the way the daily trade limit does (a fill that opens a position, from flat or by reversing; adds, exits and other fills of the same order don't count). " +
      "fills are individual executions; orders group fills of one broker order. closes, winningCloses and losingCloses count exits (before charges). " +
      "realizedRupees/pnlStatus/pnlLabel follow get_pnl's rules (null is never 0). notes counts journal notes, stayedOut marks days the trader chose not to trade, " +
      "unclearReasons counts orders with no recorded reason. days[].limit is that day's daily trade limit (null when no limit covered it): chart it beside days[].tradesOpened from this same array, never get_trade_limit.days (which lists only tracked days). mayBeIncomplete with incompleteReason flags days whose counts may be off (for example a sell with no earlier buy).",
    parameters: rangeParam,
    output: {
      ...rangeOutput,
      countingRule: "position_open_v1",
      countingRuleText: "A trade is a fill that opens a position (from flat, or by reversing). Adds, exits and the other fills of the same order don't count.",
      totals: {
        tradesOpened: 7, reversals: 1, fills: 17, orders: 15, closes: 6, winningCloses: 3, losingCloses: 2, notes: 4, unclearReasons: 9,
        realizedRupees: 1337.5, pnlStatus: "partial", pnlLabel: "₹1,337.50 before charges (partial: P&L of 16 units unknown)", unknownQuantity: 16,
        tradingDays: 3, stayedOutDays: 1, daysMayBeIncomplete: 1,
      },
      days: [
        {
          date: "2026-11-24", weekday: "Tue", isToday: false, tradesOpened: 3, reversals: 0, fills: 6, orders: 6, closes: 2, winningCloses: 1, losingCloses: 1, notes: 1, unclearReasons: 4,
          realizedRupees: -605, pnlStatus: "partial", pnlLabel: "−₹605.00 before charges (partial: P&L of 15 units unknown)", unknownQuantity: 15,
          stayedOut: false, limit: 3, mayBeIncomplete: true, incompleteReason: "A sell has no earlier buy on record (HDFCBANK sell 15 at 13:00); it was treated as closing earlier holdings, so it isn't counted as a trade opened.",
        },
      ],
      bySymbol: [
        { symbol: "INFY", tradesOpened: 2, reversals: 0, fills: 4, orders: 4, closes: 2, winningCloses: 0, losingCloses: 2, notes: 1, unclearReasons: 2, realizedRupees: -505, pnlStatus: "complete", pnlLabel: "−₹505.00 before charges", unknownQuantity: 0 },
      ],
      truncated: false,
    },
    execute: (args, c) => c.ctx.runQuery(internal.dashboardData.activity, { journalId: c.journalId, ...rangeArgs(args) }),
  },

  get_recent_trades: {
    description:
      "The trader's latest trades in any period, newest entry first. A trade is one position opened (same rule as get_activity tradesOpened: from flat or by reversing; adds and exits belong to it). " +
      "A trade belongs to the period of its entryDate; realizedRupees is that position's whole realized P&L to date (FIFO, before charges), including exits after the period, so rows don't always add up to get_pnl (which counts by exit date). " +
      "realizedRupees is null when the trade is still open or its P&L is unknown, never 0; then show pnlLabel or statusLabel. partial (partly closed) has the exact realized P&L of the closed part (null only if that part is unknown; then status is unknown). " +
      "resultLabel is the badge text (Win, Loss, Breakeven, Open, Partly closed, Unknown P&L). side is long or short. totalTrades counts every trade in the period; truncated is true when more than limit exist. " +
      "A reversal closes one trade and opens the next on the same fill (reversal true).",
    parameters: {
      ...rangeParam,
      properties: {
        ...rangeParam.properties,
        limit: { type: "number", description: "How many trades to return, newest first: 1–50, default 10." },
      },
    },
    output: {
      ...rangeOutput,
      totalTrades: 4,
      trades: [
        {
          executionId: "jd7…", symbol: "RELIANCE", exchange: "NSE", side: "long", entryDate: "2026-11-24", entryTime: "10:00", quantity: 10, openQuantity: 0,
          realizedRupees: 205, status: "closed", statusLabel: "Closed", resultLabel: "Win", pnlLabel: "₹205.00 before charges", exitDate: "2026-11-24",
          reversal: false, assumedOpeningShort: false, hasNote: true,
        },
        {
          executionId: "jd8…", symbol: "INFY", exchange: "NSE", side: "short", entryDate: "2026-11-25", entryTime: "11:15", quantity: 5, openQuantity: 5,
          realizedRupees: null, status: "open", statusLabel: "Open", resultLabel: "Open", pnlLabel: "Open · no P&L yet", exitDate: null,
          reversal: true, assumedOpeningShort: false, hasNote: false,
        },
      ],
      truncated: false,
      mayBeIncomplete: false,
      chargesIncluded: false,
    },
    execute: (args, c) =>
      c.ctx.runQuery(internal.dashboardData.recentTrades, {
        journalId: c.journalId,
        ...rangeArgs(args),
        limit: typeof args.limit === "number" && Number.isFinite(args.limit) ? args.limit : null,
      }),
  },

  get_trade_limit: {
    description:
      "The trader's daily trade limit (limit trades a day, 3 by default; it can change over time, each day has its own limit) for any period (same fields as get_trade_limit_week, plus fromDate/toDate). tracking is false and days is empty when no limit covers the period: " +
      "then use get_activity for trade counts. Today at exactly the limit is in progress, not stopped.",
    parameters: rangeParam,
    output: {
      ...rangeOutput,
      tracking: true,
      trackedFrom: "2026-11-23",
      trackedTo: "2026-11-25",
      currentLimit: 10,
      shortResult: "Stopped at the limit on 1 of 1 day you reached it",
      limitChangeNote: "Was 3 until 25 Nov",
      resultLabel: "Stopped at the limit on 1 of 1 day you reached it. The limit changed in this period (3 until 2026-11-25, then 10 from 2026-11-26).",
      limit: 10,
      stoppedAtLimitDays: 1,
      reachedLimitDays: 1,
      inProgressAtLimitDays: 0,
      days: [{ date: "2026-11-24", weekday: "Tue", trades: 3, limit: 3, status: "stopped_at_limit", statusLabel: "Stopped at three", inProgress: false, mayBeIncomplete: false, incompleteReason: null }],
      countedTrades: [{ date: "2026-11-24", number: 1, symbol: "RELIANCE", side: "buy", quantity: 10, price: 2970, time: "10:00", overLimit: false, reversal: false }],
    },
    execute: (args, c) => c.ctx.runQuery(internal.dashboardData.tradeLimitRange, { journalId: c.journalId, ...rangeArgs(args) }),
  },

  get_rules: {
    description:
      "Every rule the trader tracks in any period: the daily trade limit and their own rules (e.g. at most 2 NIFTY trades a day, no new trades after 14:30, no new trade within 15 minutes after a losing exit, a largest position size). " +
      "tracking is false and rules is empty when no rule covers the period. Per rule: title, rule (the plain sentence), result (show it as given), keptDays of appliedDays, brokenDays, cantCheckDays. " +
      "Each day with trades it applies to: status kept, broken, unknown (can't check: never show it as kept; cantCheckReason says why), in_progress (today) with statusLabel, and the trades that broke it.",
    parameters: rangeParam,
    output: {
      ...rangeOutput,
      tracking: true,
      rules: [
        {
          title: "No trades after 14:30",
          rule: "No new trades after 14:30 (IST)",
          kind: "time_cutoff",
          status: "active",
          result: "Kept on 2 of 3 days it applied; 1 day can't be checked.",
          keptDays: 2,
          appliedDays: 3,
          brokenDays: 1,
          cantCheckDays: 1,
          days: [
            { date: "2026-11-24", weekday: "Tue", status: "broken", statusLabel: "Broken", broken: [{ symbol: "NIFTY26DEC24500CE", side: "buy", quantity: 75, price: 120.5, time: "14:52", why: "Opened at 14:52, after 14:30." }], cantCheckReason: null },
            { date: "2026-11-25", weekday: "Wed", status: "unknown", statusLabel: "Can't check", broken: [], cantCheckReason: "INFY buy 10 has no time, so the cut-off can't be checked. Adding the time resolves it." },
          ],
        },
      ],
    },
    execute: (args, c) => c.ctx.runQuery(internal.dashboardData.rulesRange, { journalId: c.journalId, ...rangeArgs(args) }),
  },

  get_weekly_pnl: {
    description:
      "Week-only shortcut (prefer get_pnl, which takes any period). The trader's realized P&L for one Monday–Sunday IST week: the week total, one row per day, and per instrument. " +
      "Amounts are rupees, before charges (brokerage, STT, GST, stamp duty and exchange fees aren't recorded). " +
      "realizedRupees is null when the P&L is unknown or nothing was closed; pnlStatus says which: none (no positions closed), " +
      "complete, partial (some P&L unknown) or unknown. Show pnlLabel for these, never 0. unknownPnl lists the trades whose P&L is unknown and why.",
    parameters: dateParam,
    output: {
      weekStart: "2026-11-23",
      weekEnd: "2026-11-29",
      today: "2026-11-25",
      realizedRupees: 1337.5,
      pnlStatus: "partial",
      pnlLabel: "₹1,337.50 before charges (partial: P&L of 16 units unknown)",
      unknownQuantity: 16,
      chargesIncluded: false,
      days: [
        { date: "2026-11-23", weekday: "Mon", realizedRupees: 205, pnlStatus: "complete", pnlLabel: "₹205.00 before charges", unknownQuantity: 0, executions: 6, stayedOut: false, isToday: false },
        { date: "2026-11-24", weekday: "Tue", realizedRupees: -605, pnlStatus: "partial", pnlLabel: "−₹605.00 before charges (partial: P&L of 15 units unknown)", unknownQuantity: 15, executions: 6, stayedOut: false, isToday: false },
        { date: "2026-11-26", weekday: "Thu", realizedRupees: null, pnlStatus: "none", pnlLabel: "No realized P&L (no positions closed)", unknownQuantity: 0, executions: 0, stayedOut: true, isToday: false },
      ],
      byInstrument: [{ symbol: "INFY", realizedRupees: -505, pnlStatus: "complete", pnlLabel: "−₹505.00 before charges", unknownQuantity: 0 }],
      unknownPnl: [{ symbol: "HDFCBANK", date: "2026-11-24", quantity: 15, reason: "Sold 15 HDFCBANK on 2026-11-24, but there's no earlier buy on record, so the cost basis and P&L are unknown." }],
      assumptions: [{ symbol: "NIFTY26DEC24500CE", date: "2026-11-24", note: "Sold 75 NIFTY26DEC24500CE with no earlier buy on record; treated as opening a short position." }],
    },
    execute: (args, c) => c.ctx.runQuery(internal.dashboardData.weeklyPnl, { journalId: c.journalId, date: str(args.date) }),
  },

  get_trade_limit_week: {
    description:
      "Week-only shortcut (prefer get_trade_limit, which takes any period). The trader's daily trade limit for one Monday–Sunday IST week. tracking is false when no limit covers the week. " +
      "Card headline: currentLimit (the latest limit) with the unit 'trades a day', then shortResult, then limitChangeNote (muted, only when set). resultLabel is the long sentence for chat; don't use it as the headline. A trade is a newly opened position; " +
      "adds and exits don't count. Each day: trades, status (under_limit, at_limit_in_progress, stopped_at_limit, exceeded) with statusLabel, " +
      "and mayBeIncomplete with incompleteReason. Today at exactly the limit is in progress, not stopped. countedTrades lists the trades that counted, numbered per day.",
    parameters: dateParam,
    output: {
      weekStart: "2026-11-23",
      weekEnd: "2026-11-29",
      tracking: true,
      trackedFrom: "2026-11-23",
      trackedTo: "2026-11-25",
      currentLimit: 10,
      shortResult: "Stopped at the limit on 1 of 1 day you reached it",
      limitChangeNote: "Was 3 until 25 Nov",
      resultLabel: "Stopped at the limit on 1 of 1 day you reached it. The limit changed in this period (3 until 2026-11-25, then 10 from 2026-11-26).",
      limit: 10,
      stoppedAtLimitDays: 1,
      reachedLimitDays: 1,
      inProgressAtLimitDays: 0,
      days: [
        { date: "2026-11-23", weekday: "Mon", trades: 2, limit: 3, status: "under_limit", statusLabel: "Under the limit", inProgress: false, mayBeIncomplete: false, incompleteReason: null },
        { date: "2026-11-24", weekday: "Tue", trades: 3, limit: 3, status: "stopped_at_limit", statusLabel: "Stopped at three", inProgress: false, mayBeIncomplete: true, incompleteReason: "A sell has no earlier buy on record (HDFCBANK sell 15 at 13:00); it was treated as closing earlier holdings, so it didn't count." },
      ],
      countedTrades: [{ date: "2026-11-24", number: 1, symbol: "RELIANCE", side: "buy", quantity: 10, price: 2970, time: "10:00", overLimit: false, reversal: false }],
    },
    execute: (args, c) => c.ctx.runQuery(internal.dashboardData.tradeLimitWeek, { journalId: c.journalId, date: str(args.date) }),
  },

  get_pnl_calendar: {
    description:
      "Month-only shortcut (prefer get_pnl with period \"YYYY-MM\"). The trader's realized P&L for every day of one month (IST), before charges, with the month total. Same fields and null-means-unknown rule as get_weekly_pnl.",
    parameters: {
      type: "object",
      properties: { month: { type: "string", description: "YYYY-MM. Empty means the current month." } },
    },
    output: {
      month: "2026-11",
      today: "2026-11-25",
      realizedRupees: 1337.5,
      pnlStatus: "partial",
      pnlLabel: "₹1,337.50 before charges (partial: P&L of 16 units unknown)",
      unknownQuantity: 16,
      days: [{ date: "2026-11-23", weekday: "Mon", realizedRupees: 205, pnlStatus: "complete", pnlLabel: "₹205.00 before charges", unknownQuantity: 0, executions: 6, stayedOut: false }],
    },
    execute: (args, c) => c.ctx.runQuery(internal.dashboardData.pnlCalendar, { journalId: c.journalId, month: str(args.month) }),
  },
};

/** The trader's main dashboard, as first built and after "reset to default". No numbers: data loads live. */
export const MAIN_DASHBOARD_TITLE = "My trading";
export const MAIN_DASHBOARD_PROMPT = `The trader's main dashboard in Vayu, their home screen: a compact KPI strip above a 2×2 grid of cards (decided with the user 2026-11-27).
- FilterBar: a PeriodPicker $period = "this_week" with options this_week (This week), last_week (Last week), this_month (This month), last_month (Last month). Pass $period as the period argument of every Query (get_pnl, get_activity, get_trade_limit, get_recent_trades).
- Section "" (the lead KPI section) with one Kpis strip of exactly three tiles:
  Kpi("Realized P&L"): when realizedRupees is a number, the value is realizedRupees (INR currency format) and the hint is pnlLabel when pnlStatus is "partial" (so the unknown part is visible), otherwise "Before charges"; when realizedRupees is null, the value is the text "—" and the hint is pnlLabel (e.g. "No realized P&L (no positions closed)"), never 0. pnlLabel appears once, never as both value and hint;
  Kpi("Trades opened", get_activity totals.tradesOpened, "number");
  Kpi("Daily trade limit": when get_trade_limit tracking is true, currentLimit with {type: "number", suffix: " trades a day"} and shortResult as the hint; when tracking is false, the text "Not set" with shortResult as the hint).
- Section "" with three Rows, all height 400. Rows 1 and 2 each have two Cards at width "half":
  Row 1: Card "Realized P&L" with Bars(pnl.days.date, [Series("Realized P&L", pnl.days.realizedRupees)], INR currency format, "vertical") (null days left empty), subtitle "Daily, before charges · empty days had no closed positions or unknown P&L".
  Card "Trading activity" with TimeSeries(activity.days.date, [Series("Trades opened", activity.days.tradesOpened)], "area", "number", false, null, null, null, "linear") from get_activity, subtitle "Trades opened per day · position openings, not every fill".
  Row 2: Card "Trades with unknown P&L" with a Table of get_pnl unknownPnl (symbol, date, quantity, reason), subtitle "P&L can't be matched for these trades".
  Card "Daily trade limit". When tracking is true its content is [Stat(currentLimit, {type: "number", suffix: " trades a day"}, null, null, shortResult), then a Table of get_trade_limit days (date, trades, statusLabel, incompleteReason)], and its subtitle is limitChangeNote (leave the subtitle out when limitChangeNote is null; never show a placeholder like "—"). When tracking is true there are no KeyValues in this card. When tracking is false its content is exactly [KeyValues([KeyValue("Status", "Not set")])] (no Stat, no Table) and its subtitle is "Ask Vayu in chat to set a daily trade limit".
  Row 3: one Card "Recent trades" at width "full" from get_recent_trades (period $period, limit 10), subtitle "Latest positions opened · P&L before charges".
  When totalTrades is more than 0 its content is a Table with Columns: "Instrument" (trades.symbol, "primary"); "Side" (trades.side, "chip"); "Exchange" (trades.exchange, "text"); "Entered" (trades.entryDate, "date"); "P&L" (trades.realizedRupees, "number", INR currency format; null shows as a dash, never 0); "Result" (trades.resultLabel, "badge", tones {Win: "good", Loss: "bad", Breakeven: "neutral", Open: "neutral", "Partly closed": "warning", "Unknown P&L": "warning"}). No link column.
  When totalTrades is 0 its content is exactly [KeyValues([KeyValue("Trades", "No trades in this period")])].
- Show rangeNote in a card subtitle when it's set. No other sections or cards.
All money is INR before charges.`;

export const DASHBOARD_INSTRUCTIONS = `Vayu is a trading journal for Indian retail traders. Dashboards show one trader their own journal.
- Dates are IST trading dates; weeks run Monday to Sunday. Money is Indian rupees (₹), with Indian digit grouping.
- P&L is realized P&L, matched FIFO, always before charges. Label it "before charges".
- realizedRupees null means unknown or nothing closed: show the pnlLabel text (e.g. "No realized P&L", "partial"), never 0. In charts, leave those days empty and say why in the card.
- Never show the same text twice in one tile or card: a Kpi or Stat's value and its hint/label, or a card's title and subtitle, must say different things.
- When pnlStatus is partial or unknown, show the unknownPnl list so the trader sees which trades are missing data.
- The trade limit is about behaviour, separate from P&L: never combine them into one number or chart axis.
- Today is still in progress: a day at exactly its limit is "in progress", not "stopped". Show the limit from the data (limit, days[].limit); never assume three.
- A Card's content is never an empty array, in any branch of a ternary. When a card has nothing to show, use KeyValues with a short text value, e.g. [KeyValues([KeyValue("Status", "Not set")])]. Stat takes numbers only; never pass it text.
- Trade-limit card: the Stat is currentLimit ("trades a day") with shortResult as its label; limitChangeNote is the card subtitle, only when present. Never show resultLabel in the card or repeat the section title inside it. Mark days with mayBeIncomplete.
- "Trades" means tradesOpened from get_activity (position openings), not fills, unless the trader asks for fills or orders. Say "trades opened" in labels.
- Periods: put one PeriodPicker or DateRangeFilter in the FilterBar and pass its $variable as the period argument of every Query (get_pnl, get_activity, get_trade_limit, get_recent_trades). Start on "this_week". Show rangeNote when it's set. A single chart made for chat is the exception: no FilterBar, a fixed $period given in its prompt.
- The "Pinned" section (vayuPinned) holds charts the trader pinned from chat. In an edit, keep it, its statements and their names exactly as they are, and keep it last, unless the trader asks to change or remove a pinned chart.
- In every Query default (what shows while data loads), realizedRupees is null and pnlLabel is "Loading…", never 0.
- Charts: every series in one chart comes from the same query's days array as its labels, so values line up by date. To compare trades opened with the limit, use get_activity days.tradesOpened and days.limit (null where no limit applied): TimeSeries(activity.days.date, [Series("Trades opened", activity.days.tradesOpened), Series("Daily trade limit", activity.days.limit, null, "line")], "bar", "number", false, null, null, null, "step"). Never chart get_trade_limit days next to get_activity or get_pnl days.
- Recent trades (get_recent_trades): each row is a trade opened (one position), not a fill. Its P&L is always "before charges"; never write "after charges" or "net". A null realizedRupees is open or unknown, never 0: show the dash with resultLabel or pnlLabel beside it.
- For a single activity count over time, default to an area with a linear curve. A recorded count of 0 is a real value. Preserve the saved chart type during unrelated edits. When asked to change a chart type, keep the metric, period and layout unless the trader asks to change those too.
- Daily realized P&L defaults to bars. For an explicit line or area request use a linear curve and a zero reference. Null days are gaps in both stroke and fill. Donut is for non-negative parts of a whole, such as trades opened by symbol.
- Money is INR: format every rupee value with {type: "currency", currency: "INR", decimals: 2} (or currency-compact with currency "INR"). Never use the bare "currency" formats: they show US dollars.`;

let override: Dashboard<DashboardContext> | null = null;
let clientOverride: OpenUIClient | null = null;
let cached: { key: string; client: OpenUIClient; dashboards: Dashboard<DashboardContext> } | null = null;

/** Tests swap in a fake that never calls OpenUI Cloud. */
export function setDashboardsForTesting(fake: Dashboard<DashboardContext> | null, fakeClient: OpenUIClient | null = null) {
  override = fake;
  clientOverride = fakeClient;
}

function client() {
  const key = env.THESYS_API_KEY;
  if (!key) throw new ConvexError({ code: "not_configured", message: "THESYS_API_KEY is not set on this deployment." });
  if (!cached || cached.key !== key) {
    const c = new OpenUIClient({ apiKey: key });
    cached = {
      key,
      client: c,
      dashboards: c.defineDashboard<DashboardContext>({
        library: spec as unknown as LibrarySpec,
        model: env.VAYU_DASHBOARD_MODEL ?? DEFAULT_DASHBOARD_MODEL,
        tools: dataTools,
        promptOptions: {
          preamble: "You build dashboards for one Indian trader about their own trading journal: realized P&L, their daily trade limit and their other rules.",
          examples: dashboardPromptOptions.examples,
          additionalRules: dashboardPromptOptions.additionalRules,
        },
        instructions: DASHBOARD_INSTRUCTIONS,
      }),
    };
  }
  return cached;
}

/** The artifact id in a create/edit response ("…openui:content?artifact_id=art_…&type=dashboard…"). */
export function artifactIdFrom(response: unknown): string | null {
  if (typeof response !== "string") return null;
  const m = /[?&]artifact_id=([A-Za-z0-9_-]{1,128})/.exec(response);
  return m ? m[1] : null;
}

export function getDashboards(): Dashboard<DashboardContext> {
  return override ?? client().dashboards;
}

export function getOpenUIClient(): OpenUIClient {
  return clientOverride ?? client().client;
}
