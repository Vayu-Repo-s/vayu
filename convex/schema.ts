import { defineSchema, defineTable } from "convex/server";
import { vAnswers, vFocus, vInstrument, vOnboardingStatus, vReminder, vTradingStyle } from "./lib/profiles";
import { v } from "convex/values";

export const vSide = v.union(v.literal("buy"), v.literal("sell"));
export const vSource = v.union(v.literal("zerodha_csv"), v.literal("chat"), v.literal("manual"));

/** The trade facts that can be entered, imported, or corrected. */
export const executionFields = {
  symbol: v.string(),
  exchange: v.optional(v.string()),
  side: vSide,
  quantity: v.number(),
  /** Rupees per unit, as reported. Convert to integer paise for any P&L math. */
  price: v.number(),
  tradingDate: v.string(),
  executedAt: v.optional(v.number()),
};
export const vExecutionValues = v.object(executionFields);
export const vCorrections = v.object({
  symbol: v.optional(v.string()),
  exchange: v.optional(v.string()),
  side: v.optional(vSide),
  quantity: v.optional(v.number()),
  price: v.optional(v.number()),
  tradingDate: v.optional(v.string()),
  executedAt: v.optional(v.number()),
});

export const vNoteKind = v.union(
  v.literal("trade_note"),
  v.literal("stayed_out"),
  v.literal("day_note"),
);

// ---- Agent write arguments (shared by journalTools and staged saves, backend.md §7.18) ----

export const vEntryInput = v.object({
  symbol: v.optional(v.string()),
  side: v.optional(v.string()),
  quantity: v.optional(v.number()),
  price: v.optional(v.number()),
  date: v.optional(v.string()),
  time: v.optional(v.string()),
  exchange: v.optional(v.string()),
});

export const logTradeArgs = {
  executions: v.array(vEntryInput),
  note: v.optional(v.object({ text: v.string(), feeling: v.optional(v.string()) })),
  linkToExecutionIds: v.optional(v.array(v.id("executions"))),
  forceNew: v.optional(v.boolean()),
};

export const addNoteArgs = {
  kind: vNoteKind,
  text: v.string(),
  date: v.optional(v.string()),
  feeling: v.optional(v.string()),
  executionIds: v.optional(v.array(v.id("executions"))),
};

export const recordStayedOutArgs = {
  reason: v.string(),
  date: v.optional(v.string()),
  feeling: v.optional(v.string()),
};

export const updateNoteArgs = {
  noteId: v.id("notes"),
  text: v.optional(v.string()),
  feeling: v.optional(v.union(v.string(), v.null())),
  executionIds: v.optional(v.array(v.id("executions"))),
};

export const vCorrectionInput = v.object({
  symbol: v.optional(v.string()),
  side: v.optional(vSide),
  quantity: v.optional(v.number()),
  price: v.optional(v.number()),
  date: v.optional(v.string()),
  time: v.optional(v.string()),
  exchange: v.optional(v.string()),
});

export const correctExecutionArgs = {
  executionId: v.id("executions"),
  changes: vCorrectionInput,
  reason: v.optional(v.string()),
};

export const resolveQuestionArgs = {
  questionId: v.id("questions"),
  choice: v.union(v.number(), v.literal("keep_separate")),
};

export const saveWhyAnswerArgs = {
  weekDate: v.string(),
  question: v.string(),
  answer: v.string(),
  executionIds: v.optional(v.array(v.id("executions"))),
  date: v.optional(v.string()),
};

/** One write the agent wants to make, staged on a "save" approval card until the trader approves (§7.18). */
export const vSheetKind = v.union(v.literal("pnl"), v.literal("trades"), v.literal("notes"));
export const vGroupBy = v.union(v.literal("day"), v.literal("week"), v.literal("month"), v.literal("instrument"), v.literal("tag"));
export const vWorkbookFilters = v.object({
  tags: v.array(v.string()),
  symbols: v.array(v.string()),
  sides: v.array(vSide),
  exchanges: v.array(v.string()),
});
export const vWorkbookSpec = v.object({
  title: v.string(),
  fromDate: v.string(),
  toDate: v.string(),
  filters: vWorkbookFilters,
  sheets: v.array(v.object({ kind: vSheetKind, name: v.string(), columns: v.array(v.string()), groupBy: v.optional(vGroupBy) })),
});
/** A spec as sent (checkSpec fills in defaults). */
export const vWorkbookSpecInput = v.object({
  title: v.string(),
  fromDate: v.string(),
  toDate: v.string(),
  filters: v.optional(
    v.object({
      tags: v.optional(v.array(v.string())),
      symbols: v.optional(v.array(v.string())),
      sides: v.optional(v.array(vSide)),
      exchanges: v.optional(v.array(v.string())),
    }),
  ),
  sheets: v.array(v.object({ kind: vSheetKind, name: v.optional(v.string()), columns: v.optional(v.array(v.string())), groupBy: v.optional(vGroupBy) })),
});
export const tagTradesArgs = {
  executionIds: v.array(v.id("executions")),
  add: v.optional(v.array(v.string())),
  remove: v.optional(v.array(v.string())),
  set: v.optional(v.array(v.string())),
};

export const vSaveAction = v.union(
  v.object({ kind: v.literal("log_trade"), args: v.object(logTradeArgs) }),
  v.object({ kind: v.literal("record_stayed_out"), args: v.object(recordStayedOutArgs) }),
  v.object({ kind: v.literal("add_note"), args: v.object(addNoteArgs) }),
  v.object({ kind: v.literal("update_note"), args: v.object(updateNoteArgs) }),
  v.object({ kind: v.literal("correct_execution"), args: v.object(correctExecutionArgs) }),
  v.object({ kind: v.literal("delete_execution"), args: v.object({ executionId: v.id("executions") }) }),
  v.object({ kind: v.literal("save_why_answer"), args: v.object(saveWhyAnswerArgs) }),
  v.object({ kind: v.literal("tag_trades"), args: v.object(tagTradesArgs) }),
);

export const vSaveItem = v.object({
  action: vSaveAction,
  /** What it is, e.g. "Trade", "Trade note", "Stayed out", "Correction", "Delete trade". */
  title: v.string(),
  /** Exactly what will be written, one line each, in trading terms (no ids). */
  lines: v.array(v.string()),
  /** Trades it saves, changes or cites (existing ones only: a new trade has no id until approved). */
  executionIds: v.array(v.id("executions")),
  /** The editable text (note, reason or answer), when the item has one. */
  text: v.optional(v.string()),
  /** Set when the trader edited the text on the card: what the agent proposed. */
  originalText: v.optional(v.string()),
  /** The trader left this item out. */
  skipped: v.optional(v.boolean()),
  /** Set once approved and written. */
  saved: v.optional(v.boolean()),
});

export const vSaveMode = v.union(v.literal("ask"), v.literal("auto"));

/** Rule kinds (feature 7, backend.md §7.19). The daily trade limit is one rule among them. */
export const vRuleKind = v.union(
  v.literal("daily_trade_limit"),
  v.literal("instrument_trade_limit"),
  v.literal("max_size"),
  v.literal("time_cutoff"),
  v.literal("loss_cooldown"),
);
/** Which instruments a rule covers: one symbol (a stock or one contract) or every contract on an underlying. Absent: all. */
export const vRuleInstrument = v.object({ match: v.union(v.literal("symbol"), v.literal("underlying")), value: v.string() });
/** No new trades after and/or before an IST wall-clock time ("HH:MM"). */
export const vRuleTime = v.object({ after: v.optional(v.string()), before: v.optional(v.string()) });
/** A rule as an approval card shows it. */
export const vRuleCard = v.object({
  ruleKind: vRuleKind,
  title: v.string(),
  /** The rule in one plain sentence, as it's checked. */
  sentence: v.string(),
  words: v.optional(v.string()),
  instrument: v.optional(vRuleInstrument),
  /** Trades a day, units, or minutes after a loss, by kind. */
  limit: v.optional(v.number()),
  lotSize: v.optional(v.number()),
  expiryDayOnly: v.optional(v.boolean()),
  time: v.optional(vRuleTime),
});

export const vPeriodKind = v.union(v.literal("day"), v.literal("week"));
/** observed: visible in the record. trader_said: the trader's own words (notes). data_gap: missing/assumed data. */
export const vReflectionBasis = v.union(v.literal("observed"), v.literal("trader_said"), v.literal("data_gap"));
export const vRef = v.union(
  v.object({ type: v.literal("execution"), id: v.id("executions") }),
  v.object({ type: v.literal("note"), id: v.id("notes") }),
  v.object({ type: v.literal("day"), date: v.string() }),
);

export default defineSchema({
  // One per trader (Clerk tokenIdentifier), across journals: profile answers and onboarding progress.
  profiles: defineTable({
    ownerId: v.string(),
    tradingStyle: v.optional(vTradingStyle),
    /** ["exploring"] is an explicit answer; missing means not answered. */
    instruments: v.optional(v.array(vInstrument)),
    focus: v.optional(vFocus),
    /** Requested post-session reminder (intent and schedule only; delivery isn't built). */
    reminder: v.optional(vReminder),
    /** Chat permission mode (backend.md §7.18): "ask" (default when absent) stages the agent's writes on an approval card; "auto" saves directly. */
    saveMode: v.optional(vSaveMode),
    onboarding: v.object({
      status: vOnboardingStatus,
      step: v.optional(v.number()),
      journalId: v.optional(v.id("journals")),
      draft: v.optional(vAnswers),
      startedAt: v.optional(v.number()),
      completedAt: v.optional(v.number()),
      skippedAt: v.optional(v.number()),
      draftUpdatedAt: v.optional(v.number()),
    }),
    updatedAt: v.number(),
  }).index("by_ownerId", ["ownerId"]),

  // A trader's journals. Each one is fully separate: its own executions, notes, imports, reflections,
  // trade limit, chat thread and main dashboard. ownerId is the Clerk tokenIdentifier.
  journals: defineTable({
    ownerId: v.string(),
    name: v.string(),
    /** Lowercased, whitespace-collapsed name: unique per trader. */
    nameKey: v.string(),
    /** deleting: a permanent delete is purging its data; it's hidden and refused everywhere. */
    status: v.union(v.literal("active"), v.literal("archived"), v.literal("deleting")),
    createdAt: v.number(),
    archivedAt: v.optional(v.number()),
    /** Daily loss limit the trader set (integer paise). Saved only: not tracked until P&L after charges exists. */
    dailyLossLimitPaise: v.optional(v.number()),
    dailyLossLimitSetAt: v.optional(v.number()),
    /** Getting-started checklist (backend.md §7.9): the trader's first chat message in this journal. */
    firstChatAt: v.optional(v.number()),
    /** Getting-started checklist: when it first popped up (it auto-opens once), and when the trader dismissed it. */
    checklistShownAt: v.optional(v.number()),
    checklistDismissedAt: v.optional(v.number()),
  })
    .index("by_ownerId_and_status", ["ownerId", "status"])
    .index("by_ownerId_and_nameKey", ["ownerId", "nameKey"]),

  // One row per fill. Top-level trade fields are the effective values:
  // `original` (what the broker file or the trader first said) overlaid with
  // the trader's `corrections`. Reimports update `original` only.
  executions: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    ...executionFields,
    symbolKey: v.string(),
    source: vSource,
    original: vExecutionValues,
    corrections: vCorrections,
    status: v.union(v.literal("active"), v.literal("merged"), v.literal("deleted")),
    /** For a chat/manual entry absorbed by broker fills. */
    mergedInto: v.optional(v.array(v.id("executions"))),
    /** Trader said this entry is not any imported broker order: never auto-match it. */
    keepSeparate: v.optional(v.boolean()),
    dedupeKey: v.optional(v.string()),
    broker: v.optional(
      v.object({
        name: v.literal("zerodha"),
        tradeId: v.string(),
        orderId: v.optional(v.string()),
        isin: v.optional(v.string()),
        segment: v.optional(v.string()),
        series: v.optional(v.string()),
        expiryDate: v.optional(v.string()),
        auction: v.optional(v.boolean()),
      }),
    ),
    lastImportId: v.optional(v.id("imports")),
    warnings: v.array(v.string()),
    /** The trader's tags (feature 9, §7.21): free text, a strategy is a tag. Not a broker value, so not a correction. */
    tags: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  })
    .index("by_journalId_and_dedupeKey", ["journalId", "dedupeKey"])
    .index("by_journalId_and_status_and_tradingDate", ["journalId", "status", "tradingDate"])
    .index("by_journalId_and_status_and_symbolKey_and_tradingDate", ["journalId", "status", "symbolKey", "tradingDate"]),

  executionCorrections: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    executionId: v.id("executions"),
    before: vCorrections,
    changes: vCorrections,
    reason: v.optional(v.string()),
    source: vSource,
  }).index("by_executionId", ["executionId"])
    .index("by_journalId", ["journalId"]),

  notes: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    kind: vNoteKind,
    tradingDate: v.string(),
    text: v.string(),
    feeling: v.optional(v.string()),
    executionIds: v.array(v.id("executions")),
    source: vSource,
    updatedAt: v.number(),
    deleted: v.boolean(),
    /** Set on the trader's answer to a "why" question in a weekly review (feature 5): the week's Monday and the question. */
    reviewQuestion: v.optional(v.object({ weekOf: v.string(), question: v.string() })),
  }).index("by_journalId_and_deleted_and_tradingDate", ["journalId", "deleted", "tradingDate"]),

  imports: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    broker: v.literal("zerodha"),
    fileName: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    status: v.union(v.literal("processing"), v.literal("completed"), v.literal("failed")),
    error: v.optional(v.string()),
    counts: v.object({
      rows: v.number(),
      inserted: v.number(),
      updated: v.number(),
      unchanged: v.number(),
      duplicateRowsInFile: v.number(),
      invalidRows: v.number(),
      mergedEntries: v.number(),
      questions: v.number(),
    }),
    rowErrors: v.array(v.object({ rowNumber: v.number(), message: v.string() })),
    tradingDates: v.array(v.string()),
    completedAt: v.optional(v.number()),
  }).index("by_journalId", ["journalId"]),

  // Questions the journal needs the trader to answer, e.g. which broker fill
  // a chat entry refers to when more than one fits.
  questions: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    kind: v.literal("ambiguous_match"),
    status: v.union(v.literal("open"), v.literal("resolved")),
    tradingDate: v.string(),
    entryId: v.id("executions"),
    candidates: v.array(v.object({ executionIds: v.array(v.id("executions")), label: v.string() })),
    prompt: v.string(),
    importId: v.optional(v.id("imports")),
    resolution: v.optional(v.union(v.literal("keep_separate"), v.number())),
  })
    .index("by_journalId_and_status", ["journalId", "status"])
    .index("by_entryId_and_status", ["entryId", "status"]),

  // Reflections the agent wrote for a day or week. Every point cites the
  // executions, notes or dates behind it, checked when saved.
  reflections: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    kind: vPeriodKind,
    fromDate: v.string(),
    toDate: v.string(),
    summary: v.string(),
    points: v.array(v.object({ text: v.string(), basis: vReflectionBasis, refs: v.array(vRef) })),
    questions: v.array(v.object({ text: v.string(), refs: v.array(vRef) })),
    /** The realized P&L label at the time of writing, e.g. "₹105.00 before charges (partial…)". */
    realizedLabel: v.string(),
    source: vSource,
    /** Week reflections only: the one action for next week the trader agreed to, when it isn't a rule card (feature 5). */
    nextWeekFocus: v.optional(v.object({ text: v.string(), setAt: v.number() })),
  }).index("by_journalId_and_kind_and_fromDate", ["journalId", "kind", "fromDate"]),

  // Rules (feature 3, extended in feature 7, backend.md §7.19). The daily trade limit (kind daily_trade_limit) is
  // one rule: at most one proposed or active at a time. Other kinds are rules the trader wrote; up to 5 active rules
  // per journal, the trade limit included.
  habits: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    kind: vRuleKind,
    /**
     * The rule's number. daily_trade_limit / instrument_trade_limit: trades a day (1–20; a trade-limit change is a
     * new habit, so each tracked day keeps its own limit). max_size: units. loss_cooldown: minutes. Absent for
     * time_cutoff. Always set for daily_trade_limit.
     */
    limit: v.optional(v.number()),
    /** Feature 7 rules: a short title, and the trader's own words it was made from. */
    title: v.optional(v.string()),
    words: v.optional(v.string()),
    /** Feature 7: the instruments covered; absent = all instruments. */
    instrument: v.optional(vRuleInstrument),
    /** max_size: the lot size the trader confirmed, when they stated the size in lots (shown as both). */
    lotSize: v.optional(v.number()),
    /** max_size: only on a contract's expiry day. */
    expiryDayOnly: v.optional(v.boolean()),
    /** time_cutoff: no new trades after and/or before these IST times. */
    time: v.optional(vRuleTime),
    /** "position_open_v1": a trade is a fill that opens a position (from flat, or a reversal). */
    countingRule: v.literal("position_open_v1"),
    /** First IST trading date that's tracked. */
    startDate: v.string(),
    status: v.union(v.literal("proposed"), v.literal("active"), v.literal("stopped"), v.literal("cancelled")),
    proposedAt: v.number(),
    /** Chat proposals: order of the trader's latest message when proposed. Confirmation needs a later one. */
    proposalUserOrder: v.optional(v.number()),
    /** A proposal made while another limit (or, for other rules, the rule it edits) was active: confirming stops that one the day before this starts. */
    replacesHabitId: v.optional(v.id("habits")),
    activatedAt: v.optional(v.number()),
    /** Last tracked IST date, set when the trader stops tracking. */
    endDate: v.optional(v.string()),
    source: vSource,
  }).index("by_journalId_and_status", ["journalId", "status"]),

  // Live dashboards: each trader's one main dashboard (an OpenUI Cloud artifact). One row per trader.
  dashboards: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    /** The OpenUI Cloud artifact id. Absent until the first build succeeds (or while a lost one is rebuilt). */
    mainDashboardId: v.optional(v.string()),
    /** provisioning: a build holds the lock. ready: mainDashboardId opens. failed: no dashboard; lastError says why. */
    status: v.union(v.literal("provisioning"), v.literal("ready"), v.literal("failed")),
    lastError: v.optional(v.string()),
    /** The build holding the lock, and when it started. A lock older than STALE_PROVISION_MS is treated as crashed. */
    lockId: v.optional(v.string()),
    lockedAt: v.optional(v.number()),
    /** What the build in progress is doing. */
    lockKind: v.optional(v.union(v.literal("create"), v.literal("rebuild"), v.literal("reset"))),
    createdAt: v.number(),
    /** When mainDashboardId was last built, reset or edited. */
    lastEditedAt: v.optional(v.number()),
  }).index("by_journalId", ["journalId"]),

  /** Every tag a journal has used (feature 9, §7.21): its spelling, for the Sheet's tag filter and the agent. */
  journalTags: defineTable({
    journalId: v.id("journals"),
    /** Lowercased, spaces collapsed: tags match ignoring case. */
    key: v.string(),
    name: v.string(),
    lastUsedAt: v.number(),
  })
    .index("by_journalId_and_key", ["journalId", "key"])
    .index("by_journalId_and_lastUsedAt", ["journalId", "lastUsedAt"]),

  /** Custom reports (feature 9, §7.21): a saved spec; rows are rebuilt from the journal's data on every read. */
  workbooks: defineTable({
    journalId: v.id("journals"),
    /** The session that asked for it. */
    threadId: v.optional(v.string()),
    spec: vWorkbookSpec,
    /** Bumped each time chat refines the spec. */
    version: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_journalId_and_updatedAt", ["journalId", "updatedAt"])
    .index("by_journalId_and_threadId", ["journalId", "threadId"]),

  /** Generated .xlsx downloads; each is deleted a day after it's made (scheduled at creation). */
  workbookFiles: defineTable({
    journalId: v.id("journals"),
    workbookId: v.id("workbooks"),
    storageId: v.id("_storage"),
    version: v.number(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_workbookId", ["workbookId"])
    .index("by_journalId", ["journalId"]),

  /** Inline charts the chat agent made (show_chart), each its own small OpenUI Cloud artifact; up to 4 pinned. */
  charts: defineTable({
    journalId: v.id("journals"),
    /** The agent thread (session) that asked for it. */
    threadId: v.optional(v.string()),
    title: v.string(),
    /** What to chart, in words (the agent's request to OpenUI Cloud). */
    prompt: v.string(),
    /** The period the chart opens on in chat; a pinned chart follows the dashboard's picker instead. */
    period: v.string(),
    /** building: OpenUI Cloud is making it (older than STALE_CHART_MS: it died). failed: lastError says why. */
    status: v.union(v.literal("building"), v.literal("ready"), v.literal("failed")),
    artifactId: v.optional(v.string()),
    /** The chart's OpenUI Lang program, kept when it's ready so pinning needs no extra call (layout only, no data). */
    source: v.optional(v.string()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    readyAt: v.optional(v.number()),
    /** Set while pinned to the main dashboard; pinKey prefixes its statements there. */
    pinnedAt: v.optional(v.number()),
    pinKey: v.optional(v.string()),
  })
    .index("by_journalId_and_status", ["journalId", "status"])
    .index("by_journalId_and_pinnedAt", ["journalId", "pinnedAt"])
    .index("by_journalId_and_pinKey", ["journalId", "pinKey"]),

  chatThreads: defineTable({
    journalId: v.id("journals"),
    /** Legacy, from before journals: cleared by migrations:clearLegacyOwners, then removed. */
    ownerId: v.optional(v.string()),
    threadId: v.string(),
    // Reply queue: at most one reply runs per thread. Messages that arrive while a reply is running wait,
    // and the next reply answers all of them (pendingPromptMessageId is the newest one).
    replyRunning: v.optional(v.boolean()),
    replyStartedAt: v.optional(v.number()),
    replyRunId: v.optional(v.number()),
    pendingPromptMessageId: v.optional(v.string()),
    // Sessions (harness UI, backend.md §7.12): several threads per journal. Rows from before sessions have no
    // kind and are the journal's general session (migrations:backfillSessions fills these fields in).
    kind: v.optional(v.union(v.literal("general"), v.literal("today"), v.literal("week_review"), v.literal("topic"))),
    /** Unique per journal for the singleton sessions: "general", "today:<YYYY-MM-DD>", "week:<Monday YYYY-MM-DD>". */
    key: v.optional(v.string()),
    title: v.optional(v.string()),
    /** today: the IST date. week_review: the week's Monday. */
    date: v.optional(v.string()),
    createdBy: v.optional(v.union(v.literal("trader"), v.literal("automation"))),
    createdAt: v.optional(v.number()),
    /** Last message from the trader or a finished reply; sessions sort by it. */
    lastActivityAt: v.optional(v.number()),
    /** When a reply last finished (or an automation opened the session); newer than lastReadAt = unread. */
    lastReplyAt: v.optional(v.number()),
    lastReadAt: v.optional(v.number()),
    archived: v.optional(v.boolean()),
    /** Feature 6: the memory text last told to the agent in this session as a "[Memory]" system message. */
    memoryNote: v.optional(v.string()),
  })
    .index("by_journalId", ["journalId"])
    .index("by_threadId", ["threadId"])
    .index("by_journalId_and_key", ["journalId", "key"])
    .index("by_journalId_and_archived_and_lastActivityAt", ["journalId", "archived", "lastActivityAt"]),

  /**
   * Changes the agent (or later an MCP client, plugin or sandbox) wants to make to the journal, waiting for the
   * trader's approval on a card or a typed yes (backend.md §7.13). Changes the trader makes themselves don't
   * come here.
   */
  proposals: defineTable({
    journalId: v.id("journals"),
    /** The session the proposal was made in, if any. */
    threadId: v.optional(v.string()),
    kind: v.union(v.literal("trade_limit"), v.literal("pattern"), v.literal("save"), v.literal("rule")),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("declined"), v.literal("superseded")),
    title: v.string(),
    summary: v.string(),
    details: v.union(
      v.object({
        kind: v.literal("trade_limit"),
        habitId: v.id("habits"),
        limit: v.number(),
        startDate: v.string(),
        /** The active limit this one replaces, if any. */
        replacesLimit: v.optional(v.number()),
      }),
      // Feature 6: a pattern the agent noticed, to save in the trader's memory once they approve it.
      v.object({
        kind: v.literal("pattern"),
        /** The pattern in the trader's words (they can edit it on the card). */
        text: v.string(),
        /** A weekly-review pattern key (backend.md §7.16), for the live count; absent for a free-form pattern. */
        key: v.optional(v.string()),
        /** The trades it was noticed in (this journal). */
        executionIds: v.array(v.id("executions")),
        /** Order of the trader's latest message when proposed; a typed yes needs a later one. */
        proposalUserOrder: v.optional(v.number()),
        /** Set once approved. */
        patternId: v.optional(v.id("patterns")),
      }),
      // Feature 7 (§7.19): a rule the trader wrote, made checkable by the agent; starts once approved.
      v.object({
        kind: v.literal("rule"),
        habitId: v.id("habits"),
        rule: vRuleCard,
        startDate: v.string(),
        /** The active rule this one replaces (an edit of it), if any. */
        replaces: v.optional(v.object({ habitId: v.id("habits"), title: v.string() })),
      }),
      // Ask before saving (§7.18): the agent's journal writes from one reply, saved only once the trader approves.
      v.object({
        kind: v.literal("save"),
        items: v.array(vSaveItem),
        /** Order of the trader's latest message when staged; a typed yes needs a later one. */
        proposalUserOrder: v.number(),
      }),
    ),
    /** Set when the trader edited the card before approving: what the agent first proposed. */
    editedFrom: v.optional(
      v.union(
        v.object({ limit: v.number(), startDate: v.string() }),
        v.object({ text: v.string() }),
        v.object({ rule: v.object({ title: v.string(), sentence: v.string(), startDate: v.string() }) }),
      ),
    ),
    actor: v.object({
      type: v.union(v.literal("agent"), v.literal("mcp"), v.literal("plugin"), v.literal("sandbox")),
      name: v.string(),
    }),
    createdAt: v.number(),
    decidedAt: v.optional(v.number()),
    /** card: the approval card. chat: a typed yes the agent acted on. app: another control (e.g. a habit button). */
    decidedVia: v.optional(v.union(v.literal("card"), v.literal("chat"), v.literal("app"))),
    /** One line saying what happened, e.g. "Tracking 3 trades a day from 30 Nov." */
    outcome: v.optional(v.string()),
  })
    .index("by_journalId_and_status_and_createdAt", ["journalId", "status", "createdAt"])
    .index("by_journalId_and_threadId_and_createdAt", ["journalId", "threadId", "createdAt"])
    .index("by_habitId", ["details.habitId"]),

  /**
   * Memory (feature 6, backend.md §7.17): patterns the trader confirmed, in their own words. Shared across the
   * trader's journals (decided with the user 2026-12-01), so keyed by owner; evidence names each trade's journal.
   * Only approved patterns are stored; the agent proposes them on a card and never saves one alone.
   */
  patterns: defineTable({
    ownerId: v.string(),
    text: v.string(),
    /** A weekly-review pattern key (`time:after_14`, `weekday:1`, `instrument:…`, `reentry_after_loss`, `over_trade_limit`). */
    key: v.optional(v.string()),
    evidence: v.array(v.object({ journalId: v.id("journals"), executionId: v.id("executions") })),
    confirmedAt: v.number(),
    updatedAt: v.number(),
    /** The journal and card it was confirmed from. */
    journalId: v.id("journals"),
    proposalId: v.optional(v.id("proposals")),
  }).index("by_ownerId", ["ownerId"]),

  // ---------- Market widgets (not journal data; the same for every trader) ----------

  /** Latest ECB reference rates as rupees per unit. One row (base "INR"). */
  fxRates: defineTable({
    base: v.literal("INR"),
    rateDate: v.string(),
    previousRateDate: v.union(v.string(), v.null()),
    rates: v.array(v.object({ code: v.string(), inrPerUnit: v.number(), previousInrPerUnit: v.union(v.number(), v.null()) })),
    fetchedAt: v.number(),
    lastAttemptAt: v.number(),
    /** Set when the latest refresh failed; the rates above are then from fetchedAt. */
    lastError: v.optional(v.string()),
  }).index("by_base", ["base"]),

  /** Exchange holidays and special sessions (e.g. Muhurat), per segment. */
  marketCalendar: defineTable({
    date: v.string(),
    segment: v.union(v.literal("equity"), v.literal("fno"), v.literal("commodity")),
    kind: v.union(v.literal("holiday"), v.literal("special_session")),
    name: v.string(),
    closed: v.optional(v.union(v.literal("full"), v.literal("morning"), v.literal("evening"))),
    start: v.optional(v.string()),
    end: v.optional(v.string()),
  }).index("by_date", ["date"]),

  /** How far each year's calendar has been loaded, and from which circulars. */
  marketCalendarYears: defineTable({
    year: v.number(),
    through: v.string(),
    source: v.string(),
    updatedAt: v.number(),
  }).index("by_year", ["year"]),

  /** Materialized market status (queries can't read the clock); recomputed at each session boundary. */
  marketStatus: defineTable({
    key: v.literal("current"),
    tradingDate: v.string(),
    holidaysThrough: v.union(v.string(), v.null()),
    segments: v.array(
      v.object({
        id: v.union(v.literal("equity"), v.literal("fno"), v.literal("commodity")),
        label: v.string(),
        state: v.union(v.literal("open"), v.literal("preopen"), v.literal("closed")),
        reason: v.union(v.literal("weekend"), v.literal("holiday"), v.literal("after_hours"), v.literal("before_open"), v.null()),
        holidayName: v.union(v.string(), v.null()),
        opensAt: v.union(v.number(), v.null()),
        preOpenAt: v.union(v.number(), v.null()),
        closesAt: v.union(v.number(), v.null()),
        sessionLabel: v.union(v.string(), v.null()),
      }),
    ),
    computedAt: v.number(),
    /** The scheduled recompute already queued for the next boundary (so runs don't pile up). */
    nextRefreshAt: v.union(v.number(), v.null()),
  }).index("by_key", ["key"]),


  /**
   * Chat attachments (backend.md §7.23): one row per file sent with a message. Images and PDFs are in the message
   * itself as model input; a CSV is imported before the reply (importStatus pending → importing → done).
   */
  chatAttachments: defineTable({
    journalId: v.id("journals"),
    threadId: v.string(),
    /** The agent message id of the trader's message (UI message id in listMessages). */
    messageId: v.string(),
    storageId: v.id("_storage"),
    kind: v.union(v.literal("image"), v.literal("pdf"), v.literal("csv")),
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
    importStatus: v.optional(v.union(v.literal("pending"), v.literal("importing"), v.literal("done"))),
    importId: v.optional(v.id("imports")),
  })
    .index("by_storageId", ["storageId"])
    .index("by_messageId", ["messageId"])
    .index("by_threadId_and_importStatus", ["threadId", "importStatus"])
    .index("by_journalId", ["journalId"]),

  /**
   * One-time upload links for Zerodha tradebook imports from the Vayu MCP server (backend.md §7.11). Only the
   * SHA-256 of the token is stored. A link is bound to the trader and journal it was made for, expires after
   * 15 minutes and imports once (`usedAt`); `claimedAt` guards against two uploads racing.
   */
  mcpUploadLinks: defineTable({
    tokenHash: v.string(),
    ownerId: v.string(),
    journalId: v.id("journals"),
    expiresAt: v.number(),
    claimedAt: v.optional(v.number()),
    usedAt: v.optional(v.number()),
    importId: v.optional(v.id("imports")),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_journalId", ["journalId"]),

  // Automations (feature 8, backend.md §7.20): two fixed kinds per journal, self-scheduled.
  automations: defineTable({
    journalId: v.id("journals"),
    kind: v.union(v.literal("daily_log"), v.literal("week_review")),
    /** 0 = Sun … 6 = Sat; the weekly review has exactly one. */
    weekdays: v.array(v.number()),
    /** IST "HH:mm". */
    time: v.string(),
    paused: v.boolean(),
    pausedAt: v.optional(v.number()),
    /** The scheduled fire time (ms); a fire whose `at` isn't this is stale and does nothing. */
    nextRunAt: v.number(),
    jobId: v.optional(v.id("_scheduled_functions")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_journalId_and_kind", ["journalId", "kind"]),

  automationRuns: defineTable({
    automationId: v.id("automations"),
    journalId: v.id("journals"),
    kind: v.union(v.literal("daily_log"), v.literal("week_review")),
    scheduledFor: v.number(),
    /** IST date of scheduledFor. */
    date: v.string(),
    /** sending → sent / no_devices / failed; skipped_paused and skipped_archived send nothing. */
    status: v.union(
      v.literal("sending"),
      v.literal("sent"),
      v.literal("no_devices"),
      v.literal("failed"),
      v.literal("skipped_paused"),
      v.literal("skipped_archived"),
    ),
    threadId: v.optional(v.string()),
    sessionCreated: v.optional(v.boolean()),
    devices: v.optional(v.number()),
    delivered: v.optional(v.number()),
    error: v.optional(v.string()),
    finishedAt: v.optional(v.number()),
  })
    .index("by_automationId_and_scheduledFor", ["automationId", "scheduledFor"])
    .index("by_journalId", ["journalId"]),

  /** Web push subscriptions: one per browser, user-wide (every journal's reminders go to all the trader's devices). */
  pushSubscriptions: defineTable({
    ownerId: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    userAgent: v.optional(v.string()),
    createdAt: v.number(),
    lastSentAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_endpoint", ["endpoint"]),

  /**
   * Undo for direct writes (backend.md §7.22): one row per agent write saved straight away ("Save automatically"
   * mode) that the trader can take back for 10 minutes. Lists exactly the rows that write created, with their
   * updatedAt at creation, so undo can tell when something changed them since.
   */
  undoableWrites: defineTable({
    journalId: v.id("journals"),
    threadId: v.string(),
    kind: v.union(v.literal("log_trade"), v.literal("record_stayed_out"), v.literal("add_note"), v.literal("save_why_answer")),
    executions: v.array(v.object({ id: v.id("executions"), updatedAt: v.number() })),
    notes: v.array(v.object({ id: v.id("notes"), updatedAt: v.number() })),
    /** Plain words for what undo removes, e.g. "2 trades and a note". */
    summary: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    status: v.union(v.literal("active"), v.literal("undone")),
    undoneAt: v.optional(v.number()),
  })
    .index("by_journalId", ["journalId"])
    .index("by_expiresAt", ["expiresAt"]),
});
