import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DashboardView } from "../src/format";
import { DashboardBody, DashboardTheme } from "./dashboard";
import { Actions, callApp, useHostState } from "./host";
import { ReviewChart, rupees, type Point } from "./review-chart";

type Metric = "pnl" | "activity" | "limit";
type LimitDay = { date: string; limit: number; trades: number; statusLabel: string; mayBeIncomplete: boolean };
export type ReviewResult = DashboardView & {
  webUrl: string;
  request?: { metric?: Metric; period?: string | null; fromDate?: string | null; toDate?: string | null };
  tradeLimit: { days: LimitDay[] };
};
const titles = { pnl: "Realized P&L", activity: "Trading activity", limit: "Daily trade limit" };
const presets: Record<string, string> = { this_week: "This week", last_week: "Last week", this_month: "This month", last_month: "Last month" };
const system = window.matchMedia("(prefers-color-scheme: dark)");
function listenTheme(change: () => void) {
  system.addEventListener("change", change);
  return () => system.removeEventListener("change", change);
}
export function useReviewTheme() {
  const { theme } = useHostState();
  const fallback = useSyncExternalStore(listenTheme, () => system.matches ? "dark" : "light");
  return theme ?? fallback;
}

function pointsFor(data: ReviewResult, metric: Metric, cumulative: boolean): Point[] {
  const today = data.pnl.today;
  if (metric === "limit") return data.tradeLimit.days.map(d => ({ date: d.date, value: d.trades, label: d.statusLabel }));
  if (metric === "activity") return data.activity.days.filter(d => d.date <= today).map(d => ({
    date: d.date, value: d.tradesOpened, label: d.tradesOpened + " positions opened"
  }));
  let subtotal: number | null = null;
  let partial = false;
  return data.pnl.days.filter(d => d.date <= today).map(d => {
    if (!cumulative) return { date: d.date, value: d.realizedRupees, label: d.pnlLabel };
    if (d.pnlStatus === "partial" || d.pnlStatus === "unknown") partial = true;
    if (d.realizedRupees !== null) subtotal = Math.round(((subtotal ?? 0) + d.realizedRupees) * 100) / 100;
    const value = d.pnlStatus === "unknown" ? null : subtotal;
    return { date: d.date, value, label: value === null ? d.pnlLabel : rupees(value) + (partial ? " · partial" : "") + " cumulative · " + d.pnlLabel };
  });
}

type Trade = { executionId: string; symbol: string; entryTime: string; side: string; quantity: number; statusLabel: string };
function DayRecords({ journalId, date, metric }: { journalId: string; date: string; metric: Metric }) {
  const [rows, setRows] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    async function load() {
      const args = { fromDate: date, toDate: date, limit: 50 };
      const request = { name: metric === "pnl" ? "get_pnl" : "get_recent_trades", arguments: args };
      const { result } = await callApp<{ result: { byInstrument?: DashboardView["pnl"]["byInstrument"]; trades?: Trade[]; truncated?: boolean; mayBeIncomplete?: boolean } }>(
        "vayu_dashboard_query", { journalId, request });
      const entries = metric === "pnl" ? (result.byInstrument ?? []).map(r => r.symbol + " · " + r.pnlLabel)
        : (result.trades ?? []).map(t => [t.entryTime, t.symbol, t.side, "Qty " + t.quantity, t.statusLabel].join(" · "));
      if (result.truncated) entries.push("Showing the latest 50 positions opened that day.");
      if (result.mayBeIncomplete) entries.push("Earlier trade history may be incomplete.");
      if (live) setRows(entries);
    }
    load().catch(e => { if (live) setError(e instanceof Error ? e.message : "Could not load records."); });
    return () => { live = false; };
  }, [journalId, date, metric]);
  if (error) return <p role="alert">{error}</p>;
  if (!rows) return <p role="status">Loading records…</p>;
  if (!rows.length) return <p>{metric === "pnl" ? "No instrument results for this day." : "No positions opened on this day."}</p>;
  return <ul>{rows.map((r, i) => <li key={i}>{r}</li>)}</ul>;
}

type Detail = { metric: Metric; day?: string; basis?: boolean };
function Card({ data, metric, detail, onDetail, theme }: {
  data: ReviewResult; metric: Metric; detail: Detail | null; onDetail: (detail: Detail) => void; theme: string;
}) {
  const [cumulative, setCumulative] = useState(true);
  const points = useMemo(() => pointsFor(data, metric, cumulative), [data, metric, cumulative]);
  const choose = useCallback((day: string) => onDetail({ metric, day }), [metric, onDetail]);
  const pnl = metric === "pnl";
  const unknown = data.pnl.pnlStatus === "partial" || data.pnl.pnlStatus === "unknown";
  const date = detail?.day;
  const value = pnl ? (data.pnl.realizedRupees === null ? data.pnl.pnlStatus === "none" ? "No closes" : "Unknown" : rupees(data.pnl.realizedRupees))
    : metric === "activity" ? data.activity.totals.tradesOpened : data.tradeLimit.currentLimit;
  const unit = pnl ? "Before charges" : metric === "activity" ? "Positions opened" : "Entries per day";
  const activeDay = data.pnl.days.find(d => d.date === date);
  const limitDay = data.tradeLimit.days.find(d => d.date === date);
  const basis = data.pnl.unknownPnl.filter(r => detail?.basis || r.date === date);
  return <article className="review-card" data-card={metric}>
    <h3>{titles[metric]}</h3>
    <div className="review-value">{value}</div>
    <p className="review-caption">{unit}{pnl && unknown && <span className="review-status">{data.pnl.pnlStatus}</span>}</p>
    {metric === "limit" && <p>{data.tradeLimit.resultLabel}</p>}
    {pnl && <div className="review-switch" aria-label="Chart type">
      <button aria-pressed={cumulative} onClick={() => setCumulative(true)}>Cumulative</button>
      <button aria-pressed={!cumulative} onClick={() => setCumulative(false)}>Daily</button>
    </div>}
    <ReviewChart points={points} line={pnl && cumulative} money={pnl} theme={theme} onDay={choose} />
    <div className="review-links">
      {!detail && <button data-inspect={metric} onClick={() => onDetail({ metric, day: points.find(p => p.value !== null)?.date ?? points[0]?.date })}>Inspect days</button>}
      {pnl && unknown && <button onClick={() => onDetail({ metric, basis: true })}>{data.pnl.pnlStatus === "partial" ? "Why is this partial?" : "Why is P&L unknown?"}</button>}
    </div>
    {detail && <div className="review-detail">
      <label>Trading day <select value={date ?? ""} onChange={e => choose(e.target.value)}>
        <option value="" disabled>Select a day</option>{points.map(p => <option key={p.date}>{p.date}</option>)}
      </select></label>
      {date && <><p>{pnl ? activeDay?.pnlLabel : metric === "limit" ? limitDay?.statusLabel + " · limit " + limitDay?.limit : points.find(p => p.date === date)?.label}</p>
        <DayRecords key={date} journalId={data.journal.id} date={date} metric={metric} /></>}
      {pnl && basis.length > 0 && <><h4>Unknown cost basis</h4><ul>{basis.map((r,i) => <li key={i}>{r.date} · {r.symbol} · Qty {r.quantity}<br/>{r.reason}</li>)}</ul></>}
      {detail.basis && !basis.length && <p>{data.pnl.pnlLabel}</p>}
    </div>}
  </article>;
}

export function Review({ initial, theme }: { initial: ReviewResult; theme: string }) {
  const [data, setData] = useState(initial);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scroll, setScroll] = useState({ prev: false, next: false });
  const row = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const savedButton = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const metric = data.request?.metric;
  const period = data.request?.period || data.pnl.period;
  const metrics: Metric[] = metric ? [metric] : ["pnl", "activity", "limit"];
  const cards = metrics.filter(m => m !== "limit" || (data.tradeLimit.tracking && data.tradeLimit.currentLimit != null && data.tradeLimit.days.length > 0));
  const inspect = useCallback((next: Detail) => {
    if (!back.current) origin.current = document.activeElement as HTMLElement;
    setDetail(next);
  }, []);
  const expanded = !!detail || saved;
  useEffect(() => { if (expanded) back.current?.focus(); }, [expanded]); // focus only on entry
  const updateScroll = useCallback(() => {
    const el = row.current;
    if (el) setScroll({ prev: el.scrollLeft > 2, next: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
  }, []);
  useEffect(() => {
    if (!row.current) return;
    const ro = new ResizeObserver(updateScroll);
    ro.observe(row.current);
    updateScroll();
    return () => ro.disconnect();
  }, [updateScroll, detail, saved, data]);
  function move(direction: number) {
    const el = row.current;
    if (!el?.firstElementChild) return;
    el.scrollBy({ left: direction * (el.firstElementChild.clientWidth + 12), behavior: "instant" });
  }
  function restore() {
    const key = detail?.metric;
    setDetail(null); setSaved(false);
    requestAnimationFrame(() => {
      const target = key ? row.current?.querySelector<HTMLButtonElement>('[data-inspect="' + key + '"]') : savedButton.current;
      (origin.current?.isConnected && origin.current.matches("button") ? origin.current : target)?.focus();
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  async function reload(next?: string) {
    setBusy(true); setError("");
    try {
      const dates = data.request?.fromDate && !next ? { fromDate: data.request.fromDate, toDate: data.request.toDate } : { period: next ?? period };
      const result = await callApp<ReviewResult>("vayu_show_dashboard", { journalId: data.journal.id, ...dates, ...(metric ? { metric } : {}) });
      if (result.journal.id !== data.journal.id) throw new Error("The response belongs to another journal.");
      setData(result); setDetail(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not refresh this period."); }
    finally { setBusy(false); }
  }
  return <section className="review">
    <header><div><h2>{data.journal.name}</h2><small>{data.pnl.fromDate} — {data.pnl.toDate} · IST</small></div>
      <div className="review-tools"><select aria-label="Review period" value={period} disabled={busy || saved} onChange={e => void reload(e.target.value)}>
        {!presets[period] && <option value={period}>{period === "custom" ? "Custom dates" : /^\d{4}-\d{2}-\d{2}$/.test(period) ? "Week of " + new Date(period + "T12:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }) : period}</option>}
        {Object.entries(presets).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select>
        <Actions webUrl={data.webUrl} onRefresh={saved ? undefined : () => void reload()} busy={busy} /></div></header>
    {error && <p role="alert">{error}</p>}
    {data.pnl.rangeNote && <p>{data.pnl.rangeNote}</p>}
    {(detail || saved) && <button className="review-back" ref={back} onClick={restore}>← Back</button>}
    {saved ? <DashboardTheme><DashboardBody data={data} /></DashboardTheme> : <>
      <div ref={row} className="review-row" data-single={!!detail || cards.length === 1} onScroll={updateScroll}>
        {cards.filter(m => !detail || detail.metric === m).map(m => <Card key={m} data={data} metric={m} detail={detail} onDetail={inspect} theme={theme} />)}
      </div>
      {!cards.length && <p>No eligible days with an active trade limit for this period.</p>}
      <footer>{data.dashboard.status === "ready" && <button ref={savedButton} onClick={() => { origin.current = savedButton.current; setSaved(true); }}>Saved dashboard</button>}
        {(scroll.prev || scroll.next) && !detail && <nav aria-label="Chart cards"><button disabled={!scroll.prev} aria-label="Previous card" onClick={() => move(-1)}>←</button>
          <button disabled={!scroll.next} aria-label="Next card" onClick={() => move(1)}>→</button></nav>}</footer>
    </>}
  </section>;
}
