# Vayu

Vayu is an AI trading journal for Indian traders. Import your broker tradebook (Zerodha today) or log trades by hand,
talk to an agent that knows your journal, and get day and week reviews that cite the trades they talk about. Vayu
helps you keep the rules you set yourself (a daily trade limit, rules you write) and shows your record honestly:
unknown P&L stays unknown, never zero. It never places trades.

- **Journal:** individual fills, your corrections on top of the broker's data, notes, tags and stay-out days.
  Realized P&L is FIFO per instrument in integer paise, before charges, by IST trading date.
- **Agent:** an OpenAI model on the Vercel AI SDK, run through the Convex Agent component. It reads your journal
  with tools. Every write it wants to make waits on a save card you approve, unless you turn that off.
- **Reviews and memory:** day and week reviews with citations; patterns you confirm and rules you write, checked
  against your trades each day.
- **Dashboards:** one live dashboard per journal, built and edited from chat with OpenUI Cloud.
- **Side doors:** an MCP server (`mcp/`) so ChatGPT or Claude can read your dashboard, import a tradebook and add
  notes; web push reminders for a daily log and a weekly review.

## Stack

Next.js 16 on Cloudflare Workers (via vinext), Convex (database, functions, scheduler, file storage), Clerk (auth),
OpenAI (chat), OpenUI Cloud (dashboards). See [ARCHITECTURE.md](ARCHITECTURE.md).

## Running it locally

You need Node 22, a [Convex](https://convex.dev) account, a [Clerk](https://clerk.com) application and an OpenAI
API key.

1. `npm ci`
2. `npx convex dev` creates a Convex dev deployment and writes `.env.local` (`CONVEX_DEPLOYMENT`,
   `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`). Leave it running.
3. In Clerk, create a JWT template named `convex` (audience `convex`). Then set the Convex variables:
   ```sh
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-instance>.clerk.accounts.dev
   npx convex env set OPENAI_API_KEY sk-...
   ```
4. Add the Clerk keys to `.env.local`: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
5. `npm run dev` and open http://localhost:3000.

Optional Convex variables: `VAYU_CHAT_MODEL` (chat model), `THESYS_API_KEY` and `VAYU_DASHBOARD_MODEL` (live
dashboards), `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` (web push reminders), `MCP_SERVICE_SECRET`
(the MCP bridge; see [mcp/README.md](mcp/README.md)).

## Checks

```sh
npm test                                 # Convex backend tests (Vitest + convex-test)
npx vitest run -c vitest.ui.config.mts   # web app tests
npx next typegen && npx tsc --noEmit     # type check
npx eslint convex                        # lint
```

## Deploying

The web app builds to a Cloudflare Worker: `npm run build:vinext` for a preview, `npm run build:release` for
production (Clerk live keys), then deploy with `npx cf deploy --prebuilt` (add `--mode release` for production). Set `VAYU_WORKER_NAME` and
`VAYU_WORKER_DOMAINS` for your own Worker and domain, and the Worker secret `CLERK_SECRET_KEY`. Deploy the backend
with `npx convex deploy`.

## Telemetry and plans

This repository sends no telemetry and has no paid plans: every feature is open. Both are plug-in points
(`convex/telemetry/sink.ts`, `convex/plans/provider.ts`, and their web app counterparts) that do nothing here. The
hosted Vayu service plugs its own analytics and billing into them.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues privately, as described in
[SECURITY.md](SECURITY.md).

## Licence

[GNU Affero General Public License v3.0](LICENSE). If you run a modified Vayu as a network service, you must offer
its users the source of your version.
