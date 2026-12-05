"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";

type Status = NonNullable<FunctionReturnType<typeof api.markets.status>>;
type Segment = Status["segments"][number];
type Fx = NonNullable<FunctionReturnType<typeof api.markets.fxRates>>;

const currencyKey = "vayu.fx-currency.v1";
const shortLabel: Record<Segment["id"], string> = {
  equity: "Equity",
  fno: "F&O",
  commodity: "MCX",
};
const stateLabel: Record<Segment["state"], string> = {
  open: "Open",
  preopen: "Pre-open",
  closed: "Closed",
};

const istTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const istDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
const istWeekday = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
});
const rateDay = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

/** "9:15 AM" in IST. */
export function formatIstTime(ms: number) {
  return istTime
    .format(ms)
    .replace(/\s?([ap])m$/i, (_, p) => ` ${p.toUpperCase()}M`);
}

/** "2h 14m", "8m", "<1m". Never negative. */
export function formatCountdown(ms: number) {
  const minutes = Math.ceil(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "<1m";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** "9:15 AM" today, "Tomorrow 9:15 AM", else "Mon 9:15 AM". */
export function formatOpening(at: number, now: number) {
  const day = istDay.format(at);
  const time = formatIstTime(at);
  if (day === istDay.format(now)) return time;
  if (day === istDay.format(now + 86_400_000)) return `Tomorrow ${time}`;
  return `${istWeekday.format(at)} ${time}`;
}

/** The muted line under a segment: what happens next and when. */
export function segmentDetail(segment: Segment, now: number) {
  const soon = (at: number) => at - now < 12 * 3_600_000;
  if (segment.state === "open" && segment.closesAt)
    return `Closes ${formatIstTime(segment.closesAt)} · ${formatCountdown(segment.closesAt - now)}`;
  if (segment.state === "preopen" && segment.opensAt)
    return `Opens ${formatIstTime(segment.opensAt)} · ${formatCountdown(segment.opensAt - now)}`;
  if (segment.holidayName && segment.state === "closed")
    return `Holiday: ${segment.holidayName}`;
  const next = segment.preOpenAt ?? segment.opensAt;
  if (!next) return "Closed";
  const word = segment.preOpenAt ? "Pre-open" : "Opens";
  return soon(next)
    ? `${word} ${formatOpening(next, now)} · ${formatCountdown(next - now)}`
    : `${word} ${formatOpening(next, now)}`;
}

/** "+0.23%" / "−0.10%" / null. */
export function formatChange(pct: number | null) {
  if (pct === null || !Number.isFinite(pct)) return null;
  if (Math.abs(pct) < 0.005) return "0.00%";
  return `${pct > 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}%`;
}

function useNow(stepMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}

function MarketRows({ status, now }: { status: Status; now: number }) {
  return (
    <ul className="m-0 grid list-none gap-1.5 p-0">
      {status.segments.map((segment) => {
        const detail = segmentDetail(segment, now);
        const holidayNote =
          segment.holidayName && segment.state !== "closed"
            ? ` (${segment.holidayName})`
            : "";
        return (
          <li
            key={segment.id}
            className="grid gap-0.5"
            title={`${segment.label}: ${stateLabel[segment.state]}${segment.sessionLabel && segment.state !== "closed" ? `, ${segment.sessionLabel}` : ""}${holidayNote}. ${detail}`}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-medium text-sidebar-foreground">
                {shortLabel[segment.id]}
              </span>
              <span
                className="market-state flex items-center gap-1.5 text-[11.5px] font-medium"
                data-state={segment.state}
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-current"
                />
                {stateLabel[segment.state]}
              </span>
            </span>
            <span className="truncate text-[11px] leading-tight text-sidebar-muted tabular-nums">
              {detail}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function FxRate({ fx }: { fx: Fx }) {
  const [code, setCode] = useState("USD");
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem(currencyKey);
        if (saved) setCode(saved);
      } catch {
        // Fall back to USD.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const rate = fx.rates.find((r) => r.code === code) ?? fx.rates[0];
  if (!rate) return null;
  const change = formatChange(rate.changePct);
  const published = rateDay.format(new Date(`${fx.rateDate}T00:00:00Z`));
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-sidebar-muted">
          Rupee rate
        </span>
        <select
          aria-label="Currency to compare with the rupee"
          className="h-6 rounded-md border border-border bg-input-background px-1.5 text-xs text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none max-md:h-11 max-md:min-w-11 max-md:px-2 max-md:text-base"
          value={rate.code}
          onChange={(event) => {
            setCode(event.target.value);
            try {
              localStorage.setItem(currencyKey, event.target.value);
            } catch {
              // Choice still applies for this visit.
            }
          }}
        >
          {fx.rates.map((r) => (
            <option key={r.code} value={r.code}>
              {r.code}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-baseline justify-between gap-2 tabular-nums">
        <span className="text-[14px] font-semibold text-sidebar-accent-foreground">
          1 {rate.code} = ₹{rate.inrPerUnit.toFixed(2)}
        </span>
        {change && (
          <span
            className="text-[11px] text-sidebar-muted"
            title={
              fx.previousRateDate
                ? `Change since ${rateDay.format(new Date(`${fx.previousRateDate}T00:00:00Z`))}`
                : undefined
            }
          >
            {change}
          </span>
        )}
      </div>
      <span className="text-[11px] leading-tight text-sidebar-muted">
        ECB reference rate · {published}
        {fx.lastError && " · may be out of date"}
      </span>
    </div>
  );
}

/**
 * Sidebar footer: Indian market status (IST) and the rupee's ECB reference
 * rate against EUR, USD, GBP, CAD and AUD. Both reads are shared, not journal data.
 */
export function SidebarMarkets() {
  const status = useQuery(api.markets.status, {});
  const fx = useQuery(api.markets.fxRates, {});
  const now = useNow(15_000);
  const loading = status === undefined || fx === undefined;
  const calendarStale =
    status?.holidaysThrough != null &&
    status.tradingDate > status.holidaysThrough;

  return (
    <section
      className="vayu-shell-markets tw grid gap-2.5 bg-transparent"
      aria-label="Markets and exchange rate"
    >
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-xs font-medium text-sidebar-muted">
            Indian markets
          </h2>
          <span
            className="text-[11px] text-sidebar-muted tabular-nums"
            title="India Standard Time"
          >
            {formatIstTime(now)} IST
          </span>
        </div>
        {loading ? (
          <div aria-hidden="true" className="grid gap-1.5">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="h-6 animate-pulse rounded bg-sidebar-hover"
              />
            ))}
          </div>
        ) : status ? (
          <MarketRows status={status} now={now} />
        ) : (
          <p className="m-0 text-[11px] text-sidebar-muted">
            Market hours aren&apos;t available yet.
          </p>
        )}
        {calendarStale && (
          <p className="m-0 text-[11px] text-sidebar-muted">
            Holiday calendar not updated; holidays aren&apos;t shown.
          </p>
        )}
      </div>
      <div className="h-px bg-sidebar-border" aria-hidden="true" />
      {loading ? (
        <span
          aria-hidden="true"
          className="h-11 animate-pulse rounded bg-sidebar-hover"
        />
      ) : fx ? (
        <FxRate fx={fx} />
      ) : (
        <p className="m-0 text-[11px] text-sidebar-muted">
          Exchange rates aren&apos;t available yet.
        </p>
      )}
    </section>
  );
}
