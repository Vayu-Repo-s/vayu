// Quiet tool rows (backend.md §7.14): one plain line per agent tool call, in trading terms, with the evidence
// behind it. Pure and dependency-free so the web app imports it directly (`@/convex/lib/toolRows`) and every
// client words a row the same way. No tool names or ids ever reach the text.

import { shortDate } from "./ist";

export type ToolPartState = "input-streaming" | "input-available" | "output-available" | "output-error";

export type ToolRow = {
  /** The one-line label, e.g. "Saved note to 11:02 BANKNIFTY". */
  label: string;
  /** `running` while the tool works, `done`, or `failed` (keep failures visible, with `error`). */
  status: "running" | "done" | "failed";
  /** `write` changed the journal; `read` only looked something up (the UI may dim or group these). */
  kind: "write" | "read";
  /** Don't draw a row: something else shows it (a proposal card for set_trade_limit, the dashboard panel). */
  hidden: boolean;
  /** A trader-readable failure reason when `status` is `failed`. */
  error: string | null;
  /**
   * What expanding the row opens: fetch it with `api.harness.evidence` (executions, notes) and `api.journal.getDay`
   * (dates). `chartId`: the chart a show_chart/pin_chart/unpin_chart row is about (`api.charts.get`).
   */
  evidence: {
    executionIds: string[];
    noteIds: string[];
    dates: string[];
    proposalId: string | null;
    chartId?: string | null;
    /** The workbook a create_workbook row is about (`api.workbooks.get`). */
    workbookId?: string | null;
    /**
     * A write saved straight away ("Save automatically") that can be undone for 10 minutes: read its state with
     * `api.undo.status`, undo with `api.undo.undo` (backend.md §7.22). Absent when there's nothing to undo.
     */
    undoId?: string | null;
  };
};

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown) => (typeof x === "string" ? x : undefined);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const isDate = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);
/** "26 Nov" for a valid YYYY-MM-DD; `fallback` ("today") when absent. */
function day(date: unknown, fallback = "today"): string {
  return isDate(date) ? shortDate(date) : fallback;
}
/** The Monday of the IST week containing a YYYY-MM-DD date (weeks run Monday–Sunday, as in reviews). */
function mondayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}
/** "the week of 23 Nov" (its Monday), or "the week" while the date is still streaming in. */
function week(date: unknown): string {
  return isDate(date) ? `the week of ${shortDate(mondayOf(date))}` : "the week";
}
/** A review's running label: neutral until the date arrives (review tools always take a date). */
function period(input: Obj): string {
  return input.kind === "week" ? week(input.date) : day(input.date, "the day");
}
const uniqueSorted = (xs: string[]) => [...new Set(xs.filter(isDate))].sort();

type Exec = { id?: string; symbol?: string; timeIst?: string | null; tradingDate?: string; side?: string; quantity?: number };
function execs(x: unknown): Exec[] {
  return arr(x).filter(isObj) as Exec[];
}
/** "11:02 BANKNIFTY", "BANKNIFTY on 26 Nov" (no time), or "2 trades". */
function tradeLabel(list: Exec[]): string {
  if (list.length === 1) {
    const e = list[0];
    return e.timeIst ? `${e.timeIst.slice(0, 5)} ${e.symbol}` : `${e.symbol} on ${day(e.tradingDate)}`;
  }
  const symbols = [...new Set(list.map((e) => e.symbol).filter(Boolean))];
  return symbols.length === 1 ? `${plural(list.length, "fill")} of ${symbols[0]}` : plural(list.length, "trade");
}

const chartIdOf = (o: unknown) => (isObj(o) ? (str(o.chartId) ?? null) : null);

function emptyEvidence(): ToolRow["evidence"] {
  return { executionIds: [], noteIds: [], dates: [], proposalId: null, chartId: null };
}

/** The tool's own failure: `{ error }` returned as data (see `safely` in journalAgent.ts). */
function failureOf(output: unknown): string | null {
  if (isObj(output) && typeof output.error === "string") return output.error;
  return null;
}

type Spec = {
  kind: "write" | "read";
  running: (input: Obj) => string;
  done: (input: Obj, output: Obj | string) => Partial<ToolRow> & { label: string };
};

const SPECS: Record<string, Spec> = {
  log_trade: {
    kind: "write",
    running: () => "Saving trades…",
    done: (_i, o) => {
      if (!isObj(o)) return { label: "Saved trades" };
      if (o.status === "needs_info") return { label: "Needs a few details before saving", kind: "read" };
      if (o.status === "ambiguous") return { label: "Asked which imported order you meant", kind: "read" };
      const created = execs(o.created);
      const matched = execs(o.matchedExisting);
      const note = isObj(o.note) ? o.note : null;
      const all = [...created, ...matched];
      const evidence = {
        ...emptyEvidence(),
        executionIds: all.map((e) => e.id!).filter(Boolean),
        noteIds: note ? [String(note.id)] : [],
        dates: [...new Set(all.map((e) => e.tradingDate!).filter(Boolean))],
      };
      if (created.length === 0 && note) return { label: `Saved note to ${tradeLabel(matched)}`, evidence };
      const label = created.length ? `Logged ${tradeLabel(created)}` : `Matched ${tradeLabel(matched)}`;
      return { label: note ? `${label} with a note` : label, evidence };
    },
  },
  record_stayed_out: {
    kind: "write",
    running: () => "Saving that you stayed out…",
    done: (_i, o) => {
      const note = isObj(o) && isObj(o.note) ? o.note : {};
      return {
        label: `Noted you stayed out on ${day(note.tradingDate)}`,
        evidence: { ...emptyEvidence(), noteIds: note.id ? [String(note.id)] : [], dates: note.tradingDate ? [String(note.tradingDate)] : [] },
      };
    },
  },
  add_note: {
    kind: "write",
    running: () => "Saving note…",
    done: (_i, o) => {
      const note = isObj(o) && isObj(o.note) ? o.note : {};
      const ids = arr(note.executionIds).map(String);
      const evidence = { ...emptyEvidence(), noteIds: note.id ? [String(note.id)] : [], executionIds: ids, dates: note.tradingDate ? [String(note.tradingDate)] : [] };
      if (note.kind === "trade_note") return { label: ids.length === 1 ? "Saved note to the trade" : `Saved note to ${plural(ids.length, "trade")}`, evidence };
      return { label: `Saved note for ${day(note.tradingDate)}`, evidence };
    },
  },
  save_why_answer: {
    kind: "write",
    running: () => "Saving your answer…",
    done: (_i, o) => {
      const note = isObj(o) && isObj(o.note) ? o.note : {};
      const ids = arr(note.executionIds).map(String);
      const evidence = { ...emptyEvidence(), noteIds: note.id ? [String(note.id)] : [], executionIds: ids, dates: isDate(note.tradingDate) ? [note.tradingDate] : [] };
      if (ids.length) return { label: ids.length === 1 ? "Saved your answer to the trade" : `Saved your answer to ${plural(ids.length, "trade")}`, evidence };
      return { label: `Saved your answer for ${day(note.tradingDate)}`, evidence };
    },
  },
  set_week_focus: {
    kind: "write",
    running: () => "Saving next week's focus…",
    done: (_i, o) => {
      const focus = isObj(o) ? str(o.focus) : undefined;
      return { label: focus ? `Set next week's focus: ${focus}` : "Set next week's focus" };
    },
  },
  week_review: {
    kind: "read",
    running: (i) => `Reading ${week(i.date)}…`,
    done: (i, o) => {
      const from = isObj(o) && isDate(o.fromDate) ? o.fromDate : str(i.date);
      const n = isObj(o) && typeof o.trades === "number" ? o.trades : 0;
      const repeats = isObj(o) && isObj(o.comparedWithEarlierWeeks) ? arr(o.comparedWithEarlierWeeks.repeats).length : 0;
      const label = `Read ${week(from)} · ${plural(n, "closed trade")}${repeats ? ` · ${plural(repeats, "repeat")}` : ""}`;
      return { label, evidence: { ...emptyEvidence(), dates: isDate(from) ? [from] : [] } };
    },
  },
  update_note: {
    kind: "write",
    running: () => "Updating note…",
    done: (_i, o) => {
      const note = isObj(o) && isObj(o.note) ? o.note : isObj(o) ? o : {};
      return { label: "Updated a note", evidence: { ...emptyEvidence(), noteIds: note.id ? [String(note.id)] : [] } };
    },
  },
  correct_execution: {
    kind: "write",
    running: () => "Correcting a trade…",
    done: (i, o) => {
      const e = isObj(o) ? (o as Exec) : {};
      const fields = isObj(i.changes) ? Object.keys(i.changes) : [];
      const what = fields.length ? fields.map((f) => (f === "date" ? "date" : f)).join(", ") : "details";
      return {
        label: `Corrected ${what} on ${e.symbol ? tradeLabel([e]) : "a trade"}`,
        evidence: { ...emptyEvidence(), executionIds: e.id ? [e.id] : [], dates: e.tradingDate ? [e.tradingDate] : [] },
      };
    },
  },
  delete_execution: {
    kind: "write",
    running: () => "Removing a trade…",
    done: (_i, o) => ({ label: "Removed a trade logged by mistake", evidence: { ...emptyEvidence(), executionIds: isObj(o) && o.deleted ? [String(o.deleted)] : [] } }),
  },
  resolve_question: {
    kind: "write",
    running: () => "Matching your entry…",
    done: (_i, o) => {
      const entry = isObj(o) && isObj(o.entry) ? (o.entry as Exec) : {};
      const kept = isObj(o) && o.resolution === "keep_separate";
      return {
        label: kept ? "Kept your entry separate from the broker fills" : "Matched your entry to the broker fill",
        evidence: { ...emptyEvidence(), executionIds: entry.id ? [entry.id] : [], dates: entry.tradingDate ? [entry.tradingDate] : [] },
      };
    },
  },
  save_review: {
    kind: "write",
    running: () => "Saving the review…",
    done: (i, o) => {
      // The saved reflection's own period and cited refs (reflectionView), so the row matches what was saved.
      const from = isObj(o) && isDate(o.fromDate) ? o.fromDate : str(i.date);
      const refs = isObj(o) ? [...arr(o.points), ...arr(o.questions)].filter(isObj).flatMap((p) => arr(p.refs).filter(isObj)) : [];
      const live = refs.filter((r) => !r.stale);
      const ids = (type: string) => [...new Set(live.filter((r) => r.type === type).map((r) => String(r.id)))];
      const dates = uniqueSorted(live.map((r) => str(r.date) ?? ""));
      return {
        label: i.kind === "week" ? `Saved the review of ${week(from)}` : `Saved the review of ${day(from)}`,
        evidence: { ...emptyEvidence(), executionIds: ids("execution"), noteIds: ids("note"), dates: dates.length ? dates : isDate(from) ? [from] : [] },
      };
    },
  },
  set_trade_limit: {
    kind: "write",
    running: () => "Preparing the trade limit…",
    done: (_i, o) => {
      const proposalId = isObj(o) && typeof o.proposalId === "string" ? o.proposalId : null;
      if (isObj(o) && o.status === "already_active") return { label: "That limit is already active", kind: "read" };
      const habit = isObj(o) && isObj(o.habit) ? o.habit : {};
      return { label: `Proposed a limit of ${String(habit.limit)} trades a day`, hidden: proposalId !== null, evidence: { ...emptyEvidence(), proposalId } };
    },
  },
  confirm_trade_limit: {
    kind: "write",
    running: () => "Starting the trade limit…",
    done: (_i, o) => {
      if (isObj(o) && o.status === "needs_confirmation") return { label: "Waiting for your yes", kind: "read" };
      const habit = isObj(o) && isObj(o.habit) ? o.habit : {};
      return { label: `Started tracking ${String(habit.limit)} trades a day from ${day(habit.startDate)}` };
    },
  },
  stop_trade_limit: {
    kind: "write",
    running: () => "Stopping the trade limit…",
    done: (_i, o) => {
      const status = isObj(o) ? o.status : undefined;
      if (status === "not_tracking") return { label: "No trade limit was running", kind: "read" };
      if (status === "proposal_cancelled") return { label: "Cancelled the proposed limit" };
      return { label: "Stopped the daily trade limit" };
    },
  },
  cancel_trade_limit_proposal: {
    kind: "write",
    running: () => "Cancelling the proposal…",
    done: (_i, o) => (isObj(o) && o.cancelled ? { label: "Cancelled the proposed limit" } : { label: "Nothing to cancel", kind: "read" }),
  },
  propose_rule: {
    kind: "write",
    running: () => "Preparing the rule…",
    done: (_i, o) => {
      const status = isObj(o) ? o.status : undefined;
      const rule = isObj(o) && isObj(o.rule) ? o.rule : {};
      if (status === "needs_info") return { label: "The rule needs one more detail", kind: "read" };
      if (status === "already_active") return { label: `"${String(rule.title)}" is already tracked`, kind: "read" };
      if (status === "rule_limit") return { label: "Already tracking 5 rules", kind: "read" };
      const proposalId = isObj(o) && typeof o.proposalId === "string" ? o.proposalId : null;
      return { label: `Proposed the rule "${String(rule.title)}"`, hidden: proposalId !== null, evidence: { ...emptyEvidence(), proposalId } };
    },
  },
  confirm_rule: {
    kind: "write",
    running: () => "Starting the rule…",
    done: (_i, o) => {
      if (isObj(o) && o.status === "needs_confirmation") return { label: "Waiting for your yes", kind: "read" };
      const rule = isObj(o) && isObj(o.rule) ? o.rule : {};
      return { label: `Started tracking "${String(rule.title)}" from ${day(rule.startDate)}` };
    },
  },
  decline_rule: {
    kind: "write",
    running: () => "Dropping the proposed rule…",
    done: (_i, o) => (isObj(o) && o.status === "cancelled" ? { label: "Dropped the proposed rule" } : { label: "Nothing to drop", kind: "read" }),
  },
  stop_rule: {
    kind: "write",
    running: () => "Stopping the rule…",
    done: (_i, o) => {
      const status = isObj(o) ? o.status : undefined;
      const rule = isObj(o) && isObj(o.rule) ? o.rule : {};
      if (status === "not_tracking") return { label: "That rule wasn't running", kind: "read" };
      if (status === "proposal_cancelled") return { label: "Dropped the proposed rule" };
      return { label: `Stopped the rule "${String(rule.title)}"` };
    },
  },
  rules_status: {
    kind: "read",
    running: () => "Checking your rules…",
    done: (_i, o) => {
      const n = isObj(o) ? arr(o.active).length : 0;
      return { label: n ? `Checked your rules · ${plural(n, "active rule")}` : "Checked your rules · none active" };
    },
  },
  edit_dashboard: {
    kind: "write",
    running: () => "Updating your dashboard…",
    done: () => ({ label: "Updated your dashboard" }),
  },
  reset_dashboard: {
    kind: "write",
    running: () => "Resetting your dashboard…",
    done: () => ({ label: "Reset your dashboard to the default" }),
  },
  find_day: {
    kind: "read",
    running: (i) => `Looking up ${day(i.date)}…`,
    done: (i, o) => {
      const list = isObj(o) ? execs(o.executions) : [];
      const notes = isObj(o) ? arr(o.notes).filter(isObj) : [];
      const sym = str(i.symbol) ? ` ${String(i.symbol).toUpperCase()}` : "";
      return {
        label: `Looked up${sym} ${day(i.date)} · ${plural(list.length, "fill")}`,
        evidence: {
          ...emptyEvidence(),
          executionIds: list.map((e) => e.id!).filter(Boolean),
          noteIds: notes.map((n) => String(n.id)),
          dates: str(i.date) ? [String(i.date)] : [],
        },
      };
    },
  },
  search_past_sessions: {
    kind: "read",
    running: (i) => `Searching past sessions for "${String(i.text ?? "")}"…`,
    done: (i, o) => ({ label: `Searched past sessions for "${String(i.text ?? "")}" · ${plural(isObj(o) ? arr(o.results).length : 0, "match", "matches")}` }),
  },
  list_open_questions: {
    kind: "read",
    running: () => "Checking open questions…",
    done: (_i, o) => ({ label: arr(o).length ? `Checked open questions · ${arr(o).length} open` : "Checked open questions · none open" }),
  },
  review_period: {
    kind: "read",
    running: (i) => `Reading ${period(i)}…`,
    done: (i, o) => {
      const list = isObj(o) ? execs(o.executions) : [];
      const notes = isObj(o) ? arr(o.notes).filter(isObj) : [];
      const from = isObj(o) ? str(o.fromDate) : undefined;
      const label = i.kind === "week" ? `Read ${week(from ?? i.date)}` : `Read ${day(i.date)}`;
      // Every day in the period with something to open: fills, stayed-out decisions or notes.
      const days = isObj(o) ? arr(o.days).filter(isObj).map((d) => str(d.date) ?? "") : [];
      const dates = uniqueSorted([...days, ...list.map((e) => (e as { date?: string }).date ?? ""), ...notes.map((n) => str(n.date) ?? "")]);
      return {
        label: `${label} · ${plural(list.length, "fill")}`,
        evidence: {
          ...emptyEvidence(),
          executionIds: list.map((e) => e.id!).filter(Boolean),
          noteIds: notes.map((n) => String(n.id)).filter((x) => x !== "undefined"),
          dates: dates.length ? dates : from ? [from] : isDate(i.date) ? [i.date] : [],
        },
      };
    },
  },
  trade_limit_status: {
    kind: "read",
    running: () => "Checking your trade limit…",
    done: (_i, o) => {
      const active = isObj(o) && isObj(o.active) ? o.active : null;
      return { label: active ? `Checked rule "max ${String(active.limit)} trades a day"` : "Checked your trade limit · none active" };
    },
  },
  show_chart: {
    kind: "read",
    running: () => "Making a chart…",
    // The chart card in the chat shows it (api.charts.get with evidence.chartId).
    done: (_i, o) => ({ label: "Made a chart", hidden: true, evidence: { ...emptyEvidence(), chartId: chartIdOf(o) } }),
  },
  pin_chart: {
    kind: "write",
    running: () => "Pinning the chart…",
    done: (i, o) =>
      isObj(o) && o.status === "pin_limit"
        ? { label: "Dashboard already has 4 pinned charts", kind: "read", evidence: { ...emptyEvidence(), chartId: str(i.chartId) ?? null } }
        : { label: "Pinned the chart to your dashboard", evidence: { ...emptyEvidence(), chartId: chartIdOf(o) ?? str(i.chartId) ?? null } },
  },
  unpin_chart: {
    kind: "write",
    running: () => "Unpinning the chart…",
    done: (i, o) => ({ label: "Took the chart off your dashboard", evidence: { ...emptyEvidence(), chartId: chartIdOf(o) ?? str(i.chartId) ?? null } }),
  },
  clear_pinned_charts: {
    kind: "write",
    running: () => "Clearing pinned charts…",
    done: (_i, o) => {
      const n = isObj(o) && typeof o.unpinned === "number" ? o.unpinned : 0;
      return { label: n === 0 ? "No charts were pinned" : `Took ${n} chart${n === 1 ? "" : "s"} off your dashboard`, kind: n === 0 ? "read" : "write" };
    },
  },
  list_pinned_charts: {
    kind: "read",
    running: () => "Checking pinned charts…",
    done: () => ({ label: "Checked pinned charts", hidden: true }),
  },
  list_tags: {
    kind: "read",
    running: () => "Checking your tags…",
    done: () => ({ label: "Checked your tags", hidden: true }),
  },
  tag_trades: {
    kind: "write",
    running: () => "Tagging trades…",
    done: (i) => {
      const ids = arr(i.executionIds).filter((x): x is string => typeof x === "string");
      const what = plural(ids.length, "fill");
      return { label: `Tagged ${what}`, evidence: { ...emptyEvidence(), executionIds: ids } };
    },
  },
  create_workbook: {
    kind: "read",
    running: () => "Making a workbook…",
    // The workbook card in the chat shows it (api.workbooks.get with evidence.workbookId).
    done: (_i, o) =>
      isObj(o) && o.status === "needs_choice"
        ? { label: "Need to know which strategy you mean" }
        : {
            label: isObj(o) && typeof o.version === "number" && o.version > 1 ? "Updated the workbook" : "Made a workbook",
            hidden: true,
            evidence: { ...emptyEvidence(), workbookId: isObj(o) ? (str(o.workbookId) ?? null) : null },
          },
  },
  get_dashboard: {
    kind: "read",
    running: () => "Reading your dashboard…",
    done: () => ({ label: "Read your dashboard", hidden: true }),
  },
  // Ask before saving (backend.md §7.18).
  confirm_save: {
    kind: "write",
    running: () => "Saving to your journal…",
    done: (_i, o) => {
      if (isObj(o) && o.status === "needs_confirmation") return { label: "Waiting for your yes", kind: "read" };
      if (isObj(o) && o.status === "saved") return { label: String(o.outcome ?? "Saved to your journal") };
      return { label: "Already decided on the card", kind: "read" };
    },
  },
  decline_save: {
    kind: "write",
    running: () => "Closing the card…",
    done: () => ({ label: "Didn't save anything" }),
  },
  // Memory (backend.md §7.17).
  read_memory: {
    kind: "read",
    running: () => "Checking memory…",
    done: (_i, o) => {
      const n = isObj(o) ? arr(o.patterns).length : 0;
      return { label: n === 0 ? "Checked memory · no patterns saved" : `Checked memory · ${plural(n, "pattern")}` };
    },
  },
  propose_pattern: {
    kind: "write",
    running: () => "Preparing a pattern to remember…",
    done: (i, o) => {
      const proposalId = isObj(o) ? (str(o.proposalId) ?? null) : null;
      if (isObj(o) && o.status === "already_saved") return { label: "That pattern is already in memory", kind: "read" };
      if (isObj(o) && o.status === "memory_full") return { label: "Memory is full", kind: "read" };
      return {
        label: `Proposed remembering "${String(isObj(o) ? (str(o.text) ?? i.text ?? "") : (i.text ?? ""))}"`,
        hidden: proposalId !== null,
        evidence: { ...emptyEvidence(), proposalId, executionIds: arr(i.executionIds).filter((x): x is string => typeof x === "string") },
      };
    },
  },
  confirm_pattern: {
    kind: "write",
    running: () => "Saving to memory…",
    done: (_i, o) => {
      if (isObj(o) && o.status === "needs_confirmation") return { label: "Waiting for your yes", kind: "read" };
      if (isObj(o) && o.status === "saved") return { label: `Remembered "${String(o.text)}"` };
      if (isObj(o) && o.status === "memory_full") return { label: "Memory is full", kind: "read" };
      return { label: "Already in memory", kind: "read" };
    },
  },
  decline_pattern: {
    kind: "write",
    running: () => "Closing the proposal…",
    done: () => ({ label: "Didn't save the pattern" }),
  },
  update_pattern: {
    kind: "write",
    running: () => "Updating memory…",
    done: (_i, o) => ({ label: `Reworded a pattern to "${String(isObj(o) ? (o.text ?? "") : "")}"` }),
  },
  delete_pattern: {
    kind: "write",
    running: () => "Updating memory…",
    done: (_i, o) => ({ label: `Forgot "${String(isObj(o) ? (o.text ?? "") : "")}"` }),
  },
};

/**
 * The row for one tool part of an assistant message (`part.type` "tool-<name>", with `state`, `input`, `output`
 * and `errorText` as in the AI SDK UI message). Unknown tools get a generic row.
 */
export function toolRow(part: { type: string; toolName?: string; state?: string; input?: unknown; output?: unknown; errorText?: string }): ToolRow {
  const name = part.toolName ?? part.type.replace(/^tool-/, "");
  const spec = SPECS[name];
  const input = isObj(part.input) ? part.input : {};
  const base: ToolRow = { label: "", status: "running", kind: spec?.kind ?? "read", hidden: false, error: null, evidence: emptyEvidence() };
  if (part.state === "output-error") {
    return { ...base, status: "failed", label: spec ? spec.running(input).replace(/…$/, "") + " didn't work" : "A step didn't work", error: part.errorText ?? "Something went wrong." };
  }
  if (part.state !== "output-available") return { ...base, label: spec ? spec.running(input) : "Working…" };
  const failure = failureOf(part.output);
  if (failure !== null) {
    return { ...base, status: "failed", label: spec ? spec.running(input).replace(/…$/, "") + " didn't work" : "A step didn't work", error: failure };
  }
  if (!spec) return { ...base, status: "done", label: "Done" };
  // Ask before saving (backend.md §7.18): the write waits on the reply's save card, which shows it; no row.
  if (isObj(part.output) && part.output.status === "pending_approval") {
    const proposalId = str(part.output.proposalId) ?? null;
    return { ...base, status: "done", label: "Added to the approval card", hidden: proposalId !== null, evidence: { ...emptyEvidence(), proposalId } };
  }
  const output = isObj(part.output) || typeof part.output === "string" ? (part.output as Obj | string) : {};
  const row: ToolRow = { ...base, status: "done", ...spec.done(input, output) };
  const undoId = isObj(output) && isObj(output.undo) ? str(output.undo.undoId) : undefined;
  return undoId ? { ...row, evidence: { ...row.evidence, undoId } } : row;
}

/** Tools that have a row spec (tests check every agent tool is covered). */
export const TOOL_ROW_NAMES = Object.keys(SPECS);
