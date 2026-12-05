// Inline charts (feature 4, backend.md §7.15). The chat agent asks OpenUI Cloud for a small one-card dashboard
// (show_chart); the trader can pin it to the main dashboard. Pinning is deterministic, with no model call: the
// chart's OpenUI Lang statements are renamed under a per-chart prefix, gathered into one "Pinned" section and
// merged into the main dashboard's program with lang-core's mergeStatements (which also drops whatever an unpin
// left unreachable). Pinned charts read the dashboard's $period, so they follow its period picker.
//
// Pure and dependency-light (no Convex imports) so it's unit-tested directly.

import { mergeStatements } from "@openuidev/lang-core";

/** Most charts one main dashboard holds (decided with the user 2026-12-01); a 5th asks to unpin one first. */
export const MAX_PINNED = 4;
/** Chart builds running at once per journal; more get `busy`. */
export const MAX_BUILDING = 3;
/** A build older than this died (OpenUI Cloud's rounds take 20–45 s). */
export const STALE_CHART_MS = 5 * 60_000;
/** The section the pins live in, and its title on the dashboard. */
export const PINNED_SECTION = "vayuPinned";
export const PINNED_TITLE = "Pinned";

export const CHART_PROMPT = `A single chart for Vayu's chat: the trader asked a question and this one card answers it inline, next to the conversation. It may later be pinned to their main dashboard, so it MUST use exactly this layout and these statement names:
root = Dashboard([chartSection])
$period = "<the period given below>"
<one Query per data tool you need, each passing period: $period>
chart = <one visual: TimeSeries, Bars, Donut, Table, Stat or another from the library>
chartCard = Card("<title>", [chart], "full", "<subtitle: units or basis only, never the period or dates, e.g. 'Daily, before charges'>")
chartRow = Row([chartCard], 400)
chartSection = Section("", [chartRow])

Rules:
- Exactly one Card with one visual (a Stat above the visual is allowed). No FilterBar, no PeriodPicker, no Kpis strip, no second card.
- Every Query takes period: $period and no fromDate or toDate, so the chart can follow a dashboard's period picker later.
- The title and subtitle never name the period or dates ("last month", "2026-11"): a pinned chart follows the dashboard's period picker, so a period written in would go stale.
- Show only what was asked. Keep the title short and plain.`;

/** The build prompt: the fixed layout, the period and the trader's request. */
export function chartPrompt(args: { prompt: string; period: string }) {
  return `${CHART_PROMPT}\n\nPeriod: ${JSON.stringify(args.period)}\nChart: ${args.prompt}`;
}

// ---- OpenUI Lang, as plain text ----------------------------------------------------------------------------

/** A content envelope OpenUI Cloud may wrap the program in (`]]>openui:content?…` … `]]>openui:end`). */
const ENVELOPE = /^\]\]>openui:/;

export type Statement = { name: string; expr: string };

/**
 * The program's statements, in order. Statements are `name = expression` at the top level; an expression may
 * run over several lines while a bracket or string is open. Envelope lines, blank lines and `//` comments are skipped.
 */
export function statements(source: string): Statement[] {
  const out: Statement[] = [];
  let buf = "";
  let depth = 0;
  let quote: string | null = null;
  const flush = () => {
    const text = buf.trim();
    buf = "";
    if (!text || ENVELOPE.test(text) || text.startsWith("//")) return;
    const m = /^(\$?[A-Za-z_][\w]*)\s*=\s*([\s\S]+)$/.exec(text);
    if (m) out.push({ name: m[1], expr: m[2].trim() });
  };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      buf += ch;
      if (ch === "\\") buf += source[++i] ?? "";
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\n" && depth <= 0) {
      flush();
      depth = 0;
      continue;
    }
    // A line starting with the envelope marker is never part of an expression.
    if (ch === "]" && depth <= 0 && source.startsWith("]]>openui:", i)) {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
      buf = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    buf += ch;
  }
  flush();
  return out;
}

export function serialize(list: Statement[]) {
  return list.map((s) => `${s.name} = ${s.expr}`).join("\n");
}

/**
 * Rename references in one expression. Skips string literals, property access (`pnl.days` keeps `days`) and
 * object keys (`{period: $period}` keeps `period`); everything else that names a statement is renamed.
 */
export function renameRefs(expr: string, names: Map<string, string>): string {
  let out = "";
  const stack: string[] = [];
  let prev = ""; // the last non-space character outside strings
  for (let i = 0; i < expr.length; ) {
    const ch = expr[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < expr.length && expr[j] !== ch) j += expr[j] === "\\" ? 2 : 1;
      out += expr.slice(i, j + 1);
      i = j + 1;
      prev = ch;
      continue;
    }
    const id = /^\$?[A-Za-z_]\w*/.exec(expr.slice(i));
    if (id && !/[\w$]/.test(expr[i - 1] ?? "")) {
      const word = id[0];
      const after = expr.slice(i + word.length).trimStart()[0];
      const isProp = prev === ".";
      const isKey = after === ":" && stack[stack.length - 1] === "{" && (prev === "{" || prev === ",");
      out += !isProp && !isKey && names.has(word) ? names.get(word)! : word;
      i += word.length;
      prev = word[word.length - 1];
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") stack.push(ch);
    else if (ch === ")" || ch === "]" || ch === "}") stack.pop();
    if (!/\s/.test(ch)) prev = ch;
    out += ch;
    i++;
  }
  return out;
}

/** The identifiers in a top-level list argument, e.g. `Dashboard([a, b])` → [a, b]. Null if it isn't one. */
function listArg(expr: string, call: string, index: number): string[] | null {
  const arg = callArgs(expr, call)?.[index];
  if (!arg || !arg.startsWith("[") || !arg.endsWith("]")) return null;
  const items = arg.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
  return items.every((s) => /^[A-Za-z_]\w*$/.test(s)) ? items : null;
}

/** A top-level call's arguments as text, e.g. `Card("a", [b])` → ['"a"', "[b]"]. Null if expr isn't that call. */
function callArgs(expr: string, call: string): string[] | null {
  const m = new RegExp(`^${call}\\(`).exec(expr);
  if (!m) return null;
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = "";
  for (let i = m[0].length; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      cur += ch;
      if (ch === "\\") cur += expr[++i] ?? "";
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (depth === 0 && (ch === "," || ch === ")")) {
      args.push(cur.trim());
      cur = "";
      if (ch === ")") break;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    cur += ch;
  }
  return args.length === 1 && args[0] === "" ? [] : args;
}

// ---- Scripts and subtitles of a pinned chart ----------------------------------------------------------------

/**
 * A chart's Query may call a script OpenUI Cloud generated and saved with the chart's own artifact, not a data
 * tool. Copied into the main dashboard it is renamed `<key>__<script>`, and the interpreter (dashboards.interpret)
 * runs it from the chart's artifact.
 */
export function pinnedScriptName(key: string, script: string) {
  return `${key}__${script}`;
}

/** The pin key and script name of a renamed pinned-chart script, or null. */
export function parsePinnedScript(name: string): { key: string; script: string } | null {
  const m = /^(p[a-z0-9]+)__(.+)$/.exec(name);
  return m ? { key: m[1], script: m[2] } : null;
}

/** Point every Query that isn't a data tool at the pinned chart's own script. */
function renameScripts(expr: string, key: string, isTool: (name: string) => boolean): string {
  return expr.replace(/\bQuery\(\s*"((?:[^"\\]|\\.)*)"/g, (all, name: string) =>
    isTool(name) || parsePinnedScript(name) ? all : `Query(${JSON.stringify(pinnedScriptName(key, name))}`,
  );
}

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const PERIOD_PART = new RegExp(
  `^(?:${[
    "\\d{4}(?:-\\d{2}){0,2}(?:\\s*(?:\\.\\.|to|–|—|-)\\s*\\d{4}(?:-\\d{2}){0,2})?",
    `${MONTH}(?:\\s+\\d{1,2})?(?:,?\\s+\\d{4})?(?:\\s*(?:to|–|—|-)\\s*${MONTH}(?:\\s+\\d{1,2})?(?:,?\\s+\\d{4})?)?`,
    "(?:this|last|previous|past|current|prior)\\s+(?:\\d+\\s+)?(?:day|week|month|quarter|year)s?",
    "(?:last|past)\\s+\\d+\\s*d",
    "today|yesterday|ytd|mtd|wtd|\\d+\\s*d",
  ].join("|")})$`,
  "i",
);
const isPeriodPart = (part: string) => PERIOD_PART.test(part.trim().replace(/^\(|\)$/g, ""));

/** A subtitle without the parts that name a period ("Before charges · 2026-11" → "Before charges"). */
export function subtitleWithoutPeriod(subtitle: string): string {
  const parts = subtitle.split(/\s*(?:·|•|\||,|;|\s[–—-]\s)\s*/);
  const kept = parts.filter((p) => p.trim() && !isPeriodPart(p));
  if (kept.length === parts.length) return subtitle;
  // Rejoin with the subtitle's own separator when it used one kind ("·" first).
  const sep = subtitle.includes("·") ? " · " : subtitle.includes("|") ? " | " : ", ";
  return kept.map((p) => p.trim()).join(sep);
}

/** A Card whose subtitle (4th argument, a string literal) no longer names the period it was built for. */
function cardWithoutPeriod(expr: string): string {
  const args = callArgs(expr, "Card");
  const sub = args?.[3];
  if (!args || !sub || !/^"(?:[^"\\]|\\.)*"$/.test(sub)) return expr;
  let text: string;
  try {
    text = JSON.parse(sub) as string;
  } catch {
    return expr;
  }
  const next = subtitleWithoutPeriod(text);
  if (next === text) return expr;
  const out = [...args];
  if (next === "" && out.length === 4) out.pop();
  else out[3] = JSON.stringify(next);
  return `Card(${out.join(", ")})`;
}

export class ChartShapeError extends Error {}

/** A short, statement-safe key for a chart's prefix (Convex ids are lowercase alphanumerics). */
export function pinKeyFor(chartId: string, taken: Iterable<string>) {
  const base = `p${chartId.replace(/[^a-z0-9]/gi, "").slice(-6).toLowerCase()}`;
  const used = new Set(taken);
  let key = base;
  for (let n = 2; used.has(key); n++) key = `${base}${n}`;
  return key;
}

/**
 * A chart's statements, ready to live inside the main dashboard: every name gets the `<key>_` prefix, `root` and
 * `$period` are dropped (the dashboard's own `$period` drives it), and `rows` are the Rows/Kpis its sections hold.
 * Queries of the chart's own generated scripts are renamed `<key>__<script>` (see pinnedScriptName), and a Card
 * subtitle loses the period it was built for, since the pin follows the dashboard's picker.
 */
export function pinnedStatements(chartSource: string, key: string, isTool: (name: string) => boolean): { statements: Statement[]; rows: string[] } {
  const list = statements(chartSource);
  const byName = new Map(list.map((s) => [s.name, s]));
  const root = byName.get("root");
  const children = root ? listArg(root.expr, "Dashboard", 0) : null;
  if (!children || children.length === 0) throw new ChartShapeError("The chart has no layout to pin.");
  const rows: string[] = [];
  for (const c of children) {
    const s = byName.get(c);
    if (!s) throw new ChartShapeError("The chart's layout is incomplete.");
    if (s.expr.startsWith("FilterBar(")) continue; // a chart shouldn't have one; the dashboard's picker drives it
    const sectionRows = listArg(s.expr, "Section", 1);
    if (!sectionRows) throw new ChartShapeError("The chart's layout isn't a section of rows.");
    rows.push(...sectionRows);
  }
  if (rows.length === 0) throw new ChartShapeError("The chart has nothing to show.");

  const rename = new Map<string, string>();
  for (const s of list) {
    if (s.name === "root" || s.name === "$period") continue;
    rename.set(s.name, s.name.startsWith("$") ? `$${key}_${s.name.slice(1)}` : `${key}_${s.name}`);
  }
  // Only what the rows reach: the chart's sections and filter bar stay behind.
  const keep = new Set<string>();
  const visit = (name: string) => {
    if (keep.has(name) || !rename.has(name)) return;
    keep.add(name);
    for (const ref of refsIn(byName.get(name)!.expr, rename)) visit(ref);
  };
  rows.forEach(visit);
  return {
    statements: list
      .filter((s) => keep.has(s.name))
      .map((s) => ({ name: rename.get(s.name)!, expr: cardWithoutPeriod(renameScripts(renameRefs(s.expr, rename), key, isTool)) })),
    rows: rows.map((r) => rename.get(r)!),
  };
}

function refsIn(expr: string, names: Map<string, string>): string[] {
  const found: string[] = [];
  const marker = new Map([...names.keys()].map((n) => [n, `\u0000${n}\u0000`]));
  const marked = renameRefs(expr, marker);
  for (const m of marked.matchAll(/\u0000([^\u0000]+)\u0000/g)) found.push(m[1]);
  return found;
}

/** The program without its envelope, plus a function that puts the same envelope back around a new program. */
export function unwrap(content: string): { program: string; wrap: (program: string) => string } {
  const lines = content.split("\n");
  const head = lines[0]?.startsWith("]]>openui:content") ? lines[0] : null;
  const program = lines.filter((l) => !ENVELOPE.test(l)).join("\n");
  return { program, wrap: (p) => (head ? `${head}\n${p}\n]]>openui:end` : p) };
}

/** The root with the Pinned section added (`on`) or removed, or null if the root isn't `Dashboard([...])`. */
function rootWith(rootExpr: string, on: boolean): string | null {
  const children = listArg(rootExpr, "Dashboard", 0);
  if (!children) return null;
  const rest = children.filter((c) => c !== PINNED_SECTION);
  return `Dashboard([${(on ? [...rest, PINNED_SECTION] : rest).join(", ")}])`;
}

export type PinnedChart = { key: string; source: string };

/**
 * The main dashboard's content with exactly these charts in its Pinned section (none: the section goes).
 * Statements of charts no longer pinned are dropped by mergeStatements, being unreachable.
 */
export function applyPins(mainContent: string, pins: PinnedChart[], isTool: (name: string) => boolean): string {
  const { program, wrap } = unwrap(mainContent);
  const list = statements(program);
  const root = list.find((s) => s.name === "root");
  if (!root) throw new ChartShapeError("The dashboard has no layout.");
  const newRoot = rootWith(root.expr, pins.length > 0);
  if (newRoot === null) throw new ChartShapeError("The dashboard's layout can't take pinned charts.");

  const patch: Statement[] = [{ name: "root", expr: newRoot }];
  if (pins.length > 0) {
    if (!list.some((s) => s.name === "$period")) patch.push({ name: "$period", expr: '"this_week"' });
    const rows: string[] = [];
    for (const p of pins) {
      const chart = pinnedStatements(p.source, p.key, isTool);
      patch.push(...chart.statements);
      rows.push(...chart.rows);
    }
    patch.push({ name: PINNED_SECTION, expr: `Section(${JSON.stringify(PINNED_TITLE)}, [${rows.join(", ")}])` });
  }
  return wrap(mergeStatements(program, serialize(patch)));
}

/** The pin keys whose statements are still on the dashboard (a chat edit may have removed some). */
export function pinKeysIn(mainContent: string, keys: string[]): Set<string> {
  const names = statements(unwrap(mainContent).program).map((s) => s.name);
  return new Set(keys.filter((k) => names.some((n) => n.startsWith(`${k}_`) || n.startsWith(`$${k}_`))));
}
