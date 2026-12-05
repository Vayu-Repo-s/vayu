// Value and date formatting for Vayu's ECharts dashboard renderers. Mirrors the OpenUI dashboard
// library's `Format` grammar (presets or {type, currency, decimals, prefix, suffix}) so a format the
// dashboard builder writes reads the same as before; INR always groups the Indian way (₹1,23,456, ₹1.2L).

export type FormatPreset =
  | "number"
  | "compact"
  | "currency"
  | "currency-compact"
  | "currency-precise"
  | "percent"
  | "ratio"
  | "multiplier"
  | "duration"
  | "ms"
  | "days";

export type ChartFormat =
  | FormatPreset
  | { type: FormatPreset; currency?: string; decimals?: number; prefix?: string; suffix?: string };

const PRESETS = new Set<string>([
  "number",
  "compact",
  "currency",
  "currency-compact",
  "currency-precise",
  "percent",
  "ratio",
  "multiplier",
  "duration",
  "ms",
  "days",
]);

interface Resolved {
  type: FormatPreset;
  currency: string;
  decimals?: number;
  prefix: string;
  suffix: string;
}

export function resolveFormat(format: unknown): Resolved {
  if (typeof format === "string" && PRESETS.has(format)) {
    return { type: format as FormatPreset, currency: "INR", prefix: "", suffix: "" };
  }
  if (format && typeof format === "object" && !Array.isArray(format)) {
    const f = format as Record<string, unknown>;
    const type = typeof f.type === "string" && PRESETS.has(f.type) ? (f.type as FormatPreset) : "number";
    const currency =
      typeof f.currency === "string" && /^[A-Za-z]{3}$/.test(f.currency) && f.currency.toUpperCase() !== "USD"
        ? f.currency.toUpperCase()
        : "INR";
    const decimals =
      typeof f.decimals === "number" && Number.isFinite(f.decimals)
        ? Math.max(0, Math.min(6, Math.round(f.decimals)))
        : undefined;
    return {
      type,
      currency,
      decimals,
      prefix: typeof f.prefix === "string" ? f.prefix : "",
      suffix: typeof f.suffix === "string" ? f.suffix : "",
    };
  }
  return { type: "number", currency: "INR", prefix: "", suffix: "" };
}

export const isCurrencyFormat = (format: unknown) => resolveFormat(format).type.startsWith("currency");

const cache = new Map<string, Intl.NumberFormat>();
function nf(currency: string | null, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const locale = currency === "INR" || currency === null ? "en-IN" : "en-US";
  const all: Intl.NumberFormatOptions = { signDisplay: "negative", ...options };
  const key = locale + JSON.stringify(all);
  let formatter = cache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, all);
    cache.set(key, formatter);
  }
  return formatter;
}

function compactDigits(value: number, decimals?: number) {
  if (decimals !== undefined) return decimals;
  return Math.abs(value) >= 1e3 ? 1 : 0;
}

function duration(seconds: number, axis: boolean): string {
  const sign = seconds < 0 ? "-" : "";
  const abs = Math.abs(seconds);
  const trim = (n: number) => nf(null, { maximumFractionDigits: 1 }).format(n);
  if (axis) {
    if (abs < 60) return `${sign}${trim(abs)}s`;
    if (abs < 3600) return `${sign}${trim(abs / 60)}m`;
    if (abs < 172800) return `${sign}${trim(abs / 3600)}h`;
    return `${sign}${trim(abs / 86400)}d`;
  }
  if (abs < 60) return `${sign}${trim(abs)}s`;
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs - h * 3600) / 60);
  const s = Math.round(abs - h * 3600 - m * 60);
  if (h) return m ? `${sign}${h}h ${m}m` : `${sign}${h}h`;
  return s ? `${sign}${m}m ${s}s` : `${sign}${m}m`;
}

function cleanTickNumber(value: number, step?: number): number {
  const eps = step && Number.isFinite(step) && step > 0 ? step * 1e-6 : 1e-12;
  if (Math.abs(value) <= eps) return 0;
  const clean = Number(value.toPrecision(12));
  return Object.is(clean, -0) ? 0 : clean;
}

function fractionalDigits(value: number): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) return 0;
  const text = String(value);
  const exp = text.indexOf("e-");
  if (exp !== -1) {
    const decimals = Number(text.slice(exp + 2));
    const dot = text.indexOf(".");
    const mantissa = dot === -1 ? 0 : exp - dot - 1;
    return Math.min(6, Math.max(0, decimals + mantissa));
  }
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : Math.min(6, text.length - dot - 1);
}

function stepPrecision(step?: number): number {
  if (step === undefined || !Number.isFinite(step) || step <= 0 || step >= 1) return 0;
  const clean = Number(step.toPrecision(8));
  return Math.min(6, Math.max(0, -Math.floor(Math.log10(clean))));
}

function compactUnitScale(abs: number): number {
  if (abs >= 1e7) return 1e7;
  if (abs >= 1e5) return 1e5;
  if (abs >= 1e3) return 1e3;
  return 1;
}

function formatAxisCurrency(value: number, currency: string, step?: number): string {
  const clean = cleanTickNumber(value, step);
  const abs = Math.abs(clean);
  if (abs >= 1e3) {
    const stepInUnit = step && step > 0 ? step / compactUnitScale(abs) : undefined;
    const maxDigits =
      stepInUnit !== undefined && stepInUnit < 0.1
        ? Math.min(4, Math.max(1, stepPrecision(stepInUnit)))
        : 1;
    return nf(currency, {
      style: "currency",
      currency,
      notation: "compact",
      minimumFractionDigits: 0,
      maximumFractionDigits: maxDigits,
    }).format(clean);
  }
  const maxDigits =
    clean === 0 ? 0 : Math.min(6, Math.max(stepPrecision(step), fractionalDigits(clean)));
  return nf(currency, {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDigits,
  }).format(clean);
}

/** One value as text. `null`/non-numbers read "—". `axis` keeps tick labels short. */
export function formatValue(
  value: unknown,
  format?: unknown,
  { axis = false, step }: { axis?: boolean; step?: number } = {},
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const f = resolveFormat(format);
  let text: string;
  switch (f.type) {
    case "compact": {
      const clean = axis ? cleanTickNumber(value, step) : value;
      text = nf(null, { notation: "compact", maximumFractionDigits: compactDigits(clean, f.decimals) }).format(clean);
      break;
    }
    case "currency":
      text = axis
        ? formatAxisCurrency(value, f.currency, step)
        : nf(f.currency, { style: "currency", currency: f.currency, maximumFractionDigits: f.decimals ?? 0 }).format(value);
      break;
    case "currency-compact":
      text = axis
        ? formatAxisCurrency(value, f.currency, step)
        : nf(f.currency, {
            style: "currency",
            currency: f.currency,
            notation: "compact",
            maximumFractionDigits: compactDigits(value, f.decimals),
          }).format(value);
      break;
    case "currency-precise":
      text = axis
        ? formatAxisCurrency(value, f.currency, step)
        : nf(f.currency, {
            style: "currency",
            currency: f.currency,
            minimumFractionDigits: f.decimals ?? 2,
            maximumFractionDigits: f.decimals ?? 2,
          }).format(value);
      break;
    case "percent": {
      const clean = axis ? cleanTickNumber(value, step) : value;
      const digits = f.decimals ?? (axis ? Math.min(6, Math.max(1, stepPrecision(step), fractionalDigits(clean))) : 1);
      text = `${nf(null, { maximumFractionDigits: digits }).format(clean)}%`;
      break;
    }
    case "ratio": {
      const scaled = value * 100;
      const scaledStep = step !== undefined ? step * 100 : undefined;
      const clean = axis ? cleanTickNumber(scaled, scaledStep) : scaled;
      const digits = f.decimals ?? (axis ? Math.min(6, Math.max(1, stepPrecision(scaledStep), fractionalDigits(clean))) : 1);
      text = `${nf(null, { maximumFractionDigits: digits }).format(clean)}%`;
      break;
    }
    case "multiplier":
      text = `${nf(null, { maximumFractionDigits: f.decimals ?? 1 }).format(value)}x`;
      break;
    case "duration":
      text = duration(value, axis);
      break;
    case "ms":
      text = Math.abs(value) >= 1e3 ? `${nf(null, { maximumFractionDigits: 2 }).format(value / 1e3)} s` : `${Math.round(value)} ms`;
      break;
    case "days":
      text = `${nf(null, { maximumFractionDigits: f.decimals ?? 1 }).format(value)}d`;
      break;
    default: {
      const clean = axis ? cleanTickNumber(value, step) : value;
      const digits =
        f.decimals ?? (axis ? Math.min(6, Math.max(2, stepPrecision(step), fractionalDigits(clean))) : 2);
      text =
        axis && Math.abs(clean) >= 1e4
          ? nf(null, { notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(clean)
          : nf(null, { maximumFractionDigits: digits }).format(clean);
    }
  }
  return `${f.prefix}${text}${f.suffix}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** An IST trading date `YYYY-MM-DD`, read as a calendar date (no time-zone shift). */
export function parseTradingDate(label: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

/** Axis text for each label: "24 Nov" when every label is a trading date, else the label itself. */
export function axisLabels(labels: string[]): string[] {
  const dates = labels.map(parseTradingDate);
  if (!labels.length || dates.some((d) => !d)) return labels;
  const years = new Set(dates.map((d) => d!.y));
  return dates.map((d) => `${d!.d} ${MONTHS[d!.m - 1]}${years.size > 1 ? ` ’${String(d!.y).slice(2)}` : ""}`);
}

/** Tooltip heading: "Tue, 24 Nov 2026" for a trading date, else the label. */
export function longLabel(label: string): string {
  const d = parseTradingDate(label);
  if (!d) return label;
  const weekday = WEEKDAYS[new Date(Date.UTC(d.y, d.m - 1, d.d)).getUTCDay()];
  return `${weekday}, ${d.d} ${MONTHS[d.m - 1]} ${d.y}`;
}
