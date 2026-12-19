import type { Metadata } from "next";
import Link from "next/link";
import { Curl } from "../../src/ui/Curl.tsx";
import { Lattice } from "../../src/ui/Lattice.tsx";
import { Toc } from "../../src/ui/Toc.tsx";

export const metadata: Metadata = { title: "Docs" };

function Formula({ children }: { children: string }) {
  return (
    <pre className="formula">
      <code>{children}</code>
    </pre>
  );
}

export default function DocsPage() {
  return (
    <>
      <Lattice />
      <div className="docs">
        <main>
          <h1>Docs</h1>
          <p className="lead">How Kizui gets from a pool to a number you can act on, and how to get the same numbers yourself.</p>

          <h2 id="normalize">From tokens to shares</h2>
          <p>
            One token is not always one share. A tokenized stock on Robinhood Chain pays its dividends by raising a number called{" "}
            <code>uiMultiplier</code>, defined by ERC-8056. One token stands for <code>uiMultiplier / 1e18</code> shares, so a token can cost more than a
            share without being dear.
          </p>
          <Formula>{"shares = tokens * uiMultiplier / 1e18\nprice per share = price per token * 1e18 / uiMultiplier"}</Formula>
          <p>
            Kizui reads the multiplier from the token at the same block as the quote. If it cannot be read there is no price, because assuming it is one
            would be a guess.
          </p>

          <h2 id="net">The net calculation</h2>
          <p>
            Every quote is a real call to Uniswap&apos;s QuoterV2 at the size being traded, so the pool fee and the price impact are already inside the
            output. Gas is added on top.
          </p>
          <Formula>
            {"net price = (size in USD + gas in USD) / shares received\nnet spread = (net price - Wall Street) / Wall Street, in basis points"}
          </Formula>
          <p>A negative spread is a discount. Then the same shares are quoted straight back through the best pool for selling:</p>
          <Formula>{"round trip = USDG back - size - gas to buy - gas to sell"}</Formula>
          <ul>
            <li>
              <strong>Profitable</strong>: the net price is below Wall Street and the round trip ends above zero.
            </li>
            <li>
              <strong>Marginal</strong>: the net price is below Wall Street, but selling straight back loses money.
            </li>
            <li>
              <strong>Not profitable</strong>: the net price is not below Wall Street.
            </li>
            <li>
              <strong>Unpriced</strong>: there is no usable Wall Street price to compare with.
            </li>
          </ul>
          <p>
            A dollar of USDG is counted as one US dollar. All of it is integer arithmetic, rounded against you: what you receive is rounded down, what you
            pay is rounded up.
          </p>

          <h2 id="impact">Price impact</h2>
          <p>
            Price impact is how much less the quote returns than the pool&apos;s spot price would, after its fee. It is shown so you can see where the cost
            comes from. It is already inside the net price, so do not subtract it again.
          </p>

          <h2 id="stocks">Which stocks are listed</h2>
          <p>
            None is listed by hand. Kizui searches the chain for Uniswap V3 pools against USDG and WETH, keeps the tokens that implement{" "}
            <code>uiMultiplier</code>, and trades only pools that hold at least 5000 dollars. This shows that a token behaves like a tokenized stock. It
            does not prove who issued it, so check the address before you buy.
          </p>

          <h2 id="router">What the router guarantees</h2>
          <p>KizuiRouter is the contract that executes a route. Its rules are in the code and nobody can change them:</p>
          <ul>
            <li>Every swap checks that its pool comes from the Uniswap V3 factory.</li>
            <li>Every swap has a deadline, and reverts after it.</li>
            <li>Every swap has a minimum output above zero, checked against what actually arrived.</li>
            <li>The output goes straight to you. The router keeps nothing from a swap and takes no fee.</li>
            <li>A sweep of up to five buys either settles completely or not at all.</li>
          </ul>
          <p>
            The full list, with the addresses, is on the <Link href="/security">security page</Link>.
          </p>

          <h2 id="api">The API</h2>
          <p>
            Read-only JSON, no key, 60 requests a minute for each address. Amounts are decimal strings, so no digit is lost. A null means a value could not
            be read; it never means zero.
          </p>

          <h3>Every stock</h3>
          <p>
            Net figures for buying 2500 dollars of each stock, lowest net spread first, from the newest five-minute snapshot. <code>meta.takenAt</code> says
            when it was taken.
          </p>
          <Curl path="/api/spreads" />

          <h3>Every route for one stock</h3>
          <p>
            Every live pool at your size, best net price first. <code>usdSize</code> runs from 10 to 500000, <code>side</code> is buy or sell, and{" "}
            <code>slippageBps</code> runs from 1 to 1000. Each route the router can take comes with the exact call.
          </p>
          <Curl path="/api/route-quote?symbol=SPY&usdSize=2500&side=buy&slippageBps=50" />

          <h3>History of one stock</h3>
          <p>
            Stored snapshots, one every five minutes, for up to 30 days. Until a stock has been in a snapshot the answer is <code>UNKNOWN_SYMBOL</code>.
          </p>
          <Curl path="/api/history?symbol=SPY&days=7" />

          <h3>Pools and chain status</h3>
          <Curl path="/api/pools" />
          <Curl path="/api/chain-status" />

          <h3>For agents</h3>
          <p>
            The same data as JSON-RPC 2.0 tools. The <Link href="/mcp">MCP page</Link> lists them and runs them.
          </p>
          <Curl path="/api/mcp" body={{ jsonrpc: "2.0", id: 1, method: "tools/list" }} />

          <h2 id="answers">Reading an answer</h2>
          <p>
            A good answer is <code>{"{ ok: true, data, meta }"}</code>. <code>meta</code> says which block was read, which RPC answered, where the Wall
            Street price came from, how old it is and which session the market was in. <code>takenAt</code> is the time of the stored snapshot that answered, and null when
            the chain was read for this answer. Check it before you act on a number.
          </p>
          <p>
            A failure is <code>{"{ ok: false, error: { code, message } }"}</code>:
          </p>
          <ul>
            <li>
              <code>BAD_SIZE</code> and <code>BAD_PARAM</code>: the request is wrong, and the message says how.
            </li>
            <li>
              <code>UNKNOWN_SYMBOL</code>: no such stock can be traded, or it has no history.
            </li>
            <li>
              <code>RPC_UNAVAILABLE</code> and <code>EQUITY_UNAVAILABLE</code>: the chain or the Wall Street source is not answering. Try again soon.
            </li>
            <li>
              <code>RATE_LIMITED</code>: wait for the number of seconds in the <code>Retry-After</code> header.
            </li>
            <li>
              <code>INTERNAL</code>: the fault is ours.
            </li>
          </ul>
        </main>
        <Toc />
      </div>
    </>
  );
}
