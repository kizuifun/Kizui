# From TypeScript and Next.js to plain JavaScript

Every `.ts` and `.tsx` file the repository had, what it did, and where that went. Nothing in
`contracts/` or `migrations/` changed.

What the new stack is:

- **Pages**: real `.html` files in `apps/web/pages`, with the parts they share in `apps/web/partials`.
  `scripts/build-html.js` puts the two together into `apps/web/dist`.
- **Page scripts**: ES modules in `apps/web/public/js`. No framework and no bundler for them.
- **API**: one Cloudflare Worker, `apps/web/src/worker.js`, which also serves the pages.
- **SDK**: `packages/sdk/src/*.js`, read as it is. Types are JSDoc comments.

## packages/sdk

| Before | What it does | Now |
| --- | --- | --- |
| `src/index.ts` | What the package exports | `src/index.js` |
| `src/chain.ts` | The chain's own addresses, the only file that holds any | `src/chain.js` |
| `src/abis.ts` | The contract functions that are called | `src/abis.js` |
| `src/client.ts` | RPC client with fallback, retries and checked multicalls | `src/client.js` |
| `src/discovery.ts` | Finds the stocks and reads their pools | `src/discovery.js` |
| `src/normalize.ts` | Tokens to shares, spot prices | `src/normalize.js` |
| `src/quote.ts` | Net quotes, verdicts, router calls | `src/quote.js` |
| `src/trade.ts` | Sends a route through the owner's wallet | `src/trade.js` |
| `src/format.ts` | Fixed-point numbers to text and back | `src/format.js` |
| `src/types.ts` | The shared types | `src/types.js`, JSDoc typedefs only |
| `test/*.ts` | The tests | `test/*.js` |
| `tsconfig.json`, `test/tsconfig.json` | Compiler settings | gone: there is no build |

## apps/web: the Worker

| Before | What it does | Now |
| --- | --- | --- |
| `worker.ts` | Entry of the Worker | `src/worker.js` |
| `src/direct.ts` | Sends `/api` requests to their route | `src/worker.js` |
| `src/bindings.ts` | Carried the bindings past Next.js | gone: each route is handed them |
| `src/failure.ts` | The error page for a failed page | `src/worker.js` |
| `app/api/*/route.ts` (six) | The routes: what each reads and answers | `src/routes.js` |
| `src/api.ts` | Envelope, error codes, rate limit, audit row | `src/api.js` |
| `src/handlers.ts` | What the data routes and the MCP tools answer with | `src/handlers.js` |
| `src/mcp.ts` | The MCP endpoint | `src/mcp.js` |
| `src/live.ts` | Live chain reads, kept for a few seconds | `src/live.js` |
| `src/market.ts` | Quotes every stock, describes the spreads | `src/market.js` |
| `src/history.ts` | Summaries of stored snapshots | `src/history.js` |
| `src/db.ts` | Every database query | `src/db.js` |
| `src/decimal.ts`, `src/rpc.ts` | Decimal strings; RPC lists and safe error text | `src/decimal.js`, `src/rpc.js` |
| `src/equity/*.ts` (three) | Wall Street prices | `src/equity/*.js` |
| `next.config.ts`, `open-next.config.ts`, `open-next-worker.d.ts` | Framework settings | gone; headers are in `public/_headers` |
| `wrangler.jsonc` | Worker settings | `wrangler.toml` |

## apps/web: the pages

| Before | What it does | Now |
| --- | --- | --- |
| `app/layout.tsx` | The document around every page | `partials/head.html`, `header.html`, `footer.html` |
| `app/page.tsx`, `src/ui/Landing.tsx`, `Steps.tsx`, `Closing.tsx` | The landing page | `pages/index.html`, `public/js/home.js` |
| `src/ui/Splash.tsx` | Cover until the first figures are in | `pages/index.html`, `public/js/splash.js` |
| `src/ui/Board.tsx` | Every stock, after every cost | `public/js/board.js` |
| `src/ui/Ring.tsx`, `sphere.ts` | The ball of stocks | `public/js/ball.js`, `sphere.js` |
| `src/ui/Tape.tsx` | Every stock, one after another | `public/js/tape.js` |
| `app/desk/page.tsx`, `src/ui/Desk.tsx` | The desk | `pages/desk.html`, `public/js/desk.js` |
| `src/ui/Trade.tsx` | Sends a trade and tells how it goes | `public/js/trade.js` |
| `app/dislocations/page.tsx`, `src/ui/Dislocations.tsx` | The spreads table | `pages/dislocations.html`, `public/js/dislocations.js` |
| `app/history/page.tsx`, `app/history/[symbol]/page.tsx`, `src/ui/SpreadHistory.tsx` | History of one stock | `pages/history.html`, `public/js/history.js` |
| `app/mcp/page.tsx`, `src/ui/McpTools.tsx` | The tool list, and running one | `pages/mcp.html`, `public/js/mcp.js` |
| `app/docs/page.tsx`, `src/ui/Curl.tsx`, `Toc.tsx` | The docs | `pages/docs.html`, `public/js/copy.js` |
| `app/security/page.tsx` | The security page | `pages/security.html`; the build fills in the addresses |
| `app/about/page.tsx`, `src/ui/Meet.tsx`, `dots.ts` | The about page | `pages/about.html`, `public/js/about.js`, `dots.js` |
| `app/styleguide/*` | Every component, in every state | `pages/styleguide.html`, `public/js/styleguide.js`, `public/css/styleguide.css` |
| `app/not-found.tsx`, `app/server-error/page.tsx`, `app/error.tsx`, `app/global-error.tsx`, `src/ui/ErrorPage.tsx` | 404 and 500 | `pages/404.html`, `pages/server-error.html` |
| `src/ui/Chrome.tsx`, `Footer.tsx`, `Cursor.tsx` | Banner, menu, footer, pointer ring | `partials/*.html`, `public/js/chrome.js` |
| `src/ui/Mark.tsx`, `Logo.tsx`, `logos.ts` | The marks and the stock logos | `partials/`, `public/js/logos.js` |
| `src/ui/Wallet.tsx`, `wallet.ts` | Connecting a wallet | `public/js/wallet.js`, `wallet-box.js` |
| `src/ui/Privy.tsx` | Sign-in with Google or by email | `public/js/privy.js` |
| `src/ui/useApi.ts`, `data.ts` | Asking the API, sharing and refreshing answers | `public/js/api.js` |
| `src/ui/figures.ts` | Exact decimal strings to display text | `public/js/format.js` |
| `src/ui/PriceChart.tsx`, `SpreadLine.tsx`, `line.ts` | The charts | `public/js/chart.js`, `line.js` |
| `src/ui/Route.tsx`, `RoutePanel.tsx`, `TradeLinks.tsx` | One stock's routes | `public/js/route.js` |
| `src/ui/*` (all), React itself | Making and changing elements | `public/js/dom.js` |
| `src/ui/components.tsx`, `AsOf.tsx`, `Window.tsx`, `Copy.tsx` | Tables, panels, badges, notices | `public/js/parts.js`, `copy.js` |
| `src/ui/motion.tsx`, `frame.ts` | Reveals, numbers that change, the frame loop | `public/js/motion.js`, `frame.js` |
| `src/ui/Lattice.tsx`, `geometry.ts` | The background | `public/js/lattice.js`, `geometry.js` |
| `src/ui/verdict.ts`, `site.ts` | Words of the verdicts; links and settings | `public/js/verdict.js`, `site.js` |
| `app/tokens.css`, `kizui.css`, `site.css` | The styles | `public/css/kizui.css`, one file |
| `test/*.ts` | The tests | `test/*.js` |

## apps/snapshotter

| Before | What it does | Now |
| --- | --- | --- |
| `src/index.ts` | Runs every five minutes | `src/index.js` |
| `src/snapshot.ts` | Takes and stores one snapshot | `src/snapshot.js` |
| `wrangler.jsonc` | Worker settings | `wrangler.toml` |

## The root

| Before | What it does | Now |
| --- | --- | --- |
| `tsconfig.json`, `tsconfig.base.json` | Compiler settings | gone |
| `apps/web/eslint.config.mjs` | Lint rules, from the framework's presets | `eslint.config.js`, its own rules for the whole repository |
| `scripts/migrate.mjs`, `scripts/discover.mjs` | Database schema; first search of the chain | `scripts/migrate.js`, `scripts/discover.js` |
