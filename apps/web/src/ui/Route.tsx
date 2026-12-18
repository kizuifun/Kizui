import { robinhoodChain } from "@kizui/sdk";
import { Button, DataRows, Table, type Column } from "./components.tsx";
import { Copy } from "./Copy.tsx";
import type { RoutePool, RouteQuote } from "./data.ts";
import { amount, bps, feeTier, gasUsd, shortAddress, usd } from "./figures.ts";
import { Num } from "./motion.tsx";
import { explorerAddress } from "./site.ts";
import { VERDICTS } from "./verdict.ts";

/* One /api/route-quote answer, drawn. The desk and the ring's route panel share it. */

const none = (why: string) => <span className="dim">{why}</span>;

const bestOf = (quote: RouteQuote) => quote.pools.find((p) => p.pool === quote.bestPool) ?? null;

interface Reading {
  readonly word: string;
  readonly sign: string;
  readonly className: string;
  readonly sentence: string;
}

const ABOVE: Reading = {
  word: "Above Wall Street",
  sign: "+",
  className: "profitable",
  sentence: "After every cost, a sale here brings in more per share than the Wall Street price.",
};
const BELOW: Reading = {
  word: "Not above Wall Street",
  sign: "−",
  className: "not-profitable",
  sentence: "After the pool fee, price impact and gas, a sale here brings in no more per share than the Wall Street price.",
};

/** The API gives a verdict on buying. For a sale it gives a net spread, which falls on one side of Wall Street. */
function readingOf(quote: RouteQuote): Reading {
  if (quote.verdict) return VERDICTS[quote.verdict];
  const spread = bestOf(quote)?.netSpreadBps ?? null;
  if (spread === null) return VERDICTS.UNPRICED;
  return BigInt(spread) > 0n ? ABOVE : BELOW;
}

export function RouteVerdict({ quote }: { quote: RouteQuote }) {
  const { word, sign, className, sentence } = readingOf(quote);
  const buying = quote.side === "buy";
  const best = bestOf(quote);
  const spread = best?.netSpreadBps ?? null;
  return (
    <div className={`panel big-verdict ${className}`}>
      <span className="caption">
        {buying ? "Buying" : "Selling"} {usd(quote.usdSize)} of {quote.symbol}
      </span>
      <div className="big-line">
        <span className="big-word">
          <span className="sign" aria-hidden="true">
            {sign}
          </span>
          {word}
        </span>
        {spread !== null && <Num value={BigInt(spread)} text={bps(spread)!} better={buying ? "down" : "up"} width={12} />}
      </div>
      <p>{sentence}</p>
      <DataRows
        rows={[
          ["Net price per share", usd(best?.netPricePerShare ?? null, 4) ?? none("no price")],
          ["Wall Street", usd(quote.wallStPrice, 4) ?? none("no price")],
          ...(buying ? [["Left after selling straight back", usd(quote.roundTripUsd ?? null, 2, true) ?? none("no way out")] as const] : []),
        ]}
      />
    </div>
  );
}

/** Every pool in the order the API ranked them: best net price first. */
export function PoolTable({ quote, brief = false }: { quote: RouteQuote; brief?: boolean }) {
  const buying = quote.side === "buy";
  const cost: ReadonlyArray<Column<RoutePool>> = [
    {
      head: buying ? `Output, ${quote.symbol}` : "Output, USDG",
      numeric: 12,
      cell: (p) => amount(p.quotedOutput, buying ? 6 : 2) ?? none("no quote"),
    },
    { head: "Price impact", numeric: 10, cell: (p) => bps(p.priceImpactBps, false) ?? none("unknown") },
    { head: "Gas", numeric: 10, cell: (p) => gasUsd(p.gasUsd) ?? none("unknown") },
  ];
  const columns: ReadonlyArray<Column<RoutePool>> = [
    {
      head: "Pool",
      cell: (p) => (
        <span className="pool">
          <a href={explorerAddress(p.pool)} title={p.pool}>
            {shortAddress(p.pool)}
          </a>
          {p.pool === quote.bestPool ? <span>best route</span> : none(p.routable ? p.quoteToken : "through WETH, to compare")}
        </span>
      ),
    },
    { head: "Fee tier", numeric: 6, cell: (p) => feeTier(p.feeTier) },
    ...(brief ? [] : cost),
    { head: "Net per share", numeric: 10, cell: (p) => usd(p.netPricePerShare, 4) ?? none("no quote") },
    { head: "Against Wall Street", numeric: 12, cell: (p) => bps(p.netSpreadBps) ?? none("no spread") },
  ];
  return (
    <Table
      caption={`Every live pool, best net price first. ${buying ? "Lower" : "Higher"} is better.`}
      columns={columns}
      rows={quote.pools}
      rowKey={(p) => p.pool}
    />
  );
}

/** The button stays in view with the reason it cannot be used. */
export function Execute({ quote }: { quote: RouteQuote }) {
  const reading = readingOf(quote);
  const why = reading === VERDICTS.PROFITABLE || reading === ABOVE ? [] : [reading.sentence];
  why.push(
    robinhoodChain.kizuiRouter === null
      ? "KizuiRouter is not deployed yet, so there is no contract to send this to."
      : "This site does not connect to a wallet. Send the call below yourself.",
  );
  return (
    <div className="execute">
      <Button primary disabled aria-describedby="why-not">
        {quote.side === "buy" ? "Buy" : "Sell"} {quote.symbol}
      </Button>
      <p id="why-not">{why.join(" ")}</p>
    </div>
  );
}

const ARGUMENTS = {
  buy: ["stock", "fee", "amountInUsdg", "minSharesOut", "deadline"],
  sell: ["stock", "fee", "sharesIn", "minUsdgOut", "deadline"],
} as const;

/** The call the best route makes, exactly as the API sent it. */
export function RouterCall({ quote }: { quote: RouteQuote }) {
  const call = bestOf(quote)?.routerCall;
  if (!call) return null;
  return (
    <div className="panel">
      <span className="caption">KizuiRouter call</span>
      <div className="router-call">
        <code>{call.signature}</code>
        <Copy text={JSON.stringify(call, null, 2)} what="the router call" />
      </div>
      <DataRows rows={call.args.map((value, i) => [ARGUMENTS[quote.side][i]!, value] as const)} />
      <p className="dim">Raw units, in the order the contract takes them. The deadline is five minutes after the quote.</p>
    </div>
  );
}
