# Kizui

Kizui is a router for tokenized stocks on Robinhood Chain (chain id 4663).
This repository holds its Foundry contracts project, a TypeScript SDK, and a
Next.js web app deployed to Cloudflare Workers.

## Repo layout

```
contracts/      Foundry project (src, test, script, lib for submodules)
packages/sdk/   @kizui/sdk, a plain TypeScript library built on viem
apps/web/       @kizui/web, Next.js App Router app deployed with OpenNext
apps/snapshotter/  @kizui/snapshotter, a cron Worker that stores a snapshot every five minutes
migrations/     PostgreSQL migrations, applied in order
scripts/        Node scripts and database check queries
docs/           Documentation
```

`packages/sdk/src/chain.ts` is the only file that holds hardcoded addresses.

## Quickstart

Requires Node.js and npm. The contracts need Foundry.

```sh
npm install
npm run typecheck
npm run dev
```

Other root scripts:

```sh
npm run build      # next build
npm run preview    # build with OpenNext and run locally in the Workers runtime
npm run deploy     # build with OpenNext and deploy to Cloudflare
```

Generate Cloudflare binding types for the web app:

```sh
npm run cf-typegen --workspace @kizui/web
```

Contracts:

```sh
cd contracts
forge build
```

## Database

Postgres keeps the history of every snapshot. Apply the migrations with
`DATABASE_URL` set in the shell:

```sh
export DATABASE_URL='postgresql://...'        # PowerShell: $env:DATABASE_URL = 'postgresql://...'
npm run migrate
```

Each file in `migrations/` runs once, in its own transaction. Running the
command again applies nothing.

Then fill the `pools` table once. The first run searches the whole chain and
takes about ten minutes; later runs take seconds. It always uses the public RPC:

```sh
npm run discover
```

The snapshot worker looks for new pools too, if its RPC allows `eth_getLogs`
over 1,000 blocks or more. If not, it keeps to the pools it knows and says so in
its log. Run `npm run discover` now and then to add new ones.

The app reaches Postgres through the Hyperdrive binding `DB`. Local development
needs the connection string in this variable:

```sh
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB='postgresql://...'
```

Set it in the shell, not in `.dev.vars`: Cloudflare reads it from the
environment to keep connection strings out of source control. The URL must
contain a password, even for a local database that ignores it.

`scripts/check-db.sql` holds consistency queries to paste into the Neon SQL
editor.

## API

Read-only JSON under `/api`: `chain-status`, `spreads`, `route-quote`, `history`
and `pools`. No key is needed; anonymous callers get 60 requests a minute.

`/api/mcp` offers the same data to agents as JSON-RPC 2.0 tools:
`get_stock_spreads`, `compare_stock_routes` and `get_spread_history`.

```sh
curl -sS -X POST localhost:3000/api/mcp -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Pages

`/`, `/desk`, `/dislocations`, `/history/[symbol]`, `/mcp`, `/docs`,
`/security` and `/about`. Every figure on them comes from the API above; no page computes a
price. `/styleguide` shows the components they are built from.

Two values are set by hand when they exist: `robinhoodChain.kizuiRouter` in
`packages/sdk/src/chain.ts`, once the router is deployed, and `REPO_URL` in
`apps/web/src/ui/site.ts`, once the source is public. Until then the site says
that they are missing.

## Secrets

Local secrets go in `apps/web/.dev.vars` and `apps/snapshotter/.dev.vars`,
which are gitignored:

```
RPC_URLS   comma-separated RPC URLs tried in order; the public RPC if unset,
           which turns away requests from Cloudflare
```
