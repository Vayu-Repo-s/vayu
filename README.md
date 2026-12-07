<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.png">
  <img alt="Vayu" src="assets/brand/logo-light.png" width="320">
</picture>

**An AI trading journal for Indian traders.**

[![CI](https://github.com/Vayu-Repo-s/vayu/actions/workflows/ci.yml/badge.svg)](https://github.com/Vayu-Repo-s/vayu/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
![Node 22](https://img.shields.io/badge/node-22-339933?logo=node.js&logoColor=white)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)
![Convex](https://img.shields.io/badge/backend-Convex-EE342F)

[Overview](#overview) · [Features](#features) · [Getting started](#getting-started) · [Checks](#checks) · [Deploying](#deploying) · [Architecture](ARCHITECTURE.md)

</div>

## Overview

Vayu helps a trader keep an honest record and stick to the rules they set for themselves. Import your broker
tradebook (Zerodha today) or log trades by hand, talk to an agent that knows your journal, and get day and week
reviews that cite the trades they talk about.

> [!NOTE]
> Vayu never places trades. It reads and records your trading; it doesn't connect to an order API.

Two rules shape the whole codebase:

- **Unknown stays unknown.** P&L that can't be worked out is `null`, never `0`.
- **You approve what gets saved.** Every write the agent wants to make waits on a save card, unless you switch
  that off.

## Features

| | |
|---|---|
| **Journal** | Individual fills, your corrections layered over the broker's data, notes, strategy tags and stay-out days. Realized P&L is FIFO per instrument in integer paise, before charges, by IST trading date. |
| **Agent** | An OpenAI model on the Vercel AI SDK, run through the Convex Agent component. It reads your journal with tools and answers queued messages together, one reply at a time. |
| **Reviews and memory** | Day and week reviews with citations; patterns you confirm and rules you write, checked against your trades each day. |
| **Habits and rules** | A daily trade limit (counting positions opened, not fills) and rules you write, up to five active per journal including the limit. |
| **Dashboards** | One live dashboard per journal, built and edited from chat with OpenUI Cloud. |
| **Sheet and workbooks** | A spreadsheet view of your fills and `.xlsx` reports the agent can build. |
| **Reminders** | Web push reminders for a daily log and a weekly review. |
| **Multiple journals** | Up to three journals per trader, each with fully separate data. |

## Tech stack

| Layer | Choice |
|---|---|
| Web app | Next.js 16, built for Cloudflare Workers with vinext |
| Backend | [Convex](https://convex.dev): database, functions, scheduler, crons and file storage |
| Auth | [Clerk](https://clerk.com) |
| Chat | OpenAI (Responses API) through the Vercel AI SDK and `@convex-dev/agent` |
| Dashboards | OpenUI Cloud |

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the pieces fit, the data rules the code keeps and where to look.

## Getting started

### Prerequisites

- Node.js 22
- A [Convex](https://convex.dev) account
- A [Clerk](https://clerk.com) application
- An OpenAI API key

### Run it locally

1. Install dependencies:
   ```sh
   npm ci
   ```
2. Start Convex. This creates a dev deployment and writes `.env.local` (`CONVEX_DEPLOYMENT`,
   `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`). Leave it running.
   ```sh
   npx convex dev
   ```
3. In Clerk, create a JWT template named `convex` (audience `convex`). Then set the Convex variables:
   ```sh
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-instance>.clerk.accounts.dev
   npx convex env set OPENAI_API_KEY sk-...
   ```
4. Add your Clerk keys to `.env.local`: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
5. Start the web app and open http://localhost:3000:
   ```sh
   npm run dev
   ```

### Optional settings

| Convex variable | Enables |
|---|---|
| `VAYU_CHAT_MODEL` | A different chat model |
| `THESYS_API_KEY`, `VAYU_DASHBOARD_MODEL` | Live dashboards |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push reminders |

> [!TIP]
> Without `OPENAI_API_KEY` the app still runs; the agent replies that it can't answer right now.

## Checks

```sh
npm test                                 # Convex backend tests (Vitest + convex-test)
npx vitest run -c vitest.ui.config.mts   # web app tests
npx next typegen && npx tsc --noEmit     # type check
npx eslint convex                        # lint
```

## Deploying

The web app builds to a Cloudflare Worker and the backend deploys to Convex:

```sh
npm run build:vinext     # preview build
npm run build:release    # production build (Clerk live keys)
npx cf deploy --prebuilt # add --mode release for production
npx convex deploy        # backend
```

Set `VAYU_WORKER_NAME` and `VAYU_WORKER_DOMAINS` for your own Worker and domain, and the Worker secret
`CLERK_SECRET_KEY`.

> [!IMPORTANT]
> This repository sends no telemetry and has no paid plans: every feature is open. Analytics and billing are
> plug-in points (`convex/telemetry/sink.ts`, `convex/plans/provider.ts` and their web app counterparts) that do
> nothing here.

---

<div align="center">

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [AGPL-3.0](LICENSE)

</div>
