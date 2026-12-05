/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as automations from "../automations.js";
import type * as charts from "../charts.js";
import type * as chat from "../chat.js";
import type * as crons from "../crons.js";
import type * as dashboardData from "../dashboardData.js";
import type * as dashboards from "../dashboards.js";
import type * as evals from "../evals.js";
import type * as habits from "../habits.js";
import type * as harness from "../harness.js";
import type * as http from "../http.js";
import type * as imports from "../imports.js";
import type * as journal from "../journal.js";
import type * as journalAgent from "../journalAgent.js";
import type * as journalTools from "../journalTools.js";
import type * as journals from "../journals.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_attachments from "../lib/attachments.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_automations from "../lib/automations.js";
import type * as lib_charts from "../lib/charts.js";
import type * as lib_checklist from "../lib/checklist.js";
import type * as lib_dashboards from "../lib/dashboards.js";
import type * as lib_errorCodes from "../lib/errorCodes.js";
import type * as lib_evals from "../lib/evals.js";
import type * as lib_executions from "../lib/executions.js";
import type * as lib_habits from "../lib/habits.js";
import type * as lib_ist from "../lib/ist.js";
import type * as lib_journal from "../lib/journal.js";
import type * as lib_journals from "../lib/journals.js";
import type * as lib_mainDashboard from "../lib/mainDashboard.js";
import type * as lib_marketCalendar2026 from "../lib/marketCalendar2026.js";
import type * as lib_markets from "../lib/markets.js";
import type * as lib_memory from "../lib/memory.js";
import type * as lib_mentions from "../lib/mentions.js";
import type * as lib_pnl from "../lib/pnl.js";
import type * as lib_profiles from "../lib/profiles.js";
import type * as lib_proposals from "../lib/proposals.js";
import type * as lib_push from "../lib/push.js";
import type * as lib_reflections from "../lib/reflections.js";
import type * as lib_review from "../lib/review.js";
import type * as lib_rules from "../lib/rules.js";
import type * as lib_saves from "../lib/saves.js";
import type * as lib_sessions from "../lib/sessions.js";
import type * as lib_tags from "../lib/tags.js";
import type * as lib_telemetry from "../lib/telemetry.js";
import type * as lib_toolRows from "../lib/toolRows.js";
import type * as lib_undo from "../lib/undo.js";
import type * as lib_weekReview from "../lib/weekReview.js";
import type * as lib_workbooks from "../lib/workbooks.js";
import type * as lib_xlsx from "../lib/xlsx.js";
import type * as lib_zerodha from "../lib/zerodha.js";
import type * as markets from "../markets.js";
import type * as mcp from "../mcp.js";
import type * as mcpNotes from "../mcpNotes.js";
import type * as memory from "../memory.js";
import type * as migrations from "../migrations.js";
import type * as onboarding from "../onboarding.js";
import type * as plans_provider from "../plans/provider.js";
import type * as proposals from "../proposals.js";
import type * as push from "../push.js";
import type * as pushSend from "../pushSend.js";
import type * as review from "../review.js";
import type * as rules from "../rules.js";
import type * as saves from "../saves.js";
import type * as sessions from "../sessions.js";
import type * as sheet from "../sheet.js";
import type * as tags from "../tags.js";
import type * as telemetry_capture from "../telemetry/capture.js";
import type * as telemetry_sink from "../telemetry/sink.js";
import type * as undo from "../undo.js";
import type * as validators from "../validators.js";
import type * as workbookXlsx from "../workbookXlsx.js";
import type * as workbooks from "../workbooks.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  automations: typeof automations;
  charts: typeof charts;
  chat: typeof chat;
  crons: typeof crons;
  dashboardData: typeof dashboardData;
  dashboards: typeof dashboards;
  evals: typeof evals;
  habits: typeof habits;
  harness: typeof harness;
  http: typeof http;
  imports: typeof imports;
  journal: typeof journal;
  journalAgent: typeof journalAgent;
  journalTools: typeof journalTools;
  journals: typeof journals;
  "lib/access": typeof lib_access;
  "lib/attachments": typeof lib_attachments;
  "lib/auth": typeof lib_auth;
  "lib/automations": typeof lib_automations;
  "lib/charts": typeof lib_charts;
  "lib/checklist": typeof lib_checklist;
  "lib/dashboards": typeof lib_dashboards;
  "lib/errorCodes": typeof lib_errorCodes;
  "lib/evals": typeof lib_evals;
  "lib/executions": typeof lib_executions;
  "lib/habits": typeof lib_habits;
  "lib/ist": typeof lib_ist;
  "lib/journal": typeof lib_journal;
  "lib/journals": typeof lib_journals;
  "lib/mainDashboard": typeof lib_mainDashboard;
  "lib/marketCalendar2026": typeof lib_marketCalendar2026;
  "lib/markets": typeof lib_markets;
  "lib/memory": typeof lib_memory;
  "lib/mentions": typeof lib_mentions;
  "lib/pnl": typeof lib_pnl;
  "lib/profiles": typeof lib_profiles;
  "lib/proposals": typeof lib_proposals;
  "lib/push": typeof lib_push;
  "lib/reflections": typeof lib_reflections;
  "lib/review": typeof lib_review;
  "lib/rules": typeof lib_rules;
  "lib/saves": typeof lib_saves;
  "lib/sessions": typeof lib_sessions;
  "lib/tags": typeof lib_tags;
  "lib/telemetry": typeof lib_telemetry;
  "lib/toolRows": typeof lib_toolRows;
  "lib/undo": typeof lib_undo;
  "lib/weekReview": typeof lib_weekReview;
  "lib/workbooks": typeof lib_workbooks;
  "lib/xlsx": typeof lib_xlsx;
  "lib/zerodha": typeof lib_zerodha;
  markets: typeof markets;
  mcp: typeof mcp;
  mcpNotes: typeof mcpNotes;
  memory: typeof memory;
  migrations: typeof migrations;
  onboarding: typeof onboarding;
  "plans/provider": typeof plans_provider;
  proposals: typeof proposals;
  push: typeof push;
  pushSend: typeof pushSend;
  review: typeof review;
  rules: typeof rules;
  saves: typeof saves;
  sessions: typeof sessions;
  sheet: typeof sheet;
  tags: typeof tags;
  "telemetry/capture": typeof telemetry_capture;
  "telemetry/sink": typeof telemetry_sink;
  undo: typeof undo;
  validators: typeof validators;
  workbookXlsx: typeof workbookXlsx;
  workbooks: typeof workbooks;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  agent: import("@convex-dev/agent/_generated/component.js").ComponentApi<"agent">;
};
