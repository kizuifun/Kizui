import { followRoute } from "./api.js";
import { priceChart } from "./chart.js";
import { copyButton } from "./copy.js";
import { fill, h, stay } from "./dom.js";
import { amount, bps, feeTier, gasUsd, shortAddress, usd } from "./format.js";
import { isCalm } from "./frame.js";
import { num } from "./motion.js";
import { asOf, button, dataRows, failed, loading, none, table, tradeLinks } from "./parts.js";
import { explorerAddress } from "./site.js";
import { VERDICTS } from "./verdict.js";

/** @import { RoutePool, RouteQuote } from "./api.js" */

/* One /api/route-quote answer, drawn. The desk and the panel that a stock opens share it. */

/**
 * @param {RouteQuote} quote
 * @returns {RoutePool | null}
 */
export const bestOf = (quote) => quote.pools.find((p) => p.pool === quote.bestPool) ?? null;

/**
 * @typedef {object} Reading
 * @property {string} word
 * @property {string} sign
 * @property {string} className
 * @property {string} sentence
 */

/** @type {Reading} */
const ABOVE = {
  word: "Above Wall Street",
  sign: "+",
  className: "profitable",
  sentence: "After every cost, a sale here brings in more per share than the Wall Street price.",
};
/** @type {Reading} */
const BELOW = {
  word: "Not above Wall Street",
  sign: "−",
  className: "not-profitable",
  sentence: "After the pool fee, price impact and gas, a sale here brings in no more per share than the Wall Street price.",
};

/**
 * The API gives a verdict on buying. For a sale it gives a net spread, which falls on one side of Wall Street.
 * @param {RouteQuote} quote
 * @returns {Reading}
 */
export function readingOf(quote) {
  if (quote.verdict) return VERDICTS[quote.verdict];
  const spread = bestOf(quote)?.netSpreadBps ?? null;
  if (spread === null) return VERDICTS.UNPRICED;
  return BigInt(spread) > 0n ? ABOVE : BELOW;
}

/** @param {RouteQuote} quote */
export function routeVerdict(quote) {
  const { word, sign, className, sentence } = readingOf(quote);
  const buying = quote.side === "buy";
  const best = bestOf(quote);
  const spread = best?.netSpreadBps ?? null;
  return h(
    "div",
    { class: `panel big-verdict ${className}`, key: "verdict" },
    h("span", { class: "caption" }, `${buying ? "Buying" : "Selling"} ${usd(quote.usdSize)} of ${quote.symbol}`),
    h(
      "div",
      { class: "big-line" },
      h("span", { class: "big-word" }, h("span", { class: "sign", "aria-hidden": "true" }, sign), word),
      spread !== null && num({ value: BigInt(spread), text: bps(spread), better: buying ? "down" : "up", width: 12 }),
    ),
    h("p", null, sentence),
    dataRows([
      ["Net price per share", usd(best?.netPricePerShare ?? null, 4) ?? none("no price")],
      ["Wall Street", usd(quote.wallStPrice, 4) ?? none("no price")],
      ...(buying ? [["Left after selling straight back", usd(quote.roundTripUsd ?? null, 2, true) ?? none("no way out")]] : []),
    ]),
  );
}

/**
 * Every pool in the order the API ranked them: best net price first.
 * @param {RouteQuote} quote
 * @param {boolean} [brief] Leaves out what a swap costs.
 */
export function poolTable(quote, brief = false) {
  const buying = quote.side === "buy";
  const cost = [
    {
      head: buying ? `Output, ${quote.symbol}` : "Output, USDG",
      numeric: 12,
      cell: (p) => amount(p.quotedOutput, buying ? 6 : 2) ?? none("no quote"),
    },
    { head: "Price impact", numeric: 10, cell: (p) => bps(p.priceImpactBps, false) ?? none("unknown") },
    { head: "Gas", numeric: 10, cell: (p) => gasUsd(p.gasUsd) ?? none("unknown") },
  ];
  return table({
    caption: `Every live pool, best net price first. ${buying ? "Lower" : "Higher"} is better.`,
    columns: [
      {
        head: "Pool",
        cell: (p) =>
          h(
            "span",
            { class: "pool" },
            h("a", { href: explorerAddress(p.pool), title: p.pool }, shortAddress(p.pool)),
            p.pool === quote.bestPool ? h("span", null, "best route") : none(p.routable ? p.quoteToken : "through WETH, to compare"),
          ),
      },
      { head: "Fee tier", numeric: 6, cell: (p) => feeTier(p.feeTier) },
      ...(brief ? [] : cost),
      { head: "Net per share", numeric: 10, cell: (p) => usd(p.netPricePerShare, 4) ?? none("no quote") },
      { head: "Against Wall Street", numeric: 12, cell: (p) => bps(p.netSpreadBps) ?? none("no spread") },
    ],
    rows: quote.pools,
    keyOf: (p) => p.pool,
  });
}

const ARGUMENTS = {
  buy: ["stock", "fee", "amountInUsdg", "minSharesOut", "deadline"],
  sell: ["stock", "fee", "sharesIn", "minUsdgOut", "deadline"],
};

/**
 * The call the best route makes, exactly as the API sent it.
 * @param {RouteQuote} quote
 */
export function routerCall(quote) {
  const call = bestOf(quote)?.routerCall;
  if (!call) return null;
  return h(
    "div",
    { class: "panel", key: "call" },
    h("span", { class: "caption" }, "KizuiRouter call"),
    h("div", { class: "router-call" }, h("code", null, call.signature), copyButton(JSON.stringify(call, null, 2), "the router call")),
    dataRows(call.args.map((value, i) => [ARGUMENTS[quote.side][i], value])),
    h("p", { class: "dim" }, "Raw units, in the order the contract takes them. The deadline is five minutes after the quote."),
  );
}

const GROW_MS = 480;

/**
 * For links to the desk: a plain click or Enter opens the stock's panel here instead. Any other click stays a link.
 * @param {string} symbol
 * @returns {(e:MouseEvent) => void}
 */
export const opensRoute = (symbol) => (e) => {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  openRoute(symbol, e.currentTarget.getBoundingClientRect());
};

/**
 * One stock's price and routes, growing out of whatever was chosen. Also called by the ball.
 * @param {string} symbol
 * @param {DOMRect} from
 * @param {() => void} [onClose]
 */
export function openRoute(symbol, from, onClose) {
  const chart = priceChart(symbol);
  const plate = h("div", { class: "plate" });
  const dialog = h("dialog", { class: "lightbox", "aria-label": `Price and routes of ${symbol}` }, plate);
  document.body.append(dialog);

  const reading = followRoute({ symbol, usdSize: "2500", side: "buy", slippageBps: "50" }, (quote) =>
    fill(
      plate,
      h("div", { class: "lightbox-head", key: "head" }, h("h2", null, "Price and routes"), button("Close", { onclick: () => dialog.close() })),
      stay(chart.el),
      tradeLinks(symbol),
      quote.data
        ? [routeVerdict(quote.data), poolTable(quote.data, true), asOf(quote)]
        : quote.error
          ? failed("The routes did not load", quote.error.message, () => reading.retry())
          : loading(`routes for ${symbol}`, 5),
    ),
  );

  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  dialog.onclose = () => {
    reading.stop();
    chart.stop();
    dialog.remove();
    onClose?.();
  };
  dialog.showModal();
  if (isCalm()) return;
  // It already sits in its last place, so play it in from the first.
  const to = dialog.getBoundingClientRect();
  const first = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  dialog.animate([{ transform: first }, { transform: "none" }], { duration: GROW_MS, easing: "cubic-bezier(.2,.7,.2,1)" });
  plate.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], GROW_MS);
}
