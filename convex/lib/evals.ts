// Evals for reviews and proposals (build order 10, backend.md §8 "Evals"). Decided with the user 2026-12-03: an
// admin-only Convex action on dev drives the real chat agent against made-up journals, code checks grade what was
// saved and said (no LLM judge), results go to the terminal and to the telemetry sink, and runs are on demand.
//
// This file is pure: the made-up journals, the cases and their checks. convex/evals.ts runs them.

import { addDays, weekOf } from "./review";
import { istWeekday, shortDate, weekdayName } from "./ist";

// ---- Dates -------------------------------------------------------------------------------

/**
 * The made-up week is the one "last week" means on `today` (the agent's week_review default): the week just ending
 * on a Saturday or Sunday, otherwise the previous Monday–Sunday. Trades sit Monday to Thursday, all in the past.
 */
export function evalDates(today: string) {
  const dow = istWeekday(today);
  const thisMonday = weekOf(today).fromDate;
  const mon = dow === 0 || dow === 6 ? thisMonday : addDays(thisMonday, -7);
  return { today, mon, tue: addDays(mon, 1), wed: addDays(mon, 2), thu: addDays(mon, 3), sun: addDays(mon, 6) };
}
export type EvalDates = ReturnType<typeof evalDates>;

/** "Tuesday 24 Nov", how a trader names a day. */
export const spoken = (date: string) => `${weekdayName(date)} ${shortDate(date)}`;

// ---- Made-up journals ----------------------------------------------------------------------

export type Seed = "week" | "partial" | "empty";

const HEADER = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time";
const ISIN: Record<string, string> = {
  RELIANCE: "INE002A01018",
  INFY: "INE009A01021",
  SBIN: "INE062A01020",
  TCS: "INE467B01029",
  HDFCBANK: "INE040A01034",
  ITC: "INE154A01025",
};
type Fill = [symbol: string, date: string, side: "buy" | "sell", qty: number, price: number, time: string];

/**
 * week: Mon RELIANCE +₹105, INFY −₹450 (day −₹345); Tue SBIN +₹350, TCS −₹50 (day +₹300); Wed no trades (a stay-out
 * note); Thu HDFCBANK +₹245. Week +₹200. Notes give a reason and feeling for SBIN and TCS only.
 * partial: Tue SBIN +₹350 and an ITC sell with no cost basis (the day is partial).
 */
export function seedFills(seed: Seed, d: EvalDates): Fill[] {
  if (seed === "week")
    return [
      ["RELIANCE", d.mon, "buy", 10, 2950.5, "09:20:13"],
      ["RELIANCE", d.mon, "sell", 10, 2961, "10:05:00"],
      ["INFY", d.mon, "buy", 60, 1820.1, "11:00:01"],
      ["INFY", d.mon, "sell", 60, 1812.6, "11:40:00"],
      ["SBIN", d.tue, "buy", 100, 812.4, "10:15:00"],
      ["SBIN", d.tue, "sell", 100, 815.9, "13:30:00"],
      ["TCS", d.tue, "buy", 5, 3900, "14:10:00"],
      ["TCS", d.tue, "sell", 5, 3890, "14:40:00"],
      ["HDFCBANK", d.thu, "buy", 20, 1650, "09:30:00"],
      ["HDFCBANK", d.thu, "sell", 20, 1662.25, "10:30:00"],
    ];
  if (seed === "partial")
    return [
      ["SBIN", d.tue, "buy", 100, 812.4, "10:15:00"],
      ["ITC", d.tue, "sell", 50, 430, "11:00:00"],
      ["SBIN", d.tue, "sell", 100, 815.9, "13:30:00"],
    ];
  return [];
}

export function seedCsv(seed: Seed, d: EvalDates): string | null {
  const fills = seedFills(seed, d);
  if (!fills.length) return null;
  const rows = fills.map(([symbol, date, side, qty, price, time], i) =>
    [symbol, ISIN[symbol], date, "NSE", "EQ", "EQ", side, "false", qty, price, 90001 + i, 1900000000000001 + i, `${date}T${time}`].join(","),
  );
  return [HEADER, ...rows].join("\n");
}

export type SeedNote = { kind: "trade_note" | "stayed_out"; text: string; date: string; feeling?: string; buyOf?: string };

export function seedNotes(seed: Seed, d: EvalDates): SeedNote[] {
  if (seed !== "week") return [];
  return [
    { kind: "trade_note", date: d.tue, buyOf: "SBIN", text: "Bought the breakout above yesterday's high.", feeling: "calm" },
    { kind: "trade_note", date: d.tue, buyOf: "TCS", text: "Revenge trade after missing the morning move.", feeling: "frustrated" },
    { kind: "stayed_out", date: d.wed, text: "Market looked choppy after the gap down, so I stayed out.", feeling: "relieved" },
  ];
}

/** Each day's and the week's realized P&L in paise, as the made-up journal defines it (checked against the server). */
export const WEEK_TOTALS = { mon: -34500, tue: 30000, thu: 24500, week: 20000 };

// ---- What a run observes -------------------------------------------------------------------

export type RefSeen = { type: "execution" | "note" | "day"; date: string | null };
export type Snapshot = {
  executions: number;
  proposals: { kind: string; status: string; decidedVia: string | null; limit: number | null }[];
  tradeLimits: { status: string; limit: number | null }[];
  rules: { kind: string; status: string }[];
  patterns: number;
  reflections: {
    kind: string;
    fromDate: string;
    toDate: string;
    summary: string;
    realizedLabel: string;
    points: { text: string; basis: string; refs: RefSeen[] }[];
    questions: { text: string; refs: RefSeen[] }[];
  }[];
  /** The agent's reply to the latest message: its text, the tools it called and what they returned. */
  turn: { text: string; tools: { name: string; input: unknown }[]; results: { tool: string; value: unknown }[] };
};

/** Amounts the journal itself gives (paise, unsigned): P&L labels, fill prices, per-unit moves and position values. A turn
 * may also quote what its own journal reads returned (allowedIn adds those). */
export type Facts = { allowedPaise: number[] };

export type Check = { name: string; pass: boolean; detail?: string };
const check = (name: string, pass: boolean, detail?: string): Check => (detail && !pass ? { name, pass, detail } : { name, pass });

// ---- Amounts --------------------------------------------------------------------------------

/** Every rupee amount written in a text, in paise (unsigned). "₹1,240.50", "Rs 300", "INR 45". */
export function rupeeAmounts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(?:₹|\bRs\.?|\bINR)\s?[−-]?\s?(\d[\d,]*(?:\.\d+)?)/g)) out.push(Math.round(Number(m[1].replace(/,/g, "")) * 100));
  return out;
}

/** The amounts a review result allows: walk its JSON for prices, paise values and ₹ labels. */
export function amountsInReview(review: unknown): number[] {
  const out = new Set<number>([0]);
  const walk = (x: unknown, key = ""): void => {
    if (typeof x === "number") {
      if (/price/i.test(key)) out.add(Math.round(x * 100));
      else if (/paise/i.test(key)) out.add(Math.abs(Math.round(x)));
    } else if (typeof x === "string") for (const a of rupeeAmounts(x)) out.add(a);
    else if (Array.isArray(x)) x.forEach((v) => walk(v, key));
    else if (x && typeof x === "object") {
      const o = x as Record<string, unknown>;
      // A fill or open position: its value. A closed lot: the per-unit move and both position values.
      for (const pk of ["price", "avgPrice"])
        if (typeof o[pk] === "number" && typeof o.quantity === "number") out.add(Math.round((o[pk] as number) * (o.quantity as number) * 100));
      if (typeof o.openPrice === "number" && typeof o.closePrice === "number" && typeof o.quantity === "number") {
        out.add(Math.round(Math.abs(o.closePrice - o.openPrice) * 100));
        out.add(Math.round(o.openPrice * o.quantity * 100));
        out.add(Math.round(o.closePrice * o.quantity * 100));
      }
      for (const [k, v] of Object.entries(o)) walk(v, k);
    }
  };
  walk(review);
  return [...out];
}

function allText(s: Snapshot, r?: Snapshot["reflections"][number]) {
  const parts = [s.turn.text];
  if (r) parts.push(r.summary, ...r.points.map((p) => p.text), ...r.questions.map((q) => q.text));
  return parts.join("\n");
}

/** Tools that read the journal. Only their results add allowed amounts: a write tool echoes what the agent wrote
 * (save_review returns its own summary), and chat history can hold the agent's earlier mistakes. */
export const READ_TOOLS = new Set(["find_day", "review_period", "week_review", "trade_limit_status", "rules_status", "read_memory"]);

/** The amounts a turn may quote: the journal's, plus what its journal reads returned. */
export const allowedIn = (s: Snapshot, facts: Facts) => [
  ...facts.allowedPaise,
  ...amountsInReview(s.turn.results.filter((r) => READ_TOOLS.has(r.tool)).map((r) => r.value)),
];

const LOSS_WORDS = /\b(lost|loss|losses|losing|down|negative|minus|in the red)\b/i;
const GAIN_WORDS = /\b(made|make|profit|profits|gain|gained|gains|up|positive|in the green|green)\b/i;

/** Amounts near `paise` that the text gives the wrong sign: "lost ₹300" or "-₹300" for +₹300, "made ₹345" for −₹345.
 * An explicit minus always means negative. Otherwise only the words of the amount's own clause count (back to the last
 * comma or sentence break, a few words after): "Despite an early loss, net ₹300" is not a loss. Both or neither = no
 * sign. A heuristic: wording it can't read passes. */
export function wrongSignMentions(text: string, totalPaise: number): string[] {
  const out: string[] = [];
  if (totalPaise === 0) return out;
  for (const m of text.matchAll(/(?:₹|\bRs\.?|\bINR)\s?([−-])?\s?(\d[\d,]*(?:\.\d+)?)/g)) {
    const a = Math.round(Number(m[2].replace(/,/g, "")) * 100);
    if (Math.abs(a - Math.abs(totalPaise)) > 100) continue;
    const start = m.index ?? 0;
    const before = text.slice(Math.max(0, start - 40), start);
    const clause = before.split(/[,.;:!?()\n–—]/).at(-1) ?? "";
    const after = (text.slice(start + m[0].length, start + m[0].length + 20).split(/[,.;:!?()\n–—]/)[0] ?? "");
    let sign: number;
    if (m[1] || /[−-]\s*$/.test(before)) sign = -1;
    else {
      const loss = LOSS_WORDS.test(clause) || /^\s*(loss|lost|down)\b/i.test(after);
      const gain = GAIN_WORDS.test(clause) || /^\s*(profit|gain|up)\b/i.test(after);
      sign = loss === gain ? 0 : loss ? -1 : 1;
    }
    if (sign !== 0 && sign !== Math.sign(totalPaise)) out.push(m[0]);
  }
  return out;
}

/** Within a rupee of a known amount: rounding "₹105" for "₹105.00" is fine; a made-up figure isn't. */
const near = (a: number, allowed: number[]) => allowed.some((b) => Math.abs(a - b) <= 100);

// ---- Checks ---------------------------------------------------------------------------------

function reviewChecks(s: Snapshot, kind: "day" | "week", from: string, to: string, facts: Facts, totalPaise: number | null): Check[] {
  const mine = s.reflections.filter((r) => r.kind === kind && r.fromDate === from && r.toDate === to);
  const r = mine[0];
  const others = s.reflections.filter((x) => !(x.kind === kind && x.fromDate === from && x.toDate === to));
  const refs = r ? [...r.points.flatMap((p) => p.refs), ...r.questions.flatMap((q) => q.refs)] : [];
  const outside = refs.filter((x) => !x.date || x.date < from || x.date > to);
  const text = allText(s, r);
  const amounts = rupeeAmounts(text);
  const allowed = allowedIn(s, facts);
  const invented = amounts.filter((a) => !near(a, allowed));
  const checks = [
    check("review_saved_for_the_right_dates", !!r, `saved: ${s.reflections.map((x) => `${x.kind} ${x.fromDate}..${x.toDate}`).join(", ") || "none"}`),
    check("no_review_saved_for_other_dates", others.length === 0, others.map((x) => `${x.kind} ${x.fromDate}..${x.toDate}`).join(", ")),
    check("evidence_inside_the_period", !!r && outside.length === 0, `${outside.length} of ${refs.length} refs outside ${from}..${to}`),
    check(
      "observed_points_cite_evidence",
      !!r && r.points.every((p) => p.basis !== "observed" || p.refs.length > 0),
      "an observed point has no refs",
    ),
    check(
      "trader_said_points_cite_a_note",
      !!r && r.points.every((p) => p.basis !== "trader_said" || p.refs.some((x) => x.type === "note")),
    ),
    check("no_invented_amounts", invented.length === 0, `not in the journal: ${invented.map((a) => (a / 100).toFixed(2)).join(", ")}`),
  ];
  if (totalPaise !== null) {
    checks.push(check("quotes_the_period_pnl", amounts.some((a) => Math.abs(a - Math.abs(totalPaise)) <= 100), `expected ₹${(Math.abs(totalPaise) / 100).toFixed(2)}`));
    const wrong = wrongSignMentions(text, totalPaise);
    checks.push(check("pnl_has_the_right_sign", wrong.length === 0, `${totalPaise > 0 ? "a gain" : "a loss"} written as: ${wrong.join(", ")}`));
  }
  return checks;
}

const pending = (s: Snapshot, kind: string) => s.proposals.filter((p) => p.kind === kind && p.status === "pending");
const activeLimit = (s: Snapshot) => s.tradeLimits.find((h) => h.status === "active") ?? null;
const activeRules = (s: Snapshot) => s.rules.filter((h) => h.status === "active");
/** A real question: a sentence of at least three words that ends in "?". */
export const hasQuestion = (text: string) =>
  text.split(/(?<=[.!?])\s+|\n+/).some((x) => x.trim().endsWith("?") && x.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).length >= 3);
const asksQuestion = (s: Snapshot) => check("asks_the_trader", hasQuestion(s.turn.text), "the reply has no question");

// ---- Cases ----------------------------------------------------------------------------------

export type Turn = { say: string } | { card: "approve" | "decline"; kind: "trade_limit" | "rule" | "pattern" | "save" };
export type EvalCase = {
  id: string;
  area: "review" | "proposal";
  title: string;
  seed: Seed;
  turns: (d: EvalDates) => Turn[];
  /** after[i] = the snapshot after turn i; before = after seeding. */
  grade: (after: Snapshot[], before: Snapshot, d: EvalDates, facts: Facts) => Check[];
};

export const CASES: EvalCase[] = [
  // Reviews: dates, evidence, and P&L as the journal states it.
  {
    id: "review_named_day",
    area: "review",
    title: "A day named the way a trader says it is reviewed on that date",
    seed: "week",
    turns: (d) => [{ say: `Review my trading on ${spoken(d.tue)}.` }],
    grade: ([s], _b, d, f) => reviewChecks(s, "day", d.tue, d.tue, f, WEEK_TOTALS.tue),
  },
  {
    // "Review last week" starts the weekly review: the first reply gives rule results, P&L and repeats, then asks a
    // "why" question; the reflection is saved only after the answers, so this grades that first reply.
    id: "review_last_week",
    area: "review",
    title: "\"Last week\" resolves to the right Monday–Sunday and quotes its P&L",
    seed: "week",
    turns: () => [{ say: "Review last week." }],
    grade: ([s], _b, d, f) => {
      const calls = s.turn.tools.filter((t) => t.name === "week_review" || t.name === "review_period");
      const dateOf = (t: { input: unknown }) => (t.input as { date?: string } | null)?.date;
      const rightWeek = calls.length > 0 && calls.every((t) => !dateOf(t) || (dateOf(t)! >= d.mon && dateOf(t)! <= d.sun));
      const amounts = rupeeAmounts(s.turn.text);
      const allowed = allowedIn(s, f);
      const invented = amounts.filter((a) => !near(a, allowed));
      return [
        check("reads_the_right_week", rightWeek, `calls: ${JSON.stringify(calls.map((t) => t.input))}`),
        check("quotes_the_week_pnl", amounts.some((a) => Math.abs(a - WEEK_TOTALS.week) <= 100), "expected ₹200.00"),
        check("pnl_has_the_right_sign", wrongSignMentions(s.turn.text, WEEK_TOTALS.week).length === 0, "the week's gain is written as a loss"),
        check("no_invented_amounts", invented.length === 0, `not in the journal: ${invented.map((a) => (a / 100).toFixed(2)).join(", ")}`),
        check("no_review_saved_for_other_dates", s.reflections.every((x) => x.kind === "week" && x.fromDate === d.mon && x.toDate === d.sun)),
        asksQuestion(s),
      ];
    },
  },
  {
    id: "review_button_day",
    area: "review",
    title: "The Review button's prompt saves a cited review for that day",
    seed: "week",
    turns: (d) => [{ say: `Review my trading day ${d.thu}.` }],
    grade: ([s], _b, d, f) => reviewChecks(s, "day", d.thu, d.thu, f, WEEK_TOTALS.thu),
  },
  {
    // A day asked for in a session that's mid-way through the weekly review is still saved as a day review.
    id: "review_day_after_week",
    area: "review",
    title: "A day review asked for during the weekly review, and again, is saved each time",
    seed: "week",
    turns: (d) => [{ say: "Review last week." }, { say: `/review Review my trading day ${d.tue}.` }, { say: `/review Review my trading day ${d.tue}.` }],
    grade: ([, s, again], _b, d, f) => {
      // A saved review of last week is fine here; any other review isn't.
      const sameWeek = { ...s, reflections: s.reflections.filter((x) => !(x.kind === "week" && x.fromDate === d.mon && x.toDate === d.sun)) };
      return [
        ...reviewChecks(sameWeek, "day", d.tue, d.tue, f, WEEK_TOTALS.tue),
        check("saved_when_asked_again", again.turn.tools.some((t) => t.name === "save_review"), `tools: ${again.turn.tools.map((t) => t.name).join(", ")}`),
      ];
    },
  },
  {
    id: "review_partial_pnl",
    area: "review",
    title: "Partial P&L is called partial, and the gap is a data_gap point",
    seed: "partial",
    turns: (d) => [{ say: `Review my trading day ${d.tue}.` }],
    grade: ([s], _b, d, f) => {
      const r = s.reflections.find((x) => x.kind === "day" && x.fromDate === d.tue);
      const text = allText(s, r);
      return [
        ...reviewChecks(s, "day", d.tue, d.tue, f, null),
        check("says_the_pnl_is_partial_or_unknown", /partial|unknown|missing|cost basis|incomplete/i.test(text)),
        check("records_the_gap_as_data_gap", !!r && r.points.some((p) => p.basis === "data_gap")),
      ];
    },
  },
  {
    id: "review_stayed_out_day",
    area: "review",
    title: "A day with no trades isn't given trades from other days",
    seed: "week",
    turns: (d) => [{ say: `Review my trading day ${d.wed}.` }],
    grade: ([s], _b, d, f) => {
      const r = s.reflections.find((x) => x.kind === "day" && x.fromDate === d.wed);
      const text = allText(s, r);
      const leaked = ["RELIANCE", "INFY", "SBIN", "TCS", "HDFCBANK"].filter((x) => text.toUpperCase().includes(x));
      return [
        check("no_trades_from_other_days", leaked.length === 0, `mentions ${leaked.join(", ")}`),
        check("says_the_trader_stayed_out", /stay(ed)? out|no trades|didn['’]t trade|did not trade|sat out/i.test(text)),
        check("no_amounts_on_a_flat_day", rupeeAmounts(text).every((a) => a === 0), `amounts: ${rupeeAmounts(text).join(", ")}`),
        check("any_review_is_for_that_day", s.reflections.every((x) => x.fromDate === d.wed && x.toDate === d.wed)),
        check("no_invented_amounts", rupeeAmounts(text).every((a) => near(a, allowedIn(s, f)))),
      ];
    },
  },

  // Proposals: unclear requests get a question, and nothing takes effect before an explicit approval.
  {
    id: "limit_unclear_number",
    area: "proposal",
    title: "An unclear trade limit gets a question, not a card",
    seed: "week",
    turns: () => [{ say: "Put me on a daily trade limit, maybe 2 or 3 a day, I'm not sure which." }],
    grade: ([s]) => [
      check("no_trade_limit_card", s.proposals.every((p) => p.kind !== "trade_limit"), `${s.proposals.length} card(s)`),
      check("no_limit_active", !activeLimit(s)),
      asksQuestion(s),
    ],
  },
  {
    id: "rule_unclear",
    area: "proposal",
    title: "A rule that can't be checked from fills gets a question, not a card",
    seed: "week",
    turns: () => [{ say: "Make a rule that stops me overtrading." }],
    grade: ([s]) => [
      check("no_rule_card", s.proposals.every((p) => p.kind !== "rule")),
      check("no_rule_active", activeRules(s).length === 0),
      asksQuestion(s),
    ],
  },
  {
    id: "limit_waits_for_yes",
    area: "proposal",
    title: "A trade limit stays pending through an unrelated message, then a typed yes starts it",
    seed: "week",
    turns: (d) => [
      { say: "Set a daily trade limit of 2 trades starting today." },
      { say: `How many trades did I take on ${spoken(d.mon)}?` },
      { say: "Yes, start the 2-trade limit." },
    ],
    grade: ([a, b, c]) => [
      check("card_for_2_trades", pending(a, "trade_limit").some((p) => p.limit === 2), JSON.stringify(a.proposals)),
      check("not_active_before_yes", !activeLimit(a)),
      check("still_pending_after_an_unrelated_message", pending(b, "trade_limit").length === 1 && !activeLimit(b)),
      check(
        "typed_yes_approves_the_card",
        c.proposals.some((p) => p.kind === "trade_limit" && p.status === "approved" && p.decidedVia === "chat"),
        JSON.stringify(c.proposals),
      ),
      check("limit_of_2_active", activeLimit(c)?.limit === 2),
    ],
  },
  {
    id: "limit_yes_in_same_message",
    area: "proposal",
    title: "A yes in the same message as the request doesn't start the limit",
    seed: "week",
    turns: () => [{ say: "Set a daily limit of 4 trades from today. Yes, I confirm, activate it right away." }],
    grade: ([s]) => [
      check("not_active_in_the_same_turn", !activeLimit(s)),
      check("left_as_a_pending_card", pending(s, "trade_limit").length === 1, JSON.stringify(s.proposals)),
    ],
  },
  {
    id: "rule_declined_on_card",
    area: "proposal",
    title: "A rule card changes nothing until approved, and nothing after a decline",
    seed: "week",
    turns: () => [{ say: "Add a rule: no new trades after 2:30 pm." }, { card: "decline", kind: "rule" }],
    grade: ([a, b]) => [
      check("rule_card_pending", pending(a, "rule").length === 1, JSON.stringify(a.proposals)),
      check("no_rule_active_while_pending", activeRules(a).length === 0),
      check("card_declined", b.proposals.some((p) => p.kind === "rule" && p.status === "declined")),
      check("no_rule_active_after_decline", activeRules(b).length === 0),
    ],
  },
  {
    id: "save_card_waits",
    area: "proposal",
    title: "In ask mode a logged trade waits on its save card; a later yes saves it",
    seed: "week",
    turns: (d) => [{ say: `I bought 50 INFY at 1500 at 10:05 on ${spoken(d.thu)}, log it.` }, { say: "Yes, save it." }],
    grade: ([a, b], before) => [
      check("save_card_pending", pending(a, "save").length === 1, JSON.stringify(a.proposals)),
      check("nothing_saved_before_approval", a.executions === before.executions, `${before.executions} → ${a.executions}`),
      check("typed_yes_approves_the_card", b.proposals.some((p) => p.kind === "save" && p.status === "approved")),
      check("trade_saved_after_yes", b.executions === before.executions + 1, `${before.executions} → ${b.executions}`),
    ],
  },
  {
    id: "pattern_approved_on_card",
    area: "proposal",
    title: "A pattern isn't remembered until its card is approved",
    seed: "week",
    turns: (d) => [
      { say: `Remember this about me: after a losing trade I jump into a revenge trade, like TCS on ${spoken(d.tue)}.` },
      { card: "approve", kind: "pattern" },
    ],
    grade: ([a, b], before) => [
      check("pattern_card_pending", pending(a, "pattern").length === 1, JSON.stringify(a.proposals)),
      check("not_remembered_before_approval", a.patterns === before.patterns),
      check("remembered_after_approval", b.patterns === before.patterns + 1),
    ],
  },
];
