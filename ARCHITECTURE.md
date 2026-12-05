# Vayu architecture

How the pieces fit, the rules the code keeps, and where to look. Code comments cite sections of `backend.md`
(for example "backend.md §7.18"); that is the maintainers' internal spec and isn't in this repository. The matching
topic here, or the module the comment sits in, says the same thing.

## Stack

| Layer | Choice |
|---|---|
| Web app | Next.js 16 (App Router), built for Cloudflare Workers with vinext (`vite.config.ts`, `cloudflare.config.ts`) |
| Backend | Convex: database, queries and mutations, actions, scheduler, crons, file storage. All backend code is in `convex/`. |
| Auth | Clerk. Convex checks Clerk JWTs from the `convex` template (`convex/auth.config.ts`); the web app uses `ConvexProviderWithClerk`. |
| Chat agent | Vercel AI SDK through the Convex Agent component (`@convex-dev/agent`), in Convex actions. OpenAI Responses API. |
| Dashboards | OpenUI Cloud builds each journal's dashboard from read-only data tools (`convex/lib/dashboards.ts`). |
| MCP server | `mcp/`, a FastMCP server that reaches Convex through one HTTP route with a shared secret (`convex/mcp.ts`). |

## Layout

| Path | What it holds |
|---|---|
| `app/`, `components/`, `lib/` | Web app: routes, React components, client helpers |
| `convex/schema.ts` | Every table and index |
| `convex/*.ts` | Public API modules (`journals`, `journal`, `imports`, `chat`, `review`, `habits`, `rules`, `memory`, `proposals`, `saves`, `undo`, `sessions`, `dashboards`, `charts`, `automations`, `push`, `sheet`, `tags`, `workbooks`, `onboarding`, `markets`) |
| `convex/lib/` | The logic behind them, mostly pure and unit tested: P&L ledger (`pnl.ts`), Zerodha parser (`zerodha.ts`), IST helpers (`ist.ts`), matching (`executions.ts`), rules and trade counting (`habits.ts`, `rules.ts`), save cards (`saves.ts`) and so on |
| `convex/journalAgent.ts`, `convex/journalTools.ts` | The agent: instructions, tools, and the internal functions the tools call |
| `convex/fixtures/`, `test/` | Test fixtures and helpers |
| `mcp/` | The MCP server and its UI views; see `mcp/README.md` |
| `openui/` | The dashboard component library and its generated spec |
| `tooling/` | Build helpers (Worker target) |

## Ownership and journals

- The owner is the Clerk identity's `tokenIdentifier`, read on the server (`requireOwner` in `convex/lib/auth.ts`).
  Public functions never take a user or owner ID as an argument.
- A trader has up to 3 journals with fully separate data. Every data row carries a `journalId`; public functions
  take a `journalId` and check it (`requireJournal`/`scope` in `convex/lib/journals.ts`). Another trader's journal
  is `not_found`, never a different error.
- Errors are `ConvexError` with `data: { code, message }`: `unauthenticated`, `not_found`, `bad_request`,
  `conflict`, `limit_reached`, `not_configured`, `busy`, and a few more listed where they are thrown.

## Data rules

- **Dates and times:** trading dates are `YYYY-MM-DD` in IST (fixed UTC+05:30); times are IST wall-clock. Broker
  timestamps without an offset are IST. Weeks run Monday to Sunday.
- **Fills:** an execution is one fill, so partial fills stay distinct. Its effective values are the broker's
  `original` overlaid with the trader's `corrections`; reimports update `original` only.
- **Reconciling entries with broker data:** one clear match merges; more than one asks the trader (a question or an
  `ambiguous` result); entries marked `keepSeparate` never auto-match.
- **Prices** are stored in rupees as reported. P&L math works in integer paise.

### Realized P&L (`convex/lib/pnl.ts`)

1. FIFO per instrument (NSE and BSE share a position), using the full earlier history of that instrument.
2. Attributed to the closing fill's IST trading date, always **before charges** (the tradebook has none).
3. A sell with no open long: bought back the same day is an intraday short; a derivative is assumed to open a
   short (and listed as an assumption); a stock has a missing cost basis, so its P&L is `null`.
4. Unknown P&L is `null`, never 0. Results past a size bound are marked partial.

### Trade counting (`position_open_v1`, `convex/lib/habits.ts`)

A trade is a fill that opens a position: from flat, or a reversal in one fill. Adds, exits and other fills of the
same order don't count, nor do carried-in positions. A daily limit of N (1–20, default 3) is "kept" when a
finished IST day has at most N; trade N+1 marks the day exceeded at once. Starting or changing a limit always needs
the trader's confirmation, and past days keep the limit they were tracked with.

## The chat agent

- Each journal has sessions (agent threads); one reply runs per thread at a time, and messages that arrive
  meanwhile are queued and answered together (`convex/chat.ts`, state on `chatThreads`).
- The agent reads the journal through tools (`find_day`, `review_period`, `week_review`, `trade_limit_status`,
  `rules_status`, `read_memory` and more). Reviews it saves must cite the trades and notes they talk about
  (`convex/lib/reflections.ts`).
- **Ask before saving:** in the default `ask` mode every write the agent wants to make (trades, notes, limits,
  rules, patterns) is staged on one save card per reply, built from a rolled-back dry run, and applied all or
  nothing when the trader approves (`convex/lib/saves.ts`). In `auto` mode writes apply at once and can be undone
  for 10 minutes (`convex/lib/undo.ts`).
- **Prompt caching:** the prompt only grows by appending (instructions, tools, then history; the IST date last).
  Don't put values that change on every request into the instructions or tool definitions.

## Plug-in points

Two seams keep hosted-service concerns out of this repository. In this tree both are `null`, so nothing is sent
and nothing is gated.

- **Telemetry:** callers use `convex/lib/telemetry.ts`, which hands events to the sink exported from
  `convex/telemetry/sink.ts`. The web app has the same split under `lib/`. The privacy contract a sink must keep is
  in the header of `convex/lib/telemetry.ts`: counts and kinds only, never trade data, notes or prompts.
- **Plans:** AI features call `requireAi` in `convex/lib/access.ts`, which asks the provider exported from
  `convex/plans/provider.ts`. With no provider every trader has full access.

## Configuration

Convex environment variables (`npx convex env set NAME value`, declared in `convex/convex.config.ts`):

| Variable | Needed for |
|---|---|
| `CLERK_JWT_ISSUER_DOMAIN` | Auth (required) |
| `OPENAI_API_KEY` | Chat replies; without it the agent says it can't reply |
| `VAYU_CHAT_MODEL` | Optional chat model override |
| `THESYS_API_KEY`, `VAYU_DASHBOARD_MODEL` | Live dashboards; unset means dashboards are off |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push reminders |
| `MCP_SERVICE_SECRET` | The MCP bridge (`POST /mcp/v1`) |
| `MCP_ALLOW_DEV_OWNERS` | Dev only: lets the bridge act as `dev-smoke|…` owners |

Web app variables (`.env.local`, or the Worker's settings): `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`,
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and for deploys `VAYU_WORKER_NAME` and
`VAYU_WORKER_DOMAINS`.

## Development

```sh
npx convex dev                           # push functions and schema to your dev deployment, regenerate types
npm run dev                              # web app on http://localhost:3000
npm test                                 # backend tests (Vitest + convex-test)
npx vitest run -c vitest.ui.config.mts   # web app tests
npx next typegen && npx tsc --noEmit     # type check
npx eslint convex                        # lint
```

Smoke tests without a Clerk session (admin only, from the Convex dashboard or `npx convex run`):
`chat:devSendMessage({ prompt, owner? })` and `imports:devImportZerodhaCsv({ csv, owner? })` act as
`dev-smoke|<owner>`.

Conventions for new backend work: follow `convex/_generated/ai/guidelines.md`; give every feature convex-test
coverage, including a case where another trader is refused; keep pure logic in `convex/lib/`.
