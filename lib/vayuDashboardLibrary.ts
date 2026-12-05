"use client";

import { createElement, isValidElement, type ComponentType } from "react";
import { library as baseDashboardLibrary } from "@openuidev/dashboard-library";
import { EmptyDashboardCard, ExpandableCard } from "@/components/dashboard-charts/ExpandableCard";
import { RecentTradesFeed, extractRecentTradesTable } from "@/components/dashboard-charts/RecentTradesFeed";
import { barsRenderer, timeSeriesRenderer } from "@/components/dashboard-charts/VayuCharts";

const INR_PATCH_SYMBOL = Symbol.for("vayu.intl.enInCurrencyPatch");

/**
 * `@openuidev/dashboard-library`'s shared `formatValue` helper caches `new Intl.NumberFormat("en-US", options)`
 * internally. Switching `currency: "INR"` calls from `"en-US"` / default to `"en-IN"` at the Intl seam
 * gives Indian lakh/crore digit grouping (`₹1,23,456.78`, `₹1.2L`, `₹1.2Cr`) uniformly across KPIs,
 * chart axes, chart tooltips, DeltaBadges, and data tables without touching `node_modules` or Convex.
 */
export function ensureIndianInrLocale(): void {
  if (typeof Intl === "undefined" || typeof Intl.NumberFormat !== "function") {
    return;
  }
  const intlObj = Intl as unknown as Record<symbol, boolean> & {
    NumberFormat: typeof Intl.NumberFormat;
  };
  if (intlObj[INR_PATCH_SYMBOL]) return;

  const OriginalNumberFormat = intlObj.NumberFormat;

  function PatchedNumberFormat(
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions,
  ) {
    const isInrCurrency =
      options?.style === "currency" &&
      typeof options.currency === "string" &&
      options.currency.toUpperCase() === "INR";
    const isDefaultOrUs =
      locales === undefined ||
      locales === "en-US" ||
      (Array.isArray(locales) &&
        locales.length === 1 &&
        locales[0] === "en-US");

    return new OriginalNumberFormat(
      isInrCurrency && isDefaultOrUs ? "en-IN" : locales,
      options,
    );
  }

  Object.setPrototypeOf(PatchedNumberFormat, OriginalNumberFormat);
  PatchedNumberFormat.prototype = OriginalNumberFormat.prototype;
  intlObj.NumberFormat = PatchedNumberFormat as unknown as typeof Intl.NumberFormat;
  intlObj[INR_PATCH_SYMBOL] = true;
}

ensureIndianInrLocale();

const CURRENCY_FORMAT_TYPES = new Set([
  "currency",
  "currency-compact",
  "currency-precise",
]);

const SKIP_ARRAY_KEYS = new Set([
  "values",
  "previous",
  "labels",
  "lats",
  "lons",
  "xs",
  "ys",
  "states",
  "lows",
  "highs",
  "periods",
  "cohorts",
  "sizes",
  "groups",
]);

const FORMAT_PROP_KEYS = new Set(["format", "xFormat", "yFormat"]);

export function normalizeCurrencyFormatValue(value: unknown): unknown {
  if (typeof value === "string") {
    return CURRENCY_FORMAT_TYPES.has(value)
      ? { type: value, currency: "INR" }
      : value;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (
      typeof record.type === "string" &&
      CURRENCY_FORMAT_TYPES.has(record.type) &&
      (record.currency === undefined ||
        record.currency === null ||
        record.currency === "" ||
        record.currency === "USD")
    ) {
      return { ...record, currency: "INR" };
    }
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (isValidElement(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function normalizeCurrencyProps<T>(value: T): T {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const normalized = normalizeCurrencyProps(item);
      if (normalized !== item) changed = true;
      return normalized;
    });
    return (changed ? next : value) as T;
  }

  if (!isPlainObject(value)) {
    return value;
  }

  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, rawVal] of Object.entries(value)) {
    let nextVal = rawVal;
    if (FORMAT_PROP_KEYS.has(key)) {
      nextVal = normalizeCurrencyFormatValue(rawVal);
    } else if (!SKIP_ARRAY_KEYS.has(key) && (Array.isArray(rawVal) || isPlainObject(rawVal))) {
      nextVal = normalizeCurrencyProps(rawVal);
    }
    if (nextVal !== rawVal) changed = true;
    next[key] = nextVal;
  }

  return (changed ? next : value) as T;
}

type LibraryType = typeof baseDashboardLibrary;
type DashboardComponentEntry = LibraryType["components"][keyof LibraryType["components"]];
type AnyRenderedComponent = ComponentType<{
  props: Record<string, unknown>;
  renderNode: unknown;
  statementId?: string;
  bindSource?: unknown;
}>;

const wrappedComponents = Object.fromEntries(
  Object.entries(baseDashboardLibrary.components).map(([name, def]) => {
    const LibraryComponent = def.component as unknown as AnyRenderedComponent;
    // TimeSeries and Bars draw with ECharts; their grammar (names, props, spec) is the library's.
    const OriginalComponent =
      name === "TimeSeries"
        ? (timeSeriesRenderer(LibraryComponent) as AnyRenderedComponent)
        : name === "Bars"
          ? (barsRenderer(LibraryComponent) as AnyRenderedComponent)
          : LibraryComponent;
    function VayuCurrencyWrapped(componentProps: {
      props: Record<string, unknown>;
      renderNode: unknown;
      statementId?: string;
      bindSource?: unknown;
    }) {
      ensureIndianInrLocale();
      const nextProps =
        componentProps.props && typeof componentProps.props === "object"
          ? normalizeCurrencyProps(componentProps.props)
          : componentProps.props;
      if (name === "Card") {
        const title = typeof nextProps?.title === "string" && nextProps.title.trim() ? nextProps.title : "Dashboard card";
        if (
          Array.isArray(nextProps.content) && nextProps.content.length === 0 &&
          !(Array.isArray(nextProps.controls) && nextProps.controls.length)
        ) {
          return createElement(EmptyDashboardCard, { title, subtitle: typeof nextProps.subtitle === "string" ? nextProps.subtitle.trim() : "" });
        }
        const rendered = createElement(OriginalComponent, { ...componentProps, props: { ...nextProps, title } });
        return createElement(ExpandableCard, { title }, rendered);
      }
      if (name === "Table") {
        const recentTradesModel =
          nextProps && typeof nextProps === "object"
            ? extractRecentTradesTable(nextProps)
            : null;
        if (recentTradesModel) {
          return createElement(RecentTradesFeed, { model: recentTradesModel });
        }
      }
      return createElement(OriginalComponent, {
        ...componentProps,
        props: nextProps,
      });
    }
    VayuCurrencyWrapped.displayName = `Vayu${name}`;

    return [
      name,
      {
        ...def,
        component: VayuCurrencyWrapped,
      },
    ];
  }),
) as unknown as Record<string, DashboardComponentEntry>;

export const vayuDashboardLibrary: LibraryType = {
  ...baseDashboardLibrary,
  components: wrappedComponents as unknown as LibraryType["components"],
};
