# Kizui

Kizui is a router for tokenized stocks on Robinhood Chain (chain id 4663).
This repository holds its Foundry contracts project, a TypeScript SDK, and a
Next.js web app deployed to Cloudflare Workers. It is a skeleton for now: no
contracts or application logic exist yet.

## Repo layout

```
contracts/      Foundry project (src, test, script, lib for submodules)
packages/sdk/   @kizui/sdk, a plain TypeScript library built on viem
apps/web/       @kizui/web, Next.js App Router app deployed with OpenNext
scripts/        Node scripts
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

Local secrets go in `apps/web/.dev.vars`, which is gitignored.
