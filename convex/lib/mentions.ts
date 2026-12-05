// `@` mentions (backend.md §7.14): look up journal objects to show as chips in the composer, and describe the
// chips a message carries to the model as one "[Mentions]" system line (like "[App context]"), so the system
// prompt stays unchanged for prompt caching.

import { ConvexError, v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { symbolKey } from "./executions";
import { istTimeOf, istWeekday, parseTradingDate, shortDate } from "./ist";
import { activeHabit, isTradeLimit, pendingProposal } from "./habits";
import { rulesWithStatus, ruleSentence, ruleTitle } from "./rules";
import { todayIst } from "./journal";
import { addDays, weekOf } from "./review";

export const vMentionKind = v.union(v.literal("day"), v.literal("week"), v.literal("symbol"), v.literal("trade"), v.literal("rule"));
export type MentionKind = Infer<typeof vMentionKind>;

/** A chip the composer sends with a message. `label` is the chip's text as it appears in the prompt, without "@". */
export const vMention = v.union(
  v.object({ kind: v.literal("day"), label: v.string(), date: v.string() }),
  v.object({ kind: v.literal("week"), label: v.string(), date: v.string() }),
  v.object({ kind: v.literal("symbol"), label: v.string(), symbol: v.string() }),
  v.object({ kind: v.literal("trade"), label: v.string(), executionId: v.id("executions") }),
  v.object({ kind: v.literal("rule"), label: v.string(), habitId: v.id("habits") }),
);
export type Mention = Infer<typeof vMention>;
/** A search result: the chip to send, plus a second line for the picker. */
export type MentionOption = Mention & { detail: string };

export const MAX_MENTIONS = 10;
const MAX_OPTIONS = 8;
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const badRequest = (message: string): never => {
  throw new ConvexError({ code: "bad_request", message });
};
const notFound = (message: string): never => {
  throw new ConvexError({ code: "not_found", message });
};
const dayLabel = (d: string) => `${WEEKDAY[istWeekday(d)]} ${shortDate(d)}`;

/** Day words the trader types after "@": today, yesterday, a weekday (latest on or before today), "26 Nov", ISO. */
export function parseDayWord(text: string, today: string): string | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (t === "today") return today;
  if (t === "yesterday") return addDays(today, -1);
  const wd = DAY_NAMES.findIndex((n) => n.startsWith(t) && t.length >= 3);
  if (wd >= 0) return addDays(today, -((istWeekday(today) - wd + 7) % 7));
  const iso = parseTradingDate(t);
  if (iso) return iso;
  // "26 nov", "26 november", "nov 26": the latest such date on or before today.
  const dm = /^(\d{1,2})\s*([a-z]{3})[a-z]*$/.exec(t);
  const md = /^([a-z]{3})[a-z]*\s*(\d{1,2})$/.exec(t);
  const [day, mon] = dm ? [dm[1], dm[2]] : md ? [md[2], md[1]] : [null, null];
  const month = mon ? MONTHS.indexOf(mon) : -1;
  if (!day || month < 0) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = Number(today.slice(0, 4));
  const d = parseTradingDate(`${year}-${pad(month + 1)}-${pad(Number(day))}`);
  return d && d > today ? parseTradingDate(`${year - 1}-${pad(month + 1)}-${pad(Number(day))}`) : d;
}

function dayOptions(text: string, today: string, recent: string[]): MentionOption[] {
  const parsed = parseDayWord(text, today);
  const dates = parsed ? (parsed <= today ? [parsed] : []) : text.trim() ? [] : [today, ...recent.filter((d) => d !== today)];
  return dates.slice(0, 5).map((date) => ({
    kind: "day" as const,
    label: date === today ? "today" : date === addDays(today, -1) ? "yesterday" : dayLabel(date),
    date,
    detail: dayLabel(date),
  }));
}

function weekOptions(text: string, today: string): MentionOption[] {
  const t = text.trim().toLowerCase();
  const thisWeek = weekOf(today).fromDate;
  const opt = (monday: string, label: string): MentionOption => ({
    kind: "week",
    label,
    date: monday,
    detail: `${shortDate(monday)} – ${shortDate(addDays(monday, 6))}`,
  });
  if (!t || "this week".startsWith(t) || "week".startsWith(t)) return [opt(thisWeek, "this week"), opt(addDays(thisWeek, -7), "last week")];
  if ("last week".startsWith(t)) return [opt(addDays(thisWeek, -7), "last week")];
  const d = parseDayWord(t, today);
  return d ? [opt(weekOf(d).fromDate, `week of ${shortDate(weekOf(d).fromDate)}`)] : [];
}

async function executionsForSymbolPrefix(ctx: QueryCtx, journalId: Id<"journals">, text: string, scan: number) {
  const key = symbolKey(text);
  if (!key) return [];
  return await ctx.db
    .query("executions")
    .withIndex("by_journalId_and_status_and_symbolKey_and_tradingDate", (q) =>
      q.eq("journalId", journalId).eq("status", "active").gte("symbolKey", key).lt("symbolKey", `${key}￿`),
    )
    .take(scan);
}

async function symbolOptions(ctx: QueryCtx, journalId: Id<"journals">, text: string): Promise<MentionOption[]> {
  const rows = text.trim()
    ? await executionsForSymbolPrefix(ctx, journalId, text, 300)
    : await ctx.db
        .query("executions")
        .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", journalId).eq("status", "active"))
        .order("desc")
        .take(200);
  const last = new Map<string, { symbol: string; date: string; fills: number }>();
  for (const e of rows) {
    const s = last.get(e.symbolKey);
    if (!s) last.set(e.symbolKey, { symbol: e.symbol, date: e.tradingDate, fills: 1 });
    else {
      s.fills++;
      if (e.tradingDate > s.date) s.date = e.tradingDate;
    }
  }
  return [...last.values()]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, MAX_OPTIONS)
    .map((s) => ({ kind: "symbol" as const, label: s.symbol, symbol: s.symbol, detail: `Last traded ${shortDate(s.date)}` }));
}

function tradeLine(e: { side: string; quantity: number; symbol: string; price: number; tradingDate: string; executedAt?: number }) {
  const time = e.executedAt !== undefined ? ` ${istTimeOf(e.executedAt).slice(0, 5)}` : "";
  return `${e.side === "buy" ? "Buy" : "Sell"} ${e.quantity} ${e.symbol} @ ₹${e.price} · ${shortDate(e.tradingDate)}${time}`;
}

async function tradeOptions(ctx: QueryCtx, journalId: Id<"journals">, text: string, today: string): Promise<MentionOption[]> {
  const date = parseDayWord(text, today);
  let rows;
  if (date) {
    rows = await ctx.db
      .query("executions")
      .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", journalId).eq("status", "active").eq("tradingDate", date))
      .take(100);
  } else if (text.trim()) {
    rows = await executionsForSymbolPrefix(ctx, journalId, text, 300);
  } else {
    rows = await ctx.db
      .query("executions")
      .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", journalId).eq("status", "active"))
      .order("desc")
      .take(50);
  }
  const at = (e: { tradingDate: string; executedAt?: number; _creationTime: number }) => `${e.tradingDate}|${String(e.executedAt ?? e._creationTime).padStart(15, "0")}`;
  const picked = rows.sort((a, b) => (at(a) < at(b) ? 1 : -1)).slice(0, MAX_OPTIONS);
  return distinctLabels(picked).map((label, i) => ({ kind: "trade" as const, label, executionId: picked[i]._id, detail: tradeLine(picked[i]) }));
}

/**
 * "INFY 11:00", made distinct when fills collide (partial fills a second apart): add seconds, then the date,
 * then side and quantity, and as a last resort a number, so every chip in the picker reads differently.
 */
export function distinctLabels(rows: { symbol: string; executedAt?: number; tradingDate: string; side: string; quantity: number }[]): string[] {
  const time = (e: (typeof rows)[number], secs: boolean) =>
    e.executedAt !== undefined ? istTimeOf(e.executedAt).slice(0, secs ? 8 : 5) : shortDate(e.tradingDate);
  const steps = [
    (e: (typeof rows)[number]) => `${e.symbol} ${time(e, false)}`,
    (e: (typeof rows)[number]) => `${e.symbol} ${time(e, true)}`,
    (e: (typeof rows)[number]) => `${e.symbol} ${time(e, true)}${e.executedAt !== undefined ? ` ${shortDate(e.tradingDate)}` : ""}`,
    (e: (typeof rows)[number]) => `${e.symbol} ${time(e, true)}${e.executedAt !== undefined ? ` ${shortDate(e.tradingDate)}` : ""} ${e.side} ${e.quantity}`,
  ];
  const labels = rows.map(steps[0]);
  for (const step of steps.slice(1)) {
    const count = new Map<string, number>();
    for (const l of labels) count.set(l, (count.get(l) ?? 0) + 1);
    rows.forEach((e, i) => {
      if (count.get(labels[i])! > 1) labels[i] = step(e);
    });
  }
  const seen = new Map<string, number>();
  return labels.map((l) => {
    const n = (seen.get(l) ?? 0) + 1;
    seen.set(l, n);
    return n > 1 ? `${l} (${n})` : l;
  });
}

async function ruleOptions(ctx: QueryCtx, journalId: Id<"journals">): Promise<MentionOption[]> {
  const out: MentionOption[] = [];
  const active = await activeHabit(ctx, journalId);
  if (active) out.push({ kind: "rule", label: `max ${active.limit} trades`, habitId: active._id, detail: `Daily trade limit · since ${shortDate(active.startDate)}` });
  const proposed = await pendingProposal(ctx, journalId);
  if (proposed) out.push({ kind: "rule", label: `max ${proposed.limit} trades`, habitId: proposed._id, detail: `Daily trade limit · proposed, from ${shortDate(proposed.startDate)}` });
  // The trader's own rules (§7.19), labelled by title.
  for (const status of ["active", "proposed"] as const)
    for (const h of await rulesWithStatus(ctx, journalId, status))
      if (!isTradeLimit(h))
        out.push({
          kind: "rule",
          label: ruleTitle(h).slice(0, 40),
          habitId: h._id,
          detail: `${ruleSentence(h)} · ${status === "active" ? "since" : "proposed, from"} ${shortDate(h.startDate)}`,
        });
  return out;
}

/** Days with fills, newest first (for "@" with nothing typed yet). */
async function recentDays(ctx: QueryCtx, journalId: Id<"journals">) {
  const rows = await ctx.db
    .query("executions")
    .withIndex("by_journalId_and_status_and_tradingDate", (q) => q.eq("journalId", journalId).eq("status", "active"))
    .order("desc")
    .take(100);
  return [...new Set(rows.map((r) => r.tradingDate))].slice(0, 4);
}

/** Options for the "@" picker. With `kind`, only that kind; otherwise the best matches of every kind. */
export async function searchMentions(ctx: QueryCtx, journalId: Id<"journals">, text: string, kind?: MentionKind): Promise<MentionOption[]> {
  const q = text.trim().slice(0, 40);
  const lower = q.toLowerCase();
  const today = todayIst();
  if (kind === "day") return dayOptions(q, today, await recentDays(ctx, journalId));
  if (kind === "week") return weekOptions(q, today);
  if (kind === "symbol") return await symbolOptions(ctx, journalId, q);
  if (kind === "trade") return await tradeOptions(ctx, journalId, q, today);
  if (kind === "rule") return await ruleOptions(ctx, journalId);

  // Any kind: a typed category word ("@trade", "@rule", "@week") lists that kind; otherwise days, weeks and symbols.
  const startsWord = (...words: string[]) => lower.length >= 2 && words.some((w) => w.startsWith(lower));
  const out: MentionOption[] = [];
  if (startsWord("trade", "fill")) out.push(...(await tradeOptions(ctx, journalId, "", today)));
  if (!q || startsWord("rule", "limit", "max")) out.push(...(await ruleOptions(ctx, journalId)));
  const day = parseDayWord(q, today);
  out.push(...dayOptions(q, today, q ? [] : await recentDays(ctx, journalId)));
  out.push(...weekOptions(q, today));
  if (!day) out.push(...(await symbolOptions(ctx, journalId, q)));
  return out.slice(0, MAX_OPTIONS + 4);
}

/** Check each chip belongs to this journal and say what it is, for the model. Null when there are none. */
export async function describeMentions(ctx: QueryCtx, journalId: Id<"journals">, mentions: Mention[] | undefined): Promise<string | null> {
  if (!mentions || mentions.length === 0) return null;
  if (mentions.length > MAX_MENTIONS) badRequest(`At most ${MAX_MENTIONS} mentions in one message.`);
  const parts: string[] = [];
  for (const m of mentions) {
    const label = m.label.trim();
    if (!label || label.length > 60) badRequest("A mention label must be 1 to 60 characters.");
    switch (m.kind) {
      case "day": {
        const d = parseTradingDate(m.date) ?? badRequest("A day mention needs a YYYY-MM-DD date.");
        parts.push(`@${label} = the day ${d} (${WEEKDAY[istWeekday(d)]})`);
        break;
      }
      case "week": {
        const d = parseTradingDate(m.date) ?? badRequest("A week mention needs a YYYY-MM-DD date.");
        const w = weekOf(d);
        parts.push(`@${label} = the week ${w.fromDate} to ${w.toDate}`);
        break;
      }
      case "symbol": {
        const s = m.symbol.trim().toUpperCase();
        if (!s || s.length > 40) badRequest("A symbol mention needs a symbol.");
        parts.push(`@${label} = the instrument ${s}`);
        break;
      }
      case "trade": {
        const e = await ctx.db.get("executions", m.executionId);
        if (!e || e.journalId !== journalId) notFound("Execution not found.");
        parts.push(`@${label} = the trade ${tradeLine(e!).replace(" · ", " on ")} IST (execution id ${e!._id}${e!.status !== "active" ? `, now ${e!.status}` : ""})`);
        break;
      }
      case "rule": {
        const h = await ctx.db.get("habits", m.habitId);
        if (!h || h.journalId !== journalId) notFound("Rule not found.");
        const span = `${h!.status}, from ${h!.startDate}${h!.endDate ? ` to ${h!.endDate}` : ""}`;
        parts.push(
          isTradeLimit(h!)
            ? `@${label} = the daily trade limit of ${h!.limit} (${span})`
            : `@${label} = the rule "${ruleTitle(h!)}": ${ruleSentence(h!)} (${span}; rule id ${h!._id})`,
        );
        break;
      }
    }
  }
  return `[Mentions] In the next message the trader refers to: ${parts.join("; ")}.`;
}
