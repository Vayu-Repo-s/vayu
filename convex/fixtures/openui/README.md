# OpenUI dashboard fixtures (dev, 2026-11-27)

For renderer regression tests. Pulled with `internal.dashboards.devCheckDashboard({ id, journalId, query: "source" })`
and the `internal.dashboardData.*` queries.

- `layouts/*.openui`: real OpenUI Lang sources of main dashboards on dev (default layouts and chat edits). They are
  layouts only, with no journal numbers. Each keeps OpenUI Cloud's `]]>openui:content?…` / `]]>openui:end` wrapper.
  Statements may be used before they're defined (see 05 and 07).
- `data/<journal>--<tool>--<period>.json`: data-tool results for the synthetic smoke journals. `tracked` is
  `dev-smoke|review` (trade limit on); `untracked` is `dev-smoke|trade-limit-card` (no limit tracked, all P&L null).
  `2026-11-23__2026-11-25` is the custom range `2026-11-23..2026-11-25`.

Known data trap: `get_pnl.days` and `get_activity.days` list every day of the period, but `get_trade_limit.days` lists
only the tracked days (4 of 30 in `this_month`; `[]` when untracked). Layouts 04 and 07 put
`tradeLimit.days.limit` beside `activity.days.tradesOpened` in one chart, so the two series have different lengths
and are aligned by index, not by date.

Fixed 2026-11-27 (with the user's OK): `get_activity.days[].limit` gives each day's limit (null when none) in the same
array as `tradesOpened`, and the builder is told to chart only one query's days per chart. New builds and chat edits
follow it; layouts 04 and 07 keep the old pattern until they're edited or reset, so renderers must still survive it.
- `layouts/08-default-card-grid.openui`: the new default (KPI strip + 2×2 card grid), built on dev 2026-11-27 (rebuilt with the untracked
  `KeyValues` "Not set" branch; art `art_7BBrsRHMYybjdqywlIl7Z`, untracked journal `dev-smoke|trade-limit-card`).
- `layouts/09-default-with-recent-trades.openui` (tracked, art `art_nzUddg4X0_I6WrGhTWW3P`) and
  `10-default-with-recent-trades-untracked.openui` (art `art_LWprlIKDM-iyiAJjE4IzI`; both rebuilt with the "Partly closed" warning tone): the default with the third Row,
  "Recent trades", built on dev 2026-11-28. All `data/*.json` were refreshed then (today = 2026-11-28) and gained
  `get_recent_trades` (tracked: 7 trades this week; untracked: none, for the empty branch).
