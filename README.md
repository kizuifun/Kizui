<p align="center">
  <a href="https://kizui.fun"><img src="apps/web/public/favicon.svg" width="104" alt="The Kizui mark"></a>
</p>

<h1 align="center">Kizui</h1>

<p align="center"><strong>The gap, after fees.</strong></p>

<p align="center">
  What tokenized stocks on Robinhood Chain really cost against Wall Street,<br>
  after the pool fee, price impact and gas.
</p>

<p align="center">
  <a href="https://kizui.fun">Website</a> ·
  <a href="https://kizui.fun/docs">Docs</a> ·
  <a href="https://kizui.fun/mcp">MCP</a> ·
  <a href="https://robinhoodchain.blockscout.com/address/0xC8c4E049408F8d5dba48d48D6A8752C4eD6dc0B8">Contract</a> ·
  <a href="https://x.com/Kizui_fun">X</a>
</p>

---

The same stock can have two prices: one in a Uniswap pool on
[Robinhood Chain](https://robinhoodchain.blockscout.com) (chain id 4663), and one
on Wall Street. Kizui reads both, takes off every cost of trading, and shows what
is left. Often that is negative, and then it says so.

This repository holds all of it: an immutable router contract, a JavaScript SDK, a
website with a JSON API, and an endpoint for agents.

## Contents

- [How a figure is made](#how-a-figure-is-made)
- [The router](#the-router)
- [The API](#the-api)
- [For agents](#for-agents)
- [The SDK](#the-sdk)
- [How it fits together](#how-it-fits-together)
- [Run it yourself](#run-it-yourself)
- [Checks](#checks)
- [Deploy](#deploy)
- [What to know before you rely on it](#what-to-know-before-you-rely-on-it)

## How a figure is made

1. **Find the stocks.** None is listed by hand. Kizui searches the chain for Uniswap
   V3 pools against USDG and WETH, and keeps the tokens that implement `uiMultiplier`
   from ERC-8056. Only pools that hold at least 5000 dollars are traded.
2. **Turn tokens into shares.** One token is not always one share. It stands for
   `uiMultiplier / 1e18` shares, read at the same block as the quote.
3. **Quote the real size.** Each quote is a call to Uniswap's QuoterV2, so the pool
   fee and the price impact are already inside it. Gas is added on top.
4. **Compare.**

```
net price  = (size in USD + gas in USD) / shares received
net spread = (net price - Wall Street) / Wall Street, in basis points
round trip = USDG back - size - gas to buy - gas to sell
```

| Verdict | What it means |
| --- | --- |
| **Profitable** | The net price is below Wall Street, and selling straight back ends above zero. |
| **Marginal** | The net price is below Wall Street, but selling straight back loses money. |
| **Not profitable** | The net price is not below Wall Street. |
| **Unpriced** | There is no usable Wall Street price to compare with. |

All of it is integer arithmetic on `bigint`, rounded against the trader. A value
that could not be read is `null` and shown as missing. It is never shown as zero.

## The router

[`KizuiRouter`](contracts/src/KizuiRouter.sol) is deployed on Robinhood Chain. The
code on chain is the same as the build of this repository.

| | |
| --- | --- |
| Address | [`0xC8c4E049408F8d5dba48d48D6A8752C4eD6dc0B8`](https://robinhoodchain.blockscout.com/address/0xC8c4E049408F8d5dba48d48D6A8752C4eD6dc0B8) |
| Chain | Robinhood Chain, 4663 |
| Compiler | Solidity 0.8.28, optimizer on with 200 runs, EVM version cancun |

| Function | What it does |
| --- | --- |
| `buyStock` | Spends USDG on a stock. The stock goes to the caller. |
| `sellStock` | Sells a stock for USDG. The USDG goes to the caller. |
| `sweepDiscounts` | Buys up to five stocks at once. If one fails, all are undone. |
| `createBuyDipOrder` | Holds USDG to buy a stock later, at a minimum output and until an expiry. |
| `createSellRepegOrder` | Holds a stock to sell later, on the same terms. |
| `fillSniperOrder` | Fills an open order. Anyone may call it; the output goes to the order's owner. |
| `cancelSniperOrder` | Refunds an open order in full. Only its owner may call it, also after expiry. |

What its code holds to:

- There is no owner, no proxy, no pause switch, no protocol fee and no rescue function.
- The only tokens it ever holds are those of open orders.
- Every swap checks that its pool comes from the Uniswap V3 factory, checks a deadline
  or an expiry, and checks what actually arrived against a minimum above zero.
- The swap router's allowance is zero before and after every swap, and exactly the
  amount being swapped during it.

No outside audit of it has been published.

## The API

Read-only JSON at `https://kizui.fun`. No key is needed, and each address gets 60
requests a minute.

| Endpoint | Answers with | Parameters |
| --- | --- | --- |
| `GET /api/spreads` | Net figures for buying 2500 dollars of every stock, lowest net spread first, from the newest snapshot | |
| `GET /api/route-quote` | Every live pool for one stock at your size, best net price first | `symbol`, `usdSize` from 10 to 500000, `side` (`buy` or `sell`), `slippageBps` (50 if left out) |
| `GET /api/history` | Stored snapshots of one stock | `symbol`, `days` from 1 to 30 (7 if left out) |
| `GET /api/pools` | Every pool Kizui knows | |
| `GET /api/chain-status` | The newest block, gas, the ETH price and the newest snapshot | |
| `POST /api/mcp` | The same data as tools for agents | |

```sh
curl -sS "https://kizui.fun/api/route-quote?symbol=SPY&usdSize=2500&side=buy"
```

A good answer is `{ "ok": true, "data": …, "meta": … }`. `meta` says which block was
read, which RPC answered, and where the Wall Street price came from and when it was
set. `takenAt` is the time of the stored snapshot that answered, or null when the chain was
read for this answer. Amounts are decimal strings, so no digit is lost.

A failure is `{ "ok": false, "error": { "code": …, "message": … } }`, with one of
`BAD_SIZE`, `BAD_PARAM`, `UNKNOWN_SYMBOL`, `RATE_LIMITED`, `RPC_UNAVAILABLE`,
`EQUITY_UNAVAILABLE` or `INTERNAL`.

## For agents

`https://kizui.fun/api/mcp` speaks JSON-RPC 2.0 over HTTP. It only reads: no tool
signs, sends or takes a key.

| Tool | What it answers |
| --- | --- |
| `get_stock_spreads` | Which stocks are cheaper or dearer than Wall Street right now, net of every cost |
| `compare_stock_routes` | Which pool is best for one stock at one size, with the router call for it |
| `get_spread_history` | How the spread of one stock has moved |

Many clients take a configuration like this:

```json
{
  "mcpServers": {
    "kizui": { "type": "http", "url": "https://kizui.fun/api/mcp" }
  }
}
```

Or by hand:

```sh
curl -sS -X POST https://kizui.fun/api/mcp -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## The SDK

[`packages/sdk`](packages/sdk) finds the stocks, reads the pools and makes the
quotes. It is built on [viem](https://viem.sh). It is not published to npm; the
other packages here use it as the workspace `@kizui/sdk`.

```js
import { createKizuiClient, formatFixed, readNetworkStatus, robinhoodChain } from "@kizui/sdk";

const client = createKizuiClient(); // the chain's public RPC, unless you pass rpcUrls
const { blockNumber, ethUsdE18 } = await readNetworkStatus(client);

console.log(blockNumber, formatFixed(ethUsdE18, 18, { maxFraction: 2 }));
console.log(robinhoodChain.kizuiRouter);
```

[`chain.js`](packages/sdk/src/chain.js) is the only file in the repository that
other code takes an address from.

## How it fits together

```mermaid
flowchart LR
  chain[("Robinhood Chain")] --> sdk["packages/sdk"]
  sdk --> web["apps/web<br>pages, API, MCP"]
  sdk --> snap["apps/snapshotter<br>every five minutes"]
  ws["Wall Street prices"] --> web
  ws --> snap
  snap --> db[("Postgres")]
  db --> web
```

```
contracts/          KizuiRouter, its deploy script and its tests (Foundry)
packages/sdk/       discovery, quotes and formatting (plain JavaScript, viem)
apps/web/           the website, the API and the MCP endpoint, in one Cloudflare Worker
  pages/            one HTML file for each page
  partials/         what the pages share: head, header, footer, mark
  public/           scripts, styles, fonts and logos, as the browser gets them
  src/              the Worker
apps/snapshotter/   the Worker that stores a snapshot every five minutes
migrations/         the PostgreSQL schema, applied in order
scripts/            build-html, migrate, discover, and queries to check the database
```

The pages are `/`, `/desk`, `/practice`, `/dislocations`, `/history`, `/mcp`, `/docs`,
`/security` and `/about`. Except on `/practice`, every figure comes from the API and no page
computes a price.

`/practice` is a place to go long or short on stock futures with pretend money. The prices, the
order book and the candles are real: the browser reads them from Hyperliquid's public data.
The account lives in the browser's local storage. Nothing on the page is a trade, and it never
asks a wallet for anything. The rules, such as fees and liquidation, are in
[`practice-rules.js`](apps/web/public/js/practice-rules.js), as integer arithmetic with
[tests](apps/web/test/practice.test.js).

`/styleguide` shows the components they are built from.

There is no framework, no TypeScript and no bundler for our own code. The pages are HTML, the
scripts are ES modules and the types are JSDoc comments. The [build](scripts/build-html.js)
writes the partials into the pages, makes scripts and styles smaller, and packs the two npm
packages that the browser needs: viem and Privy. Both load only when somebody uses a wallet.
[`worker.js`](apps/web/src/worker.js) answers `/api`; Cloudflare serves the rest as files.
[MIGRATION.md](MIGRATION.md) says where each file of the earlier version went.

If a snapshot fails, the Worker tries once more two minutes later. If that fails too, the
snapshot stays missing and the charts show a gap.

Five-minute readings are kept for seven days. Older ones become one row an hour.

## Run it yourself

You need Node.js 22.19 or newer, npm and a PostgreSQL database. The contracts also
need [Foundry](https://getfoundry.sh).

**1. Get the code.**

```sh
git clone --recurse-submodules https://github.com/kizuifun/Kizui.git
cd Kizui
npm install
```

**2. Fill the database.** The first `discover` searches the whole chain and takes
about ten minutes. Later runs only look at new blocks.

```sh
export DATABASE_URL='postgresql://...'
npm run migrate
npm run discover
```

**3. Start the site** at `http://localhost:3000`.

```sh
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB='postgresql://...'
npm run dev
```

In PowerShell, write `$env:NAME = '...'` instead of `export NAME='...'`.

`npm run dev` stops at once if that second variable is missing. Set it in the shell
and not in `.dev.vars`, because Cloudflare reads it from the environment. The URL must
contain a password, even for a local database that ignores it.

**Secrets** go in `apps/web/.dev.vars` and `apps/snapshotter/.dev.vars`, which are
gitignored. There is one, and it is optional locally: `RPC_URLS`, a comma-separated
list of RPC URLs tried in order. Without it the public RPC is used.

## Checks

```sh
npm run lint
npm test
npm run build
```

The contract tests run against a copy of the live chain, so they need a connection:

```sh
cd contracts
forge test
```

Searching the live chain is left out of `npm test`, because it takes minutes. Set
`KIZUI_LIVE_RPC=1` to include it.

The test that approves, buys and sells needs a local copy of the chain, so it is left
out too. [`trade.fork.test.js`](packages/sdk/test/trade.fork.test.js) says how to run it.

## Deploy

Both Workers run on Cloudflare and reach Postgres through a Hyperdrive binding named
`DB`. To run your own, change the Hyperdrive id and the domain in
[`apps/web/wrangler.toml`](apps/web/wrangler.toml), and the id in
[`apps/snapshotter/wrangler.toml`](apps/snapshotter/wrangler.toml).

```sh
npm run migrate                                   # the database schema, first
npm run deploy --workspace @kizui/snapshotter     # the snapshots
npm run deploy                                    # the website
```

Each Worker needs `RPC_URLS` as a secret, since the public RPC turns away requests
from Cloudflare. Run `npx wrangler secret put RPC_URLS` in both folders.

If your RPC does not allow `eth_getLogs` over 1,000 blocks or more, the snapshot
Worker keeps to the pools it knows and says so in its log. Run `npm run discover` now
and then to add new ones.

The router has no upgrade path, so a change to it means a new deployment. Its
[deploy script](contracts/script/DeployKizuiRouter.s.sol) reads its four addresses
from the environment and only simulates unless you add `--broadcast`. Afterwards, put
the new address in [`chain.js`](packages/sdk/src/chain.js).

## What to know before you rely on it

- **Nothing here is financial advice.** A figure is a reading of one block and can be
  out of date by the next.
- **The site never holds a key.** It can send a swap to your own wallet, which asks you
  first: once to approve exactly the amount of that trade, once for the swap.
  Each time you connect, it also asks you to sign a message, which moves nothing.
  If you sign in with Google or by email, the wallet is made and kept by Privy, an
  outside company, and its key can be exported at any time.
- **Wall Street prices come from an outside provider** and can be late. During the
  regular session a price older than 15 minutes is not used.
- **A dollar of USDG is counted as one US dollar.**
- **USDG and WETH can be upgraded** by their own operators. Kizui has no say in that.
- **A listed token behaves like a tokenized stock.** Kizui does not check who issued
  it, so check the address before you buy.

## License

[MIT](LICENSE)
