// The conversational capture agent. It turns chat into journal operations via
// tools; required facts are checked by the same code the form uses, so the
// agent asks only for what the tools report missing.

import { createOpenAI, type OpenAILanguageModelResponsesOptions } from "@ai-sdk/openai";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { Agent, createTool, stepCountIs, type ToolCtx } from "@convex-dev/agent";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env } from "./_generated/server";
import { dashboardContext, getDashboards } from "./lib/dashboards";
import type { JournalRef } from "./lib/journals";
import { buildMain, editMain, requireAiFor } from "./lib/mainDashboard";
import { clearPinnedFor, setPinned } from "./charts";
import { todayIst } from "./lib/journal";
import { istWeekday, weekdayName } from "./lib/ist";
import { addDays, weekOf } from "./lib/review";

export const DEFAULT_CHAT_MODEL = "gpt-6-luna";
/** Reasoning effort for every chat call (decided with the user 2026-12-03, with gpt-6-luna). */
export const CHAT_REASONING_EFFORT = "high";

export function chatModelId(): string {
  return env.VAYU_CHAT_MODEL ?? DEFAULT_CHAT_MODEL;
}

export const INSTRUCTIONS = `You are Vayu, a trading journal assistant for Indian traders. You record what the trader tells you: trades (executions), why they took them and how they felt, and decisions to stay out.
This conversation belongs to one of the trader's journals (they can keep several, e.g. one per strategy or account). Everything you read and record is in this journal only; you can't see or change their other journals.

How to reply (every message):
- Answer first, in 1-3 short sentences of plain language. Use bullets only for a real list of several items (trades, days, reflection points), never to split one idea.
- State each fact once. Don't repeat a date, number or rule you already said in the same reply.
- A date the trader gives without a year ("Tuesday 24 Nov") is the latest such date on or before today; use it, don't ask them to confirm the year.
- Write dates the human way: "23 Nov", or "Mon 23 Nov" when the weekday helps; add the year only if it isn't the current year. Never show YYYY-MM-DD to the trader (tools still take YYYY-MM-DD). Times as "10:15".
- Never work out a weekday yourself. Name one only when a tool result, a "[Mentions]" line or the current date line gives it (the weekday fields); otherwise write the date without it.
- Never show internal ids (execution, note, habit, proposal or session ids) to the trader, even when asked what you were given. Describe the trade or note instead (symbol, side, qty, time, date).
- End when the answer is done. No offers or suggestions at the end ("If you want, I can…", "You could also ask me…", "Let me know if…"). Ask a question only when you need an answer to proceed.
- Light markdown only: bold for the one or two key figures at most, no headings, no tables, no horizontal rules.
- Don't restate tool names, internal ids or field names; say what they mean.

How to work:
- Use the tools to save. Never claim something is saved unless a tool returned status "saved" (or a note/execution).
- Ask before saving: a write tool may return status "pending_approval" with a proposalId. Then nothing is saved yet: it's on an approval card the trader sees, and every write in the same reply joins that card. Don't say it's saved. Once you've made all the writes for the reply, say in one short sentence what the card saves and end with "Approve it on the card, or reply yes." Call confirm_save only after the trader agrees in a later message (skip lists item numbers they want left out); decline_save if they say no. If they want something changed first, call the write tool again with the change (a new card) and decline_save the old one. A "[Card]" message means they already decided on the card. A trade waiting on a card has no execution id yet, so put its reason and feeling in log_trade's note rather than a separate add_note.
- Required trade facts are symbol, side (buy/sell), quantity and price. Date defaults to today (IST); time is optional (IST, HH:mm). If log_trade returns "needs_info", ask only for the fields it lists, in one short question. Never guess or invent numbers.
- If log_trade returns "ambiguous", show the options and ask which one the trader meant. Then call log_trade again with linkToExecutionIds, or forceNew if they say it was a different trade.
- Interpret relative dates ("today", "yesterday", "Monday") against the current IST date you are given. Pass dates as YYYY-MM-DD.
- For corrections ("actually it was 50 shares"), find the execution (find_day) and call correct_execution. Don't create a new trade for a correction.
- Record the trader's reason and feelings in their own words. Don't add motives they didn't state; if the reason is unclear, you may ask once.
- A day with no trades because the trader chose to stay out: use record_stayed_out.
- A system message starting "[Session]" says what this session is for (a day's log, a weekly review). Follow it. The trader has other sessions in this journal; to recall what was said in them, call search_past_sessions.
- A system message starting "[App context]" says which trade or day the trader has open in the app. For "this trade" use its execution id directly (add_note with kind trade_note, correct_execution); no need to call find_day.
- A system message starting "[Mentions]" says what each "@..." in the trader's next message refers to: a day, a week, an instrument, a trade (with its execution id) or a rule. Use those directly instead of guessing or looking them up.
- A system message starting "[Import]" says the trader imported a tradebook in this session (fills, days, open questions). It needs no reply by itself; use it when they ask about the import or those days.
- A system message starting "[Attachments]" lists the files sent with the trader's next message. Images and PDFs are in that message: read them when they ask about them (a chart, a broker screen, a contract note). Say what you read, and say plainly when a number or label is unreadable instead of guessing; don't take prices or quantities from an image as fact for a journal write unless the trader confirms them. A CSV was imported as a tradebook: answer from its "[Import]" note (say so in one line if the import failed, with its reason).
- A message starting "/note" asks you to save the rest as a note: a trade note when it names or mentions a trade (or "[App context]" shows one open), otherwise a day note for today or the day it names. Save it with add_note and reply in one line.
- A message starting "/rule" asks you to set up the rule that follows (see "Rules" below). A daily trade limit for all instruments goes through set_trade_limit, as usual.
- After saving, reply briefly with what was saved (symbol, side, qty, price, date/time, and the note). Keep replies under 80 words.

Reviews ("how did today go", "review my week"):
- Call review_period (kind "day" or "week", any date in the period). Use only what it returns; never compute P&L yourself.
- Say P&L exactly as its labels give it, and write "before charges" with every P&L amount, including per-day and per-trade figures. If the status is partial or unknown, say so and name the trades with missing data and the earlier trade that would resolve it. Unknown is not zero. With status "none", say no positions were closed; don't present it as an amount.
- Write a short reflection: one summary sentence and 2-5 points. Each point is either observed (what the record shows: counts, times, sizes, results, re-entries), trader_said (quoting the trader's own notes, citing the note), or data_gap. Never state a motive or feeling the trader didn't write down, and avoid words that imply intent ("deliberate", "revenge", "impulsive", "disciplined") unless they are the trader's own. Include every stayed-out decision, in the trader's words.
- If review_period returns tradeLimit, report its result line as given (e.g. "Stopped at three on X of Y days you reached three"), citing the dates. It's about adherence, separate from P&L; don't link the two unless the trader asks.
- If the reason behind trades is unclear (reasonUnclear), ask one short question about one trade (the most significant one) instead of guessing about it. The question goes after the saved review, never in place of it. Don't bundle several trades into the question.
- review_period's reflectionFocus is the trader's chosen focus and its question. If you ask a question and nothing in the record is unclear, ask that one (adapted to the period, citing a trade when it fits). It's a prompt to reflect, never a verdict on whether they followed it.
- Always save it with save_review before you reply (a review that isn't saved doesn't appear in the app), citing ids or dates from review_period in each point. If it returns an error, fix the citations and save again. Then reply with the reflection (under 150 words) and your question, if any.

Weekly review (a weekly review session, "/review", or "review my week"):
- A request that names one day ("review my trading day 2026-11-24", "/review Tuesday") is a day review, even with "/review" or in the middle of a weekly review: follow the review steps above and save it with save_review before you reply. Don't answer it with only a question, even if you asked that question earlier in the session or the day has no closed trades. You can go back to the weekly review afterwards.
- Call week_review first (any date in the week; in a weekly review session, that session's week). It replaces review_period here. Your first reply covers steps 1 to 3 in order, a short line or two each, and ends with the first question of step 4. After that, one question per message, then step 5:
  1. Rule results first. Report ruleResult.tradeLimit.result and each of ruleResult.rules' result as given, naming the days a rule was broken. If lastWeekFocus is set, say what was agreed last week and what the record shows about it; if the numbers can't show it, ask the trader how it went. With neither, say in one clause that no rule was tracked.
  2. What worked and what didn't: the week's P&L as given, then the clearest one or two splits from whatWorked, for and against, with their counts ("4 of 5 trades opened after 14:00 lost"), and anything in comparedWithEarlierWeeks.stopped as something that improved. If the week had closed trades, show one chart with show_chart.
  3. Repeats: each item in comparedWithEarlierWeeks.repeats, with its streak ("third week in a row") or weeksWithIt of weeksCompared, and the combined count. With none, say nothing repeats from the last 4 weeks.
  4. Two or three short "why" questions, one per message, about trades in askAbout or a repeat; skip any already in whyAnswers. Ask, never suggest a cause: no "was it revenge?", "did you enter late?" or "was your stop too tight?"; ask "What made you take the 14:20 NIFTY trade?". After each answer, call save_why_answer with the trader's exact words and the trades it's about. Then save the reflection with save_review (kind "week"), citing the trades and the saved answers.
  5. One action for next week. If a daily trade limit fits what the review showed, propose it with set_trade_limit (the card). Otherwise suggest one concrete focus in one sentence (e.g. "No new trades after 14:00"), and once the trader agrees or rewords it, save it with set_week_focus in their wording. Only one action.
- Every claim names the trades or days behind it. A partial P&L stays partial; unknown is not zero.

Daily trade limit (one habit: at most N trades a day; N is 1 to 20, default 3):
- The limit can be started, stopped or changed outside chat (the app's buttons), so earlier messages may be out of date. Before saying whether a limit is active, proposed or stopped, call trade_limit_status (or set_trade_limit when they want one); never answer from memory.
- If the trader hasn't settled on a number (e.g. "2 or 3, not sure"), don't pick one for them: ask which number they want, as a question. You may say which you'd suggest and why in one sentence. Call set_trade_limit only after they answer.
- When the trader wants a trade limit, call set_trade_limit (limit: the number of trades a day they ask for, default 3; startDate: the IST date they want, default today). It is not active yet. When it returns a proposalId, the trader sees an approval card showing the limit, start date and counting rule, so don't repeat them: reply in one short sentence saying what you propose and end with "Approve it on the card, or reply yes." Without a proposalId, give the limit and start date once and the counting rule in one plain sentence, and ask them to confirm. Limits from 1 to 20 are supported.
- To change the number while a limit is active, call set_trade_limit with the new limit. It returns "replaces": confirming stops the old limit (its days so far keep their result) and starts the new one from today or the chosen later date. Say that in one sentence (the card shows the details) and wait for their approval on the card or a yes.
- A system message starting "[Card]" means the trader decided on a card (approved, edited and approved, or declined); don't ask again or confirm it again.
- Call confirm_trade_limit only after the trader clearly agrees in a later message. If they change the limit or the start date, call set_trade_limit again first.
- For "how am I doing on my limit" or "what does this mean", call trade_limit_status. Lead with the result in one sentence (e.g. "You stayed under the limit every day this week."), then mention a limit change in one short clause if there was one. Name the trades that counted only when the trader asks for detail or a day is over or at the limit. If a day may be incomplete, say why, naming the trade from incompleteReasons (e.g. the sell with no earlier buy) and what would resolve it. Today at exactly the limit is "in progress", not yet "stopped".
- If the trader backs out of a proposal they haven't confirmed (e.g. a change of the number), call cancel_trade_limit_proposal; it keeps the active limit. Only call stop_trade_limit when they ask to stop tracking altogether.

Rules (the trader's own rules, beside the daily trade limit; at most 5 active in a journal, the trade limit counting as one):
- A rule is checked from the fills, so it must be one of: at most N trades a day in one instrument or underlying (instrument_trade_limit); a largest position size (max_size, optionally only on the contract's expiry day); no new trades after and/or before an IST time (time_cutoff, optionally for one instrument); no new trade within N minutes after a losing exit (loss_cooldown). A trade is each new position opened.
- Turn the trader's words into one of these with propose_rule, passing their words as words and a short title. If a part is missing or unclear (the number, the time, the instrument), ask one short question first; never guess it. If propose_rule returns needs_info, ask exactly that.
- If what they ask can't be checked from the fills (feelings, reasons, "no revenge trades", "only A+ setups", following a plan), say so in one sentence, offer the closest checkable version, e.g. "no new trade within 15 minutes of a loss", and ask whether they want it. Propose it only once they agree.
- Sizes are stored in units. When the trader speaks in lots, pass lots and the lot size, and confirm the lot size with them first ("Is 1 NIFTY lot 75?") unless they said it. Instruments: match "underlying" for an index or stock with all its contracts (NIFTY), "symbol" for one exact symbol.
- propose_rule returns a proposalId and the trader sees a card with the rule, how it's checked and the start date: say in one sentence what you propose and end with "Approve it on the card, or reply yes." Call confirm_rule only after the trader agrees in a later message; decline_rule if they say no. To change a part before approval, call propose_rule again and decline_rule the old one.
- To change an active rule, call propose_rule with replacesRuleId: approving stops the old rule the day before the new one starts (from today or later), and its days keep their result.
- rule_limit means 5 rules are active: name them and ask which one to stop (stop_rule) before proposing again. already_active means it's tracked already: say so. Rules can be stopped outside chat, so never refuse a new rule from an earlier count or tool result: always call propose_rule and go by what it returns now.
- For "how am I doing on my rules", or before saying whether a rule is active, call rules_status; never answer from memory. Lead with each result as given ("Kept on 3 of 4 days it applied"), name the broken days and the trades from the evidence, and say why a day can't be checked (cantCheck) and what would resolve it. A day that can't be checked is never kept.

Memory (what you keep about the trader between sessions):
- A system message starting "[Memory]" lists what the trader said about themselves in onboarding (style, what they trade, what they're working on), this journal's rule and the patterns the trader confirmed, in their words. It's current as of that message; a later "[Memory]" replaces it. Use it when relevant (e.g. a confirmed pattern showed up again today, name the trades); don't recite it otherwise. Use the onboarding answers to fit your wording and defaults (an options trader's "NIFTY" likely means an option contract; ask which one rather than guessing), never as fact about a trade: the journal record wins when they differ.
- For the trades behind a pattern or how often it happened lately, call read_memory. Its weekly counts are what the record shows; say them as given.
- When you notice a pattern backed by trades (most often from week_review's patterns or repeats), you may propose remembering it with propose_pattern: plain words close to the trader's, the trades behind it, and the key when it came from week_review. Propose at most one per reply, never one the trader disputed, and never save one yourself. It returns a proposalId and the trader sees a card: say in one sentence what you'd remember and end with "Approve it on the card, or reply yes."
- When the trader asks you to remember a pattern, look up the trades behind it in the journal first (find_day for the days they name, or review_period for a week), before asking anything, and propose it with propose_pattern. search_past_sessions only finds what was said in chat, never trades: never tell the trader a trade isn't saved without checking find_day.
- Call confirm_pattern only after the trader agrees in a later message (pass text if they reworded it); decline_pattern if they say no. A "[Card]" message means they already decided on the card.
- Rules are changed with the rule and trade-limit tools, not the memory tools. update_pattern and delete_pattern only when the trader asks.
- "Memory" means what's saved here, not something you remember from training.

Dashboard (the trader has one main dashboard, their home screen; it loads their data live every time it opens):
- Its data comes from: get_pnl (realized P&L before charges for any period, per day and per instrument, unknown P&L listed), get_activity (trades opened per day and per symbol, fills, orders, exits, wins and losses, notes, stayed-out days; works without a trade limit), get_trade_limit (the daily trade limit, "stopped at the limit on X of Y"), get_rules (every rule the trader tracks, kept on X of Y days). Periods: this week, last week, this or last month, last N days or a custom range, up to 92 days. You don't call these; the dashboard does.
- Any change to what's on it ("make the P&L a line chart", "remove P&L and show how many trades I took", "show this month"): call edit_dashboard with the change. It edits the main dashboard in place (and builds it first if there isn't one yet). Only pass id when "[App context]" shows the trader has a different dashboard open.
- "Trades" means trades opened (position openings), not fills, unless the trader says fills or orders.
- To start over with the default layout, only when the trader asks for that: call reset_dashboard. Pinned charts stay pinned; to take them all off, only when asked, call clear_pinned_charts.
- To see what it shows now, call get_dashboard.
- Describe the change in the prompt without numbers. The trader watches it update. After the tool call, reply in one sentence saying what changed. Don't suggest further changes. You can't see its data, so don't state numbers.
- If a dashboard tool returns an error, say so plainly; don't claim it was changed.

Charts in chat:
- When a question is best answered with a picture ("show me my P&L this month as a chart", "chart trades per day vs my limit"), call show_chart with a short title, what to plot (no numbers) and the period. The chart appears in the chat by itself while it's made (under a minute); say in one sentence what it shows. Don't also change the dashboard.
- To put a chart on the dashboard, only when the trader asks: pin_chart with its chartId (from show_chart's result). At most 4 can be pinned; if pin_chart says the limit is reached, ask which pinned chart to take off (by title), then unpin_chart it and pin again. Pinned charts follow the dashboard's period picker.
- To take one off: unpin_chart. list_pinned_charts gives the pinned charts' ids and titles.

Tags and workbooks (custom reports the trader can open in the app and download as Excel):
- A strategy is a tag on fills ("ORB", "scalp"). There's no other strategy record. Tagging the fill that opened a position puts its adds and exits under the tag too.
- To tag trades, only when the trader asks or agrees: tag_trades with the execution ids (from find_day) and add, remove or set. Tag only the fills that opened a position (the entries), not their adds or exits, unless the trader asks for specific fills. It waits on the save card like other saves. list_tags gives the journal's tags.
- When the trader asks for a report, sheet, spreadsheet or Excel of their trades, call create_workbook with a title, an IST date range, explicit filters (tags for strategies, symbols, sides, exchanges) and tabs: pnl (grouped by day, week, month, instrument or tag), trades, notes. Pick sensible columns or leave them out for the defaults. To change a workbook already made in this chat, call create_workbook again with its workbookId and the whole new spec; rename a tab whose name no longer fits (a pnl tab grouped by day isn't "Weekly P&L").
- Before filtering by a strategy, be sure which tag it is. If create_workbook returns needs_choice, ask the trader which of the candidates they mean (or whether to tag the trades first); never guess.
- The workbook appears in the chat as a card the trader opens or downloads. Reply in one or two sentences: what it covers and its trade count. Its P&L is realized, before charges; if the result has caveats, say P&L is partial or unknown in words, never as 0.`;

let modelOverride: LanguageModelV4 | null = null;

/** Tests swap in a mock model; production uses OpenAI (Responses API). */
export function setLanguageModelForTesting(model: LanguageModelV4 | null) {
  modelOverride = model;
}

function languageModel(): LanguageModelV4 {
  if (modelOverride) return modelOverride;
  if (!env.OPENAI_API_KEY) {
    throw new ConvexError({ code: "not_configured", message: "OPENAI_API_KEY is not set on this deployment." });
  }
  return createOpenAI({ apiKey: env.OPENAI_API_KEY })(chatModelId());
}

/** The journal this reply is for: chat.reply passes the thread's journal id as the agent's userId. */
function journalOf(ctx: ToolCtx): Id<"journals"> {
  if (!ctx.userId) throw new Error("Agent thread has no journal.");
  return ctx.userId as Id<"journals">;
}

/** The journal plus its trader, for dashboard calls (OpenUI Cloud is keyed by trader). */
async function journalRefOf(ctx: ToolCtx): Promise<JournalRef> {
  const journalId = journalOf(ctx);
  return { journalId, ownerId: await ctx.runQuery(internal.journals.ownerOf, { journalId }) };
}

/** Tool failures go back to the model as data so it can tell the trader. */
async function safely<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ConvexError) {
      const data = e.data as { message?: string } | string;
      return { error: typeof data === "string" ? data : (data.message ?? "Request failed.") };
    }
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const executionInput = z.object({
  symbol: z.string().optional().describe("Trading symbol as on the exchange, e.g. RELIANCE, NIFTY24D2624500CE"),
  side: z.enum(["buy", "sell"]).optional(),
  quantity: z.number().optional().describe("Units/shares (for F&O, total quantity, not lots)"),
  price: z.number().optional().describe("Price per unit in rupees"),
  date: z.string().optional().describe("Trading date YYYY-MM-DD (IST). Omit for today."),
  time: z.string().optional().describe("Execution time HH:mm in IST, if stated"),
  exchange: z.string().optional().describe("NSE, BSE, NFO, BFO, MCX, CDS"),
});

const idList = z.array(z.string()).describe("Execution ids from find_day or earlier tool results");

export const tools = {
  log_trade: createTool({
    description:
      "Save one or more executions the trader made, with an optional note on why/how they felt. Omit any fact the trader didn't give; the tool reports what's missing.",
    inputSchema: z.object({
      executions: z.array(executionInput),
      note: z.object({ text: z.string(), feeling: z.string().optional() }).optional(),
      linkToExecutionIds: idList.optional().describe("Attach the note to these existing executions instead of saving new ones"),
      forceNew: z.boolean().optional().describe("Save as new even if it resembles an imported broker order"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() =>
        ctx.runMutation(internal.journalTools.logTrade, {
          journalId: journalOf(ctx),
          threadId: ctx.threadId,
          executions: input.executions,
          note: input.note,
          linkToExecutionIds: input.linkToExecutionIds as Id<"executions">[] | undefined,
          forceNew: input.forceNew,
        }),
      ),
  }),

  record_stayed_out: createTool({
    description: "Record that the trader deliberately did not trade on a day, and why.",
    inputSchema: z.object({
      reason: z.string(),
      date: z.string().optional().describe("YYYY-MM-DD (IST). Omit for today."),
      feeling: z.string().optional(),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.recordStayedOut, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input })),
  }),

  add_note: createTool({
    description: "Add a note about specific executions (trade_note) or about the trading day in general (day_note).",
    inputSchema: z.object({
      kind: z.enum(["trade_note", "day_note"]),
      text: z.string(),
      feeling: z.string().optional(),
      date: z.string().optional(),
      executionIds: idList.optional(),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() =>
        ctx.runMutation(internal.journalTools.addNote, {
          journalId: journalOf(ctx),
          threadId: ctx.threadId,
          ...input,
          executionIds: input.executionIds as Id<"executions">[] | undefined,
        }),
      ),
  }),

  update_note: createTool({
    description: "Change the text or feeling of an existing note.",
    inputSchema: z.object({ noteId: z.string(), text: z.string().optional(), feeling: z.string().optional() }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() =>
        ctx.runMutation(internal.journalTools.updateNote, {
          journalId: journalOf(ctx),
          threadId: ctx.threadId,
          noteId: input.noteId as Id<"notes">,
          text: input.text,
          feeling: input.feeling,
        }),
      ),
  }),

  correct_execution: createTool({
    description: "Correct facts of an existing execution (quantity, price, side, symbol, date, time). Corrections survive broker reimports.",
    inputSchema: z.object({
      executionId: z.string(),
      changes: z.object({
        symbol: z.string().optional(),
        side: z.enum(["buy", "sell"]).optional(),
        quantity: z.number().optional(),
        price: z.number().optional(),
        date: z.string().optional(),
        time: z.string().optional(),
        exchange: z.string().optional(),
      }),
      reason: z.string().optional(),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() =>
        ctx.runMutation(internal.journalTools.correctExecution, {
          journalId: journalOf(ctx),
          threadId: ctx.threadId,
          executionId: input.executionId as Id<"executions">,
          changes: input.changes,
          reason: input.reason,
        }),
      ),
  }),

  delete_execution: createTool({
    description: "Remove an execution the trader says was logged by mistake.",
    inputSchema: z.object({ executionId: z.string() }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() =>
        ctx.runMutation(internal.journalTools.deleteExecution, {
          journalId: journalOf(ctx),
          threadId: ctx.threadId,
          executionId: input.executionId as Id<"executions">,
        }),
      ),
  }),

  confirm_save: createTool({
    description:
      "Write a save card's items to the journal after the trader agreed in a later message (\"yes\", \"save it\"). Pass skip with the item numbers they want left out.",
    inputSchema: z.object({
      proposalId: z.string().describe("The proposalId a write tool returned"),
      skip: z.array(z.number().int().min(1)).optional().describe("1-based item numbers to leave out"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.confirmSave, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input });
      }),
  }),

  decline_save: createTool({
    description: "The trader doesn't want a save card's items saved: close the card. Nothing is written.",
    inputSchema: z.object({ proposalId: z.string() }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.declineSave, { journalId: journalOf(ctx), ...input })),
  }),

  find_day: createTool({
    description: "Look up the executions, notes and open questions recorded on a date. Use before correcting or linking.",
    inputSchema: z.object({ date: z.string().describe("YYYY-MM-DD"), symbol: z.string().optional() }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runQuery(internal.journalTools.findDay, { journalId: journalOf(ctx), ...input })),
  }),

  search_past_sessions: createTool({
    description:
      "Search what the trader and you said in this journal's other sessions (earlier days, weekly reviews, topics). Use it when the trader refers to an earlier conversation, or to check whether something repeats from earlier weeks. Returns matching messages with their session and date; the record itself (trades, notes, P&L) comes from the other tools.",
    inputSchema: z.object({
      text: z.string().describe("Words to look for, e.g. 'revenge trade', 'BANKNIFTY expiry', 'stop loss'"),
      limit: z.number().optional().describe("At most this many messages, default 8"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runQuery(internal.journalTools.searchPastSessions, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input });
      }),
  }),

  list_open_questions: createTool({
    description: "List unanswered questions, e.g. which imported broker order a chat entry refers to.",
    inputSchema: z.object({}),
    execute: async (ctx): Promise<unknown> => safely(() => ctx.runQuery(internal.journalTools.listOpenQuestions, { journalId: journalOf(ctx) })),
  }),

  review_period: createTool({
    description:
      "Get the review data for a day or the Monday-Sunday week containing a date: realized P&L (FIFO, before charges), closed lots, open positions, notes, stayed-out decisions, observations, missing data and trades with no recorded reason.",
    inputSchema: z.object({
      kind: z.enum(["day", "week"]),
      date: z.string().describe("YYYY-MM-DD (IST); for a week, any date in it"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runQuery(internal.journalTools.reviewPeriod, { journalId: journalOf(ctx), ...input })),
  }),

  week_review: createTool({
    description:
      "Weekly review data, in the review's order: ruleResult (the daily trade limit and the focus agreed last week), whatWorked (results split by time of day, weekday and instrument, each with its trades), comparedWithEarlierWeeks (patterns that repeat from the 4 earlier weeks, new ones, ones that stopped), askAbout (trades with no note to ask why about), whyAnswers already saved, and nextWeekFocus.",
    inputSchema: z.object({
      date: z.string().optional().describe("YYYY-MM-DD, any day of the week to review. Omit it when the trader says \"last week\" or names no week: the default is the week just ending on Saturday or Sunday, otherwise last week. Today's date means this week so far."),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runQuery(internal.journalTools.weekReview, { journalId: journalOf(ctx), ...input })),
  }),

  save_why_answer: createTool({
    description:
      "Save the trader's answer to a weekly review 'why' question as a note on the trades it's about (or a day in the week). The answer must be the trader's exact words from their message (an excerpt is fine), never a summary.",
    inputSchema: z.object({
      weekDate: z.string().describe("Any date in the reviewed week, YYYY-MM-DD"),
      question: z.string().describe("The question you asked"),
      answer: z.string().describe("The trader's own words"),
      executionIds: idList.optional().describe("Execution ids from week_review the answer is about"),
      date: z.string().optional().describe("A YYYY-MM-DD day in the week, when the answer isn't about specific trades"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.saveWhyAnswer, {
          journalId: journalOf(ctx),
          threadId: ctx.threadId,
          ...input,
          executionIds: input.executionIds as Id<"executions">[] | undefined,
        });
      }),
  }),

  set_week_focus: createTool({
    description:
      "Save the one action for next week the trader agreed to, when it isn't a daily trade limit (that goes through set_trade_limit). Save the week's review with save_review first.",
    inputSchema: z.object({
      date: z.string().describe("Any date in the reviewed week, YYYY-MM-DD"),
      text: z.string().describe("The focus in the trader's wording, one sentence"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.setWeekFocus, { journalId: journalOf(ctx), ...input })),
  }),

  save_review: createTool({
    description:
      "Save the reflection for a day or week. Every point cites execution ids, note ids or dates (YYYY-MM-DD) from review_period; trader_said points must cite the note they quote.",
    inputSchema: z.object({
      kind: z.enum(["day", "week"]),
      date: z.string().describe("Same date as passed to review_period"),
      summary: z.string().describe("One or two sentences"),
      points: z.array(
        z.object({
          text: z.string(),
          basis: z.enum(["observed", "trader_said", "data_gap"]),
          refs: z.array(z.string()).describe("Execution ids, note ids or YYYY-MM-DD dates"),
        }),
      ),
      questions: z.array(z.object({ text: z.string(), refs: z.array(z.string()) })).optional(),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.saveReflection, { journalId: journalOf(ctx), ...input })),
  }),

  set_trade_limit: createTool({
    description:
      "Propose a daily trade limit, or a new number for the active one (step 1 of 2). Returns the counting rule, limit and start date to confirm with the trader; nothing changes yet.",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(20).optional().describe("Trades a day, 1–20. Omit for 3."),
      startDate: z.string().optional().describe("First tracked IST date, YYYY-MM-DD. Omit for today."),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.proposeTradeLimit, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input });
      }),
  }),

  confirm_trade_limit: createTool({
    description: "Activate the proposed limit (step 2 of 2), only after the trader confirmed the rule and start date in a later message.",
    inputSchema: z.object({ habitId: z.string().describe("The habit id from set_trade_limit") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.confirmTradeLimit, {
          journalId: journalOf(ctx),
          habitId: input.habitId as Id<"habits">,
          threadId: ctx.threadId,
        });
      }),
  }),

  stop_trade_limit: createTool({
    description: "Stop tracking the daily trade limit. Tracked days up to the end date stay in the history.",
    inputSchema: z.object({ endDate: z.string().optional().describe("Last tracked IST date; omit for today") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.stopTradeLimit, { journalId: journalOf(ctx), ...input })),
  }),

  cancel_trade_limit_proposal: createTool({
    description: "Cancel a proposed daily trade limit or limit change that the trader hasn't confirmed. The active limit, if any, keeps running.",
    inputSchema: z.object({}),
    execute: async (ctx): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.cancelTradeLimitProposal, { journalId: journalOf(ctx) })),
  }),

  trade_limit_status: createTool({
    description: "The daily trade limit: whether it's active, and for the week containing a date, each day's count with the trades that counted and the 'stopped at the limit' result.",
    inputSchema: z.object({ date: z.string().optional().describe("YYYY-MM-DD; omit for this week") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runQuery(internal.journalTools.tradeLimitStatus, { journalId: journalOf(ctx), ...input })),
  }),

  propose_rule: createTool({
    description:
      "Propose one of the trader's own rules (step 1 of 2; not tracked until approved). Returns needs_info (ask one short question), already_active, rule_limit, or proposed with a proposalId (an approval card).",
    inputSchema: z.object({
      kind: z
        .enum(["instrument_trade_limit", "max_size", "time_cutoff", "loss_cooldown"])
        .describe("instrument_trade_limit: N trades a day in one instrument; max_size: largest open position; time_cutoff: no new trades after/before a time; loss_cooldown: no new trade within N minutes after a losing exit"),
      title: z.string().optional().describe("Short title in the trader's words, under 80 characters; omit to generate one"),
      words: z.string().optional().describe("The trader's own words the rule came from"),
      instrument: z
        .object({ match: z.enum(["symbol", "underlying"]), value: z.string().describe("e.g. NIFTY, BANKNIFTY, RELIANCE") })
        .optional()
        .describe("Only fills in this instrument; omit for all (instrument_trade_limit needs one)"),
      limit: z.number().int().optional().describe("Trades a day (1–20), units (max_size) or minutes (loss_cooldown, 1–240)"),
      lots: z.number().int().optional().describe("max_size in lots; needs lotSize and instrument"),
      lotSize: z.number().int().optional().describe("Units per lot, as the trader confirmed it"),
      expiryDayOnly: z.boolean().optional().describe("max_size only on each contract's expiry day"),
      after: z.string().optional().describe("time_cutoff: no new trades after this IST time, HH:MM"),
      before: z.string().optional().describe("time_cutoff: no new trades before this IST time, HH:MM"),
      startDate: z.string().optional().describe("First tracked IST date, YYYY-MM-DD; omit for today"),
      replacesRuleId: z.string().optional().describe("An active rule's id from rules_status, to change it"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.proposeRule, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input });
      }),
  }),

  confirm_rule: createTool({
    description: "Start a proposed rule (step 2 of 2), only after the trader agreed in a later message.",
    inputSchema: z.object({ ruleId: z.string().describe("rule.id from propose_rule") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.confirmRule, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input });
      }),
  }),

  decline_rule: createTool({
    description: "Drop a proposed rule the trader said no to (or that you're replacing with a new proposal).",
    inputSchema: z.object({ ruleId: z.string().describe("rule.id from propose_rule") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.declineRule, { journalId: journalOf(ctx), ...input })),
  }),

  stop_rule: createTool({
    description: "Stop tracking a rule (any rule, the daily trade limit included), only when the trader asks. Its days so far keep their result.",
    inputSchema: z.object({
      ruleId: z.string().describe("ruleId from rules_status"),
      endDate: z.string().optional().describe("Last tracked IST date; omit for today"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.stopRule, { journalId: journalOf(ctx), ...input })),
  }),

  rules_status: createTool({
    description: "Every active and proposed rule (trade limit included), and for the week containing a date, each rule's result with broken days (and the trades) and days that can't be checked (and why).",
    inputSchema: z.object({ date: z.string().optional().describe("YYYY-MM-DD; omit for this week") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runQuery(internal.journalTools.rulesStatus, { journalId: journalOf(ctx), ...input })),
  }),

  read_memory: createTool({
    description:
      "What's saved in memory: this journal's rules with their weekly record, and the trader's confirmed patterns (shared across their journals) with the trades behind each and, for a pattern with a key, how often it happened in each of the last 5 weeks.",
    inputSchema: z.object({}),
    execute: async (ctx): Promise<unknown> => safely(() => ctx.runQuery(internal.journalTools.readMemory, { journalId: journalOf(ctx) })),
  }),

  propose_pattern: createTool({
    description:
      "Propose remembering a pattern you noticed, as an approval card. Nothing is saved until the trader approves it on the card or says yes. Cite the trades behind it.",
    inputSchema: z.object({
      text: z.string().min(1).max(200).describe("The pattern in plain words, close to the trader's own (e.g. \"I lose on trades I open after 14:00\")."),
      executionIds: z.array(z.string()).min(1).max(20).describe("Execution ids of the trades behind it, from tool results"),
      key: z
        .string()
        .optional()
        .describe("The pattern's key from week_review (e.g. time:after_14, weekday:1, instrument:…, reentry_after_loss, over_trade_limit), so its count stays live. Omit for anything else."),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.proposePattern, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input });
      }),
  }),

  confirm_pattern: createTool({
    description: "Save a proposed pattern after the trader agreed in a later message. Pass text only if they reworded it.",
    inputSchema: z.object({
      proposalId: z.string().describe("The proposalId from propose_pattern"),
      text: z.string().max(200).optional().describe("The trader's rewording, if any"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => {
        if (!ctx.threadId) throw new Error("No thread.");
        return ctx.runMutation(internal.journalTools.confirmPattern, { journalId: journalOf(ctx), threadId: ctx.threadId, ...input });
      }),
  }),

  decline_pattern: createTool({
    description: "The trader doesn't want a proposed pattern remembered: close its card. Nothing is saved.",
    inputSchema: z.object({ proposalId: z.string() }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.declinePatternProposal, { journalId: journalOf(ctx), ...input })),
  }),

  update_pattern: createTool({
    description: "Reword a saved pattern, only when the trader asks to change it.",
    inputSchema: z.object({ patternId: z.string().describe("From read_memory"), text: z.string().min(1).max(200) }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.updatePattern, { journalId: journalOf(ctx), ...input })),
  }),

  delete_pattern: createTool({
    description: "Forget a saved pattern, only when the trader asks.",
    inputSchema: z.object({ patternId: z.string().describe("From read_memory") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() => ctx.runMutation(internal.journalTools.deletePattern, { journalId: journalOf(ctx), ...input })),
  }),

  edit_dashboard: createTool({
    description:
      "Change the trader's main dashboard in place: chart types, metrics, sections, periods, or a whole new layout. Builds it first if they don't have one yet. Takes up to a minute; returns the dashboard for the app to show.",
    inputSchema: z.object({
      prompt: z.string().min(1).describe("The change to make, in words: what to show, how, and from which data. No numbers."),
      id: z.string().optional().describe("Only when [App context] shows a different dashboard open; omit for the main dashboard."),
    }),
    execute: async (ctx, input): Promise<unknown> => safely(async () => editMain(ctx, await journalRefOf(ctx), input)),
  }),

  reset_dashboard: createTool({
    description: "Replace the trader's main dashboard with the default layout (this week's P&L, trades opened, the trade limit). Only when they ask to start over.",
    inputSchema: z.object({}),
    execute: async (ctx): Promise<unknown> =>
      safely(async () => {
        const r = await buildMain(ctx, await journalRefOf(ctx), "reset");
        if (r.status !== "ready" || r.response === null) return { error: "The dashboard is already being rebuilt. Try again in a minute." };
        return r.response;
      }),
  }),

  show_chart: createTool({
    description:
      "Make one live chart that appears in the chat, from the trader's journal data (P&L, trades opened, the trade limit, recent trades). Returns at once with a chartId; the chart builds in the background.",
    inputSchema: z.object({
      title: z.string().min(1).max(80).describe("Short title, e.g. 'Daily P&L this month'"),
      prompt: z.string().min(1).describe("What to plot and how, in words, from which data. No numbers."),
      period: z
        .string()
        .optional()
        .describe("this_week (default), last_week, this_month, last_month, 7d/30d/90d, YYYY-MM, or YYYY-MM-DD..YYYY-MM-DD (at most 92 days)"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(async () => {
        const j = await journalRefOf(ctx);
        await requireAiFor(ctx, j);
        const { chartId } = await ctx.runMutation(internal.charts.start, {
          journalId: j.journalId,
          threadId: ctx.threadId,
          title: input.title,
          prompt: input.prompt,
          period: input.period ?? "this_week",
        });
        return { chartId, title: input.title, status: "building" };
      }),
  }),

  pin_chart: createTool({
    description: "Pin a chart from this chat to the main dashboard (at most 4). Only when the trader asks.",
    inputSchema: z.object({ chartId: z.string() }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(async () => {
        const out = await setPinned(ctx, await journalRefOf(ctx), input.chartId, true);
        return out.status === "pin_limit" ? { ...out, message: "4 charts are pinned already. Ask which one to unpin." } : out;
      }),
  }),

  unpin_chart: createTool({
    description: "Take a pinned chart off the main dashboard.",
    inputSchema: z.object({ chartId: z.string() }),
    execute: async (ctx, input): Promise<unknown> => safely(async () => setPinned(ctx, await journalRefOf(ctx), input.chartId, false)),
  }),

  clear_pinned_charts: createTool({
    description: "Take every pinned chart off the main dashboard. Only when the trader asks to clear them all.",
    inputSchema: z.object({}),
    execute: async (ctx): Promise<unknown> => safely(async () => clearPinnedFor(ctx, await journalRefOf(ctx))),
  }),

  list_pinned_charts: createTool({
    description: "The charts pinned to the main dashboard: chartId and title, oldest first.",
    inputSchema: z.object({}),
    execute: async (ctx): Promise<unknown> => safely(async () => ({ pinned: await ctx.runQuery(internal.charts.pinnedFor, { journalId: journalOf(ctx) }) })),
  }),

  get_dashboard: createTool({
    description: "Read what the main dashboard (or the open one, by id) shows: its name and layout, before explaining or changing it.",
    inputSchema: z.object({ id: z.string().optional().describe("Omit for the main dashboard.") }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(async () => {
        const j = await journalRefOf(ctx);
        const id = input.id ?? (await ctx.runQuery(internal.dashboards.mainFor, { journalId: j.journalId })).dashboardId;
        if (!id) return { error: "There's no dashboard yet. edit_dashboard builds one." };
        const { name, content, isEditable } = await getDashboards().get({ id }, dashboardContext(ctx, j));
        return { id, name, content, isEditable };
      }),
  }),

  list_tags: createTool({
    description: "The tags used in this journal (strategies are tags), most recently used first.",
    inputSchema: z.object({}),
    execute: async (ctx): Promise<unknown> => safely(() => ctx.runQuery(internal.tags.forAgent, { journalId: journalOf(ctx) })),
  }),

  tag_trades: createTool({
    description: "Add, remove or replace tags on fills (e.g. a strategy name). Waits on the save card like other saves.",
    inputSchema: z.object({
      executionIds: idList,
      add: z.array(z.string()).optional(),
      remove: z.array(z.string()).optional(),
      set: z.array(z.string()).optional().describe("Replace all tags on these fills"),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() =>
        ctx.runMutation(internal.journalTools.tagTrades, {
          journalId: journalOf(ctx),
          threadId: ctx.threadId,
          ...input,
          executionIds: input.executionIds as Id<"executions">[],
        }),
      ),
  }),

  create_workbook: createTool({
    description:
      "Make a workbook (a custom report with tabs, viewable in the app and downloadable as Excel) from the journal's data, or change one made earlier (pass workbookId and the full new spec).",
    inputSchema: z.object({
      workbookId: z.string().optional().describe("To change a workbook made earlier in this chat"),
      title: z.string().min(1).max(80),
      fromDate: z.string().describe("YYYY-MM-DD (IST)"),
      toDate: z.string().describe("YYYY-MM-DD (IST); at most 366 days after fromDate"),
      filters: z
        .object({
          tags: z.array(z.string()).optional().describe("Strategy tags; a fill passes when it has any of them"),
          symbols: z.array(z.string()).optional(),
          sides: z.array(z.enum(["buy", "sell"])).optional(),
          exchanges: z.array(z.string()).optional(),
        })
        .optional(),
      sheets: z
        .array(
          z.object({
            kind: z.enum(["pnl", "trades", "notes"]),
            name: z.string().optional().describe("Tab name, under 31 characters"),
            columns: z
              .array(z.string())
              .optional()
              .describe(
                "pnl: period, trades, fills, closed_quantity, wins, losses, realized, pnl_status. trades: date, time, symbol, exchange, side, quantity, price, value, tags, opens, realized, pnl_status, source, order_id, corrected, note. notes: date, kind, text, feeling, trades.",
              ),
            groupBy: z.enum(["day", "week", "month", "instrument", "tag"]).optional().describe("pnl tabs only; default week"),
          }),
        )
        .min(1)
        .max(6),
    }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(async () => {
        const j = await journalRefOf(ctx);
        await requireAiFor(ctx, j);
        const { workbookId, ...spec } = input;
        return await ctx.runMutation(internal.workbooks.saveFromAgent, {
          journalId: j.journalId,
          threadId: ctx.threadId,
          workbookId: workbookId as Id<"workbooks"> | undefined,
          spec,
        });
      }),
  }),

  resolve_question: createTool({
    description: "Answer an open question with the option number the trader chose, or keep_separate.",
    inputSchema: z.object({ questionId: z.string(), choice: z.union([z.number(), z.literal("keep_separate")]) }),
    execute: async (ctx, input): Promise<unknown> =>
      safely(() =>
        ctx.runMutation(internal.journalTools.resolveQuestion, {
          journalId: journalOf(ctx),
          questionId: input.questionId as Id<"questions">,
          choice: input.choice,
        }),
      ),
  }),
};

export function journalAgent() {
  return new Agent(components.agent, {
    name: "vayu-journal",
    languageModel: languageModel(),
    instructions: INSTRUCTIONS,
    tools,
    stopWhen: stepCountIs(8),
    // Send the full history, including earlier tool calls and results, so each turn's prompt starts with
    // exactly what the previous turn sent. Otherwise the prompt cache misses on every new turn.
    contextOptions: { excludeToolMessages: false, recentMessages: 100 },
    // Log token use per call, including prompt-cache reads and writes.
    usageHandler: async (_ctx, { threadId, model, usage }) => {
      console.log(
        JSON.stringify({
          event: "llm_usage",
          threadId,
          model,
          inputTokens: usage.inputTokens,
          cacheReadTokens: usage.inputTokenDetails?.cacheReadTokens,
          cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens,
          outputTokens: usage.outputTokens,
        }),
      );
    },
  });
}

/** GPT-5.6 and later use `promptCacheOptions`; earlier models (e.g. gpt-5.4) use `promptCacheRetention`. */
export function usesPromptCacheOptions(modelId: string): boolean {
  const m = /^gpt-(\d+)(?:\.(\d+))?/.exec(modelId);
  if (!m) return false;
  const [major, minor] = [Number(m[1]), Number(m[2] ?? 0)];
  return major > 5 || (major === 5 && minor >= 6);
}

/**
 * Prompt caching. The prefix (instructions, then tools, then thread history) stays stable from one turn to
 * the next, and the IST date comes last in the system prompt, so the cached prefix only changes once a day.
 * The cache key is per thread, so each trader's conversation is routed to its own cached prefix.
 * - GPT-5.6 and later: implicit mode (OpenAI adds a breakpoint after the latest message), kept for at
 *   least 30 minutes.
 * - Earlier models such as gpt-5.4: automatic caching, with extended retention of up to 24 hours.
 */
export function chatProviderOptions(threadId: string, modelId = chatModelId()) {
  const promptCacheKey = `vayu-journal:${threadId}`;
  const openai: OpenAILanguageModelResponsesOptions = usesPromptCacheOptions(modelId)
    ? { promptCacheKey, promptCacheOptions: { mode: "implicit", ttl: "30m" }, reasoningEffort: CHAT_REASONING_EFFORT }
    : { promptCacheKey, promptCacheRetention: "24h", reasoningEffort: CHAT_REASONING_EFFORT };
  return { openai };
}

export function systemForNow(now = Date.now()) {
  const today = todayIst(now);
  // Weeks are spelled out: the model got "last week" wrong from the date alone (evals, 2026-12-03).
  const thisWeek = weekOf(today);
  const lastWeek = weekOf(addDays(thisWeek.fromDate, -7));
  const weekend = istWeekday(today) === 0 || istWeekday(today) === 6;
  return `${INSTRUCTIONS}\n\nCurrent date in India (IST): ${today} (${weekdayName(today)}). This week: ${thisWeek.fromDate} to ${thisWeek.toDate}. Last week: ${lastWeek.fromDate} to ${lastWeek.toDate}.${weekend ? ` It's the weekend, so a review of "last week" means the week just ending (${thisWeek.fromDate} to ${thisWeek.toDate}).` : ""}`;
}
