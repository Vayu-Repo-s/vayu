# Vayu MCP server

MCP server for Vayu: the saved dashboard (read-only), Zerodha tradebook import (files only) and one-line trade/day notes (API: `../ARCHITECTURE.md`). Built on
FastMCP TS 1.15. **Local only:** it listens on loopback and refuses any other `HOST`.

```sh
npm install
npm run build
node --env-file=.env.local dist/server.js   # http://127.0.0.1:3100/mcp
```

## `.env.local` (gitignored; never commit or print it)

| Variable | Required | Purpose |
|---|---|---|
| `CONVEX_SITE_URL` | yes | Convex HTTP actions origin (`https://<deployment>.convex.site`) |
| `MCP_SERVICE_SECRET` | yes | Must equal the Convex env var of the same name (≥ 32 chars) |
| `CLERK_SECRET_KEY` | for OAuth | Verifies Clerk OAuth access tokens. Without it, only the dev token works. |
| `CLERK_ISSUER` | yes in the open-source build | Your Clerk issuer, `https://<instance>.clerk.accounts.dev` (hosted Vayu has a default) |
| `VAYU_MCP_AUDIENCE` | no | Expected `aud` of OAuth tokens; unset = not checked |
| `VAYU_MCP_BASE_URL` | no | Public origin; default `http://127.0.0.1:<PORT>` |
| `VAYU_MCP_DEV_TOKEN` / `VAYU_MCP_DEV_OWNER` | local testing | Static bearer token acting as `dev-smoke\|<name>` (Convex dev needs `MCP_ALLOW_DEV_OWNERS=true`) |
| `VAYU_APP_URL` | no | Web app origin for the "open in Vayu" link; default `http://localhost:3000` |
| `VAYU_MCP_VIEW_FILE` | no | MCP Apps view bundle; default `view/dashboard.html` (built by the frontend) |
| `VAYU_MCP_IMPORT_VIEW_FILE` | no | In-chat import picker view; default `view/import.html` (frontend; restart to pick it up) |
| `VAYU_MCP_UPLOAD_PAGE_FILE` | no | One-time upload page served at `GET /upload`; default `view/upload.html` (frontend) |
| `PORT` / `HOST` | no | Default `3100` / `127.0.0.1` |

## Checks

```sh
npx fastmcp list --url http://127.0.0.1:3100/mcp --auth "$VAYU_MCP_DEV_TOKEN"
npx fastmcp call vayu_show_dashboard --url http://127.0.0.1:3100/mcp --auth "$VAYU_MCP_DEV_TOKEN" --input-json '{"period":"last_week"}'
```

Notes: `vayu_save_note` (kind `trade` needs `day` + `symbol` + `tradeNumber`, or `executionId`; `needs_choice` means
nothing was saved), `vayu_correct_note`, `vayu_get_notes`.

```sh
npx fastmcp call vayu_save_note --url http://127.0.0.1:3100/mcp --auth "$VAYU_MCP_DEV_TOKEN" --input-json '{"kind":"stayed_out","text":"My setup never appeared today, so I stayed out"}'
```

## Import routes (one-time links)

`vayu_import_tradebook` returns `http://127.0.0.1:3100/upload?t=TOKEN`: single use, 15 minutes, bound to the trader
and journal. `GET /upload` serves the page, `GET /upload/info?t=` reports the link, `POST /upload?t=` takes the raw
CSV (max 4 MB; FastMCP's transport refuses bodies over 4 MiB). Host and Origin are checked; the token is never logged.

```sh
curl -s -X POST -H "x-file-name: tradebook.csv" --data-binary @../convex/fixtures/zerodha_review_weeks.csv "$UPLOAD_URL"
```

App-only tools (`vayu_dashboard_session`, `vayu_dashboard_query`, `vayu_import_file`) are hidden from `tools/list`, so the CLI can't call
them by name; use the FastMCP client with the MCP Apps capability declared.
